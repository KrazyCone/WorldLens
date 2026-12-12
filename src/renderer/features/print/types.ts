import type { ChunkTerrain } from '../../engine/client';
import type { Dimension } from '../../../shared/types';
import type { Rgb } from '../../world/blocks';

export type { Rgb, Dimension, ChunkTerrain };

export interface VoxelWorld {
  width: number;
  depth: number;
  height: number;
  minX: number;
  minY: number;
  minZ: number;
  solid: Uint8Array;
  color: Uint16Array;
  palette: Rgb[];
  solidCount: number;
}

export interface ColumnPalette {
  surface: Rgb;
  soil: Rgb;
  stone: Rgb;
}

export interface TerrainBuildInput {
  chunks: ChunkTerrain[];
  unitsPerBlock: number;
  yMin: number;
  yMax: number;
  baseVoxels: number;
  hollow: boolean;
  wallVoxels: number;
  singleColor?: Rgb | null;
  columnPalette: (worldX: number, worldZ: number, topY: number, biomeId: number) => ColumnPalette;
  baseColor: Rgb;
  /** Generated trees and ore veins for seed worlds. Imported chunks keep real blocks. */
  features?: { seed?: string; biomeNames?: string[] };
}

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
  colors: Uint8Array;
  triangleMaterial: Uint16Array;
  materials: Rgb[];
  width: number;
  depth: number;
  height: number;
  voxelCount: number;
}

export interface MeshValidation {
  triangles: number;
  vertices: number;
  blocks: number;
  watertight: boolean;
  shells: number;
  nonManifoldEdges: number;
  degenerate: number;
  ok: boolean;
  reasons: string[];
}

export type ExportFormatId = '3mf' | 'stl' | 'stl-ascii' | 'obj' | 'glb';

export interface ExportPiece {
  name: string;
  mesh: MeshData;
}

export interface SplitPlan {
  nx: number;
  ny: number;
  nz: number;
  count: number;
  fits: boolean;
}
