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

let home = '';
let originalHome: string | undefined;
let originalUserProfile: string | undefined;
let originalAppData: string | undefined;
let payload: Awaited<ReturnType<typeof import('../src/main/textures').loadBlockTextures>>;

async function writeAssets(assets: string) {
  await mkdir(path.join(assets, 'indexes'), { recursive: true });
  const objects: Record<string, { hash: string; size: number }> = {};
  for (const name of TEXTURES) {
    const hash = createHash('sha1').update(name).digest('hex');
    objects[`minecraft/textures/block/${name}.png`] = { hash, size: 68 };
    await mkdir(path.join(assets, 'objects', hash.slice(0, 2)), { recursive: true });
    await writeFile(path.join(assets, 'objects', hash.slice(0, 2), hash), Buffer.from(PNG_1X1, 'base64'));
  }
  await writeFile(path.join(assets, 'indexes', '1.21.json'), JSON.stringify({ objects }), 'utf8');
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
});
