/**
 * Distant terrain (LOD) node builder and quadtree selection.
 *
 * This module is adapted from the MIT-licensed far-terrain renderer noted in
 * THIRD_PARTY_NOTICES.md. A node is a square of 32 x 32 voxel columns at one
 * of six detail levels. Level L has voxels of `2 << L` blocks (2, 4, 8, 16,
 * 32, 64), so a node covers 32 * s blocks (64 .. 2048 blocks).
 *
 *   1. density: the dimension's final density is sampled on a grid of noise
 *      cell corners around the node (from the cubiomes engine) and read by
 *      trilinear interpolation at every voxel centre. In the End a voxel is
 *      solid if any grid point inside it is solid, so islands survive coarse
 *      levels.
 *   2. classes: solid where density is positive, otherwise the default fluid
 *      up to the sea level, otherwise air. Enclosed air and fluid (caves that
 *      cannot be seen) are filled with solid.
 *   3. biomes: one surface biome per padded column.
 *   4. trees: on the Overworld at levels 0..2, the same deterministic trees
 *      as the full-detail chunks are written into the voxels; coarser levels
 *      show a forest's canopy as the column's top block.
 *   5. block states: top block per biome, a few under-layer blocks, then
 *      stone or deepslate (netherrack, end stone).
 *   6. light: sky light per open voxel (15 under the sky, less under leaves
 *      and overhangs) and smooth ambient occlusion per face corner.
 *   7. mesh: exposed faces are merged greedily into rectangles of one state,
 *      flags and shading, per face direction and slice.
 *
 * Quad layout (three u32 words, one instanced quad each):
 *   word 0: x (5 bits) | z (5) << 5 | y (8) << 10 | face (3) << 18 |
 *           width - 1 (5) << 21 | fluid top (1) << 26 | skirt (1) << 27 |
 *           under water (1) << 28 | emissive (1) << 29 |
 *           node-edge wall (1) << 30
 *   word 1: height - 1 (8) | block state (16) << 8 | biome (8) << 24
 *   word 2: corner AO (4 x 2 bits) | sky light (4) << 8
 * x, y, z are the voxel layer/column where the rectangle starts; face
 * 0..5 = +X -X +Y -Y +Z -Z; width runs along x (faces +-Y, +-Z) or z (+-X);
 * height runs along z (+-Y) or y (+-X, +-Z).
 */

import { BLOCK } from '../blocks';
import { emitTree, treeForColumn } from '../features';

export const LOD_N = 32;
export const LOD_LEVELS = 6;
/** Trees are written into voxel nodes at levels up to this one. */
export const LOD_TREE_LEVEL = 2;
export const LOD_MIN_Y = -64;
export const LOD_MAX_Y = 320;
export const LOD_SEA_LEVEL = 63;

/** Voxel edge in blocks at a detail level. */
export const lodVoxel = (level: number) => 2 << level;
/** Node edge in blocks at a detail level. */
export const lodSize = (level: number) => LOD_N * lodVoxel(level);

export type LodDimension = 'overworld' | 'nether' | 'end';

export interface LodNodeRef {
  level: number;
  nx: number;
  nz: number;
}

export const lodNodeKey = (ref: LodNodeRef) => `${ref.level}:${ref.nx}:${ref.nz}`;
export const lodNodeOrigin = (ref: LodNodeRef) => {
  const size = lodSize(ref.level);
  return { x: ref.nx * size, z: ref.nz * size, size };
};

/** Voxel classes in `LodVoxels.cls`. TREE + k selects TREE_BLOCKS[k]. */
export const LOD_CLASS = { AIR: 0, SOLID: 1, WATER: 2, LAVA: 3, TREE: 16 } as const;
const { AIR, SOLID, WATER, LAVA, TREE } = LOD_CLASS;

/** Block states a LOD voxel can hold. Index into LOD_STATES. */
export const LOD_STATE = {
  GRASS: 0,
  SNOW: 1,
  SAND: 2,
  RED_SAND: 3,
  STONE: 4,
  DIRT: 5,
  SANDSTONE: 6,
  RED_SANDSTONE: 7,
  MYCELIUM: 8,
  MOSS: 9,
  MUD: 10,
  WATER: 11,
  DEEPSLATE: 12,
  PODZOL: 13,
  GRAVEL: 14,
  TERRACOTTA: 15,
  NETHERRACK: 16,
  END_STONE: 17,
  ICE: 18,
  PACKED_ICE: 19,
  LAVA: 20,
  CALCITE: 21,
  CLAY: 22,
  SOUL_SOIL: 23,
  SOUL_SAND: 24,
  BASALT: 25,
  OAK_LEAVES: 26,
  SPRUCE_LEAVES: 27,
  BIRCH_LEAVES: 28,
  JUNGLE_LEAVES: 29,
  ACACIA_LEAVES: 30,
  DARK_OAK_LEAVES: 31,
  MANGROVE_LEAVES: 32,
  CHERRY_LEAVES: 33,
  PALE_OAK_LEAVES: 34,
  OAK_LOG: 35,
  SPRUCE_LOG: 36,
  BIRCH_LOG: 37,
  JUNGLE_LOG: 38,
  ACACIA_LOG: 39,
  DARK_OAK_LOG: 40,
  MANGROVE_LOG: 41,
  CHERRY_LOG: 42,
  PALE_OAK_LOG: 43,
} as const;

export interface LodBlockState {
  name: string;
  top: string;
  side: string;
  bottom: string;
  /** Optional overlay drawn over the side texture (grass side edge). */
  overlay?: string;
  /** Biome tint on the block colour: grass or leaves. */
  tint?: 'grass' | 'foliage';
}

const S = LOD_STATE;

function leafState(name: string): LodBlockState {
  return { name, top: name, side: name, bottom: name, tint: 'foliage' };
}

function logState(name: string): LodBlockState {
  return { name, top: `${name}_top`, side: name, bottom: `${name}_top` };
}

/** Block states with their atlas texture names, indexed like LOD_STATE. */
export const LOD_STATES: LodBlockState[] = [
  { name: 'grass_block', top: 'grass_block_top', side: 'grass_block_side', bottom: 'dirt', overlay: 'grass_block_side_overlay', tint: 'grass' },
  { name: 'snow_block', top: 'snow', side: 'snow', bottom: 'snow' },
  { name: 'sand', top: 'sand', side: 'sand', bottom: 'sand' },
  { name: 'red_sand', top: 'red_sand', side: 'red_sand', bottom: 'red_sand' },
  { name: 'stone', top: 'stone', side: 'stone', bottom: 'stone' },
  { name: 'dirt', top: 'dirt', side: 'dirt', bottom: 'dirt' },
  { name: 'sandstone', top: 'sandstone_top', side: 'sandstone', bottom: 'sandstone_bottom' },
  { name: 'red_sandstone', top: 'red_sandstone_top', side: 'red_sandstone', bottom: 'red_sandstone_bottom' },
  { name: 'mycelium', top: 'mycelium_top', side: 'mycelium_side', bottom: 'dirt' },
  { name: 'moss_block', top: 'moss_block', side: 'moss_block', bottom: 'moss_block' },
  { name: 'mud', top: 'mud', side: 'mud', bottom: 'mud' },
  { name: 'water', top: 'water_still', side: 'water_still', bottom: 'water_still' },
  { name: 'deepslate', top: 'deepslate', side: 'deepslate', bottom: 'deepslate' },
  { name: 'podzol', top: 'podzol_top', side: 'podzol_side', bottom: 'dirt' },
  { name: 'gravel', top: 'gravel', side: 'gravel', bottom: 'gravel' },
  { name: 'terracotta', top: 'terracotta', side: 'terracotta', bottom: 'terracotta' },
  { name: 'netherrack', top: 'netherrack', side: 'netherrack', bottom: 'netherrack' },
  { name: 'end_stone', top: 'end_stone', side: 'end_stone', bottom: 'end_stone' },
  { name: 'ice', top: 'ice', side: 'ice', bottom: 'ice' },
  { name: 'packed_ice', top: 'packed_ice', side: 'packed_ice', bottom: 'packed_ice' },
  { name: 'lava', top: 'lava_still', side: 'lava_still', bottom: 'lava_still' },
  { name: 'calcite', top: 'calcite', side: 'calcite', bottom: 'calcite' },
  { name: 'clay', top: 'clay', side: 'clay', bottom: 'clay' },
  { name: 'soul_soil', top: 'soul_soil', side: 'soul_soil', bottom: 'soul_soil' },
  { name: 'soul_sand', top: 'soul_sand', side: 'soul_sand', bottom: 'soul_sand' },
  { name: 'basalt', top: 'basalt_top', side: 'basalt_side', bottom: 'basalt_top' },
  leafState('oak_leaves'),
  leafState('spruce_leaves'),
  leafState('birch_leaves'),
  leafState('jungle_leaves'),
  leafState('acacia_leaves'),
  leafState('dark_oak_leaves'),
  leafState('mangrove_leaves'),
  leafState('cherry_leaves'),
  leafState('pale_oak_leaves'),
  logState('oak_log'),
  logState('spruce_log'),
  logState('birch_log'),
  logState('jungle_log'),
  logState('acacia_log'),
  logState('dark_oak_log'),
  logState('mangrove_log'),
  logState('cherry_log'),
  logState('pale_oak_log'),
];

/** The tree voxel table: leaves first (classes 16..), then logs. */
export const TREE_LEAF_STATES: number[] = [
  S.OAK_LEAVES,
  S.SPRUCE_LEAVES,
  S.BIRCH_LEAVES,
  S.JUNGLE_LEAVES,
  S.ACACIA_LEAVES,
  S.DARK_OAK_LEAVES,
  S.MANGROVE_LEAVES,
  S.CHERRY_LEAVES,
  S.PALE_OAK_LEAVES,
];
export const TREE_LOG_STATES: number[] = [
  S.OAK_LOG,
  S.SPRUCE_LOG,
  S.BIRCH_LOG,
  S.JUNGLE_LOG,
  S.ACACIA_LOG,
  S.DARK_OAK_LOG,
  S.MANGROVE_LOG,
  S.CHERRY_LOG,
  S.PALE_OAK_LOG,
];
export const TREE_LEAF_COUNT = TREE_LEAF_STATES.length;
export const TREE_BLOCKS: number[] = [...TREE_LEAF_STATES, ...TREE_LOG_STATES];

const TREE_SPECIES_INDEX: Record<string, number> = {
  oak: 0,
  spruce: 1,
  birch: 2,
  jungle: 3,
  acacia: 4,
  dark_oak: 5,
  mangrove: 6,
  cherry: 7,
  pale_oak: 8,
};

export const lodStateTint = (state: number): number => {
  const tint = LOD_STATES[state]?.tint;
  return tint === 'grass' ? 1 : tint === 'foliage' ? 2 : 0;
};

/** Top block state for a biome name in one dimension. */
export function lodBiomeTopState(biomeName: string, dim: LodDimension = 'overworld'): number {
  const name = (biomeName || '').toLowerCase();
  if (dim === 'end') return S.END_STONE;
  if (dim === 'nether') {
    if (name.includes('soul_sand')) return S.SOUL_SAND;
    if (name.includes('basalt')) return S.BASALT;
    return S.NETHERRACK;
  }
  if (name.includes('snowy') || name.includes('frozen') || name.includes('grove') || name.includes('ice_spikes')) return S.SNOW;
  if (name.includes('badlands') || name.includes('mesa')) return S.RED_SAND;
  if (name.includes('desert') || name.includes('beach') || name.includes('dunes')) return S.SAND;
  if (name.includes('mushroom')) return S.MYCELIUM;
  if (name.includes('mangrove')) return S.MUD;
  if (name === 'windswept_forest') return S.GRASS;
  if (name.includes('old_growth_pine') || name.includes('old_growth_spruce')) return S.PODZOL;
  if (name.includes('stony') || name.includes('windswept') || name.includes('slopes') || name.includes('peaks') || name.includes('jagged')) return S.STONE;
  return S.GRASS;
}

/** Kept as the Overworld helper name used by the viewer and tests. */
export function lodSurfaceState(biomeName: string): number {
  return lodBiomeTopState(biomeName, 'overworld');
}

const CANOPY_RULES: [RegExp, number][] = [
  [/^dark_forest$/, S.DARK_OAK_LEAVES],
  [/^pale_garden$/, S.PALE_OAK_LEAVES],
  [/^(jungle|bamboo_jungle)$/, S.JUNGLE_LEAVES],
  [/^sparse_jungle$/, S.JUNGLE_LEAVES],
  [/^(old_growth_pine_taiga|old_growth_spruce_taiga)$/, S.SPRUCE_LEAVES],
  [/^taiga$/, S.SPRUCE_LEAVES],
  [/^snowy_taiga$/, S.SPRUCE_LEAVES],
  [/^birch_forest$/, S.BIRCH_LEAVES],
  [/^old_growth_birch_forest$/, S.BIRCH_LEAVES],
  [/^forest$/, S.OAK_LEAVES],
  [/^flower_forest$/, S.OAK_LEAVES],
  [/^windswept_forest$/, S.SPRUCE_LEAVES],
  [/^grove$/, S.SPRUCE_LEAVES],
  [/^cherry_grove$/, S.CHERRY_LEAVES],
  [/^swamp$/, S.OAK_LEAVES],
  [/^mangrove_swamp$/, S.MANGROVE_LEAVES],
  [/^wooded_badlands$/, S.OAK_LEAVES],
  [/^dappled_forest$/, S.OAK_LEAVES],
];

/** Leaf state shown as a forest's canopy at coarse levels, or -1. */
export function lodBiomeCanopy(biomeName: string, dim: LodDimension = 'overworld'): number {
  if (dim !== 'overworld') return -1;
  const name = (biomeName || '').toLowerCase();
  for (const [match, state] of CANOPY_RULES) if (match.test(name)) return state;
  return -1;
}

/** Frozen ocean and river biomes get a translucent ice sheet at sea level. */
export function lodBiomeFrozen(biomeName: string): boolean {
  return /frozen/.test((biomeName || '').toLowerCase());
}

// ---- voxels ---------------------------------------------------------------------------------------------

export interface LodDensityGrid {
  /** Density values at the corner grid, indexed (gx + gz * gn) * gyn + gy. */
  density: Float32Array;
  gx0: number;
  gz0: number;
  gn: number;
  gyn: number;
  /** Horizontal corner spacing in blocks. */
  G: number;
  /** Vertical corner spacing in blocks. */
  Gy: number;
  /** World Y of layer 0 (block Y of grid row 0). */
  y0: number;
  /** Number of voxel layers of voxel size s (from the C grid meta). */
  ny: number;
}

export interface LodVoxelizeInput {
  level: number;
  nx: number;
  nz: number;
  dim: LodDimension;
  grid: LodDensityGrid;
  /** Surface biome at block x, z and column top h. */
  biomeAt: (x: number, z: number, h: number) => number;
  /** Sea level: 63 Overworld, 32 Nether lava sea, 0 End (no fluid). */
  seaLevel: number;
  defaultFluid: 'water' | 'lava' | 'air';
  /** Nether cut height: above it the voxels are air. */
  cutY?: number;
}

export interface LodVoxels {
  level: number;
  nx: number;
  nz: number;
  s: number;
  x0: number;
  z0: number;
  y0: number;
  ny: number;
  jLo: number;
  jHi: number;
  cls: Uint8Array;
  bio: Uint8Array;
  trees: boolean;
}

const P = LOD_N + 2; // padded columns: the node plus a ring of its neighbours
const C = P * P;
const TREE_L = LOD_TREE_LEVEL;

function axis(n: number, origin: (k: number) => number, step: number, count: number) {
  const i = new Int32Array(n);
  const f = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const t = origin(k) / step;
    const c = Math.max(0, Math.min(Math.floor(t), count - 2));
    i[k] = c;
    f[k] = t - c;
  }
  return { i, f };
}

/** Build the voxel classes and surface biomes of one padded LOD node. */
export function voxelizeLodNode(input: LodVoxelizeInput): LodVoxels {
  const { level, nx, nz, dim, grid, seaLevel } = input;
  const s = lodVoxel(level);
  const x0 = nx * LOD_N * s;
  const z0 = nz * LOD_N * s;
  const { gx0, gz0, gn, gyn, G, Gy, y0, ny } = grid;
  const D = grid.density;
  const end = dim === 'end';
  const fluid = input.defaultFluid === 'lava' ? LAVA : input.defaultFluid === 'air' ? AIR : WATER;
  const sea = fluid === AIR ? -1e9 : seaLevel;
  const cut = dim === 'nether' ? input.cutY ?? 100 : Infinity;

  // Grid cell and weight of every voxel centre on each axis.
  const AX = axis(P, (k) => x0 + (k - 0.5) * s - gx0, G, gn);
  const AZ = axis(P, (k) => z0 + (k - 0.5) * s - gz0, G, gn);
  const AY = axis(ny, (j) => (j + 0.5) * s, Gy, gyn);

  const B = new Int32Array(C * 4);
  const FX = new Float32Array(C);
  const FZ = new Float32Array(C);
  for (let k = 0; k < P; k++) {
    for (let i = 0; i < P; i++) {
      const c = k * P + i;
      const b00 = (AX.i[i] + AZ.i[k] * gn) * gyn;
      B[c * 4] = b00;
      B[c * 4 + 1] = b00 + gyn;
      B[c * 4 + 2] = b00 + gyn * gn;
      B[c * 4 + 3] = b00 + gyn * gn + gyn;
      FX[c] = AX.f[i];
      FZ[c] = AZ.f[k];
    }
  }

  let den = (c: number, j: number): number => {
    const iy = AY.i[j];
    const fy = AY.f[j];
    const b00 = B[c * 4] + iy;
    const b10 = B[c * 4 + 1] + iy;
    const b01 = B[c * 4 + 2] + iy;
    const b11 = B[c * 4 + 3] + iy;
    const a = D[b00] + (D[b00 + 1] - D[b00]) * fy;
    const b = D[b10] + (D[b10 + 1] - D[b10]) * fy;
    const cc = D[b01] + (D[b01 + 1] - D[b01]) * fy;
    const d = D[b11] + (D[b11 + 1] - D[b11]) * fy;
    const fx = FX[c];
    const u = a + (b - a) * fx;
    return u + (cc + (d - cc) * fx - u) * FZ[c];
  };

  if (end) {
    // The most solid of the grid points strictly inside the voxel, and its centre.
    const span = (lo: number, n: { G: number; cnt: number }): [number, number] => {
      const a = Math.floor(lo / n.G) + 1;
      const b = Math.ceil((lo + s) / n.G) - 1;
      return [Math.max(0, a), Math.min(n.cnt - 1, b)];
    };
    const XS = Array.from({ length: P }, (_, k) => span(x0 + (k - 1) * s - gx0, { G, cnt: gn }));
    const ZS = Array.from({ length: P }, (_, k) => span(z0 + (k - 1) * s - gz0, { G, cnt: gn }));
    const YS = Array.from({ length: ny }, (_, j) => span(j * s, { G: Gy, cnt: gyn }));
    const centre = den;
    den = (c: number, j: number): number => {
      let m = centre(c, j);
      if (m > 0) return m;
      const i = c % P;
      const k = (c - i) / P;
      const [xa, xb] = XS[i];
      const [za, zb] = ZS[k];
      const [ya, yb] = YS[j];
      for (let gz = za; gz <= zb; gz++) {
        for (let gx = xa; gx <= xb; gx++) {
          const o = (gx + gz * gn) * gyn;
          for (let gy = ya; gy <= yb; gy++) {
            if (D[o + gy] > m) {
              m = D[o + gy];
              if (m > 0) return m;
            }
          }
        }
      }
      return m;
    };
  }

  const jCut = Math.min(ny - 1, Math.floor((cut + 1 - y0) / s - 0.5));
  const jSea = Math.min(ny - 1, Math.ceil((sea - y0) / s) - 1);

  // Vertical range that can show anything: below it everything is solid,
  // above it air. The End keeps the void below its islands.
  const top = new Int16Array(C);
  let hi = jSea;
  let lo = ny;
  for (let c = 0; c < C; c++) {
    let j = jCut;
    while (j >= 0 && !(den(c, j) > 0)) j--;
    top[c] = j;
    if (j > hi) hi = j;
    if (j >= 0 && j < lo) lo = j;
  }
  const jHi = Math.max(0, Math.min(ny - 1, hi + 1));
  const jLo = end ? 0 : lo > jHi ? jHi : Math.max(0, lo - Math.max(2, Math.ceil(24 / s)));

  const cls = new Uint8Array(C * ny);
  cls.fill(SOLID, 0, jLo * C);
  for (let c = 0; c < C; c++) {
    for (let j = jLo; j <= jHi; j++) {
      cls[j * C + c] =
        j > jCut ? AIR : j <= top[c] && den(c, j) > 0 ? SOLID : j <= jSea ? fluid : AIR;
    }
  }
  seal(cls, jLo, jHi);

  // Surface biome of every padded column. Coarse levels share one biome per
  // group of `st` interior columns, sampled at the group centre; the ring
  // copies the nearest interior column.
  const bio = new Uint8Array(C);
  const memo = new Map<string, number>();
  const st = level ? 2 : 1;
  const groups = LOD_N / st;
  const biomeSea = input.seaLevel;
  for (let gz = 0; gz < groups; gz++) {
    for (let gx = 0; gx < groups; gx++) {
      const ci = gx * st;
      const ck = gz * st;
      const pi = ci + Math.floor(st / 2) + 1;
      const pk = ck + Math.floor(st / 2) + 1;
      let t = jHi;
      while (t >= jLo && cls[t * C + pk * P + pi] === AIR) t--;
      const x = x0 + (ci + st / 2) * s;
      const z = z0 + (ck + st / 2) * s;
      const h = t < jLo ? y0 : y0 + (t + 1) * s;
      const q = `${Math.floor(x / 4)},${Math.floor(Math.max(h, biomeSea) / 4)},${Math.floor(z / 4)}`;
      let b = memo.get(q);
      if (b === undefined) {
        b = input.biomeAt(x, z, h) & 255;
        memo.set(q, b);
      }
      for (let dk = 0; dk < st; dk++) {
        for (let di = 0; di < st; di++) {
          bio[(ck + dk + 1) * P + ci + di + 1] = b;
        }
      }
    }
  }
  for (let k = 1; k <= LOD_N; k++) {
    bio[k * P] = bio[k * P + 1];
    bio[k * P + P - 1] = bio[k * P + P - 2];
  }
  for (let i = 0; i < P; i++) {
    bio[i] = bio[P + i];
    bio[(P - 1) * P + i] = bio[(P - 2) * P + i];
  }

  return { level, nx, nz, s, x0, z0, y0, ny, jLo, jHi, cls, bio, trees: false };
}

/**
 * Fill in air and fluid that the sky cannot reach (caves, aquifers) between
 * layers jLo and jHi: a flood from the open top layer and from the
 * neighbours' ring columns above their highest solid voxel.
 */
function seal(cls: Uint8Array, jLo: number, jHi: number): void {
  const n0 = jLo * C;
  const n1 = (jHi + 1) * C;
  const ext = new Uint8Array(n1 - n0);
  const q = new Int32Array(n1 - n0);
  let qt = 0;
  const push = (v: number) => {
    if (!ext[v - n0] && cls[v] !== SOLID) {
      ext[v - n0] = 1;
      q[qt++] = v;
    }
  };
  for (let k = 0; k < P; k++) {
    for (let i = 0; i < P; i++) {
      push(jHi * C + k * P + i);
      if (i === 0 || k === 0 || i === P - 1 || k === P - 1) {
        for (let j = jHi; j >= jLo && cls[j * C + k * P + i] !== SOLID; j--) push(j * C + k * P + i);
      }
    }
  }
  for (let h = 0; h < qt; h++) {
    const v = q[h];
    const i = v % P;
    const k = ((v - i) / P) % P;
    if (i > 0) push(v - 1);
    if (i < P - 1) push(v + 1);
    if (k > 0) push(v - P);
    if (k < P - 1) push(v + P);
    if (v - C >= n0) push(v - C);
    if (v + C < n1) push(v + C);
  }
  for (let v = n0; v < n1; v++) if (!ext[v - n0]) cls[v] = SOLID;
}

// ---- trees ----------------------------------------------------------------------------------------------

export interface LodTreeInput {
  seedNumber: number;
  seedText: string;
  biomeNames: string[];
  /** Overworld sea level: trees only grow on dry ground above it. */
  seaLevel: number;
}

/**
 * Write the deterministic Overworld trees into a voxel node (levels 0..2),
 * over air and water only, using the same tree placement and shapes as the
 * full-detail chunk mesher. Returns the number of trees placed.
 */
export function plantLodTrees(vox: LodVoxels, input: LodTreeInput): number {
  const { s, x0, z0, y0, ny, cls, bio, jHi, jLo } = vox;
  if (vox.level > TREE_L) return 0;

  // Highest solid terrain voxel and its top height for each padded column.
  const topSolid = new Int16Array(C).fill(-1);
  const groundY = new Int32Array(C);
  for (let c = 0; c < C; c++) {
    let t = jHi;
    while (t >= jLo && cls[t * C + c] !== SOLID) t--;
    topSolid[c] = t;
    groundY[c] = t < 0 ? y0 : y0 + (t + 1) * s;
  }

  const counts = new Map<number, Int32Array>();
  const colOf = (x: number, z: number) => {
    const i = Math.max(0, Math.min(P - 1, Math.floor((x - x0) / s) + 1));
    const k = Math.max(0, Math.min(P - 1, Math.floor((z - z0) / s) + 1));
    return k * P + i;
  };

  const margin = s + 5;
  const minX = x0 - margin;
  const maxX = x0 + LOD_N * s + margin;
  const minZ = z0 - margin;
  const maxZ = z0 + LOD_N * s + margin;
  let placed = 0;
  for (let wz = minZ; wz < maxZ; wz++) {
    for (let wx = minX; wx < maxX; wx++) {
      const c = colOf(wx, wz);
      const ts = topSolid[c];
      if (ts < 0) continue;
      const h = groundY[c];
      // Trees need dry ground: skip columns under the water surface and
      // surfaces that do not grow trees in the full-detail mesher.
      if (h <= input.seaLevel) continue;
      const biome = input.biomeNames[bio[c]] ?? '';
      const topState = lodBiomeTopState(biome, 'overworld');
      if (topState !== S.GRASS && topState !== S.MOSS && topState !== S.SNOW && topState !== S.PODZOL && topState !== S.MYCELIUM) continue;
      const placement = treeForColumn(input.seedNumber, wx, wz, biome);
      if (!placement) continue;
      const speciesIdx = TREE_SPECIES_INDEX[placement.species];
      if (speciesIdx === undefined) continue;
      const leafClass = TREE + speciesIdx;
      const logClass = TREE + TREE_LEAF_COUNT + speciesIdx;
      const logId = BLOCK[`${placement.species.toUpperCase()}_LOG` as keyof typeof BLOCK];
      const leafId = BLOCK[`${placement.species.toUpperCase()}_LEAVES` as keyof typeof BLOCK];
      let wrote = false;
      emitTree(placement, wx, h, wz, input.seedText, (x, y, z, id) => {
        const i = Math.floor((x - x0) / s) + 1;
        const k = Math.floor((z - z0) / s) + 1;
        const j = Math.floor((y - y0) / s);
        if (i < 0 || i >= P || k < 0 || k >= P || j < 0 || j >= ny) return;
        const vi = j * C + k * P + i;
        const cur = cls[vi];
        if (cur !== AIR) return;
        const treeClass = id === logId ? logClass : id === leafId ? leafClass : -1;
        if (treeClass < 0) return;
        let r = counts.get(vi);
        if (!r) counts.set(vi, (r = new Int32Array(4)));
        if (treeClass < TREE + TREE_LEAF_COUNT) {
          r[0]++;
          r[1] = treeClass;
        } else {
          r[2]++;
          r[3] = treeClass;
        }
        wrote = true;
      });
      if (wrote) placed++;
    }
  }
  for (const [vi, r] of counts) {
    const cur = cls[vi];
    if (cur !== AIR && cur !== WATER) continue;
    cls[vi] = r[2] > r[0] ? r[3] : r[0] ? r[1] : r[3];
  }
  return placed;
}

// ---- mesh -----------------------------------------------------------------------------------------------

// A face in the greedy mask: state (16 bits) | biome (8) << 16 | flags << 24.
const FLUID = 1 << 24;
const SKIRT = 1 << 25;
const WET = 1 << 26;
const EMIT = 1 << 27;
const GLASS = 1 << 28;
const HAS = 1 << 29;
const EDGE = 1 << 30;

let F: Uint32Array | null = null;
let F2: Uint16Array | null = null;
let MASK: Uint32Array | null = null;
let MASK2: Uint16Array | null = null;

const NRM = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;
const UAX = [
  [0, 0, 1],
  [0, 0, 1],
  [1, 0, 0],
  [1, 0, 0],
  [1, 0, 0],
  [1, 0, 0],
] as const;
const VAX = [
  [0, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0, 0, 1],
  [0, 1, 0],
  [0, 1, 0],
] as const;
const FULL = 0xff | (15 << 8);
const SIDES = [0, 1, 4, 5] as const;

export interface LodMeshInput {
  dim: LodDimension;
  /** Sea level for height readout: 63 Overworld, 32 Nether, 0 End. */
  seaLevel: number;
  /** Nether cut height (ignored in other dimensions). */
  cutY?: number;
  /** Top block state per biome id. */
  topState: Uint8Array;
  /** Canopy leaf state per biome id, or 255 for none. */
  canopy: Uint8Array;
  /** Frozen ocean/river biomes (ice sheet on water) per biome id. */
  frozen?: Uint8Array;
}

export interface LodNodeMesh {
  /** Three u32 words per quad: opaque quads first, then translucent ones. */
  quads: Uint32Array;
  /** Total quad count (opaque and translucent). */
  count: number;
  /** Translucent quad count at the end of `quads` (water, ice). */
  water: number;
  /** Surface height (block Y of the top face) per 32 x 32 column. */
  heights: Float32Array;
  /** Biome id per 32 x 32 column. */
  biomes: Uint8Array;
  /** World Y bounds of the drawn faces. */
  minY: number;
  maxY: number;
  /** World Y of voxel layer 0 (grid origin). */
  yBase: number;
}

/** Greedy mesh one voxel node into packed quads with AO and sky light. */
export function meshLodNode(v: LodVoxels, opts: LodMeshInput): LodNodeMesh {
  const { s, y0, ny, cls, bio, level: L } = v;
  const dim = opts.dim;
  const N = LOD_N;
  const sea = opts.seaLevel;
  const topStates = opts.topState;
  const canopyStates = opts.canopy;
  const frozenStates = opts.frozen;

  // Column tops: highest terrain voxel (biome readout, slopes, skirts).
  const topS = new Int16Array(C);
  for (let c = 0; c < C; c++) {
    let j = v.jHi;
    while (j >= 0 && cls[j * C + c] !== SOLID) j--;
    topS[c] = j;
  }
  const jCut = dim === 'nether' ? Math.floor(((opts.cutY ?? 100) + 1 - y0) / s - 0.5) : 1e9;
  let jT = v.jHi;
  for (let j = ny - 1; j > jT; j--) {
    let any = false;
    for (let c = 0; c < C && !any; c++) any = cls[j * C + c] >= TREE;
    if (any) {
      jT = j;
      break;
    }
  }
  const jA = Math.max(0, v.jLo - 1);
  const jB = jT;
  const R = jB - jA + 1;
  const at = (i: number, j: number, k: number): number =>
    j < 0
      ? SOLID
      : j >= ny
        ? AIR
        : cls[j * C + Math.max(0, Math.min(P - 1, k)) * P + Math.max(0, Math.min(P - 1, i))];
  const opaque = (c: number) => c === SOLID || c >= TREE;
  const hOf = (i: number, k: number) => y0 + (topS[k * P + i] + 1) * s;
  const hgrid = new Float32Array(N * N);
  const bgrid = new Uint8Array(N * N);
  let yMin = 1e9;
  let yMax = -1e9;
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < N; i++) {
      const c = (k + 1) * P + i + 1;
      const ts = topS[c];
      let tf = jB;
      while (tf >= 0 && (cls[tf * C + c] === AIR || cls[tf * C + c] >= TREE)) tf--;
      hgrid[k * N + i] = tf > ts ? Math.max(sea, y0 + (ts + 1) * s) : y0 + (ts + 1) * s;
      bgrid[k * N + i] = bio[c];
      if (tf > ts) {
        yMax = Math.max(yMax, sea);
        yMin = Math.min(yMin, sea - 1);
      }
    }
  }

  // Sky light of every open voxel: 15 under the open sky, a block less through
  // leaves and sideways; solid ground and wood are 0.
  const SL = new Uint8Array((R + 1) * C);
  SL.fill(15, R * C);
  for (let j = jB; j >= jA; j--) {
    const o = (j - jA) * C;
    const up = o + C;
    const row = j * C;
    for (let c = 0; c < C; c++) {
      const cl = cls[row + c];
      SL[o + c] = cl === SOLID || cl >= TREE + TREE_LEAF_COUNT ? 0 : cl >= TREE ? Math.max(0, SL[up + c] - s) : SL[up + c];
    }
    for (let k = 0; k < P; k++) {
      const r = o + k * P;
      const q = row + k * P;
      for (let i = 1; i < P; i++) if (cls[q + i] === AIR && SL[r + i - 1] - s > SL[r + i]) SL[r + i] = SL[r + i - 1] - s;
      for (let i = P - 2; i >= 0; i--) if (cls[q + i] === AIR && SL[r + i + 1] - s > SL[r + i]) SL[r + i] = SL[r + i + 1] - s;
    }
    for (let i = 0; i < P; i++) {
      for (let k = 1; k < P; k++) {
        const a = o + k * P + i;
        if (cls[row + k * P + i] === AIR && SL[a - P] - s > SL[a]) SL[a] = SL[a - P] - s;
      }
      for (let k = P - 2; k >= 0; k--) {
        const a = o + k * P + i;
        if (cls[row + k * P + i] === AIR && SL[a + P] - s > SL[a]) SL[a] = SL[a + P] - s;
      }
    }
  }

  // The Nether and the End have no sky light: all faces are lit, only AO shades.
  const light = (i: number, j: number, k: number): number =>
    dim !== 'overworld' || j > jB
      ? 15
      : j < jA
        ? 0
        : SL[(j - jA) * C + Math.max(0, Math.min(P - 1, k)) * P + Math.max(0, Math.min(P - 1, i))];
  const occ = (i: number, j: number, k: number) => (opaque(at(i, j, k)) ? 1 : 0);
  const shade = (d: number, ii: number, j: number, kk: number): number => {
    const n = NRM[d];
    const U = UAX[d];
    const V = VAX[d];
    const fi = ii + n[0];
    const fj = j + n[1];
    const fk = kk + n[2];
    let ao = 0;
    for (let b = 0; b < 2; b++) {
      for (let a = 0; a < 2; a++) {
        const du = 2 * a - 1;
        const dv = 2 * b - 1;
        const s1 = occ(fi + du * U[0], fj + du * U[1], fk + du * U[2]);
        const s2 = occ(fi + dv * V[0], fj + dv * V[1], fk + dv * V[2]);
        const cc = occ(fi + du * U[0] + dv * V[0], fj + du * U[1] + dv * V[1], fk + du * U[2] + dv * V[2]);
        ao |= (s1 && s2 ? 0 : 3 - s1 - s2 - cc) << (2 * (a + 2 * b));
      }
    }
    return ao | (light(fi, fj, fk) << 8);
  };

  const size = N * N * R;
  if (!F || F.length < size * 6) {
    F = new Uint32Array(size * 6);
    F2 = new Uint16Array(size * 6);
  }
  F.fill(0, 0, size * 6);
  const F1 = F;
  const F22 = F2!;
  const fi = (i: number, j: number, k: number) => ((j - jA) * N + k) * N + i;
  const tinted = (state: number) => lodStateTint(state) !== 0;
  const face = (state: number, b: number, flags: number) =>
    (state | (tinted(state) ? b << 16 : 0) | flags | HAS) >>> 0;

  // Chunk borders inside the node get skirts (levels 0-2 only).
  const skirtM = L <= 2 ? Math.max(8, 2 * s) : -1;
  const edgeOf = (d: number, i: number, k: number) =>
    d === 0 ? i === N - 1 : d === 1 ? i === 0 : d === 4 ? k === N - 1 : k === 0;
  const useCanopy = L > TREE_L || !v.trees;

  for (let k = 0; k < N; k++) {
    for (let i = 0; i < N; i++) {
      const ii = i + 1;
      const kk = k + 1;
      const c0 = kk * P + ii;
      const b = bio[c0];
      const own = topS[c0];
      const canopyState = useCanopy && canopyStates[b] !== 255 ? canopyStates[b] : -1;
      const low = SIDES.map((d) => Math.min(own, topS[(kk + NRM[d][2]) * P + ii + NRM[d][0]]) - 3);
      let run = -1;
      let top = 0;
      for (let j = jB; j >= jA; j--) {
        const c = at(ii, j, kk);
        const f = fi(i, j, k);
        if (c === AIR) {
          run = -1;
          continue;
        }
        if (c === WATER || c === LAVA) {
          run = -1;
          const above = at(ii, j + 1, kk);
          if (above === AIR || (above >= TREE && above < TREE + TREE_LEAF_COUNT)) {
            F1[2 * size + f] =
              c === LAVA
                ? face(S.LAVA, b, FLUID | EMIT)
                : frozenStates?.[b]
                  ? face(S.ICE, b, FLUID | GLASS)
                  : face(S.WATER, b, FLUID);
            F22[2 * size + f] = FULL;
          }
          continue;
        }
        let state: number;
        const tree = c >= TREE;
        const vTop = y0 + (j + 1) * s;
        if (tree) {
          run = -1;
          state = TREE_BLOCKS[c - TREE] ?? S.OAK_LEAVES;
        } else {
          run++;
          if (run === 0) {
            let surface = topStates[b] ?? (dim === 'overworld' ? S.GRASS : dim === 'nether' ? S.NETHERRACK : S.END_STONE);
            top = surface;
            state = canopyState >= 0 && at(ii, j + 1, kk) === AIR ? canopyState : surface;
            if (j >= jCut) {
              top = top === S.BASALT ? S.BASALT : S.NETHERRACK;
              state = top;
            }
          } else if (run * s < 4 || (run === 1 && s <= 4)) {
            state = underState(top, dim);
          } else {
            state = dim === 'nether' ? (top === S.BASALT ? S.BASALT : S.NETHERRACK) : dim === 'end' ? S.END_STONE : vTop <= 8 ? S.DEEPSLATE : S.STONE;
          }
        }
        let drawn = false;
        for (let d = 0; d < 6; d++) {
          const n = NRM[d];
          const nb = at(ii + n[0], j + n[1], kk + n[2]);
          let flags = -1;
          if (nb === AIR) flags = 0;
          else if (nb === WATER || nb === LAVA) flags = WET;
          else if (!tree && d !== 2 && d !== 3) {
            if (edgeOf(d, i, k) && j >= low[SIDES.indexOf(d as 0 | 1 | 4 | 5)]) flags = EDGE;
            else if (
              skirtM > 0 &&
              nb === SOLID &&
              (d === 0 ? v.x0 + (i + 1) * s : d === 1 ? v.x0 + i * s : d === 4 ? v.z0 + (k + 1) * s : v.z0 + k * s) % 16 === 0 &&
              vTop > Math.min(hOf(ii, kk), hOf(ii + n[0], kk + n[2])) - skirtM
            ) {
              flags = SKIRT;
            }
          }
          if (flags < 0) continue;
          F1[d * size + f] = face(state, b, flags);
          F22[d * size + f] = flags === SKIRT ? FULL : shade(d, ii, j, kk);
          drawn = true;
        }
        if (drawn) {
          yMin = Math.min(yMin, y0 + j * s);
          yMax = Math.max(yMax, vTop);
        }
      }
    }
  }

  // Greedy: per face direction and slice, rectangles of one state (biome,
  // flags and shading); opaque quads first, then translucent fluid tops.
  const opaqueQ: number[] = [];
  const glass: number[] = [];
  const emit = (d: number, x: number, y: number, z: number, w: number, hh: number, c: number, sh: number) => {
    const a =
      (x |
        (z << 5) |
        (y << 10) |
        (d << 18) |
        ((w - 1) << 21) |
        (c & FLUID ? 1 << 26 : 0) |
        (c & SKIRT ? 1 << 27 : 0) |
        (c & WET ? 1 << 28 : 0) |
        (c & EMIT ? 1 << 29 : 0) |
        (c & EDGE ? 1 << 30 : 0)) >>>
      0;
    const bw = ((hh - 1) | ((c & 0xffff) << 8) | (((c >>> 16) & 255) << 24)) >>> 0;
    (c & FLUID && !(c & EMIT) ? glass : opaqueQ).push(a, bw, sh);
  };
  const MS = N * Math.max(N, R);
  if (!MASK || MASK.length < MS) {
    MASK = new Uint32Array(MS);
    MASK2 = new Uint16Array(MS);
  }
  const M1 = MASK;
  const M2 = MASK2!;
  const greedy = (
    W: number,
    H: number,
    base: number,
    idx: (u: number, vv: number) => number,
    put: (u: number, vv: number, w: number, hh: number, c: number, sh: number) => void,
  ) => {
    for (let vv = 0; vv < H; vv++) {
      for (let u = 0; u < W; u++) {
        const q = base + idx(u, vv);
        M1[vv * W + u] = F1[q];
        M2[vv * W + u] = F22[q];
      }
    }
    for (let vv = 0; vv < H; vv++) {
      for (let u = 0; u < W; ) {
        const c = M1[vv * W + u];
        const sh = M2[vv * W + u];
        if (!c) {
          u++;
          continue;
        }
        let w = 1;
        while (u + w < W && M1[vv * W + u + w] === c && M2[vv * W + u + w] === sh) w++;
        let h = 1;
        grow: while (vv + h < H && h < 256) {
          for (let t = 0; t < w; t++) {
            if (M1[(vv + h) * W + u + t] !== c || M2[(vv + h) * W + u + t] !== sh) break grow;
          }
          h++;
        }
        for (let r = 0; r < h; r++) M1.fill(0, (vv + r) * W + u, (vv + r) * W + u + w);
        put(u, vv, w, h, c, sh);
        u += w;
      }
    }
  };
  for (let d = 0; d < 6; d++) {
    const base = d * size;
    if (d === 2 || d === 3) {
      for (let j = jA; j <= jB; j++) {
        greedy(
          N,
          N,
          base,
          (u, vv) => fi(u, j, vv),
          (u, vv, w, hh, c, sh) => emit(d, u, j, vv, w, hh, c, sh),
        );
      }
    } else if (d === 0 || d === 1) {
      for (let i = 0; i < N; i++) {
        greedy(
          N,
          R,
          base,
          (u, vv) => fi(i, vv + jA, u),
          (u, vv, w, hh, c, sh) => emit(d, i, vv + jA, u, w, hh, c, sh),
        );
      }
    } else {
      for (let k = 0; k < N; k++) {
        greedy(
          N,
          R,
          base,
          (u, vv) => fi(u, vv + jA, k),
          (u, vv, w, hh, c, sh) => emit(d, u, vv + jA, k, w, hh, c, sh),
        );
      }
    }
  }
  if (yMin > yMax) {
    yMin = y0;
    yMax = y0;
  }
  const quads = new Uint32Array(opaqueQ.length + glass.length);
  quads.set(opaqueQ);
  quads.set(glass, opaqueQ.length);
  return {
    quads,
    count: quads.length / 3,
    water: glass.length / 3,
    heights: hgrid,
    biomes: bgrid,
    minY: yMin,
    maxY: yMax,
    yBase: y0,
  };
}

function underState(top: number, dim: LodDimension): number {
  switch (top) {
    case S.GRASS:
    case S.SNOW:
    case S.MYCELIUM:
    case S.PODZOL:
    case S.MOSS:
      return S.DIRT;
    case S.SAND:
      return S.SANDSTONE;
    case S.RED_SAND:
      return S.RED_SANDSTONE;
    case S.MUD:
      return S.MUD;
    case S.GRAVEL:
      return S.GRAVEL;
    case S.TERRACOTTA:
      return S.TERRACOTTA;
    case S.CALCITE:
      return S.CALCITE;
    case S.PACKED_ICE:
      return S.PACKED_ICE;
    default:
      return dim === 'overworld' ? S.STONE : top;
  }
}

// ---- quadtree selection ---------------------------------------------------------------------------------

export interface LodNodeBounds {
  y0: number;
  y1: number;
}

export interface LodSelectionOptions {
  camera: { x: number; y: number; z: number };
  target: { x: number; z: number };
  far: number;
  /** Split factor: pxScale / wanted pixels per voxel. */
  splitK: number;
  /**
   * Built node bounds on the GPU (minY/maxY), true for a built node with
   * default heights, or false/undefined when the node is not built.
   */
  built: (ref: LodNodeRef) => boolean | LodNodeBounds | null | undefined;
  /**
   * True when every chunk inside this node is drawn at full detail. Nodes
   * wholly under exact chunks are neither drawn nor built.
   */
  covered?: (ref: LodNodeRef) => boolean;
}

export interface LodSelection {
  draw: LodNodeRef[];
  want: LodNodeRef[];
}

function rectDistance(px: number, pz: number, x0: number, z0: number, size: number): number {
  const dx = Math.max(x0 - px, 0, px - (x0 + size));
  const dz = Math.max(z0 - pz, 0, pz - (z0 + size));
  return Math.hypot(dx, dz);
}

/**
 * Quadtree selection around the camera. The coarsest level (2048-block
 * nodes) is visited within the far radius; a node splits into its four
 * children while one of its voxels would cover more than the wanted pixels
 * at its nearest point. A wanted node that is not built is stood in for by
 * its built parent (zooming in) or its four built children (zooming out), so
 * two levels never draw on top of each other.
 */
export function selectLodNodes(options: LodSelectionOptions): LodSelection {
  const { camera, target, far } = options;
  const ex = camera.x;
  const ey = camera.y;
  const ez = camera.z;
  const tx = target.x;
  const tz = target.z;
  const Lmax = LOD_LEVELS - 1;
  const Smax = lodSize(Lmax);
  const draw = new Map<string, LodNodeRef>();
  const want = new Map<string, LodNodeRef>();

  const boundsOf = (ref: LodNodeRef): LodNodeBounds | null => {
    const b = options.built(ref);
    if (!b) return null;
    return b === true ? { y0: 0, y1: 200 } : b;
  };

  const visit = (level: number, nx: number, nz: number, hasParent: boolean): (LodNodeRef[] | null) => {
    const size = lodSize(level);
    const x0 = nx * size;
    const z0 = nz * size;
    if (rectDistance(tx, tz, x0, z0, size) > far) return [];
    const self: LodNodeRef = { level, nx, nz };
    const dx = Math.max(x0 - ex, 0, ex - x0 - size);
    const dz = Math.max(z0 - ez, 0, ez - z0 - size);
    const dxz = Math.hypot(dx, dz);
    const bounds = boundsOf(self);
    const y1 = bounds ? bounds.y1 : 200;
    const y0 = bounds ? bounds.y0 : 0;
    const d = Math.hypot(dxz, Math.max(0, ey - y1, y0 - ey));
    if (level > 0 && d < options.splitK * lodVoxel(level)) {
      const parts: LodNodeRef[] = [];
      const ready = !!bounds;
      let all = true;
      for (let c = 0; c < 4; c++) {
        const p = visit(level - 1, nx * 2 + (c & 1), nz * 2 + (c >> 1), hasParent || ready);
        if (p === null) all = false;
        else parts.push(...p);
      }
      if (all) return parts;
      if (ready) return [self];
      return parts.length ? parts : null;
    }
    if (options.covered?.(self)) return [];
    if (bounds) return [self];
    const key = lodNodeKey(self);
    if (!want.has(key)) want.set(key, self);
    if (level > 0) {
      const kids: LodNodeRef[] = [];
      for (let c = 0; c < 4; c++) {
        const kid: LodNodeRef = { level: level - 1, nx: nx * 2 + (c & 1), nz: nz * 2 + (c >> 1) };
        if (boundsOf(kid)) kids.push(kid);
      }
      if (kids.length === 4) return kids;
    }
    return null;
  };

  for (let nz = Math.floor((tz - far) / Smax); nz <= Math.floor((tz + far) / Smax); nz++) {
    for (let nx = Math.floor((tx - far) / Smax); nx <= Math.floor((tx + far) / Smax); nx++) {
      const refs = visit(Lmax, nx, nz, false);
      if (refs) for (const ref of refs) draw.set(lodNodeKey(ref), ref);
    }
  }
  return { draw: [...draw.values()], want: [...want.values()] };
}
