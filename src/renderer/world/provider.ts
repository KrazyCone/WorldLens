import type { OreQueryMessage, StructureQuery } from '../../shared/engine';
import type {
  Dimension,
  ImportedChunkSummary,
  ImportedChunkVolume,
  OreHit,
  StructureMarker,
  WorldOpenResult,
} from '../../shared/types';
import { STRUCTURES } from '../../shared/structures';
import { applyStructureDepth } from '../../shared/features';
import { engine, type ChunkTerrain, type InitResult } from '../engine/client';
import { api } from '../platform';
import { isOreBlock, normalizeBlockName, oreHighlightColor, blockColor } from './blocks';

export interface WorldProvider {
  kind: 'seed' | 'import';
  version: string;
  seed: string;
  biomeNames: string[];
  biomeColors: Uint8Array;
  spawn: { x: number; z: number } | null;
  hasTerrain: boolean;
  heights: (x: number, z: number, width: number, height: number) => Promise<Float32Array>;
  biomes: (x: number, z: number, width: number, height: number) => Promise<Int32Array>;
  terrain: (dimension: Dimension, chunks: { cx: number; cz: number }[], onProgress?: (n: number) => void) => Promise<ChunkTerrain[]>;
  structures: (query: StructureQuery, onProgress?: (n: number) => void) => Promise<StructureMarker[]>;
  ores: (query: OreQueryMessage, onProgress?: (n: number) => void) => Promise<OreHit[]>;
  biomeAt: (dimension: Dimension, x: number, y: number, z: number) => Promise<{ id: number; name: string } | null>;
  slime: (chunks: { cx: number; cz: number }[]) => Promise<Map<string, boolean>>;
  chunkSummary?: (cx: number, cz: number) => Promise<ImportedChunkSummary | null>;
  chunkVolume?: (cx: number, cz: number) => Promise<ImportedChunkVolume | null>;
  bounds?: () => { minChunkX: number; maxChunkX: number; minChunkZ: number; maxChunkZ: number } | null;
  blockColor: (name: string) => [number, number, number];
}

class SeedProvider implements WorldProvider {
  kind = 'seed' as const;
  version: string;
  seed: string;
  biomeNames: string[];
  biomeColors: Uint8Array;
  spawn: { x: number; z: number } | null;
  hasTerrain: boolean;

  constructor(version: string, init: InitResult, colors: Uint8Array, hasTerrain: boolean) {
    this.version = version;
    this.seed = init.seed;
    this.biomeNames = init.biomeNames;
    this.spawn = init.spawn;
    this.biomeColors = colors;
    this.hasTerrain = hasTerrain;
  }

  heights = (x: number, z: number, width: number, height: number) => engine().heights(x, z, width, height);
  biomes = (x: number, z: number, width: number, height: number) =>
    engine().biomes({ dimension: 'overworld', x, z, width, height, scale: 4 });
  terrain = (dimension: Dimension, chunks: { cx: number; cz: number }[], onProgress?: (n: number) => void) =>
    engine().terrain(dimension, chunks, onProgress);
  structures = async (query: StructureQuery, onProgress?: (n: number) => void) => {
    const list = await engine().structures(query, onProgress);
    // The generator reports surface height for geodes/mineshafts. Use the
    // shared deterministic depth instead, so the list, map, 3D marker, depth
    // stake and generated chunks all agree.
    return applyStructureDepth(list, this.seed);
  };
  ores = (query: OreQueryMessage, onProgress?: (n: number) => void) => engine().ores(query, onProgress);
  biomeAt = (dimension: Dimension, x: number, y: number, z: number) => engine().biomeAt(dimension, x, y, z);
  async slime(chunks: { cx: number; cz: number }[]) {
    const list = await engine().slimeChunks(chunks);
    return new Map(list.map((entry) => [`${entry.cx},${entry.cz}`, entry.slime]));
  }
  blockColor = (name: string) => blockColor(name);
}

class ImportProvider implements WorldProvider {
  kind = 'import' as const;
  version: string;
  seed: string;
  biomeNames: string[];
  biomeColors: Uint8Array;
  spawn: { x: number; z: number } | null;
  hasTerrain = true;
  private summaries = new Map<string, ImportedChunkSummary | null>();
  private volumes = new Map<string, ImportedChunkVolume | null>();
  private imported: WorldOpenResult;
  private dimension: Dimension;

  constructor(imported: WorldOpenResult, names: string[], colors: Uint8Array, dimension: Dimension = imported.record.dimension) {
    this.imported = imported;
    this.version = imported.record.version;
    this.seed = imported.record.seed;
    this.biomeNames = names;
    this.biomeColors = colors;
    this.spawn = imported.spawn ?? null;
    this.dimension = dimension;
  }

  private key(cx: number, cz: number) {
    return `${cx},${cz}`;
  }

  chunkSummary = async (cx: number, cz: number) => {
    const key = this.key(cx, cz);
    if (this.summaries.has(key)) return this.summaries.get(key) ?? null;
    if (this.summaries.size > 1600) this.summaries.clear();
    const summary = await api.chunkSummary(cx, cz, this.dimension);
    this.summaries.set(key, summary);
    return summary;
  };

  chunkVolume = async (cx: number, cz: number) => {
    const key = this.key(cx, cz);
    if (this.volumes.has(key)) return this.volumes.get(key) ?? null;
    if (this.volumes.size > 96) this.volumes.clear();
    const volume = await api.chunkVolume(cx, cz, this.dimension);
    this.volumes.set(key, volume);
    return volume;
  };

  heights = async (x: number, z: number, width: number, height: number) => {
    const out = new Float32Array(width * height);
    const cache = new Map<string, ImportedChunkSummary | null>();
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const blockX = (x + i) << 2;
        const blockZ = (z + j) << 2;
        const cx = blockX >> 4;
        const cz = blockZ >> 4;
        const key = this.key(cx, cz);
        let summary = cache.get(key);
        if (summary === undefined) {
          summary = await this.chunkSummary(cx, cz);
          cache.set(key, summary);
        }
        if (!summary) {
          out[j * width + i] = 0;
          continue;
        }
        out[j * width + i] = summary.surface[(blockX & 15) * 16 + (blockZ & 15)];
      }
    }
    return out;
  };

  biomes = async (x: number, z: number, width: number, height: number) => {
    const out = new Int32Array(width * height);
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const blockX = (x + i) << 2;
        const blockZ = (z + j) << 2;
        const summary = await this.chunkSummary(blockX >> 4, blockZ >> 4);
        out[j * width + i] = summary ? summary.biomes[(blockX & 15) * 16 + (blockZ & 15)] : -1;
      }
    }
    return out;
  };

  terrain = async (dimension: Dimension, chunks: { cx: number; cz: number }[]) => {
    const result: ChunkTerrain[] = [];
    for (const chunk of chunks) {
      const volume = await this.chunkVolume(chunk.cx, chunk.cz);
      if (!volume) continue;
      const palette: string[] = volume.palette;
      const solid = new Uint8Array(256 * volume.height);
      const surface = new Int32Array(256);
      const biomes = new Int32Array(256);
      const summary = await this.chunkSummary(chunk.cx, chunk.cz);
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) {
          const column = x * 16 + z;
          for (let y = 0; y < volume.height; y++) {
            const block = palette[volume.indices[column * volume.height + y]] ?? 'air';
            if (block !== 'air' && block !== 'cave_air' && block !== 'void_air') solid[column * volume.height + y] = 1;
          }
          surface[column] = summary ? summary.surface[column] : volume.minY;
          biomes[column] = summary ? summary.biomes[column] : -1;
        }
      }
      result.push({
        cx: chunk.cx,
        cz: chunk.cz,
        dimension,
        minY: volume.minY,
        height: volume.height,
        solid,
        surface,
        biomes,
        palette: volume.palette,
        indices: volume.indices,
      });
    }
    return result;
  };

  structures = async (query: StructureQuery) => {
    const list = this.imported.structures ?? [];
    const byKey = new Map(STRUCTURES.map((s) => [s.key, s]));
    return list
      .filter((entry) => {
        const def = byKey.get(entry.key);
        if (!def) return false;
        if (def.dimension !== query.dimension) return false;
        if (query.types.length && !query.types.includes(def.type)) return false;
        return Math.hypot(entry.x - query.centerX, entry.z - query.centerZ) <= query.radiusBlocks;
      })
      .map<StructureMarker>((entry) => {
        const def = byKey.get(entry.key)!;
        return {
          id: `${entry.key}:${entry.x}:${entry.z}`,
          type: def.type,
          key: entry.key,
          label: def.label,
          x: entry.x,
          z: entry.z,
          y: def.yHint,
          dimension: def.dimension,
          source: 'world',
        };
      });
  };

  ores = async (query: OreQueryMessage, onProgress?: (n: number) => void) => {
    const hits: OreHit[] = [];
    const centreChunkX = Math.floor(query.centerX / 16);
    const centreChunkZ = Math.floor(query.centerZ / 16);
    const radius = Math.min(query.radiusChunks, 12);
    const total = (radius * 2 + 1) ** 2;
    let processed = 0;
    const wanted = new Set(query.ores);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centreChunkX + dx;
        const cz = centreChunkZ + dz;
        const volume = await this.chunkVolume(cx, cz);
        if (volume) {
          const wantedPalette: { index: number; name: string }[] = [];
          volume.palette.forEach((name, index) => {
            if (wanted.size && !wanted.has(normalizeBlockName(name)) && !wanted.has(name)) return;
            if (isOreBlock(name)) wantedPalette.push({ index, name });
          });
          if (wantedPalette.length) {
            for (let column = 0; column < 256; column++) {
              const x = cx * 16 + (column >> 4);
              const z = cz * 16 + (column & 15);
              for (let y = 0; y < volume.height; y++) {
                const block = volume.indices[column * volume.height + y];
                const entry = wantedPalette.find((candidate) => candidate.index === block);
                if (!entry) continue;
                const worldY = volume.minY + y;
                if (worldY < query.minY || worldY > query.maxY) continue;
                const distance = Math.hypot(x - query.centerX, z - query.centerZ);
                if (distance < query.minDistance || distance > query.maxDistance) continue;
                hits.push({
                  ore: normalizeBlockName(entry.name),
                  label: normalizeBlockName(entry.name).replace(/_/g, ' '),
                  x,
                  y: worldY,
                  z,
                  verified: true,
                  distance,
                });
              }
            }
          }
        }
        processed++;
        onProgress?.(processed / total);
      }
    }
    return hits;
  };

  biomeAt = async (_dimension: Dimension, x: number, _y: number, z: number) => {
    const summary = await this.chunkSummary(x >> 4, z >> 4);
    if (!summary) return null;
    const id = summary.biomes[(x & 15) * 16 + (z & 15)];
    return { id, name: this.biomeNames[id] ?? `Biome ${id}` };
  };

  slime = async (chunks: { cx: number; cz: number }[]) => {
    const map = new Map<string, boolean>();
    if (!this.seed || !/^-?\d+$/.test(this.seed)) {
      chunks.forEach((chunk) => map.set(`${chunk.cx},${chunk.cz}`, false));
      return map;
    }
    const parsed = BigInt(this.seed);
    const seed = BigInt.asUintN(64, parsed);
    for (const chunk of chunks) {
      map.set(`${chunk.cx},${chunk.cz}`, isSlime(seed, chunk.cx, chunk.cz));
    }
    return map;
  };

  bounds = () => {
    const regions = this.imported.regions;
    if (!regions.length) return null;
    return {
      minChunkX: Math.min(...regions.map((r) => r.rx * 32)),
      maxChunkX: Math.max(...regions.map((r) => r.rx * 32 + 31)),
      minChunkZ: Math.min(...regions.map((r) => r.rz * 32)),
      maxChunkZ: Math.max(...regions.map((r) => r.rz * 32 + 31)),
    };
  };

  blockColor = (name: string) => (isOreBlock(name) ? oreHighlightColor(name) : blockColor(name));
}

/** Minecraft's slime chunk formula (Java Edition, seed-based). */
export function isSlime(seed: bigint, cx: number, cz: number): boolean {
  const x = BigInt(cx);
  const z = BigInt(cz);
  let value = BigInt.asUintN(64, seed + x * x * 0x4c1906n + x * 0x5ac0dbn + z * z * 0x4307a7n + z * 0x5f24fbn + 0x3ad8025fn);
  value ^= value >> 33n;
  value = BigInt.asUintN(64, value * 0xff51afd7ed558ccdn);
  value ^= value >> 33n;
  value = BigInt.asUintN(64, value * 0xc4ceb9fe1a85ec53n);
  value ^= value >> 33n;
  return (value & 0xan) === 0n;
}

let active: WorldProvider | null = null;

export function provider(): WorldProvider {
  if (!active) throw new Error('No world is loaded.');
  return active;
}

export function activeProvider(): WorldProvider | null {
  return active;
}

export async function activateSeedWorld(version: string, seed: string, hasTerrain: boolean): Promise<WorldProvider> {
  const client = engine();
  const init = await client.init({ seed, version });
  const colors = await client.biomeColors();
  active = new SeedProvider(version, init, colors, hasTerrain);
  return active;
}

export async function activateImportedWorld(imported: WorldOpenResult, dimension?: Dimension): Promise<WorldProvider> {
  let names: string[] = [];
  let colors: Uint8Array;
  try {
    const result = await engine().names(imported.record.version);
    names = result.biomeNames;
    colors = await engine().biomeColors();
  } catch {
    colors = new Uint8Array(256 * 3);
  }
  active = new ImportProvider(imported, names, colors, dimension);
  return active;
}

export function disposeProvider() {
  active = null;
}
