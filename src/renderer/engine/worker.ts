/// <reference lib="webworker" />
import wasmUrl from '../../../engine/wl_engine.wasm?url';
import type { EngineRequest, EngineResponse } from '../../shared/engine';
import { STRUCTURES } from '../../shared/structures';
import { loadEngine, type EngineWasm } from './wasm';
import { sampleChunkBiomes } from './terrainBiomes';
import { MAP_MINY, MAP_NETHER_CUT, mapTileHeight } from '../features/map/mapPalette';

const scope = self as unknown as DedicatedWorkerGlobalScope;

let engine: EngineWasm | null = null;
let handle = 0;
let mc = 0;
let worldSeed = 0n;
let seedReady = false;
let biomeNames: string[] = [];
let oreNames: string[] = [];
const cancelled = new Set<number>();
const DIM_ARG = { nether: -1, overworld: 0, end: 1 } as const;
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function post(message: EngineResponse, transfer?: Transferable[]) {
  scope.postMessage(message, transfer ?? []);
}

async function ensureEngine() {
  if (!engine) {
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error(`Could not load the world generation engine (${response.status}).`);
    engine = await loadEngine(await response.arrayBuffer());
  }
  return engine;
}

function mcFor(version: string) {
  const e = engine!;
  const ptr = e.writeString(version);
  const id = e.exports.wl_version_from_name(ptr);
  e.free(ptr);
  if (id <= 0) throw new Error(`Minecraft version "${version}" is not supported by the generator.`);
  return id;
}

function loadNames() {
  if (!engine) return;
  biomeNames = [];
  for (let i = 0; i < 256; i++) {
    const ptr = engine.exports.wl_biome_name(mc, i);
    biomeNames[i] = ptr ? engine.readString(ptr) : '';
  }
  oreNames = [];
  const count = engine.exports.wl_ore_count();
  for (let i = 0; i < count; i++) {
    const ptr = engine.exports.wl_ore_name(i);
    oreNames.push(ptr ? engine.readString(ptr) : '');
  }
}

function prettyOre(name: string) {
  return name
    .replace(/^ore_/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function heightAt(x: number, z: number): number | null {
  if (!engine || !seedReady) return null;
  const out = engine.alloc(4);
  try {
    const ok = engine.exports.wl_gen_heights(handle, x >> 2, z >> 2, 1, 1, out);
    if (!ok) return null;
    return new Float32Array(engine.exports.memory.buffer, out, 1)[0];
  } finally {
    engine.free(out);
  }
}

async function handleRequest(request: EngineRequest) {
  const e = await ensureEngine();

  switch (request.kind) {
    case 'versions': {
      const count = e.exports.wl_version_count();
      const versions: { name: string; id: number; hasTerrain: boolean }[] = [];
      for (let i = 1; i <= count; i++) {
        const id = e.exports.wl_version_id_at(i);
        const ptr = e.exports.wl_version_name(id);
        versions.push({
          name: ptr ? e.readString(ptr) : String(id),
          id,
          hasTerrain: e.exports.wl_version_has_terrain(id) === 1,
        });
      }
      return versions;
    }
    case 'names': {
      let id = 0;
      try {
        id = mcFor(request.version);
      } catch {
        id = e.exports.wl_newest_version();
      }
      mc = id;
      loadNames();
      return { mc, biomeNames, oreNames };
    }
    case 'init': {
      mc = mcFor(request.init.version);
      const parsed = BigInt(request.init.seed.trim());
      worldSeed = BigInt.asUintN(64, parsed);
      if (handle) e.exports.wl_gen_free(handle);
      handle = e.exports.wl_gen_new(mc);
      if (!handle) throw new Error('Could not create a world generator for this version.');
      seedReady = e.exports.wl_gen_set_seed(handle, worldSeed) === 1;
      if (!seedReady) throw new Error('Could not apply this seed to the generator.');
      loadNames();
      const spawnOut = e.alloc(8);
      let spawn: { x: number; z: number } | null = null;
      try {
        if (e.exports.wl_spawn(handle, spawnOut)) {
          const view = new Int32Array(e.exports.memory.buffer, spawnOut, 2);
          spawn = { x: view[0], z: view[1] };
        }
      } finally {
        e.free(spawnOut);
      }
      return { version: request.init.version, seed: request.init.seed, biomeNames, oreNames, spawn };
    }
    case 'biomes': {
      if (!seedReady) throw new Error('No world is loaded.');
      const { x, z, width, height, scale } = request;
      const count = width * height;
      const dim = DIM_ARG[request.dimension];
      const biomes = new Int32Array(count);
      // x, z and y are block coordinates; scale is blocks per sample (4 =
      // one biome cell). Each sample is taken at the raw biome (1:4) cell:
      // wl_gen_biomes advances by `scale` biome cells per index, so a 1 x 1
      // call is used per sample instead of the batch stride.
      if (scale < 4) {
        for (let j = 0; j < height; j++) {
          for (let i = 0; i < width; i++) {
            biomes[j * width + i] = e.exports.wl_gen_biome_at(handle, dim, x + i * scale, request.y, z + j * scale);
          }
        }
        return biomes;
      }
      const yq = Math.floor(request.y / 4);
      const point = e.alloc(4);
      try {
        for (let j = 0; j < height; j++) {
          for (let i = 0; i < width; i++) {
            const qx = Math.floor((x + i * scale) / 4);
            const qz = Math.floor((z + j * scale) / 4);
            const ok = e.exports.wl_gen_biomes(handle, dim, 4, qx, yq, qz, 1, 1, point);
            biomes[j * width + i] = ok ? new Int32Array(e.exports.memory.buffer, point, 1)[0] : -1;
          }
        }
      } finally {
        e.free(point);
      }
      return biomes;
    }
    case 'heights': {
      if (!seedReady) throw new Error('No world is loaded.');
      const { x, z, width, height } = request;
      const count = width * height;
      const stride = request.stride && request.stride > 1 ? request.stride : 1;
      const out = e.alloc(count * 4);
      try {
        if (stride === 1) {
          const ok = e.exports.wl_gen_heights(handle, x, z, width, height, out);
          if (!ok) throw new Error('Surface height generation is not available for this dimension or version.');
          return new Float32Array(e.exports.memory.buffer, out, count).slice();
        }
        // Strided samples: wl_gen_heights has no step argument, so ask for one
        // point at a time. The heights are at 1:4 scale, so x/z are cell indices.
        const result = new Float32Array(count);
        for (let j = 0; j < height; j++) {
          for (let i = 0; i < width; i++) {
            const ok = e.exports.wl_gen_heights(handle, x + i * stride, z + j * stride, 1, 1, out);
            if (!ok) throw new Error('Surface height generation is not available for this dimension or version.');
            result[j * width + i] = new Float32Array(e.exports.memory.buffer, out, 1)[0];
          }
        }
        return result;
      } finally {
        e.free(out);
      }
    }
    case 'mapTile': {
      if (!seedReady) throw new Error('No world is loaded.');
      const { dimension, tx, tz, bpp, size, sea } = request;
      const dim = DIM_ARG[dimension];
      const x0 = tx * size * bpp;
      const z0 = tz * size * bpp;
      const hg = size / 8 + 1;
      // Map height grid (every 8 pixels, step 8 * bpp blocks) for every
      // dimension: Overworld approximate surface, Nether cut-height
      // floor/cut (default Y 100), End island density with void at -64.
      const heights = new Float32Array(hg * hg);
      const grid = e.alloc(hg * hg * 4);
      try {
        const step = 8 * bpp;
        const ok = e.exports.wl_gen_map_heights(handle, dim, MAP_NETHER_CUT, x0, z0, step, hg, hg, grid);
        if (ok) {
          heights.set(new Float32Array(e.exports.memory.buffer, grid, hg * hg));
        } else {
          heights.fill(dimension === 'end' ? MAP_MINY : sea);
        }
      } finally {
        e.free(grid);
      }
      const biomes = new Int32Array(size * size);
      // One point sample per pixel, in biome (1:4) coordinates:
      // x >> 2, floor(max(h, sea)) >> 2, z >> 2. The pixel height is the
      // bilinear interpolation of the coarse height grid (one value
      // every 8 pixels); Nether and End have no water level (-1000).
      // `wl_gen_biomes` with a 1 x 1 range and scale 4 returns the raw
      // quart-cell biome without block-level Voronoi smoothing, so modern and
      // legacy versions both give the same point sample.
      const sampleSea = dimension === 'overworld' ? sea : -1000;
      const quartX0 = Math.floor(x0 / 4);
      const quartZ0 = Math.floor(z0 / 4);
      const stepQ = Math.max(1, Math.round(bpp / 4));
      const point = e.alloc(4);
      try {
        for (let j = 0; j < size; j++) {
          for (let i = 0; i < size; i++) {
            const h = mapTileHeight(heights, hg, i, j);
            const yq = Math.floor(Math.max(h, sampleSea)) >> 2;
            const ok = e.exports.wl_gen_biomes(
              handle,
              dim,
              4,
              quartX0 + i * stepQ,
              yq,
              quartZ0 + j * stepQ,
              1,
              1,
              point,
            );
            biomes[j * size + i] = ok ? new Int32Array(e.exports.memory.buffer, point, 1)[0] : -1;
          }
        }
      } finally {
        e.free(point);
      }
      return { biomes, heights, heightGrid: hg };
    }
    case 'terrain': {
      if (!seedReady) throw new Error('No world is loaded.');
      const dim = DIM_ARG[request.dimension];
      const chunks: {
        cx: number;
        cz: number;
        dimension: 'overworld' | 'nether' | 'end';
        minY: number;
        height: number;
        solid: Uint8Array;
        surface: Int32Array;
        biomes: Int32Array;
      }[] = [];
      const solidPtr = e.alloc(256 * 384);
      const heightsPtr = e.alloc(256 * 4);
      const infoPtr = e.alloc(4 * 4);
      const transfer: Transferable[] = [];
      try {
        for (const chunk of request.chunks) {
          const ok = e.exports.wl_gen_terrain_chunk(handle, dim, chunk.cx, chunk.cz, solidPtr, heightsPtr, infoPtr);
          if (!ok) throw new Error('Block terrain generation is not available for this version or dimension.');
          const info = new Int32Array(e.exports.memory.buffer, infoPtr, 4);
          const height = info[0];
          const minY = info[1];
          const solid = new Uint8Array(e.exports.memory.buffer, solidPtr, 256 * height).slice();
          const surface = new Int32Array(e.exports.memory.buffer, heightsPtr, 256).slice();
          const biomes = sampleChunkBiomes(e, handle, dim, request.dimension, chunk.cx, chunk.cz);
          transfer.push(solid.buffer, surface.buffer, biomes.buffer);
          chunks.push({ cx: chunk.cx, cz: chunk.cz, dimension: request.dimension, minY, height, solid, surface, biomes });
        }
        return { chunks, transfer };
      } finally {
        e.free(solidPtr);
        e.free(heightsPtr);
        e.free(infoPtr);
      }
    }
    case 'structures': {
      if (!seedReady) throw new Error('No world is loaded.');
      const { query } = request;
      const results: {
        id: string;
        type: number;
        key: string;
        label: string;
        x: number;
        z: number;
        y?: number;
        dimension: 'overworld' | 'nether' | 'end';
        source: 'generated';
        detail?: string;
      }[] = [];
      const configPtr = e.alloc(5 * 4);
      const posPtr = e.alloc(8);
      const wanted = new Set(query.types);
      const dimValue = DIM_ARG[query.dimension];
      try {
        for (const def of STRUCTURES) {
          if (!wanted.has(def.type)) continue;
          if (def.dimension !== query.dimension) continue;
          if (cancelled.has(request.id)) throw new Error('Cancelled');

          if (def.type === 27) {
            const out = e.alloc(2 * 4 * 16);
            try {
              const count = e.exports.wl_strongholds(mc, worldSeed, out, 16);
              const view = new Int32Array(e.exports.memory.buffer, out, count * 2);
              for (let i = 0; i < count; i++) {
                const x = view[i * 2];
                const z = view[i * 2 + 1];
                const distance = Math.hypot(x - query.centerX, z - query.centerZ);
                if (distance > query.radiusBlocks) continue;
                results.push({
                  id: `${def.key}:${x}:${z}`,
                  type: def.type,
                  key: def.key,
                  label: i === 0 ? 'Stronghold' : `Stronghold #${i + 1}`,
                  x,
                  z,
                  y: def.yHint,
                  dimension: def.dimension,
                  source: 'generated',
                  detail: i === 0 ? 'First stronghold ring' : `Ring ${i + 1}`,
                });
                if (results.length >= query.limit) break;
              }
            } finally {
              e.free(out);
            }
            continue;
          }

          if (!e.exports.wl_structure_config(def.type, mc, configPtr)) continue;
          const config = new Int32Array(e.exports.memory.buffer, configPtr, 5);
          const regionSize = config[1];
          if (regionSize <= 0) continue;
          const dim = config[3];
          if (dim !== dimValue) continue;

          if (def.type === 15) {
            const radiusChunks = Math.min(48, Math.ceil(query.radiusBlocks / 16));
            const cx = Math.floor(query.centerX / 16);
            const cz = Math.floor(query.centerZ / 16);
            const cap = Math.min(query.limit, 2048);
            const out = e.alloc(cap * 8);
            try {
              const count = e.exports.wl_mineshafts(
                mc,
                worldSeed,
                cx - radiusChunks,
                cz - radiusChunks,
                cx + radiusChunks,
                cz + radiusChunks,
                out,
                cap,
              );
              const view = new Int32Array(e.exports.memory.buffer, out, count * 2);
              for (let i = 0; i < count; i++) {
                const x = view[i * 2];
                const z = view[i * 2 + 1];
                const distance = Math.hypot(x - query.centerX, z - query.centerZ);
                if (distance > query.radiusBlocks) continue;
                results.push({
                  id: `${def.key}:${x}:${z}`,
                  type: def.type,
                  key: def.key,
                  label: def.label,
                  x,
                  z,
                  y: def.yHint,
                  dimension: def.dimension,
                  source: 'generated',
                });
                if (results.length >= query.limit) break;
              }
            } finally {
              e.free(out);
            }
            continue;
          }

          const radiusChunks = Math.ceil(query.radiusBlocks / 16);
          const minChunkX = Math.floor((query.centerX - query.radiusBlocks) / 16);
          const maxChunkX = Math.floor((query.centerX + query.radiusBlocks) / 16);
          const minChunkZ = Math.floor((query.centerZ - query.radiusBlocks) / 16);
          const maxChunkZ = Math.floor((query.centerZ + query.radiusBlocks) / 16);
          const rx0 = Math.floor(minChunkX / regionSize);
          const rx1 = Math.floor(maxChunkX / regionSize);
          const rz0 = Math.floor(minChunkZ / regionSize);
          const rz1 = Math.floor(maxChunkZ / regionSize);
          let iterations = 0;
          const total = (rx1 - rx0 + 1) * (rz1 - rz0 + 1);
          for (let rx = rx0; rx <= rx1; rx++) {
            for (let rz = rz0; rz <= rz1; rz++) {
              if ((iterations & 63) === 0) {
                if (cancelled.has(request.id)) throw new Error('Cancelled');
                post({ id: request.id, ok: true, progress: iterations / Math.max(1, total) });
                await tick();
              }
              iterations++;
              if (results.length >= query.limit) break;
              if (!e.exports.wl_structure_pos(def.type, mc, worldSeed, rx, rz, posPtr)) continue;
              const view = new Int32Array(e.exports.memory.buffer, posPtr, 2);
              const x = view[0];
              const z = view[1];
              const distance = Math.hypot(x - query.centerX, z - query.centerZ);
              if (distance > query.radiusBlocks) continue;
              if (!e.exports.wl_structure_viable(handle, def.type, x, z)) continue;
              const y = heightAt(x, z);
              results.push({
                id: `${def.key}:${x}:${z}`,
                type: def.type,
                key: def.key,
                label: def.label,
                x,
                z,
                y: y != null ? Math.round(y) : def.yHint,
                dimension: def.dimension,
                source: 'generated',
              });
            }
            if (results.length >= query.limit) break;
          }
          void radiusChunks;
        }
        return results;
      } finally {
        e.free(configPtr);
        e.free(posPtr);
      }
    }
    case 'ores': {
      if (!seedReady) throw new Error('No world is loaded.');
      const { query } = request;
      const hits: {
        ore: string;
        label: string;
        x: number;
        y: number;
        z: number;
        verified: boolean;
        distance: number;
      }[] = [];
      const wanted = query.ores
        .map((name) => ({ name, index: oreNames.indexOf(name) }))
        .filter((entry) => entry.index >= 0)
        .filter((entry) => {
          const dim = e.exports.wl_ore_dim(entry.index, mc);
          return dim === DIM_ARG[query.dimension];
        });
      if (!wanted.length) return hits;
      const centreChunkX = Math.floor(query.centerX / 16);
      const centreChunkZ = Math.floor(query.centerZ / 16);
      const radius = Math.min(query.radiusChunks, 32);
      const out = e.alloc(4096 * 3 * 4);
      let processed = 0;
      const total = (radius * 2 + 1) ** 2;
      try {
        for (let dx = -radius; dx <= radius; dx++) {
          for (let dz = -radius; dz <= radius; dz++) {
            if (cancelled.has(request.id)) throw new Error('Cancelled');
            const cx = centreChunkX + dx;
            const cz = centreChunkZ + dz;
            for (const ore of wanted) {
              const count = e.exports.wl_ores_in_chunk(handle, ore.index, cx, cz, out, 4096);
              if (count <= 0) continue;
              const view = new Int32Array(e.exports.memory.buffer, out, count * 3);
              for (let i = 0; i < count; i++) {
                const x = view[i * 3];
                const y = view[i * 3 + 1];
                const z = view[i * 3 + 2];
                if (y < query.minY || y > query.maxY) continue;
                const distance = Math.hypot(x - query.centerX, z - query.centerZ);
                if (distance < query.minDistance || distance > query.maxDistance) continue;
                hits.push({
                  ore: ore.name,
                  label: prettyOre(ore.name),
                  x,
                  y,
                  z,
                  verified: false,
                  distance,
                });
              }
            }
            processed++;
            if ((processed & 15) === 0) {
              post({ id: request.id, ok: true, progress: processed / total });
              await tick();
            }
          }
        }
        return hits;
      } finally {
        e.free(out);
      }
    }
    case 'spawn': {
      const out = e.alloc(8);
      try {
        if (!e.exports.wl_spawn(handle, out)) return null;
        const view = new Int32Array(e.exports.memory.buffer, out, 2);
        return { x: view[0], z: view[1] };
      } finally {
        e.free(out);
      }
    }
    case 'slime': {
      return request.chunks.map((chunk) => ({
        ...chunk,
        slime: e.exports.wl_slime_chunk(worldSeed, chunk.cx, chunk.cz) === 1,
      }));
    }
    case 'biomeAt': {
      if (!seedReady) return null;
      const id = e.exports.wl_gen_biome_at(handle, DIM_ARG[request.dimension], request.x, request.y, request.z);
      return { id, name: biomeNames[id] ?? '' };
    }
    case 'biomeColors': {
      const out = e.alloc(256 * 3);
      try {
        e.exports.wl_biome_colors(out);
        return new Uint8Array(e.exports.memory.buffer, out, 256 * 3).slice();
      } finally {
        e.free(out);
      }
    }
    case 'cancel': {
      cancelled.add(request.id);
      return null;
    }
    default:
      throw new Error('Unknown engine request.');
  }
}

scope.onmessage = async (event: MessageEvent<EngineRequest>) => {
  const request = event.data;
  if (request.kind === 'cancel') {
    cancelled.add(request.id);
    return;
  }
  try {
    const result = await handleRequest(request);
    if (cancelled.has(request.id)) {
      cancelled.delete(request.id);
      return;
    }
    if (result && typeof result === 'object' && 'transfer' in result) {
      const payload = result as { chunks: unknown; transfer: Transferable[] };
      post({ id: request.id, ok: true, result: payload.chunks }, payload.transfer);
    } else {
      post({ id: request.id, ok: true, result });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'Cancelled') {
      cancelled.delete(request.id);
      post({ id: request.id, ok: false, error: 'Cancelled' });
      return;
    }
    post({ id: request.id, ok: false, error: message });
  } finally {
    cancelled.delete(request.id);
  }
};
