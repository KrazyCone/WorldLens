import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TEXTURES = [
  'stone',
  'dirt',
  'grass_block_top',
  'grass_block_side',
  'oak_log',
  'oak_leaves',
  'sand',
  'water_still',
];
const WATER_MCMETA = JSON.stringify({ animation: { frametime: 2, interpolate: false } });

let home = '';
let originalHome: string | undefined;
let originalUserProfile: string | undefined;
let originalAppData: string | undefined;
let payload: Awaited<ReturnType<typeof import('../src/main/textures').loadBlockTextures>>;
let jarPayload: Awaited<ReturnType<typeof import('../src/main/textures').loadBlockTextures>>;

async function writeAssets(assets: string) {
  await mkdir(path.join(assets, 'indexes'), { recursive: true });
  const objects: Record<string, { hash: string; size: number }> = {};
  for (const name of TEXTURES) {
    const hash = createHash('sha1').update(name).digest('hex');
    objects[`minecraft/textures/block/${name}.png`] = { hash, size: 68 };
    await mkdir(path.join(assets, 'objects', hash.slice(0, 2)), { recursive: true });
    await writeFile(path.join(assets, 'objects', hash.slice(0, 2), hash), Buffer.from(PNG_1X1, 'base64'));
  }
  const metaHash = createHash('sha1').update(WATER_MCMETA).digest('hex');
  objects['minecraft/textures/block/water_still.png.mcmeta'] = {
    hash: metaHash,
    size: Buffer.byteLength(WATER_MCMETA),
  };
  await mkdir(path.join(assets, 'objects', metaHash.slice(0, 2)), { recursive: true });
  await writeFile(path.join(assets, 'objects', metaHash.slice(0, 2), metaHash), WATER_MCMETA, 'utf8');
  await writeFile(path.join(assets, 'indexes', '1.21.json'), JSON.stringify({ objects }), 'utf8');
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal stored (uncompressed) ZIP writer, enough for yauzl to read a test jar. */
function storedZip(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, entry.data);
    centrals.push(central, name);
    offset += local.length + name.length + entry.data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

beforeAll(async () => {
  originalHome = process.env.HOME;
  originalUserProfile = process.env.USERPROFILE;
  originalAppData = process.env.APPDATA;
  home = await mkdtemp(path.join(os.tmpdir(), 'worldlens-textures-'));
  process.env.HOME = home;
  // os.homedir() reads USERPROFILE on Windows and HOME elsewhere.
  process.env.USERPROFILE = home;
  const appData = path.join(home, 'AppData', 'Roaming');
  process.env.APPDATA = appData;

  // Create the fixture where the launcher keeps assets on this platform.
  const roots = [path.join(home, '.minecraft', 'assets')];
  if (process.platform === 'darwin') {
    roots.push(path.join(home, 'Library', 'Application Support', 'minecraft', 'assets'));
  }
  if (process.platform === 'win32') roots.push(path.join(appData, '.minecraft', 'assets'));
  for (const assets of roots) await writeAssets(assets);

  const { loadBlockTextures } = await import('../src/main/textures');
  payload = await loadBlockTextures('1.21');

  // A client jar in the launcher versions folder is preferred over the asset index.
  const version = '1.21.4';
  const launcherDir =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'minecraft')
      : process.platform === 'win32'
        ? path.join(appData, '.minecraft')
        : path.join(home, '.minecraft');
  const jarDir = path.join(launcherDir, 'versions', version);
  await mkdir(jarDir, { recursive: true });
  const png = Buffer.from(PNG_1X1, 'base64');
  const jar = storedZip([
    { name: `META-INF/versions/${version}.json`, data: Buffer.from('{}') },
    ...TEXTURES.map((name) => ({ name: `assets/minecraft/textures/block/${name}.png`, data: png })),
    {
      name: 'assets/minecraft/textures/block/water_still.png.mcmeta',
      data: Buffer.from(WATER_MCMETA, 'utf8'),
    },
  ]);
  await writeFile(path.join(jarDir, `${version}.jar`), jar);
  jarPayload = await loadBlockTextures(version);
});

afterAll(async () => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = originalUserProfile;
  if (originalAppData === undefined) delete process.env.APPDATA;
  else process.env.APPDATA = originalAppData;
  if (home) await rm(home, { recursive: true, force: true });
});

describe('Minecraft texture loading', () => {
  it('finds block textures through the asset index', () => {
    expect(payload.source).toBe('Minecraft 1.21 (Minecraft Launcher)');
    expect(payload.textures).toHaveLength(TEXTURES.length);
  });

  it('returns the PNG bytes untouched', () => {
    const stone = payload.textures.find((texture) => texture.name === 'stone');
    expect(stone).toBeDefined();
    const bytes = Buffer.from(stone!.data, 'base64');
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  it('reads the .png.mcmeta animation data with the matching texture', () => {
    const water = payload.textures.find((texture) => texture.name === 'water_still');
    expect(water?.mcmeta).toBe(WATER_MCMETA);
    const stone = payload.textures.find((texture) => texture.name === 'stone');
    expect(stone?.mcmeta).toBeUndefined();
  });

  it('prefers the matching client jar and reads textures from it', () => {
    expect(jarPayload.source).toBe('Minecraft 1.21.4 (client jar)');
    expect(jarPayload.textures).toHaveLength(TEXTURES.length);
    const water = jarPayload.textures.find((texture) => texture.name === 'water_still');
    expect(water?.mcmeta).toBe(WATER_MCMETA);
    const stone = jarPayload.textures.find((texture) => texture.name === 'stone');
    expect(Buffer.from(stone!.data, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });
});
