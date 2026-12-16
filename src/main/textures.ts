import { existsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import yauzl from 'yauzl';
import type { BlockTexture, BlockTexturePayload } from '../shared/api';
import { discoverMinecraft } from './minecraft';

interface AssetRoot {
  root: string;
  label: string;
}

interface AssetIndex {
  objects?: Record<string, { hash?: string; size?: number }>;
}

const MAX_TEXTURES = 2400;
const MAX_BYTES = 24 * 1024 * 1024;
const MAX_MCMETA_BYTES = 32 * 1024;
const PNG_KEY = /^minecraft\/textures\/(?:block|blocks)\/([^/]+)\.png$/;
const MCMETA_KEY = /^minecraft\/textures\/(?:block|blocks)\/([^/]+)\.png\.mcmeta$/;
const JAR_PNG_KEY = /^assets\/minecraft\/textures\/(?:block|blocks)\/([^/]+)\.png$/;
const JAR_MCMETA_KEY = /^assets\/minecraft\/textures\/(?:block|blocks)\/([^/]+)\.png\.mcmeta$/;

let cachedRoots: { at: number; roots: AssetRoot[] } | null = null;
const payloadCache = new Map<string, BlockTexturePayload>();

function defaultAssetRoots(): AssetRoot[] {
  const home = os.homedir();
  const roots: AssetRoot[] = [];
  const push = (root: string, label: string) => {
    if (root && existsSync(root) && !roots.some((entry) => entry.root === root)) roots.push({ root, label });
  };
  if (process.platform === 'darwin') {
    push(path.join(home, 'Library', 'Application Support', 'minecraft', 'assets'), 'Minecraft Launcher');
    push(path.join(home, 'Library', 'Application Support', 'PrismLauncher', 'assets'), 'Prism Launcher');
    push(path.join(home, 'Library', 'Application Support', 'ModrinthApp', 'assets'), 'Modrinth App');
    push(path.join(home, 'Library', 'Application Support', 'ATLauncher', 'assets'), 'ATLauncher');
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    push(path.join(appData, '.minecraft', 'assets'), 'Minecraft Launcher');
    push(path.join(appData, 'PrismLauncher', 'assets'), 'Prism Launcher');
    push(path.join(appData, 'ModrinthApp', 'assets'), 'Modrinth App');
    push(path.join(appData, 'ATLauncher', 'assets'), 'ATLauncher');
  } else {
    push(path.join(home, '.minecraft', 'assets'), 'Minecraft Launcher');
    push(path.join(home, '.local', 'share', 'PrismLauncher', 'assets'), 'Prism Launcher');
    push(path.join(home, '.local', 'share', 'multimc', 'assets'), 'MultiMC');
    push(path.join(home, '.local', 'share', 'ModrinthApp', 'assets'), 'Modrinth App');
  }
  return roots;
}

/**
 * Every place a launcher may keep the shared assets folder. Instances from
 * Prism/Modrinth/MultiMC sit a few levels below their assets directory, so we
 * walk up from each installed game directory as well.
 */
async function assetRoots(): Promise<AssetRoot[]> {
  if (cachedRoots && Date.now() - cachedRoots.at < 60_000) return cachedRoots.roots;
  const roots = defaultAssetRoots();
  try {
    for (const install of await discoverMinecraft()) {
      let dir = install.gameDir;
      for (let depth = 0; depth < 4; depth++) {
        const candidate = path.join(dir, 'assets');
        if (existsSync(candidate) && !roots.some((entry) => entry.root === candidate)) {
          roots.push({ root: candidate, label: install.launcher });
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
  } catch {
    /* discovery is best effort */
  }
  cachedRoots = { at: Date.now(), roots };
  return roots;
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function countBlockTextures(index: AssetIndex): number {
  if (!index.objects) return 0;
  let count = 0;
  for (const key of Object.keys(index.objects)) if (PNG_KEY.test(key)) count++;
  return count;
}

interface IndexCandidate {
  file: string;
  name: string;
  mtime: number;
}

async function indexCandidates(root: string): Promise<IndexCandidate[]> {
  const dir = path.join(root, 'indexes');
  let files: string[] = [];
  try {
    files = (await readdir(dir)).filter((file) => file.endsWith('.json'));
  } catch {
    return [];
  }
  const candidates: IndexCandidate[] = [];
  for (const file of files) {
    try {
      const info = await stat(path.join(dir, file));
      candidates.push({ file: path.join(dir, file), name: file.replace(/\.json$/, ''), mtime: info.mtimeMs });
    } catch {
      /* a half-written index is not fatal */
    }
  }
  return candidates.sort((a, b) => b.mtime - a.mtime);
}

async function readAssetIndex(root: string, version?: string): Promise<{ name: string; index: AssetIndex } | null> {
  const candidates = await indexCandidates(root);
  if (!candidates.length) return null;
  const normalised = version?.trim().toLowerCase();
  const ordered = normalised
    ? [...candidates].sort((a, b) => {
        const aMatch = a.name.toLowerCase() === normalised ? 0 : 1;
        const bMatch = b.name.toLowerCase() === normalised ? 0 : 1;
        return aMatch - bMatch || b.mtime - a.mtime;
      })
    : candidates;
  // Newest first; stop at the first index that actually contains block textures.
  for (const candidate of ordered.slice(0, 6)) {
    const index = await readJson<AssetIndex>(candidate.file);
    if (!index || countBlockTextures(index) < 8) continue;
    return { name: candidate.name, index };
  }
  return null;
}

async function readIndexObject(root: AssetRoot, hash: string | undefined, limit: number): Promise<Buffer | null> {
  if (!hash || !/^[a-f0-9]{40}$/i.test(hash)) return null;
  try {
    const data = await readFile(path.join(root.root, 'objects', hash.slice(0, 2), hash));
    return data.length > 0 && data.length <= limit ? data : null;
  } catch {
    return null;
  }
}

async function texturesFromIndex(root: AssetRoot, index: AssetIndex): Promise<BlockTexture[]> {
  const objects = index.objects ?? {};
  // `.png.mcmeta` files carry the animation frame order and timing.
  const meta = new Map<string, string>();
  for (const key of Object.keys(objects)) {
    const match = MCMETA_KEY.exec(key);
    if (!match) continue;
    const data = await readIndexObject(root, objects[key]?.hash, MAX_MCMETA_BYTES);
    if (data) meta.set(match[1], data.toString('utf8'));
  }
  const names = Object.keys(objects)
    .filter((key) => PNG_KEY.test(key))
    .sort();
  const out: BlockTexture[] = [];
  let total = 0;
  for (const key of names) {
    if (out.length >= MAX_TEXTURES || total >= MAX_BYTES) break;
    const match = PNG_KEY.exec(key);
    if (!match) continue;
    const data = await readIndexObject(root, objects[key]?.hash, 2 * 1024 * 1024);
    if (!data) continue;
    total += data.length;
    const mcmeta = meta.get(match[1]);
    out.push(mcmeta ? { name: match[1], data: data.toString('base64'), mcmeta } : { name: match[1], data: data.toString('base64') });
  }
  return out;
}

function readJarTextures(jarPath: string): Promise<BlockTexture[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(jarPath, { lazyEntries: true, autoClose: true }, (error, zip) => {
      if (error || !zip) {
        reject(error ?? new Error('Could not open the Minecraft client jar.'));
        return;
      }
      const pngs = new Map<string, string>();
      const meta = new Map<string, string>();
      let total = 0;
      let finished = false;
      const finish = (failure?: Error) => {
        if (finished) return;
        finished = true;
        if (failure) {
          reject(failure);
          return;
        }
        // Read the real `assets/minecraft/textures/block` files from the jar.
        const out: BlockTexture[] = [];
        for (const name of Array.from(pngs.keys()).sort()) {
          const mcmeta = meta.get(name);
          out.push(mcmeta ? { name, data: pngs.get(name)!, mcmeta } : { name, data: pngs.get(name)! });
        }
        resolve(out);
      };
      zip.on('entry', (entry: yauzl.Entry) => {
        const png = JAR_PNG_KEY.exec(entry.fileName);
        const mcmeta = png ? null : JAR_MCMETA_KEY.exec(entry.fileName);
        const limit = png ? 2 * 1024 * 1024 : MAX_MCMETA_BYTES;
        if ((!png && !mcmeta) || pngs.size >= MAX_TEXTURES || total >= MAX_BYTES || entry.uncompressedSize > limit) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            zip.readEntry();
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('error', () => zip.readEntry());
          stream.on('end', () => {
            const data = Buffer.concat(chunks);
            if (png) {
              total += data.length;
              pngs.set(png[1], data.toString('base64'));
            } else if (mcmeta) {
              meta.set(mcmeta[1], data.toString('utf8'));
            }
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => finish());
      zip.on('error', (zipError) => finish(zipError));
      zip.readEntry();
    });
  });
}

async function versionJars(): Promise<{ jar: string; version: string; mtime: number }[]> {
  const jars: { jar: string; version: string; mtime: number }[] = [];
  try {
    for (const install of await discoverMinecraft()) {
      const versionsDir = path.join(install.gameDir, 'versions');
      let entries: string[] = [];
      try {
        entries = await readdir(versionsDir);
      } catch {
        continue;
      }
      for (const version of entries) {
        const jar = path.join(versionsDir, version, `${version}.jar`);
        if (!existsSync(jar)) continue;
        try {
          const info = await stat(jar);
          jars.push({ jar, version, mtime: info.mtimeMs });
        } catch {
          /* ignore an unreadable jar */
        }
      }
    }
  } catch {
    /* discovery is best effort */
  }
  return jars.sort((a, b) => b.mtime - a.mtime);
}

async function findJarTextures(version?: string): Promise<BlockTexturePayload | null> {
  const jars = await versionJars();
  if (!jars.length) return null;
  const wanted = version?.trim().toLowerCase();
  const entry = (name: string) => name.toLowerCase();
  const matching = wanted
    ? jars.filter((candidate) => {
        const name = entry(candidate.version);
        return name === wanted || name.endsWith(`-${wanted}`) || name.includes(`-${wanted}-`);
      })
    : [];
  const ordered = matching.length ? matching : jars;
  for (const candidate of ordered.slice(0, 3)) {
    try {
      const textures = await readJarTextures(candidate.jar);
      if (textures.length >= 8) return { source: `Minecraft ${candidate.version} (client jar)`, textures };
    } catch {
      /* try the next installed version */
    }
  }
  return null;
}

/**
 * Load vanilla block textures from the user's own Minecraft installation.
 * WorldLens never ships Mojang's assets: they are read from the local game
 * files (the client jar first, then the launcher asset index).
 */
export async function loadBlockTextures(version?: string): Promise<BlockTexturePayload> {
  const key = version?.trim() ?? '';
  const cached = payloadCache.get(key);
  if (cached) return cached;

  const fromJar = await findJarTextures(version);
  if (fromJar) {
    payloadCache.set(key, fromJar);
    return fromJar;
  }

  let best: { root: AssetRoot; name: string; index: AssetIndex; size: number } | null = null;
  for (const root of await assetRoots()) {
    const found = await readAssetIndex(root.root, version);
    if (!found) continue;
    const size = countBlockTextures(found.index);
    if (!best || size > best.size) best = { root, name: found.name, index: found.index, size };
  }

  if (best) {
    const textures = await texturesFromIndex(best.root, best.index);
    if (textures.length >= 8) {
      const payload: BlockTexturePayload = {
        source: `Minecraft ${best.name} (${best.root.label})`,
        textures,
      };
      payloadCache.set(key, payload);
      return payload;
    }
  }

  const empty: BlockTexturePayload = { source: null, textures: [] };
  payloadCache.set(key, empty);
  return empty;
}
