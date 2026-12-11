/**
 * Nether portal coordinate maths.
 *
 * Minecraft keeps one world at a fixed 8:1 scale: one Nether block equals
 * eight Overworld blocks on both the X and Z axes. When an entity uses a
 * portal, the game divides (Overworld to Nether) or multiplies (Nether to
 * Overworld) its position by eight, then searches the destination dimension
 * for an existing portal inside a cube of radius 128 blocks around that point.
 * Y is never converted: the game chooses a safe height for the arrival portal.
 */

export type PortalDimension = 'overworld' | 'nether';

export interface PortalPoint {
  x: number;
  z: number;
}

/** One Nether block covers eight Overworld blocks. */
export const NETHER_RATIO = 8;

/** The game searches this many blocks around the converted position. */
export const PORTAL_SEARCH_RADIUS = 128;

/** Inclusive width of the search cube: -128 … +128. */
export const PORTAL_SEARCH_SIZE = PORTAL_SEARCH_RADIUS * 2 + 1;

/** Buildable limit of the Overworld in blocks. */
export const OVERWORLD_LIMIT = 29_999_984;

/** Buildable limit of the Nether in blocks (one eighth of the Overworld). */
export const NETHER_LIMIT = Math.floor(OVERWORLD_LIMIT / NETHER_RATIO);

export interface SearchBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Width and depth in blocks, both PORTAL_SEARCH_SIZE. */
  size: number;
}

export interface PortalSolution {
  /** The dimension the user typed into. */
  from: PortalDimension;
  /** Whole block the player stands on in the source dimension. */
  source: PortalPoint;
  /** Source converted exactly, before rounding (can have a fraction). */
  exactDestination: PortalPoint;
  /** Whole-block portal position in the Overworld. */
  overworld: PortalPoint;
  /** Whole-block portal position in the Nether. */
  nether: PortalPoint;
  /** Existing-portal search area in the destination dimension. */
  search: SearchBox;
}

/** Prevent `-0` from leaking into labels and tests. */
function normaliseZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** The whole block that contains a fractional coordinate. */
export function toBlock(value: number): number {
  return normaliseZero(Math.floor(value));
}

/**
 * Read a user coordinate. Accepts whole and decimal numbers with an optional
 * minus or plus sign. Rejects blank text, separators, exponents and Infinity,
 * because those would produce a portal the game cannot place.
 */
export function parseCoordinate(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Overworld to Nether: divide both axes by eight, keep the exact value. */
export function overworldToNether(x: number, z: number): { exact: PortalPoint; block: PortalPoint } {
  const exact = { x: normaliseZero(x / NETHER_RATIO), z: normaliseZero(z / NETHER_RATIO) };
  return { exact, block: { x: toBlock(exact.x), z: toBlock(exact.z) } };
}

/** Nether to Overworld: multiply both axes by eight, keep the exact value. */
export function netherToOverworld(x: number, z: number): { exact: PortalPoint; block: PortalPoint } {
  const exact = { x: normaliseZero(x * NETHER_RATIO), z: normaliseZero(z * NETHER_RATIO) };
  return { exact, block: { x: toBlock(exact.x), z: toBlock(exact.z) } };
}

/**
 * The game's existing-portal search volume: an inclusive cube of radius 128
 * around the converted block position. Portals link on X and Z only.
 */
export function searchBox(center: PortalPoint, radius = PORTAL_SEARCH_RADIUS): SearchBox {
  const r = Math.max(0, Math.floor(radius));
  return {
    minX: center.x - r,
    maxX: center.x + r,
    minZ: center.z - r,
    maxZ: center.z + r,
    size: r * 2 + 1,
  };
}

/**
 * Full solution for a portal built at (x, z) in `from`. The source is turned
 * into a whole block with floor, the other dimension is derived from it, and
 * the search area is centred on the destination block.
 */
export function solvePortal(from: PortalDimension, x: number, z: number): PortalSolution | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const source = { x: toBlock(x), z: toBlock(z) };
  if (from === 'overworld') {
    const converted = overworldToNether(x, z);
    return {
      from,
      source,
      exactDestination: converted.exact,
      overworld: source,
      nether: converted.block,
      search: searchBox(converted.block),
    };
  }
  const converted = netherToOverworld(x, z);
  return {
    from,
    source,
    exactDestination: converted.exact,
    overworld: converted.block,
    nether: source,
    search: searchBox(converted.block),
  };
}

/** True when a coordinate is past the world border for its dimension. */
export function outsideWorldBorder(dimension: PortalDimension, point: PortalPoint): boolean {
  const limit = dimension === 'overworld' ? OVERWORLD_LIMIT : NETHER_LIMIT;
  return Math.abs(point.x) > limit || Math.abs(point.z) > limit;
}

/** Format a number with at most one decimal place, without trailing `.0`. */
export function formatExact(value: number): string {
  if (Number.isInteger(value)) return String(normaliseZero(value));
  return value.toFixed(3).replace(/\.?0+$/, '');
}

/** One-line summary used by the copy button. */
export function copySummary(solution: PortalSolution): string {
  const { overworld, nether } = solution;
  return `WorldLens portal link — Overworld X ${overworld.x}, Z ${overworld.z} · Nether X ${nether.x}, Z ${nether.z}`;
}
