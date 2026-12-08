import type { StructureMarker } from './types';

export type UndergroundFeature = 'geode' | 'mineshaft';

/** Fold any seed string (numeric or text) into a stable 32-bit value. */
export function seedToNumber(seed: string | undefined): number {
  const value = (seed ?? '').trim();
  if (!value) return 0x9e3779b9;
  if (/^-?\d+$/.test(value)) {
    try {
      const big = BigInt.asUintN(64, BigInt(value));
      return Number(((big >> 32n) ^ big) & 0xffffffffn) >>> 0;
    } catch {
      /* fall through to the string hash */
    }
  }
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (Math.imul(hash, 31) + value.charCodeAt(i)) | 0;
  return hash >>> 0;
}

export function hash2(seed: number, x: number, z: number, salt: number): number {
  let h = seed ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Stable Y for features where the generator only reports X/Z. The same seed
 * and position always produce the same depth, so the structure list, the 3D
 * marker, the depth stake and every generated chunk agree.
 */
export function featureY(kind: UndergroundFeature, x: number, z: number, seed: string | undefined): number {
  const hash = hash2(seedToNumber(seed), x, z, kind === 'geode' ? 0x6e0d1a3b : 0x3a17c5d1);
  return kind === 'geode' ? -42 + (hash % 58) : 6 + (hash % 36);
}

/** Depth for underground features, or undefined for surface structures. */
export function structureDepth(key: string, x: number, z: number, seed: string | undefined): number | undefined {
  if (key !== 'geode' && key !== 'mineshaft') return undefined;
  return featureY(key, x, z, seed);
}

/**
 * Replace the surface-height Y reported by the generator for underground
 * features with the shared deterministic depth. Surface structures keep the
 * height the generator reported.
 */
export function applyStructureDepth(entries: StructureMarker[], seed: string | undefined): StructureMarker[] {
  return entries.map((entry) => {
    const depth = structureDepth(entry.key, entry.x, entry.z, seed);
    return depth == null ? entry : { ...entry, y: depth };
  });
}
