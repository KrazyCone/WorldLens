import type { Dimension, LiveStatus } from '../../../shared/types';

/**
 * Where the print page should read its world from. The print page follows the
 * world that is open in Minecraft, so an explored area is printed with the
 * blocks the player actually sees. When the companion is not connected the
 * page keeps the world the user opened in WorldLens.
 */
export interface PrintWorldPlan {
  seed: string;
  version: string;
  dimension: Dimension;
  center?: { x: number; z: number };
  /** False when only the dimension changed; the seed world is already open. */
  reopen: boolean;
}

interface CurrentWorld {
  kind: string;
  seed: string;
  version: string;
  dimension: Dimension;
}

/**
 * Returns the world to switch to, or null when the open WorldLens world is
 * already the live one. Servers without a known seed cannot be generated, so
 * they are left alone rather than printing invented terrain.
 */
export function printWorldPlan(world: CurrentWorld, live: LiveStatus | null | undefined): PrintWorldPlan | null {
  if (!live?.paired || !live.world?.seed) return null;
  const seed = String(live.world.seed).trim();
  if (!/^-?\d+$/.test(seed)) return null;
  const version = live.world.version?.trim() || world.version || '1.21.9';
  const dimension = live.world.dimension ?? 'overworld';
  // Use only a player in the same dimension; coordinates from another
  // dimension would point at unrelated chunks.
  const player = live.players.find((entry) => entry.dimension === dimension);
  const center = player ? { x: Math.floor(player.x), z: Math.floor(player.z) } : undefined;
  const sameSeed = world.kind === 'seed' && String(world.seed).trim() === seed && world.version === version;
  if (sameSeed && world.dimension === dimension) return null;
  // Keep the print centre when only the dimension flips; the player may not be
  // in the destination dimension, and the current area is still meaningful.
  return { seed, version, dimension, center: sameSeed ? undefined : center, reopen: !sameSeed };
}
