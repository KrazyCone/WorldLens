import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import yauzl from 'yauzl';
import type {
  Dimension,
  ImportedChunkSummary,
  ImportedChunkVolume,
  RegionSummary,
  WorldOpenResult,
  WorldRecord,
} from '../shared/types';
import {
  DIMENSION_RANGE,
  isUsableChunk,
  RegionFile,
  summariseChunk,
  volumeOfChunk,
  type ChunkSummary,
  type ChunkVolume,
  type DecodedChunk,
} from './anvil';
import { asCompound, asLong, asNumber, asString, looksLikeBedrock, parseNbt, type NbtCompound } from './nbt';

const DIMENSION_DIRS: Record<Dimension, string> = {
  overworld: 'region',
  nether: path.join('DIM-1', 'region'),
  end: path.join('DIM1', 'region'),
};

const STRUCTURE_PREFIXES: [RegExp, string][] = [
  [/^minecraft:village/, 'village'],
  [/^minecraft:(desert_pyramid|desert_well)/, 'desert_pyramid'],
  [/^minecraft:jungle_pyramid|jungle_temple/, 'jungle_temple'],
  [/^minecraft:swamp_hut/, 'swamp_hut'],
  [/^minecraft:igloo/, 'igloo'],
  [/^minecraft:monument/, 'monument'],
  [/^minecraft:mansion/, 'mansion'],
  [/^minecraft:pillager_outpost/, 'outpost'],
  [/^minecraft:(ruined_portal|ruined_portal_nether)/, 'ruined_portal'],
  [/^minecraft:ancient_city/, 'ancient_city'],
  [/^minecraft:buried_treasure/, 'treasure'],
  [/^minecraft:mineshaft/, 'mineshaft'],
  [/^minecraft:geode/, 'geode'],
  [/^minecraft:fortress/, 'fortress'],
  [/^minecraft:bastion_remnant/, 'bastion'],
  [/^minecraft:nether_fossil/, 'nether_fossil'],
  [/^minecraft:end_city/, 'end_city'],
  [/^minecraft:(trail_ruins)/, 'trail_ruins'],
  [/^minecraft:(trial_chambers)/, 'trial_chambers'],
  [/^minecraft:stronghold/, 'stronghold'],
  [/^minecraft:(shipwreck|ocean_ruin)/, 'shipwreck'],
];

function structureKey(registryName: string): string | null {
  for (const [pattern, key] of STRUCTURE_PREFIXES) {
    if (pattern.test(registryName)) return key;
  }
  return null;
}

export interface LevelInfo {
  name: string;
  version: string;
  dataVersion: number;
  seed: bigint;
  spawn: { x: number; y: number; z: number };
  lastPlayed: number;
  edition: 'java';
}

async function readLevelFile(levelPath: string): Promise<LevelInfo> {
  const raw = await readFile(levelPath);
  if (looksLikeBedrock(raw)) {
    throw new Error(
      'This looks like a Bedrock Edition world. Bedrock world import and generation are not implemented yet; WorldLens currently supports Java Edition saves.',
    );
  }
  let decompressed: Buffer;
  try {
    decompressed = gunzipSync(raw);
  } catch {
    throw new Error('level.dat is not valid gzip data. The save may be corrupted.');
  }
  const root = parseNbt(decompressed);
  const data = asCompound(root.value.Data) ?? root.value;
  const versionCompound = asCompound(data.Version);
  const versionName = asString(versionCompound?.Name, '');
  const dataVersion = asNumber(data.DataVersion, 0);
  return {
    name: asString(data.LevelName, ''),
    version: versionName,
    dataVersion,
    seed: asLong(data.Seed),
    spawn: {
      x: asNumber(data.SpawnX, 0),
      y: asNumber(data.SpawnY, 64),
      z: asNumber(data.SpawnZ, 0),
    },
    lastPlayed: asNumber(data.LastPlayed, 0),
    edition: 'java',
  };
}

interface DimensionFiles {
  dir: string;
  regions: Map<string, RegionFile>;
  regionList: { rx: number; rz: number; chunks: number }[];
}

export class WorldSession {
  readonly id: string;
  readonly root: string;
  readonly level: LevelInfo;
  readonly dimensions = new Map<Dimension, DimensionFiles>();
  readonly warnings: string[] = [];
  readonly mods: string[] = [];
  readonly structures: { key: string; x: number; z: number; dimension: Dimension }[] = [];
  private regionCache = new Map<string, RegionFile>();
  private temporary = false;

  private constructor(root: string, level: LevelInfo) {
    this.root = root;
    this.level = level;
    this.id = createHash('sha1').update(root).digest('hex').slice(0, 12);
  }

  static async openFolder(folder: string): Promise<WorldSession> {
    const worldRoot = await findWorldRoot(folder);
    if (!worldRoot) {
      throw new Error('No level.dat found. Pick the folder that contains a world (the one with level.dat and a region folder).');
    }
    const level = await readLevelFile(path.join(worldRoot, 'level.dat'));
    const session = new WorldSession(worldRoot, level);
    await session.index();
    return session;
  }

  static async openArchive(zipPath: string): Promise<WorldSession> {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'worldlens-import-'));
    await extractZip(zipPath, temp);
    const worldRoot = await findWorldRoot(temp, true);
    if (!worldRoot) {
      await rm(temp, { recursive: true, force: true });
      throw new Error(
        'No Minecraft world was found in that archive. World backups and modpack exports need a folder with level.dat and region files.',
      );
    }
    const level = await readLevelFile(path.join(worldRoot, 'level.dat'));
    const session = new WorldSession(worldRoot, level);
    session.temporary = true;
    if (existsSync(path.join(temp, 'manifest.json')) || existsSync(path.join(temp, 'modrinth.index.json'))) {
      session.warnings.push(
        'Modpack archive detected. World saves and mod names were imported, but modifying the pack or launching it is up to your normal launcher.',
      );
    }
    await session.index();
    return session;
  }

  private async index() {
    for (const dimension of Object.keys(DIMENSION_DIRS) as Dimension[]) {
      const dir = path.join(this.root, DIMENSION_DIRS[dimension]);
      if (!existsSync(dir)) continue;
      const entries = await readdir(dir, { withFileTypes: true });
      const files: DimensionFiles = { dir, regions: new Map(), regionList: [] };
      for (const entry of entries) {
        const match = entry.isFile() ? entry.name.match(/^r\.(-?\d+)\.(-?\d+)\.mca$/) : null;
        if (!match) continue;
        const rx = Number(match[1]);
        const rz = Number(match[2]);
        const full = path.join(dir, entry.name);
        const region = new RegionFile(full);
        files.regions.set(`${rx},${rz}`, region);
        let chunks = 0;
        try {
          const header = await readFile(full);
          for (let index = 0; index < 1024; index++) {
            if (header.readUIntBE(index * 4, 3) !== 0) chunks++;
          }
          if (header.length < 8192) this.warnings.push(`${entry.name} is smaller than a valid region header.`);
        } catch {
          this.warnings.push(`Could not read ${entry.name}.`);
        }
        files.regionList.push({ rx, rz, chunks });
      }
      if (files.regionList.length) this.dimensions.set(dimension, files);
    }

    if (!this.dimensions.size) {
      this.warnings.push('No region files were found. The world may be empty or the save may be incomplete.');
    }

    const modsDir = path.join(this.root, 'mods');
    const parentMods = path.join(path.dirname(this.root), 'mods');
    for (const dir of [modsDir, parentMods]) {
      if (!existsSync(dir)) continue;
      try {
        const files = await readdir(dir);
        this.mods.push(...files.filter((file) => file.endsWith('.jar')).map((file) => file.replace(/\.jar$/, '')).slice(0, 200));
      } catch {
        /* optional */
      }
      if (this.mods.length) break;
    }

    await this.scanStructures();
  }

  private async scanStructures() {
    const overworld = this.dimensions.get('overworld');
    if (!overworld) return;
    let scanned = 0;
    let truncated = false;
    for (const key of overworld.regions.keys()) {
      if (scanned > 20000) {
        truncated = true;
        break;
      }
      const [rx, rz] = key.split(',').map(Number);
      for (let dx = 0; dx < 32; dx++) {
        for (let dz = 0; dz < 32; dz++) {
          if (scanned > 20000) {
            truncated = true;
            break;
          }
          const cx = rx * 32 + dx;
          const cz = rz * 32 + dz;
          const chunk = await this.readChunk(cx, cz, 'overworld');
          scanned++;
          if (!chunk) continue;
          for (const start of chunk.structures) {
            const mapped = structureKey(start.key);
            if (!mapped) continue;
            if (this.structures.some((s) => s.key === mapped && Math.abs(s.x - start.x) < 48 && Math.abs(s.z - start.z) < 48)) continue;
            this.structures.push({ key: mapped, x: start.x, z: start.z, dimension: 'overworld' });
          }
        }
      }
    }
    if (truncated) {
      this.warnings.push(
        'Structure scanning stopped after 20,000 chunks to keep import quick. Structures outside that area are not listed.',
      );
    }
  }

  private regionFor(cx: number, cz: number, dimension: Dimension): RegionFile | null {
    const dims = this.dimensions.get(dimension);
    if (!dims) return null;
    const rx = Math.floor(cx / 32);
    const rz = Math.floor(cz / 32);
    const key = `${dimension}:${rx},${rz}`;
    const cached = this.regionCache.get(key);
    if (cached) {
      this.regionCache.delete(key);
      this.regionCache.set(key, cached);
      return cached;
    }
    const region = dims.regions.get(`${rx},${rz}`);
    if (!region) return null;
    this.regionCache.set(key, region);
    if (this.regionCache.size > 8) {
      const oldest = this.regionCache.keys().next().value as string | undefined;
      if (oldest) this.regionCache.delete(oldest);
    }
    return region;
  }

  private chunkCache = new Map<string, DecodedChunk | null>();

  private async readChunk(cx: number, cz: number, dimension: Dimension): Promise<DecodedChunk | null> {
    const key = `${dimension}:${cx},${cz}`;
    if (this.chunkCache.has(key)) {
      const cached = this.chunkCache.get(key)!;
      this.chunkCache.delete(key);
      this.chunkCache.set(key, cached);
      return cached;
    }
    const region = this.regionFor(cx, cz, dimension);
    if (!region) return null;
    let decoded: DecodedChunk | null = null;
    try {
      decoded = await region.chunkData(cx, cz);
    } catch {
      decoded = null;
    }
    if (decoded && !isUsableChunk(decoded)) decoded = null;
    this.chunkCache.set(key, decoded);
    if (this.chunkCache.size > 512) {
      const oldest = this.chunkCache.keys().next().value as string | undefined;
      if (oldest) this.chunkCache.delete(oldest);
    }
    return decoded;
  }

  async summary(cx: number, cz: number, dimension: Dimension): Promise<ImportedChunkSummary | null> {
    const chunk = await this.readChunk(cx, cz, dimension);
    if (!chunk) return null;
    const summary: ChunkSummary = summariseChunk(chunk, cx, cz, dimension);
    return { ...summary, dimension };
  }

  async volume(cx: number, cz: number, dimension: Dimension): Promise<ImportedChunkVolume | null> {
    const chunk = await this.readChunk(cx, cz, dimension);
    if (!chunk) return null;
    const volume: ChunkVolume = volumeOfChunk(chunk, cx, cz, dimension);
    return { ...volume, dimension };
  }

  result(): WorldOpenResult {
    const regionList: RegionSummary[] = [];
    for (const [dimension, dims] of this.dimensions) {
      for (const region of dims.regionList) {
        regionList.push({ rx: region.rx, rz: region.rz, chunkCount: region.chunks, dimensions: dimension });
      }
    }
    const chunkCount = regionList.reduce((sum, region) => sum + region.chunkCount, 0);
    const record: WorldRecord = {
      id: `world-${this.id}`,
      name: this.level.name || path.basename(this.root) || 'Imported world',
      edition: 'java',
      version: this.level.version || 'unknown',
      seed: this.level.seed.toString(),
      source: 'import',
      path: this.root,
      dimension: 'overworld',
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
      sizeBytes: undefined,
    };
    return {
      record,
      dimensions: [...this.dimensions.keys()],
      spawn: { x: this.level.spawn.x, z: this.level.spawn.z },
      chunkCount,
      regions: regionList,
      warnings: [...this.warnings],
      mods: [...this.mods],
      structures: [...this.structures],
    };
  }

  async close() {
    this.regionCache.clear();
    this.chunkCache.clear();
    if (this.temporary) {
      await rm(this.root, { recursive: true, force: true }).catch(() => {});
      this.temporary = false;
    }
  }

  range(dimension: Dimension) {
    return DIMENSION_RANGE[dimension] ?? DIMENSION_RANGE.overworld;
  }
}

async function findWorldRoot(folder: string, deep = false): Promise<string | null> {
  const direct = path.join(folder, 'level.dat');
  if (existsSync(direct)) return folder;
  const candidates: string[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: folder, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift()!;
    if (depth > (deep ? 3 : 1)) continue;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = path.join(dir, entry.name);
      if (existsSync(path.join(child, 'level.dat'))) candidates.push(child);
      else if (deep || entry.name === 'saves') queue.push({ dir: child, depth: depth + 1 });
    }
  }
  if (!candidates.length) return null;
  const preferred = candidates.find((candidate) => candidate.includes(`${path.sep}saves${path.sep}`)) ?? candidates[0];
  return preferred;
}

function extractZip(zipPath: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (error, zip) => {
      if (error || !zip) {
        reject(new Error(`Could not open the archive: ${error?.message ?? 'unknown error'}`));
        return;
      }
      let entries = 0;
      let total = 0;
      const fail = (message: string) => {
        zip.close();
        reject(new Error(message));
      };
      zip.on('entry', (entry: yauzl.Entry) => {
        entries++;
        total += entry.uncompressedSize;
        if (entries > 50000) return fail('The archive contains too many files to import safely.');
        if (total > 2 * 1024 * 1024 * 1024) return fail('The archive is larger than the 2 GB import limit.');
        const name = entry.fileName.replace(/\\/g, '/');
        if (name.startsWith('/') || name.split('/').includes('..')) return fail('The archive contains unsafe paths.');
        if (/\/$/.test(name)) {
          void mkdir(path.join(target, name), { recursive: true })
            .then(() => zip.readEntry())
            .catch((err) => fail(err instanceof Error ? err.message : 'Could not create archive folders.'));
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return fail('Could not read a file from the archive.');
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => {
            void mkdir(path.dirname(path.join(target, name)), { recursive: true })
              .then(() => writeFile(path.join(target, name), Buffer.concat(chunks)))
              .then(() => zip.readEntry())
              .catch((err) => fail(err instanceof Error ? err.message : 'Could not write an archive file.'));
          });
          stream.on('error', () => fail('Could not extract the archive.'));
        });
      });
      zip.on('end', () => resolve());
      zip.on('error', () => reject(new Error('The archive could not be read.')));
      zip.readEntry();
    });
  });
}

export async function fileSize(target: string): Promise<number> {
  try {
    const info = await stat(target);
    return info.size;
  } catch {
    return 0;
  }
}

export type { NbtCompound };
