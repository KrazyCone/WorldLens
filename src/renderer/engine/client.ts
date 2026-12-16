import type {
  BiomeGrid,
  EngineRequest,
  EngineResponse,
  HeightGrid,
  MapTileSamples,
  OreQueryMessage,
  StructureQuery,
  StructureResult,
  TerrainPayload,
  WorldInit,
} from '../../shared/engine';
import type { Dimension, OreHit } from '../../shared/types';

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
export type EngineCall = DistributiveOmit<EngineRequest, 'id'>;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: number) => void;
}

export interface VersionInfo {
  name: string;
  id: number;
  hasTerrain: boolean;
}

export interface InitResult {
  version: string;
  seed: string;
  biomeNames: string[];
  oreNames: string[];
  spawn: { x: number; z: number } | null;
}

export interface ChunkTerrain {
  cx: number;
  cz: number;
  dimension: Dimension;
  minY: number;
  height: number;
  solid: Uint8Array;
  surface: Int32Array;
  biomes: Int32Array;
  /** Imported saves also carry the real palette and per-voxel block indices. */
  palette?: string[];
  indices?: Uint16Array;
  /** True when these blocks came from the running game, not prediction. */
  verified?: boolean;
}

export class EngineClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private ready = false;

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<EngineResponse>) => {
      const message = event.data;
      const entry = this.pending.get(message.id);
      if (!entry) return;
      if (message.progress != null && !message.ok) {
        entry.onProgress?.(message.progress);
        return;
      }
      if (message.progress != null && message.ok && message.result === undefined) {
        entry.onProgress?.(message.progress);
        return;
      }
      this.pending.delete(message.id);
      if (message.ok) entry.resolve(message.result);
      else entry.reject(new Error(message.error ?? 'World generation failed.'));
    };
    this.worker.onerror = (event) => {
      for (const entry of this.pending.values()) entry.reject(new Error(event.message || 'Engine worker crashed.'));
      this.pending.clear();
      this.ready = false;
    };
  }

  private request<T>(call: EngineCall, onProgress?: (progress: number) => void): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, onProgress });
      this.worker.postMessage({ ...call, id } as EngineRequest);
    });
  }

  async versions(): Promise<VersionInfo[]> {
    const list = await this.request<VersionInfo[]>({ kind: 'versions' });
    this.ready = true;
    return list;
  }

  init(init: WorldInit): Promise<InitResult> {
    return this.request<InitResult>({ kind: 'init', init });
  }

  names(version: string): Promise<{ mc: number; biomeNames: string[]; oreNames: string[] }> {
    return this.request({ kind: 'names', version });
  }

  biomes(rect: {
    dimension: Dimension;
    x: number;
    z: number;
    width: number;
    height: number;
    scale: number;
    y?: number;
  }): Promise<Int32Array> {
    const y = rect.y ?? (rect.dimension === 'overworld' ? 63 : rect.dimension === 'nether' ? 32 : 0);
    return this.request<Int32Array>({
      kind: 'biomes',
      dimension: rect.dimension,
      x: rect.x,
      z: rect.z,
      width: rect.width,
      height: rect.height,
      scale: rect.scale,
      y,
    });
  }

  heights(x: number, z: number, width: number, height: number, stride?: number): Promise<Float32Array> {
    return this.request<Float32Array>(stride && stride > 1 ? { kind: 'heights', x, z, width, height, stride } : { kind: 'heights', x, z, width, height });
  }

  /** One map tile: biome samples plus the coarse height grid. */
  mapTile(rect: { dimension: Dimension; tx: number; tz: number; bpp: number; size: number; sea: number }): Promise<MapTileSamples> {
    return this.request<MapTileSamples>({ kind: 'mapTile', ...rect });
  }

  terrain(dimension: Dimension, chunks: { cx: number; cz: number }[], onProgress?: (n: number) => void) {
    // The worker unwraps { chunks, transfer } so the buffers can be transferred.
    return this.request<TerrainPayload['chunks']>({ kind: 'terrain', dimension, chunks }, onProgress);
  }

  structures(query: StructureQuery, onProgress?: (n: number) => void): Promise<StructureResult[]> {
    return this.request<StructureResult[]>({ kind: 'structures', query }, onProgress);
  }

  ores(query: OreQueryMessage, onProgress?: (n: number) => void): Promise<OreHit[]> {
    return this.request<OreHit[]>({ kind: 'ores', query }, onProgress);
  }

  spawn(): Promise<{ x: number; z: number } | null> {
    return this.request({ kind: 'spawn' });
  }

  slimeChunks(chunks: { cx: number; cz: number }[]) {
    return this.request<{ cx: number; cz: number; slime: boolean }[]>({ kind: 'slime', chunks });
  }

  biomeAt(dimension: Dimension, x: number, y: number, z: number) {
    return this.request<{ id: number; name: string } | null>({ kind: 'biomeAt', dimension, x, y, z });
  }

  biomeColors(): Promise<Uint8Array> {
    return this.request<Uint8Array>({ kind: 'biomeColors' });
  }

  cancel(id: number) {
    this.worker.postMessage({ kind: 'cancel', id } satisfies EngineRequest);
  }

  get isReady() {
    return this.ready;
  }

  dispose() {
    this.worker.terminate();
    this.pending.clear();
  }
}

let client: EngineClient | null = null;

export function engine(): EngineClient {
  if (!client) client = new EngineClient();
  return client;
}

export type { BiomeGrid, HeightGrid };
