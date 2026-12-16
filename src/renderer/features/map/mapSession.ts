import type { Dimension, StructureMarker } from '../../../shared/types';
import type { WorldProvider } from '../../world/provider';
import { ChunkBitmapStore, TileManager } from './tiles';

export interface CachedCamera {
  x: number;
  z: number;
  scale: number;
}

export interface StructureScan {
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  radius: number;
  list: StructureMarker[];
  at: number;
}

export interface SlimeScan {
  centerX: number;
  centerZ: number;
  halfW: number;
  halfH: number;
  chunks: Set<string>;
}

export interface OrePoint {
  x: number;
  z: number;
  y: number;
  color: string;
}

export interface OreScan {
  centerX: number;
  centerZ: number;
  radius: number;
  points: OrePoint[];
}

/**
 * Kept outside React on purpose. Leaving the map tab unmounts MapCanvas; if the
 * tile workers, decoded bitmaps, structure scan and camera lived in the
 * component they would all be thrown away and rebuilt on the next visit. One
 * session exists per open world provider and is reused for every visit.
 */
export interface MapSession {
  provider: WorldProvider;
  tiles: TileManager;
  chunks: ChunkBitmapStore | null;
  cameras: Map<Dimension, CachedCamera>;
  structures: Map<Dimension, StructureScan>;
  slime: Map<Dimension, SlimeScan>;
  ores: Map<Dimension, OreScan>;
}

type GlobalWithSession = typeof globalThis & { __worldLensMapSession?: MapSession | null };

const scope = globalThis as GlobalWithSession;

export function mapSessionFor(provider: WorldProvider): MapSession {
  const current = scope.__worldLensMapSession;
  if (current && current.provider === provider) return current;
  current?.tiles.dispose();
  current?.chunks?.dispose();

  const tiles = new TileManager(
    { version: provider.version, seed: provider.seed, biomeNames: provider.biomeNames },
    () => undefined,
    () => undefined,
  );
  let chunks: ChunkBitmapStore | null = null;
  if (provider.chunkSummary) {
    chunks = new ChunkBitmapStore(
      async (cx, cz) => {
        const summary = await provider.chunkSummary!(cx, cz);
        return summary;
      },
      (name) => provider.blockColor(name),
      () => undefined,
      () => undefined,
    );
  }

  const session: MapSession = {
    provider,
    tiles,
    chunks,
    cameras: new Map(),
    structures: new Map(),
    slime: new Map(),
    ores: new Map(),
  };
  scope.__worldLensMapSession = session;
  return session;
}

export function disposeMapSession() {
  const current = scope.__worldLensMapSession;
  if (!current) return;
  current.tiles.dispose();
  current.chunks?.dispose();
  scope.__worldLensMapSession = null;
}

export function cameraFor(session: MapSession, dimension: Dimension, fallback: { x: number; z: number } | null): CachedCamera {
  const cached = session.cameras.get(dimension);
  if (cached) return { ...cached };
  return { x: fallback?.x ?? 0, z: fallback?.z ?? 0, scale: 4 };
}

export function saveCamera(session: MapSession, dimension: Dimension, camera: CachedCamera) {
  session.cameras.set(dimension, { x: camera.x, z: camera.z, scale: camera.scale });
}

/** True when a previous scan already covers the requested circle. */
export function structureScanCovers(
  scan: StructureScan | undefined,
  dimension: Dimension,
  centerX: number,
  centerZ: number,
  radius: number,
): boolean {
  if (!scan || scan.dimension !== dimension) return false;
  const distance = Math.hypot(centerX - scan.centerX, centerZ - scan.centerZ);
  // A small margin absorbs the 500 ms scan debounce while the pointer pans.
  return distance + radius <= scan.radius * 1.05;
}

export function cachedSlime(scan: SlimeScan | undefined, centerX: number, centerZ: number, halfW: number, halfH: number): Set<string> | null {
  if (!scan) return null;
  if (Math.abs(centerX - scan.centerX) + halfW > scan.halfW) return null;
  if (Math.abs(centerZ - scan.centerZ) + halfH > scan.halfH) return null;
  return scan.chunks;
}

export function cachedOres(scan: OreScan | undefined, centerX: number, centerZ: number, radius: number): OrePoint[] | null {
  if (!scan) return null;
  if (Math.hypot(centerX - scan.centerX, centerZ - scan.centerZ) + radius > scan.radius) return null;
  return scan.points;
}
