import { engine } from '../../engine/client';
import type { Dimension } from '../../../shared/types';

export const TILE_SAMPLES = 256;
/** 4 blocks per sample. */
export const TILE_BLOCKS = TILE_SAMPLES * 4;

/** Coarser generator cells as the map pulls out, like a mipmap chain. */
export function blockScaleForZoom(scale: number): number {
  if (scale <= 8) return 1;
  return Math.max(1, 2 ** Math.round(Math.log2(scale / 2)));
}

export interface TileStyle {
  dimension: Dimension;
  style: 'minecraft' | 'terrain';
  showBiomes: boolean;
  showHeight: boolean;
  /** Samples per generator cell. 1 is the native 4-block map; 2, 4, 8… zoom out. */
  blockScale: number;
}

interface CacheEntry {
  bitmap: ImageBitmap;
  used: number;
}

const DIM_Y: Record<Dimension, number> = { overworld: 63, nether: 32, end: 0 };
const MAX_TILES = 110;
const MAX_ACTIVE = 3;

/**
 * Loads and paints seed-map tiles. Generation runs in the shared engine
 * worker; only pixel painting happens in this feature's worker.
 */
export class TileManager {
  private worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
  private cache = new Map<string, CacheEntry>();
  private pending = new Map<string, number>();
  private queue: { key: string; tx: number; tz: number; config: TileStyle; id: number }[] = [];
  private failed = new Map<string, number>();
  private active = 0;
  private nextId = 1;
  private colors: Uint8Array | null = null;
  private colorsRequested = false;
  private clock = 0;
  private disposed = false;
  /** Mutable so a remounting map can listen to the same worker again. */
  onTile: (key: string) => void;
  onError: (message: string) => void;

  constructor(onTile: (key: string) => void, onError: (message: string) => void) {
    this.onTile = onTile;
    this.onError = onError;
    this.worker.onmessage = (event: MessageEvent<{ type: string; id: number; bitmap?: ImageBitmap; error?: string }>) => {
      const message = event.data;
      if (message.type === 'painted' && message.bitmap) {
        const entry = [...this.pending.entries()].find(([, id]) => id === message.id);
        if (entry) {
          const [key] = entry;
          this.pending.delete(key);
          this.cache.set(key, { bitmap: message.bitmap, used: ++this.clock });
          this.evict();
          this.onTile(key);
        } else {
          message.bitmap.close();
        }
      } else if (message.type === 'paint-error') {
        const entry = [...this.pending.entries()].find(([, id]) => id === message.id);
        if (entry) this.pending.delete(entry[0]);
        if (message.error) this.onError(message.error);
      }
      this.active = Math.max(0, this.active - 1);
      this.pump();
    };
    this.worker.onerror = (event) => {
      this.onError(event.message || 'The map tile renderer stopped unexpectedly.');
    };
  }

  key(tx: number, tz: number, config: TileStyle) {
    return `${config.dimension}:${config.style}:${config.showBiomes ? 1 : 0}:${config.showHeight ? 1 : 0}:${config.blockScale}:${tx}:${tz}`;
  }

  get(tx: number, tz: number, config: TileStyle): ImageBitmap | null {
    const key = this.key(tx, tz, config);
    const entry = this.cache.get(key);
    if (!entry) return null;
    entry.used = ++this.clock;
    return entry.bitmap;
  }

  isPending(tx: number, tz: number, config: TileStyle) {
    return this.pending.has(this.key(tx, tz, config));
  }

  request(tx: number, tz: number, config: TileStyle) {
    if (this.disposed) return;
    const key = this.key(tx, tz, config);
    if (this.cache.has(key) || this.pending.has(key) || this.queue.some((job) => job.key === key)) return;
    const failedAt = this.failed.get(key);
    if (failedAt && Date.now() - failedAt < 15000) return;
    if (this.queue.length > 220) return;
    this.queue.push({ key, tx, tz, config, id: this.nextId++ });
    this.queue.sort((a, b) => distanceToOrigin(a.tx, a.tz) - distanceToOrigin(b.tx, b.tz));
    this.pump();
  }

  /** Drop queued work, e.g. after a big pan. In-flight jobs still finish. */
  clearQueue() {
    this.queue = [];
  }

  get busy() {
    return this.active > 0 || this.pending.size > 0 || this.queue.length > 0;
  }

  private pump() {
    while (!this.disposed && this.active < MAX_ACTIVE && this.queue.length) {
      const job = this.queue.shift()!;
      this.pending.set(job.key, job.id);
      this.active++;
      void this.run(job);
    }
  }

  private async run(job: { key: string; tx: number; tz: number; config: TileStyle; id: number }) {
    try {
      const client = engine();
      if (!this.colors && !this.colorsRequested) {
        this.colorsRequested = true;
        try {
          this.colors = await client.biomeColors();
        } catch {
          this.colorsRequested = false;
        }
      }
      const tileBlocks = TILE_BLOCKS * job.config.blockScale;
      const biomeX = job.tx * tileBlocks;
      const biomeZ = job.tz * tileBlocks;
      const biomes = await client.biomes({
        dimension: job.config.dimension,
        x: biomeX,
        z: biomeZ,
        width: TILE_SAMPLES,
        height: TILE_SAMPLES,
        scale: 4 * job.config.blockScale,
        y: DIM_Y[job.config.dimension],
      });
      let heights: Float32Array | null = null;
      if (job.config.dimension === 'overworld' && job.config.blockScale <= 2) {
        heights = await client.heights(biomeX >> 2, biomeZ >> 2, TILE_SAMPLES, TILE_SAMPLES);
      }
      if (this.disposed) return;
      const colors = this.colors ?? new Uint8Array(256 * 3);
      this.worker.postMessage(
        {
          type: 'paint',
          id: job.id,
          width: TILE_SAMPLES,
          height: TILE_SAMPLES,
          biomes,
          heights,
          colors,
          style: job.config.style,
          showBiomes: job.config.showBiomes,
          showHeight: job.config.showHeight,
        },
        heights
          ? [biomes.buffer, heights.buffer]
          : [biomes.buffer],
      );
    } catch (error) {
      this.pending.delete(job.key);
      this.failed.set(job.key, Date.now());
      this.active = Math.max(0, this.active - 1);
      this.onError(error instanceof Error ? error.message : 'Could not generate a map tile.');
      this.pump();
    }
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

  async colorsReady(): Promise<Uint8Array | null> {
    if (this.colors) return this.colors;
    try {
      this.colors = await engine().biomeColors();
      return this.colors;
    } catch {
      return null;
    }
  }

  dispose() {
    this.disposed = true;
    this.worker.terminate();
    for (const entry of this.cache.values()) entry.bitmap.close();
    this.cache.clear();
    this.queue = [];
    this.pending.clear();
  }
}

function distanceToOrigin(tx: number, tz: number) {
  return tx * tx + tz * tz;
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
