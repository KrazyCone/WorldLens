import type { Dimension, OreHit, StructureMarker } from './types';

export interface WorldInit {
  seed: string;
  version: string;
}

export interface BiomeGrid {
  x: number;
  z: number;
  scale: number;
  width: number;
  height: number;
  biomes: Int32Array;
}

export interface HeightGrid {
  x: number;
  z: number;
  scale: number;
  width: number;
  height: number;
  heights: Float32Array;
}

export interface StructureQuery {
  dimension: Dimension;
  types: number[];
  centerX: number;
  centerZ: number;
  radiusBlocks: number;
  limit: number;
}

export interface OreQueryMessage {
  ores: string[];
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  radiusChunks: number;
  minY: number;
  maxY: number;
  minDistance: number;
  maxDistance: number;
}

/** Samples for one 64 x 64 map tile. */
export interface MapTileSamples {
  /** One biome id per pixel, row by row from the north-west corner. */
  biomes: Int32Array;
  /** Coarse map height grid (size / 8 + 1 square): surface, Nether cut height, End island/void. */
  heights: Float32Array | null;
  heightGrid: number;
}

export type EngineRequest =
  | { id: number; kind: 'versions' }
  | { id: number; kind: 'names'; version: string }
  | { id: number; kind: 'init'; init: WorldInit }
  | { id: number; kind: 'biomes'; dimension: Dimension; x: number; z: number; width: number; height: number; scale: number; y: number }
  | { id: number; kind: 'heights'; x: number; z: number; width: number; height: number; stride?: number }
  | { id: number; kind: 'mapTile'; dimension: Dimension; tx: number; tz: number; bpp: number; size: number; sea: number }
  | { id: number; kind: 'terrain'; dimension: Dimension; chunks: { cx: number; cz: number }[] }
  | { id: number; kind: 'structures'; query: StructureQuery }
  | { id: number; kind: 'ores'; query: OreQueryMessage }
  | { id: number; kind: 'spawn' }
  | { id: number; kind: 'slime'; chunks: { cx: number; cz: number }[] }
  | { id: number; kind: 'biomeAt'; dimension: Dimension; x: number; y: number; z: number }
  | { id: number; kind: 'biomeColors' }
  | { id: number; kind: 'cancel' };

export interface TerrainPayload {
  chunks: {
    cx: number;
    cz: number;
    dimension: Dimension;
    minY: number;
    height: number;
    solid: Uint8Array;
    surface: Int32Array;
    biomes: Int32Array;
    palette?: string[];
    indices?: Uint16Array;
  }[];
}

export interface EngineResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
  progress?: number;
}

export type OreHitResult = OreHit & { verified: boolean };
export type StructureResult = StructureMarker;
