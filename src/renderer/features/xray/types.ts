import type { Dimension, OreHit } from '../../../shared/types';
import type { Rgb } from '../../world/blocks';

export interface Hit {
  id: string;
  block: string;
  label: string;
  engineOre?: string;
  x: number;
  y: number;
  z: number;
  distance: number;
  verified: boolean;
  color: Rgb;
}

export interface BlockOption {
  block: string;
  label: string;
  color: Rgb;
  engineIds: string[];
}

export interface ScanRequest {
  kind: 'seed' | 'import';
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  radiusChunks: number;
  minY: number;
  maxY: number;
  minDistance: number;
  maxDistance: number;
  blocks: { block: string; engineIds: string[] }[];
}

export type ScanStatus = 'idle' | 'scanning' | 'done' | 'error';

export interface ScanState {
  status: ScanStatus;
  progress: number;
  hits: Hit[];
  error?: string;
  truncated: boolean;
  elapsedMs: number;
  request?: ScanRequest;
}

export interface RawHit extends OreHit {}
