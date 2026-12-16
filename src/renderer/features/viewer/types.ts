/** Shared types for the WebGL2 viewer and its page. */

export type CameraMode = 'fly' | 'orbit';

export interface ViewerStats {
  chunks: number;
  triangles: number;
  fps: number;
  pending: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  mode: CameraMode;
  /** Verified chunks from the running game that are currently loaded. */
  verifiedChunks: number;
  /** Distant LOD nodes and their triangle count. */
  lodTiles: number;
  lodTriangles: number;
}

export interface ViewerHoverBlock {
  x: number;
  y: number;
  z: number;
  verified: boolean;
}

export interface TextureInfo {
  label: string;
  source: string | null;
}
