/// <reference lib="webworker" />
/**
 * Builds LOD node voxels and meshes off the main thread.
 *
 * The worker loads the cubiomes engine itself, samples the dimension's final
 * density on the node's noise-cell corner grid, samples surface biomes, builds
 * the voxel classes (density, fluid, sealing, trees) and meshes the node into
 * greedy quads with AO and sky light. Built meshes are stored in IndexedDB, so
 * a node that is pruned and needed again comes back from the cache. Nothing
 * here reads the GPU.
 */

import wasmUrl from '../../../../../engine/wl_engine.wasm?url';
import { seedToNumber } from '../../../../shared/features';
import { loadEngine, type EngineWasm } from '../../../engine/wasm';
import {
  lodNodeKey,
  meshLodNode,
  plantLodTrees,
  voxelizeLodNode,
  type LodDensityGrid,
  type LodDimension,
  type LodNodeRef,
  type LodVoxels,
} from './lodNode';
import { lodCacheKey } from './lodWorker';

interface InitMessage {
  type: 'init';
  version: string;
  seedText: string;
  dim: LodDimension;
  cutY: number;
  seaLevel: number;
  defaultFluid: 'water' | 'lava' | 'air';
  topStates: number[];
  canopy: number[];
  frozen: number[];
  biomeNames: string[];
}

interface BuildMessage {
  type: 'build';
  jobs: { key: string; level: number; nx: number; nz: number }[];
}

type InMessage = InitMessage | BuildMessage;

interface NodeReply {
  type: 'node';
  key: string;
  level: number;
  nx: number;
  nz: number;
  quads: ArrayBuffer;
  count: number;
  water: number;
  heights: ArrayBuffer;
  yMin: number;
  yMax: number;
  yBase: number;
  cached: boolean;
}

interface ErrorReply {
  type: 'failed';
  key: string;
  error: string;
}

interface CachedNode {
  key: string;
  quads: ArrayBuffer;
  count: number;
  water: number;
  heights: ArrayBuffer;
  yMin: number;
  yMax: number;
  yBase: number;
  at: number;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

const STORE = 'nodes';
const DB_NAME = 'worldlens-lod';
const DB_VERSION = 1;
/** Cached nodes kept on disk; older entries are pruned in batches. */
const CACHE_LIMIT = 4096;
const PRUNE_EVERY = 256;
const DIM_ENUM: Record<LodDimension, number> = { nether: -1, overworld: 0, end: 1 };

let engine: EngineWasm | null = null;
let handle = 0;
let mc = 0;
let version = '';
let seedText = '0';
let seedNumber = 0;
let dim: LodDimension = 'overworld';
let dimValue = 0;
let cutY = 100;
let seedBig = 0n;
let seaLevel = 63;
let defaultFluid: 'water' | 'lava' | 'air' = 'water';
let topStates = new Uint8Array(256);
let canopy = new Uint8Array(256).fill(255);
let frozen = new Uint8Array(256);
let biomeNames: string[] = [];
let initChain: Promise<void> = Promise.resolve();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let puts = 0;
/** Builds run one at a time so cache reads and writes do not pile up. */
let chain: Promise<void> = Promise.resolve();

function openDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: 'key' });
            store.createIndex('at', 'at');
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function readCached(key: string): Promise<CachedNode | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = () => {
        const row = request.result as CachedNode | undefined;
        if (
          !row ||
          !(row.quads instanceof ArrayBuffer) ||
          !(row.heights instanceof ArrayBuffer)
        ) {
          resolve(null);
        } else {
          resolve(row);
        }
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeCached(row: CachedNode): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(row);
  } catch {
    // Storage blocked or full: the node still draws.
  }
  puts++;
  if (puts % PRUNE_EVERY === 0) void prune();
}

async function prune(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const countRequest = store.count();
    countRequest.onsuccess = () => {
      let excess = (countRequest.result as number) - CACHE_LIMIT;
      if (excess <= 0) return;
      const cursorRequest = store.index('at').openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor || excess <= 0) return;
        cursor.delete();
        excess--;
        cursor.continue();
      };
    };
  } catch {
    // ignore a failed prune; new builds overwrite the same keys anyway
  }
}

function post(reply: NodeReply | ErrorReply, transfer: Transferable[] = []): void {
  scope.postMessage(reply, transfer);
}

async function ensureEngine(): Promise<void> {
  if (engine) return;
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`Could not load the world generation engine (${response.status}).`);
  engine = await loadEngine(await response.arrayBuffer());
}

function versionId(e: EngineWasm, version: string): number {
  const ptr = e.writeString(version);
  const id = e.exports.wl_version_from_name(ptr);
  e.free(ptr);
  return id > 0 ? id : e.exports.wl_newest_version();
}

async function init(message: InitMessage): Promise<void> {
  await ensureEngine();
  const e = engine!;
  version = message.version;
  mc = versionId(e, message.version);
  seedText = message.seedText;
  seedBig = BigInt.asUintN(64, BigInt(seedText.trim()));
  seedNumber = seedToNumber(seedText);
  dim = message.dim;
  dimValue = DIM_ENUM[dim];
  cutY = message.cutY;
  seaLevel = message.seaLevel;
  defaultFluid = message.defaultFluid;
  topStates = Uint8Array.from(message.topStates);
  canopy = Uint8Array.from(message.canopy);
  frozen = Uint8Array.from(message.frozen);
  biomeNames = message.biomeNames.slice();
  if (biomeNames.length === 0) {
    for (let i = 0; i < 256; i++) {
      const ptr = e.exports.wl_biome_name(mc, i);
      biomeNames[i] = ptr ? e.readString(ptr) : '';
    }
  }
  if (handle) e.exports.wl_gen_free(handle);
  handle = e.exports.wl_gen_new(mc);
  if (!handle) throw new Error('Could not create a world generator for this version.');
  if (e.exports.wl_gen_set_seed(handle, seedBig) !== 1) throw new Error('Could not apply this seed to the generator.');
}

function sampleDensityGrid(e: EngineWasm, ref: LodNodeRef): { grid: LodDensityGrid; raw: Float32Array } | null {
  const metaPtr = e.alloc(10 * 4);
  try {
    const count = e.exports.wl_gen_lod_grid(handle, dimValue, ref.level, ref.nx, ref.nz, 0, metaPtr);
    if (count <= 0) return null;
    const outPtr = e.alloc(count * 4);
    try {
      if (e.exports.wl_gen_lod_grid(handle, dimValue, ref.level, ref.nx, ref.nz, outPtr, metaPtr) !== 1) return null;
      const meta = new Int32Array(e.exports.memory.buffer, metaPtr, 10);
      const raw = new Float32Array(e.exports.memory.buffer, outPtr, count).slice();
      return {
        raw,
        grid: {
          density: raw,
          gx0: meta[0],
          gz0: meta[1],
          gn: meta[2],
          gyn: meta[3],
          G: meta[4],
          Gy: meta[5],
          y0: meta[6],
          ny: meta[7],
        },
      };
    } finally {
      e.free(outPtr);
    }
  } finally {
    e.free(metaPtr);
  }
}

function makeBiomeSampler(e: EngineWasm): { biomeAt: (x: number, z: number, h: number) => number; dispose: () => void } {
  const point = e.alloc(4);
  const memo = new Map<string, number>();
  const biomeY = dim === 'overworld' ? 63 : dim === 'nether' ? 32 : 0;
  const biomeAt = (x: number, z: number, h: number) => {
    const qx = Math.floor(x / 4);
    const qy = Math.floor(Math.max(h, biomeY) / 4);
    const qz = Math.floor(z / 4);
    const key = `${qx},${qy},${qz}`;
    let b = memo.get(key);
    if (b !== undefined) return b;
    const ok = e.exports.wl_gen_biomes(handle, dimValue, 4, qx, qy, qz, 1, 1, point);
    b = ok ? new Int32Array(e.exports.memory.buffer, point, 1)[0] & 255 : 0;
    memo.set(key, b);
    return b;
  };
  return { biomeAt, dispose: () => e.free(point) };
}

function postNode(
  job: { key: string; level: number; nx: number; nz: number },
  quads: Uint32Array,
  count: number,
  water: number,
  heights: Float32Array,
  yMin: number,
  yMax: number,
  yBase: number,
  cached: boolean,
): void {
  post(
    {
      type: 'node',
      key: lodNodeKey(job),
      level: job.level,
      nx: job.nx,
      nz: job.nz,
      quads: quads.buffer as ArrayBuffer,
      count,
      water,
      heights: heights.buffer as ArrayBuffer,
      yMin,
      yMax,
      yBase,
      cached,
    },
    [quads.buffer as ArrayBuffer, heights.buffer as ArrayBuffer],
  );
}

async function build(job: { key: string; level: number; nx: number; nz: number }): Promise<void> {
  await initChain;
  const e = engine;
  if (!e || !handle) return;
  const cached = await readCached(job.key);
  if (cached) {
    postNode(
      job,
      new Uint32Array(cached.quads),
      cached.count,
      cached.water,
      new Float32Array(cached.heights),
      cached.yMin,
      cached.yMax,
      cached.yBase,
      true,
    );
    return;
  }
  const ref: LodNodeRef = { level: job.level, nx: job.nx, nz: job.nz };
  const gridResult = sampleDensityGrid(e, ref);
  if (!gridResult) {
    post({
      type: 'failed',
      key: lodNodeKey(job),
      error: 'Density sampling failed for this dimension or version.',
    });
    return;
  }
  const sampler = makeBiomeSampler(e);
  let vox: LodVoxels;
  try {
    vox = voxelizeLodNode({
      level: job.level,
      nx: job.nx,
      nz: job.nz,
      dim,
      grid: gridResult.grid,
      biomeAt: sampler.biomeAt,
      seaLevel,
      defaultFluid,
      cutY,
    });
  } finally {
    sampler.dispose();
  }
  if (dim === 'overworld' && job.level <= 2) {
    vox.trees = plantLodTrees(vox, { seedNumber, seedText, biomeNames, seaLevel: 63 }) > 0;
  }
  const mesh = meshLodNode(vox, {
    dim,
    seaLevel,
    cutY,
    topState: topStates,
    canopy,
    frozen,
  });
  await writeCached({
    key: job.key,
    quads: mesh.quads.slice().buffer,
    count: mesh.count,
    water: mesh.water,
    heights: mesh.heights.slice().buffer,
    yMin: mesh.minY,
    yMax: mesh.maxY,
    yBase: mesh.yBase,
    at: Date.now(),
  });
  postNode(job, mesh.quads, mesh.count, mesh.water, mesh.heights, mesh.minY, mesh.maxY, mesh.yBase, false);
}

scope.onmessage = (event: MessageEvent<InMessage>) => {
  const message = event.data;
  if (message.type === 'init') {
    initChain = init(message).catch((error: unknown) => {
      console.error('LOD worker init failed', error);
    });
    return;
  }
  if (message.type !== 'build') return;
  for (const job of message.jobs) {
    chain = chain
      .then(async () => {
        await initChain;
        const key = lodCacheKey(seedText, job, dim, cutY, version);
        await build({ ...job, key });
      })
      .catch((error: unknown) => {
        post({
          type: 'failed',
          key: lodNodeKey(job),
          error: error instanceof Error ? error.message : 'LOD node build failed.',
        });
      });
  }
};
