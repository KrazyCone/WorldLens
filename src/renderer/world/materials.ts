import type { Rgb } from './blocks';

export const SEA_LEVEL = 63;

export type SurfaceKind = 'grass' | 'sand' | 'red_sand' | 'snow' | 'stone' | 'mycelium' | 'mud' | 'gravel' | 'moss' | 'water' | 'nether' | 'end';

export function surfaceKindForBiome(name: string, height: number): SurfaceKind {
  const biome = name.toLowerCase();
  if (height < SEA_LEVEL - 1) {
    if (biome.includes('lukewarm') || biome.includes('warm') || biome.includes('coral')) return 'sand';
    if (biome.includes('frozen') || biome.includes('cold') || biome.includes('deep')) return 'gravel';
    return 'sand';
  }
  if (biome.includes('nether') || biome.includes('basalt') || biome.includes('crimson') || biome.includes('warped') || biome.includes('soul_sand')) return 'nether';
  if (biome.includes('end') || biome.includes('void')) return 'end';
  if (biome.includes('desert') || biome.includes('beach')) return 'sand';
  if (biome.includes('badlands') || biome.includes('mesa')) return 'red_sand';
  if (biome.includes('snow') || biome.includes('frozen') || biome.includes('ice') || biome.includes('grove')) return 'snow';
  if (biome.includes('stony') || biome.includes('windswept') || biome.includes('peaks') || biome.includes('meadow')) return 'stone';
  if (biome.includes('mushroom')) return 'mycelium';
  if (biome.includes('mangrove') || biome.includes('swamp')) return 'moss';
  if (biome.includes('beach') || biome.includes('ocean')) return 'sand';
  if (biome.includes('jungle')) return 'grass';
  return 'grass';
}

const KIND_COLORS: Record<SurfaceKind, Rgb> = {
  grass: [96, 158, 58],
  sand: [220, 208, 160],
  red_sand: [189, 102, 33],
  snow: [240, 250, 251],
  stone: [128, 128, 128],
  mycelium: [124, 110, 116],
  mud: [72, 66, 60],
  gravel: [128, 124, 121],
  moss: [85, 120, 50],
  water: [45, 89, 200],
  nether: [97, 38, 38],
  end: [219, 222, 158],
};

export function surfaceColor(kind: SurfaceKind): Rgb {
  return KIND_COLORS[kind];
}

export function grassTint(biomeName: string): Rgb {
  const biome = biomeName.toLowerCase();
  if (biome.includes('swamp')) return [106, 112, 64];
  if (biome.includes('jungle')) return [80, 168, 55];
  if (biome.includes('savanna')) return [191, 183, 85];
  if (biome.includes('badlands') || biome.includes('desert')) return [153, 168, 76];
  if (biome.includes('snow') || biome.includes('frozen')) return [128, 180, 151];
  if (biome.includes('taiga') || biome.includes('old_growth')) return [104, 145, 106];
  if (biome.includes('cherry')) return [196, 186, 214];
  return [96, 158, 58];
}

/** Shade a color for a vertical face (used by the 3D terrain mesher). */
export function shade(rgb: Rgb, factor: number): Rgb {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor))),
  ];
}

export function cssColor(rgb: Rgb, alpha = 1): string {
  return alpha >= 1 ? `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
}
