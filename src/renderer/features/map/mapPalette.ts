/**
 * 2D map palette and pixel painter, adapted from an MIT-licensed map
 * renderer (see THIRD_PARTY_NOTICES.md).
 *
 * The seed map is flat biome colour from the `MAP_COLORS` table, with three
 * depth steps for ground below sea level (`mapShade`). There is no hill
 * shading and no water/biome colour mixing: every pixel is the colour of the
 * biome sampled at that point at every zoom level.
 */
import type { Dimension } from '../../../shared/types';

export const MAP_SEA = 63;
export const MAP_MINY = -64;
/** Default Nether cut: the map samples the floor below Y 100, or the cut where solid. */
export const MAP_NETHER_CUT = 100;
/** Map void colour for End columns with no terrain. */
export const END_VOID: [number, number, number] = [16, 12, 22];
const DEFAULT_COLOR: [number, number, number] = [128, 128, 128];

export type Rgb = [number, number, number];

/** Biome colour table, one RGB triple per biome name. */
export const MAP_COLORS: Record<string, Rgb> = {
  ocean: [0, 0, 112],
  deep_ocean: [0, 0, 80],
  beach: [250, 222, 85],
  plains: [141, 179, 96],
  forest: [5, 102, 33],
  desert: [250, 148, 24],
  snowy_plains: [255, 255, 255],
  taiga: [11, 102, 89],
  stony_peaks: [123, 143, 116],
  river: [0, 0, 255],
  frozen_ocean: [112, 112, 214],
  deep_frozen_ocean: [64, 64, 144],
  cold_ocean: [32, 32, 112],
  deep_cold_ocean: [32, 32, 56],
  lukewarm_ocean: [0, 0, 144],
  deep_lukewarm_ocean: [0, 0, 64],
  warm_ocean: [0, 0, 172],
  frozen_river: [160, 160, 255],
  mushroom_fields: [255, 0, 255],
  stony_shore: [162, 162, 132],
  snowy_beach: [250, 240, 192],
  swamp: [7, 249, 178],
  mangrove_swamp: [44, 204, 142],
  windswept_hills: [96, 96, 96],
  windswept_gravelly_hills: [136, 136, 136],
  windswept_forest: [80, 112, 80],
  windswept_savanna: [229, 218, 135],
  snowy_taiga: [49, 85, 74],
  old_growth_pine_taiga: [89, 102, 81],
  old_growth_spruce_taiga: [129, 142, 121],
  birch_forest: [48, 116, 68],
  old_growth_birch_forest: [88, 156, 108],
  dark_forest: [64, 81, 26],
  pale_garden: [105, 109, 99],
  flower_forest: [45, 142, 73],
  sunflower_plains: [181, 219, 136],
  meadow: [96, 164, 69],
  grove: [71, 114, 108],
  snowy_slopes: [196, 196, 196],
  jagged_peaks: [220, 220, 200],
  frozen_peaks: [176, 179, 206],
  ice_spikes: [180, 220, 220],
  savanna: [189, 178, 95],
  savanna_plateau: [167, 157, 100],
  jungle: [83, 123, 9],
  sparse_jungle: [98, 139, 23],
  bamboo_jungle: [118, 142, 20],
  badlands: [217, 69, 21],
  wooded_badlands: [176, 151, 101],
  eroded_badlands: [255, 109, 61],
  cherry_grove: [255, 145, 200],
  dripstone_caves: [78, 48, 18],
  lush_caves: [40, 60, 0],
  deep_dark: [3, 31, 41],
  sulfur_caves: [190, 180, 60],
  dappled_forest: [200, 110, 40],
  ice_caves: [150, 200, 230],
  nether_wastes: [191, 59, 59],
  soul_sand_valley: [94, 56, 48],
  crimson_forest: [221, 8, 8],
  warped_forest: [73, 144, 123],
  basalt_deltas: [64, 54, 54],
  the_end: [128, 128, 255],
  end_highlands: [181, 181, 255],
  end_midlands: [150, 150, 230],
  small_end_islands: [100, 100, 200],
  end_barrens: [110, 110, 170],
};

/**
 * Older Minecraft versions report older biome names (cubiomes `biome2str`).
 * Fold them onto the colour table so a 1.14 map uses the same colours as a
 * modern map.
 */
export const LEGACY_BIOME_COLORS: Record<string, string> = {
  mountains: 'windswept_hills',
  wooded_mountains: 'windswept_forest',
  gravelly_mountains: 'windswept_gravelly_hills',
  modified_gravelly_mountains: 'windswept_gravelly_hills',
  mountain_edge: 'windswept_hills',
  snowy_tundra: 'snowy_plains',
  snowy_mountains: 'jagged_peaks',
  mushroom_field_shore: 'mushroom_fields',
  stone_shore: 'stony_shore',
  desert_hills: 'desert',
  desert_lakes: 'desert',
  wooded_hills: 'forest',
  taiga_hills: 'taiga',
  jungle_hills: 'jungle',
  modified_jungle: 'jungle',
  jungle_edge: 'sparse_jungle',
  modified_jungle_edge: 'sparse_jungle',
  birch_forest_hills: 'birch_forest',
  tall_birch_forest: 'old_growth_birch_forest',
  tall_birch_hills: 'old_growth_birch_forest',
  dark_forest_hills: 'dark_forest',
  snowy_taiga_hills: 'snowy_taiga',
  snowy_taiga_mountains: 'snowy_taiga',
  giant_tree_taiga: 'old_growth_pine_taiga',
  giant_tree_taiga_hills: 'old_growth_pine_taiga',
  giant_spruce_taiga: 'old_growth_spruce_taiga',
  giant_spruce_taiga_hills: 'old_growth_spruce_taiga',
  wooded_badlands_plateau: 'wooded_badlands',
  modified_wooded_badlands_plateau: 'wooded_badlands',
  badlands_plateau: 'badlands',
  modified_badlands_plateau: 'eroded_badlands',
  swamp_hills: 'swamp',
  shattered_savanna: 'windswept_savanna',
  shattered_savanna_plateau: 'windswept_savanna',
  deep_warm_ocean: 'deep_lukewarm_ocean',
  // 1.7-1.12 names that cubiomes still may report.
  ice_plains: 'snowy_plains',
  ice_mountains: 'jagged_peaks',
  extreme_hills: 'windswept_hills',
  extreme_hills_plus: 'windswept_forest',
  extreme_hills_edge: 'windswept_hills',
  roofed_forest: 'dark_forest',
  mega_taiga: 'old_growth_pine_taiga',
  mesa: 'badlands',
  mesa_plateau: 'badlands',
  mesa_plateau_f: 'wooded_badlands',
  swampland: 'swamp',
  mushroom_island: 'mushroom_fields',
  mushroom_island_shore: 'mushroom_fields',
  cold_taiga: 'snowy_taiga',
  cold_taiga_hills: 'snowy_taiga',
};

/** Colour for a biome name (modern name, then legacy alias), or null. */
export function mapBiomeColor(name: string): Rgb | null {
  const key = name.toLowerCase().replace(/^minecraft:/, '').trim();
  const direct = MAP_COLORS[key];
  if (direct) return direct;
  const alias = LEGACY_BIOME_COLORS[key];
  return alias ? MAP_COLORS[alias] ?? null : null;
}

export interface MapPalette {
  /** One colour per biome id, indexed by the id cubiomes reports. */
  colors: Rgb[];
}

/** Build the palette for an open world from its biome-name table. */
export function buildMapPalette(biomeNames: string[]): MapPalette {
  return {
    colors: biomeNames.map((name) => mapBiomeColor(name) ?? DEFAULT_COLOR),
  };
}

/** Water depth steps below sea level. */
export function mapShade(h: number, sea = MAP_SEA): number {
  return h >= sea - 1 ? 1 : h >= sea - 15 ? 0.94 : h >= sea - 27 ? 0.86 : 0.78;
}

/**
 * Far-out levels fade a little: 1 at 256 blocks per pixel, then 0.9, 0.8,
 * ... down to 0.4.
 */
export function mapAlpha(bpp: number): number {
  return Math.max(0.4, Math.min(1, 1 - Math.log2(bpp / 256) * 0.1));
}

/** Bilinear height at pixel (i, j) of a map tile from its 9 x 9 height grid. */
export function mapTileHeight(heights: Float32Array, hg: number, i: number, j: number): number {
  const fx = Math.min(hg - 1.001, i / 8);
  const fz = Math.min(hg - 1.001, j / 8);
  const a = Math.floor(fx);
  const b = Math.floor(fz);
  const u = fx - a;
  const w = fz - b;
  return (
    (heights[b * hg + a] * (1 - u) + heights[b * hg + a + 1] * u) * (1 - w) +
    (heights[(b + 1) * hg + a] * (1 - u) + heights[(b + 1) * hg + a + 1] * u) * w
  );
}

/**
 * Paint one 64 x 64 tile with flat biome colours and optional water depth
 * steps. `heights` is the coarse grid every 8 pixels (size / 8 + 1 square)
 * or null for dimensions without surface heights.
 */
export function paintMapTile(
  palette: MapPalette,
  ids: Int32Array | Uint8Array,
  heights: Float32Array | null,
  hg: number,
  size: number,
  dimension: Dimension,
): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(size * size * 4);
  const colors = palette.colors;
  const sea = dimension === 'overworld' ? MAP_SEA : -1000;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const h = heights ? mapTileHeight(heights, hg, i, j) : 0;
      const id = ids[j * size + i];
      const c =
        dimension === 'end' && heights && h <= MAP_MINY + 1
          ? END_VOID
          : colors[id] ?? DEFAULT_COLOR;
      const s = mapShade(h, sea);
      const o = (j * size + i) * 4;
      px[o] = c[0] * s;
      px[o + 1] = c[1] * s;
      px[o + 2] = c[2] * s;
      px[o + 3] = 255;
    }
  }
  return px;
}
