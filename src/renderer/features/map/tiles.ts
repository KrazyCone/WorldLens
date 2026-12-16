import { EngineClient, engine } from '../../engine/client';
import type { Dimension } from '../../../shared/types';
import { MAP_SEA } from './mapPalette';

/** Pixels along one side of a seed map tile. */
export const MAP_TILE = 64;
/** Finest blocks-per-pixel level: one sample per 4x4 blocks. */
export const BASE_BPP = 4;
/** A view level is chosen so a sample is at most this many CSS pixels. */
const SAMPLE_PX = 3;
/** Maximum blocks per pixel, up to 1048576 on modern generators. */
export const MAX_BPP_MODERN = 1 << 20;
/**
 * Legacy layer generators (before 1.18) hang when sampled coarser than 256
 * blocks per pixel in one cubiomes call, so past 256 each pixel is a single
 * point sample instead. 4096 still gives a coarse 16x pyramid step.
 */
export const MAX_BPP_LEGACY = 4096;
/** Kept for callers that still ask for the old tile size names. */
export const TILE_SAMPLES = MAP_TILE;
export const TILE_BLOCKS = MAP_TILE * BASE_BPP;

export interface TileConfig {
  dimension: Dimension;
  bpp: number;
}

export interface TileView {
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  width: number;
  height: number;
  /** Blocks per CSS pixel: the map camera scale. */
  scale: number;
}

export interface CachedTile {
  dimension: Dimension;
  bpp: number;
  tx: number;
  tz: number;
  bitmap: ImageBitmap;
}

interface CacheEntry extends CachedTile {
  used: number;
}

interface Job {
  key: string;
  tx: number;
  tz: number;
  config: TileConfig;
  id: number;
  priority: number;
}

interface PoolEntry {
  client: EngineClient;
  busy: boolean;
}

/** Leave one core for the UI; the map worker pool is sized to the device. */
function poolSize(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(2, Math.min(4, cores - 1));
}
const MAX_TILES = 800;
/** Do not launch jobs while the pool is still starting (except the shared fallback). */
const MAX_QUEUED = 600;

/** 1.18 and newer read biomes at the sample height; 26.x and later are always modern. */
export function isModernVersion(version: string): boolean {
  const match = /^(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 18);
}

export function maxBppForVersion(version: string): number {
  return isModernVersion(version) ? MAX_BPP_MODERN : MAX_BPP_LEGACY;
}

/**
 * Blocks per pixel of the view's own level. A sample covers at most ~3 CSS
 * pixels, so each level's tile covers about the same
 * screen area, and a view that would need more than ~900 tiles steps coarser.
 */
export function mapBpp(scale: number, maxBpp: number, viewW = 1440, viewH = 900): number {
  let b = BASE_BPP;
  while (b * 4 <= maxBpp && (b * 4) / scale <= SAMPLE_PX) b *= 4;
  while (b < maxBpp && (viewW / (scale * b * MAP_TILE) + 1) * (viewH / (scale * b * MAP_TILE) + 1) > 900) b *= 4;
  return Math.min(maxBpp, b);
}

/**
 * Levels to ask for, coarse first: the view's level and two coarser ancestors
 * (4x and 16x blocks per pixel, clamped to the version's maximum). One round
 * of workers covers the whole view with a few coarse tiles while the detailed
 * level fills in on top.
 */
export function mapLevels(scale: number, maxBpp: number, viewW = 1440, viewH = 900): number[] {
  const fine = mapBpp(scale, maxBpp, viewW, viewH);
  return [...new Set([Math.min(maxBpp, fine * 16), Math.min(maxBpp, fine * 4), fine])];
}

/**
 * Loads, paints and caches the seed map pyramid. Biome and
 * height sampling runs in a small pool of dedicated engine workers (the same
 * cubiomes engine the rest of the app uses), pixel painting in this feature's
 * worker, and the map canvas draws the cached 64 x 64 tiles itself.
 */
export class TileManager {
  readonly maxBpp: number;
  private worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
  private cache = new Map<string, CacheEntry>();
  private pending = new Map<string, number>();
  private queued = new Map<string, Job>();
  private queue: Job[] = [];
  private failed = new Map<string, number>();
  private jobSlots = new Map<number, PoolEntry | null>();
  private pool: PoolEntry[] = [];
  private poolReady = false;
  private active = 0;
  private nextId = 1;
  private clock = 0;
  private disposed = false;
  /** Mutable so a remounting map can listen to the same worker again. */
  onTile: (key: string) => void;
  onError: (message: string) => void;

  constructor(
    init: { version: string; seed: string; biomeNames: string[] },
    onTile: (key: string) => void,
    onError: (message: string) => void,
  ) {
    this.onTile = onTile;
    this.onError = onError;
    this.maxBpp = maxBppForVersion(init.version);
    this.worker.postMessage({ type: 'init', biomeNames: init.biomeNames });
    this.worker.onmessage = (event: MessageEvent<{ type: string; id: number; bitmap?: ImageBitmap; error?: string }>) => {
      const message = event.data;
      if (message.type === 'painted' && message.bitmap) {
        const entry = [...this.pending.entries()].find(([, id]) => id === message.id);
        if (entry) {
          const [key] = entry;
          this.pending.delete(key);
          const job = this.jobsById.get(message.id);
          if (!this.disposed && job) {
            this.cache.set(key, {
              bitmap: message.bitmap,
              used: ++this.clock,
              dimension: job.config.dimension,
              bpp: job.config.bpp,
              tx: job.tx,
              tz: job.tz,
            });
            this.evict();
            this.onTile(key);
          } else {
            message.bitmap.close();
          }
        } else {
          message.bitmap.close();
        }
        this.finishJob(message.id);
      } else if (message.type === 'paint-error') {
        const key = [...this.pending.entries()].find(([, id]) => id === message.id)?.[0];
        if (key) {
          this.pending.delete(key);
          this.failed.set(key, Date.now());
        }
        if (message.error && !this.disposed) this.onError(message.error);
        this.finishJob(message.id);
      }
    };
    this.worker.onerror = (event) => {
      if (!this.disposed) this.onError(event.message || 'The map tile renderer stopped unexpectedly.');
    };
    if (init.version && init.seed) void this.startPool(init);
    else this.poolReady = true;
  }

  private jobsById = new Map<number, Job>();

  private async startPool(init: { version: string; seed: string }) {
    const clients = Array.from({ length: poolSize() }, () => new EngineClient());
    await Promise.all(
      clients.map(async (client) => {
        try {
          await client.init({ version: init.version, seed: init.seed });
          if (this.disposed) client.dispose();
          else this.pool.push({ client, busy: false });
        } catch {
          client.dispose();
        }
      }),
    );
    if (this.disposed) {
      this.disposePool();
      return;
    }
    this.poolReady = true;
    // The shared engine is the fallback when no private worker could start.
    this.pump();
  }

  key(tx: number, tz: number, config: TileConfig) {
    return `${config.dimension}:${config.bpp}:${tx}:${tz}`;
  }

  get(tx: number, tz: number, config: TileConfig): ImageBitmap | null {
    const key = this.key(tx, tz, config);
    const entry = this.cache.get(key);
    if (!entry) return null;
    entry.used = ++this.clock;
    return entry.bitmap;
  }

  has(tx: number, tz: number, config: TileConfig) {
    return this.cache.has(this.key(tx, tz, config));
  }

  isPending(tx: number, tz: number, config: TileConfig) {
    const key = this.key(tx, tz, config);
    return this.pending.has(key) || this.queued.has(key);
  }

  /** Every cached tile, for the finer-tile fallback when zooming out. */
  tilesFor(dimension: Dimension): CachedTile[] {
    const out: CachedTile[] = [];
    for (const entry of this.cache.values()) {
      if (entry.dimension === dimension) out.push(entry);
    }
    return out;
  }

  /**
   * The tile schedule for one view: the view's level and two coarser
   * levels, coarse first; after those, coarser levels for a future zoom-out
   * and a margin around the view at the second-finest level. Tiles that left
   * the wanted set are dropped from the queue.
   */
  schedule(view: TileView) {
    if (this.disposed) return;
    const { dimension, centerX, centerZ, width, height, scale } = view;
    const levels = mapLevels(scale, this.maxBpp, width, height);
    const fine = levels[levels.length - 1];
    const wanted = new Set<string>();

    const visible = (bpp: number, grow = 1): [number, number][] => {
      const span = MAP_TILE * bpp;
      const halfW = (width / 2) * scale * grow;
      const halfZ = (height / 2) * scale * grow;
      const tx0 = Math.floor((centerX - halfW) / span);
      const tx1 = Math.floor((centerX + halfW) / span);
      const tz0 = Math.floor((centerZ - halfZ) / span);
      const tz1 = Math.floor((centerZ + halfZ) / span);
      if ((tx1 - tx0 + 1) * (tz1 - tz0 + 1) > 2500) return [];
      const out: [number, number][] = [];
      for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) out.push([tx, tz]);
      return out;
    };

    const want = (bpp: number, tiles: [number, number][], pri: number) => {
      for (const [tx, tz] of tiles) {
        const key = this.key(tx, tz, { dimension, bpp });
        wanted.add(key);
        if (this.cache.has(key) || this.pending.has(key) || this.queued.has(key)) continue;
        const failedAt = this.failed.get(key);
        if (failedAt && Date.now() - failedAt < 15000) continue;
        if (this.queue.length >= MAX_QUEUED) continue;
        const cx = (tx + 0.5) * MAP_TILE * bpp;
        const cz = (tz + 0.5) * MAP_TILE * bpp;
        const job: Job = {
          key,
          tx,
          tz,
          config: { dimension, bpp },
          id: this.nextId++,
          priority: pri + Math.hypot(cx - centerX, cz - centerZ) / bpp,
        };
        this.queued.set(key, job);
        this.queue.push(job);
      }
    };

    levels.forEach((bpp, index) => {
      want(bpp, visible(bpp), -1e7 * (levels.length - index));
    });
    for (let b = fine * 64; b <= this.maxBpp; b *= 4) want(b, visible(b), 1e9);
    const marginBpp = levels[levels.length - 2] ?? fine;
    want(marginBpp, visible(marginBpp, 1.25), 1e9);

    if (this.queue.length) {
      this.queue = this.queue.filter((job) => {
        if (wanted.has(job.key)) return true;
        this.queued.delete(job.key);
        return false;
      });
    }
    if (this.queue.length > 1) this.queue.sort((a, b) => a.priority - b.priority);
    this.pump();
  }

  /** Drop queued work, e.g. after a jump. In-flight jobs still finish and cache. */
  clearQueue() {
    for (const job of this.queue) this.queued.delete(job.key);
    this.queue = [];
  }

  get busy() {
    return this.active > 0 || this.pending.size > 0 || this.queue.length > 0;
  }

  private pump() {
    if (this.disposed || !this.poolReady) return;
    const maxActive = this.pool.length > 0 ? this.pool.length : 1;
    while (this.active < maxActive && this.queue.length) {
      const slot = this.pool.find((entry) => !entry.busy) ?? null;
      if (this.pool.length > 0 && !slot) break;
      const job = this.queue.shift()!;
      this.queued.delete(job.key);
      if (slot) slot.busy = true;
      this.active++;
      this.pending.set(job.key, job.id);
      this.jobsById.set(job.id, job);
      this.jobSlots.set(job.id, slot);
      void this.run(job, slot);
    }
  }

  private async run(job: Job, slot: PoolEntry | null) {
    try {
      const client = slot?.client ?? engine();
      const samples = await client.mapTile({
        dimension: job.config.dimension,
        tx: job.tx,
        tz: job.tz,
        bpp: job.config.bpp,
        size: MAP_TILE,
        sea: job.config.dimension === 'overworld' ? MAP_SEA : -1000,
      });
      if (this.disposed) return;
      this.worker.postMessage(
        {
          type: 'paint',
          id: job.id,
          size: MAP_TILE,
          dimension: job.config.dimension,
          biomes: samples.biomes,
          heights: samples.heights,
          heightGrid: samples.heightGrid,
          bpp: job.config.bpp,
        },
        samples.heights ? [samples.biomes.buffer, samples.heights.buffer] : [samples.biomes.buffer],
      );
    } catch (error) {
      this.pending.delete(job.key);
      this.jobsById.delete(job.id);
      this.failed.set(job.key, Date.now());
      const entry = this.jobSlots.get(job.id);
      this.jobSlots.delete(job.id);
      if (entry) entry.busy = false;
      this.active = Math.max(0, this.active - 1);
      if (!this.disposed) this.onError(error instanceof Error ? error.message : 'Could not generate a map tile.');
      this.pump();
    }
  }

  private finishJob(id: number) {
    this.jobsById.delete(id);
    const entry = this.jobSlots.get(id);
    this.jobSlots.delete(id);
    if (entry) entry.busy = false;
    this.active = Math.max(0, this.active - 1);
    this.pump();
  }

  private evict() {
    if (this.cache.size <= MAX_TILES) return;
    const sorted = [...this.cache.entries()].sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < sorted.length - MAX_TILES; i++) {
      const [key, entry] = sorted[i];
      entry.bitmap.close();
      this.cache.delete(key);
    }
  }

  private disposePool() {
    for (const entry of this.pool) entry.client.dispose();
    this.pool = [];
  }

  dispose() {
    this.disposed = true;
    this.worker.terminate();
    this.disposePool();
    for (const entry of this.cache.values()) entry.bitmap.close();
    this.cache.clear();
    this.clearQueue();
    this.pending.clear();
    this.jobsById.clear();
    this.jobSlots.clear();
  }
}

/**
 * Exact surface colours for imported worlds. Each chunk is a 16x16 pixel
 * bitmap built from the chunk summary the desktop process decodes.
 */
export class ChunkBitmapStore {
  private cache = new Map<string, ImageBitmap>();
  private pending = new Set<string>();
  private queued = new Set<string>();
  private queue: { cx: number; cz: number }[] = [];
  private active = 0;
  private disposed = false;
  private MAX = 2600;
  /** Mutable so a remounting map can listen to the same chunk bitmaps again. */
  onChunk: () => void;
  onError: (message: string) => void;

  constructor(
    private loadSummary: (cx: number, cz: number) => Promise<{
      surface: Int32Array;
      surfaceBlock: Uint16Array;
      palette: string[];
      biomes: Uint8Array;
    } | null>,
    private colorFor: (block: string) => [number, number, number],
    onChunk: () => void,
    onError: (message: string) => void,
  ) {
    this.onChunk = onChunk;
    this.onError = onError;
  }

  key(cx: number, cz: number) {
    return `${cx}:${cz}`;
  }

  get(cx: number, cz: number) {
    return this.cache.get(this.key(cx, cz)) ?? null;
  }

  request(cx: number, cz: number) {
    const key = this.key(cx, cz);
    if (this.disposed || this.cache.has(key) || this.pending.has(key) || this.queued.has(key)) return;
    if (this.queue.length > 400) return;
    this.queued.add(key);
    this.queue.push({ cx, cz });
    this.pump();
  }

  private pump() {
    while (!this.disposed && this.active < 12 && this.queue.length) {
      const job = this.queue.shift()!;
      this.queued.delete(this.key(job.cx, job.cz));
      this.pending.add(this.key(job.cx, job.cz));
      this.active++;
      void this.load(job.cx, job.cz);
    }
  }

  private async load(cx: number, cz: number) {
    try {
      const summary = await this.loadSummary(cx, cz);
      if (summary && !this.disposed) {
        const image = new ImageData(16, 16);
        for (let i = 0; i < 256; i++) {
          const name = summary.palette[summary.surfaceBlock[i]] ?? 'air';
          const [r, g, b] = this.colorFor(name);
          const x = i >> 4;
          const z = i & 15;
          const height = summary.surface[i];
          const left = summary.surface[i - (x > 0 ? 1 : 0)];
          const right = summary.surface[i + (x < 15 ? 1 : 0)];
          const up = summary.surface[i - (z > 0 ? 16 : 0)];
          const down = summary.surface[i + (z < 15 ? 16 : 0)];
          let shade = 1 + (left - right) * 0.035 + (up - down) * 0.035;
          shade = Math.max(0.55, Math.min(1.4, shade + (height - 63) / 260));
          const p = i * 4;
          image.data[p] = Math.max(0, Math.min(255, r * shade));
          image.data[p + 1] = Math.max(0, Math.min(255, g * shade));
          image.data[p + 2] = Math.max(0, Math.min(255, b * shade));
          image.data[p + 3] = 255;
        }
        const bitmap = await createImageBitmap(image);
        if (this.disposed) {
          bitmap.close();
        } else {
          this.cache.set(this.key(cx, cz), bitmap);
          if (this.cache.size > this.MAX) {
            const oldest = this.cache.keys().next().value;
            if (oldest) {
              this.cache.get(oldest)?.close();
              this.cache.delete(oldest);
            }
          }
          this.onChunk();
        }
      }
    } catch (error) {
      this.onError(error instanceof Error ? error.message : 'Could not read a chunk.');
    } finally {
      this.pending.delete(this.key(cx, cz));
      this.active = Math.max(0, this.active - 1);
      this.pump();
    }
  }

  clear() {
    for (const bitmap of this.cache.values()) bitmap.close();
    this.cache.clear();
    this.queue = [];
    this.queued.clear();
  }

  dispose() {
    this.disposed = true;
    this.clear();
  }
}
