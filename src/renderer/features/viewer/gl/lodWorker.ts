/**
 * Shared helpers for the LOD worker: the IndexedDB cache key. Kept free of
 * DOM and worker globals so the tests can use it.
 */

import type { LodDimension, LodNodeRef } from './lodNode';

/** Bump when the quad packing, voxel format or node builder changes. */
export const LOD_CACHE_VERSION = 2;

/** Cache key for built node meshes; a new version, dimension or seed starts fresh. */
export function lodCacheKey(
  seed: string | number,
  ref: LodNodeRef,
  dim: LodDimension = 'overworld',
  cut = 0,
  version = '',
): string {
  return `${LOD_CACHE_VERSION}:${version}:${dim}:${dim === 'nether' ? cut : ''}:${seed}:${ref.level}:${ref.nx}:${ref.nz}`;
}
