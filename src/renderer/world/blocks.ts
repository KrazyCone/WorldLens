export type Rgb = [number, number, number];

const COLORS: Record<string, Rgb> = {
  air: [0, 0, 0],
  cave_air: [0, 0, 0],
  void_air: [0, 0, 0],
  stone: [125, 125, 125],
  smooth_stone: [158, 158, 158],
  granite: [149, 103, 85],
  polished_granite: [154, 106, 88],
  diorite: [188, 188, 190],
  polished_diorite: [192, 193, 194],
  andesite: [136, 136, 137],
  polished_andesite: [132, 134, 133],
  deepslate: [80, 80, 85],
  cobbled_deepslate: [77, 77, 80],
  tuff: [108, 109, 102],
  calcite: [223, 224, 220],
  dripstone_block: [134, 107, 92],
  dirt: [134, 96, 67],
  coarse_dirt: [119, 85, 59],
  rooted_dirt: [144, 103, 76],
  grass_block: [96, 154, 60],
  podzol: [91, 63, 24],
  mycelium: [111, 99, 105],
  mud: [60, 57, 60],
  clay: [160, 166, 179],
  gravel: [131, 127, 126],
  sand: [219, 207, 163],
  red_sand: [190, 102, 33],
  sandstone: [216, 203, 155],
  red_sandstone: [181, 97, 31],
  bedrock: [50, 50, 50],
  water: [45, 89, 200],
  flowing_water: [45, 89, 200],
  lava: [207, 91, 19],
  ice: [145, 183, 253],
  packed_ice: [141, 180, 250],
  blue_ice: [116, 167, 253],
  snow: [249, 254, 254],
  snow_block: [240, 251, 251],
  powder_snow: [248, 253, 253],
  obsidian: [21, 18, 30],
  crying_obsidian: [32, 16, 60],
  netherrack: [97, 38, 38],
  soul_sand: [81, 62, 50],
  soul_soil: [75, 57, 46],
  nether_bricks: [44, 21, 26],
  basalt: [73, 72, 77],
  smooth_basalt: [84, 84, 88],
  blackstone: [42, 35, 40],
  gilded_blackstone: [55, 42, 34],
  magma_block: [142, 63, 31],
  glowstone: [201, 156, 92],
  end_stone: [219, 222, 158],
  end_stone_bricks: [218, 224, 162],
  purpur_block: [169, 125, 169],
  amethyst_block: [133, 97, 191],
  budding_amethyst: [140, 108, 194],
  moss_block: [89, 109, 45],
  mossy_cobblestone: [110, 118, 94],
  cobblestone: [122, 122, 122],
  smooth_basalt_dark: [70, 70, 74],
  brick_block: [150, 97, 83],
  terracotta: [152, 94, 67],
  white_terracotta: [209, 178, 161],
  orange_terracotta: [161, 83, 37],
  yellow_terracotta: [186, 133, 35],
  brown_terracotta: [77, 51, 35],
  red_terracotta: [143, 61, 46],
  light_gray_terracotta: [135, 106, 97],
  oak_planks: [162, 130, 78],
  spruce_planks: [114, 84, 48],
  birch_planks: [192, 175, 121],
  jungle_planks: [160, 115, 80],
  acacia_planks: [168, 90, 50],
  dark_oak_planks: [66, 43, 20],
  mangrove_planks: [117, 54, 48],
  cherry_planks: [226, 178, 172],
  bamboo_planks: [193, 172, 80],
  oak_log: [109, 85, 50],
  spruce_log: [58, 37, 16],
  birch_log: [216, 215, 210],
  jungle_log: [86, 66, 27],
  acacia_log: [103, 96, 86],
  dark_oak_log: [60, 46, 26],
  cherry_log: [54, 33, 39],
  oak_leaves: [72, 128, 45],
  spruce_leaves: [52, 91, 52],
  birch_leaves: [111, 144, 72],
  jungle_leaves: [58, 128, 33],
  acacia_leaves: [88, 123, 39],
  dark_oak_leaves: [57, 100, 36],
  cherry_leaves: [228, 168, 189],
  azalea_leaves: [91, 130, 47],
  glass: [200, 220, 235],
  coal_ore: [79, 79, 79],
  iron_ore: [136, 124, 112],
  copper_ore: [120, 112, 97],
  gold_ore: [145, 128, 80],
  redstone_ore: [116, 62, 62],
  lapis_ore: [70, 89, 137],
  diamond_ore: [104, 139, 143],
  emerald_ore: [81, 145, 88],
  nether_gold_ore: [107, 53, 35],
  nether_quartz_ore: [120, 90, 85],
  ancient_debris: [93, 63, 56],
  deepslate_coal_ore: [60, 60, 60],
  deepslate_iron_ore: [104, 100, 96],
  deepslate_copper_ore: [93, 88, 80],
  deepslate_gold_ore: [104, 89, 55],
  deepslate_redstone_ore: [92, 47, 47],
  deepslate_lapis_ore: [57, 67, 94],
  deepslate_diamond_ore: [80, 106, 110],
  deepslate_emerald_ore: [60, 103, 66],
  copper_block: [192, 107, 79],
  iron_block: [220, 220, 220],
  gold_block: [247, 214, 80],
  diamond_block: [103, 219, 213],
  emerald_block: [42, 203, 87],
  redstone_block: [175, 24, 24],
  lapis_block: [30, 67, 140],
  coal_block: [16, 16, 16],
  netherite_block: [66, 61, 63],
  raw_iron_block: [166, 135, 107],
  raw_copper_block: [154, 105, 79],
  raw_gold_block: [221, 169, 46],
  quartz_block: [235, 229, 222],
  smooth_quartz: [231, 226, 219],
  iron_bars: [90, 90, 90],
  glass_pane: [200, 220, 235],
  bookshelf: [117, 93, 60],
  crafting_table: [128, 93, 57],
  furnace: [110, 110, 110],
  chest: [140, 105, 52],
  hay_block: [166, 140, 36],
  pumpkin: [199, 125, 26],
  melon: [111, 155, 33],
  cactus: [85, 127, 50],
  sugar_cane: [137, 178, 90],
  short_grass: [110, 160, 70],
  tall_grass: [110, 160, 70],
  fern: [110, 160, 70],
  dandelion: [190, 180, 50],
  poppy: [170, 50, 50],
  dead_bush: [110, 84, 40],
  lily_pad: [70, 130, 60],
  mushroom_block: [187, 164, 143],
  red_mushroom_block: [200, 46, 46],
  brown_mushroom_block: [149, 111, 82],
  red_mushroom: [200, 46, 46],
  brown_mushroom: [149, 111, 82],
  sponge: [195, 192, 75],
  wool: [230, 230, 230],
  white_wool: [233, 236, 236],
  orange_wool: [240, 118, 19],
  magenta_wool: [189, 68, 179],
  light_blue_wool: [58, 175, 217],
  yellow_wool: [248, 198, 39],
  lime_wool: [112, 185, 25],
  pink_wool: [237, 141, 172],
  gray_wool: [62, 68, 71],
  light_gray_wool: [142, 142, 134],
  cyan_wool: [21, 137, 145],
  purple_wool: [121, 42, 172],
  blue_wool: [53, 57, 157],
  brown_wool: [114, 71, 40],
  green_wool: [84, 109, 27],
  red_wool: [161, 39, 34],
  black_wool: [20, 21, 25],
  scaffolding: [172, 140, 84],
  farmland: [95, 63, 35],
  pumpkin_stem: [150, 150, 60],
  torch: [255, 200, 90],
  lantern: [255, 190, 80],
  sea_lantern: [190, 220, 210],
  shroomlight: [240, 146, 70],
  ochre_froglight: [250, 246, 220],
  verdant_froglight: [180, 210, 140],
  pearlescent_froglight: [250, 210, 230],
};

const ORE_PATTERN = /(_ore$|^ancient_debris$|_debris$)/;

export function normalizeBlockName(name: string): string {
  const stripped = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
  return stripped.replace(/\[.*?\]$/, '');
}

export function prettyBlockName(name: string): string {
  return normalizeBlockName(name)
    .split('_')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function hashColor(name: string): Rgb {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = (hash >>> 0) % 360;
  const sat = 0.28 + (((hash >>> 9) & 0xff) / 255) * 0.22;
  const light = 0.38 + (((hash >>> 17) & 0xff) / 255) * 0.18;
  return hslToRgb(hue, sat, light);
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function blockColor(name: string): Rgb {
  const base = normalizeBlockName(name);
  const known = COLORS[base];
  if (known) return known;
  const deepMatch = base.match(/^deepslate_(.+)$/);
  if (deepMatch) {
    const inner = blockColor(deepMatch[1]);
    return [Math.round(inner[0] * 0.72), Math.round(inner[1] * 0.72), Math.round(inner[2] * 0.78)];
  }
  const waxed = base.replace(/^waxed_/, '');
  if (waxed !== base) return blockColor(waxed);
  if (base.startsWith('polished_')) return blockColor(base.slice(9));
  if (base.endsWith('_planks')) return blockColor('oak_planks');
  if (base.endsWith('_log') || base.endsWith('_wood')) return blockColor('oak_log');
  if (base.endsWith('_leaves')) return blockColor('oak_leaves');
  if (base.endsWith('_wool') || base.endsWith('_concrete') || base.endsWith('_stained_glass')) return hashColor(base);
  if (base.endsWith('_terracotta')) return blockColor('terracotta');
  if (base.endsWith('_ore')) return hashColor(base);
  return hashColor(base);
}

export function isAirBlock(name: string): boolean {
  const base = normalizeBlockName(name);
  return base === 'air' || base === 'cave_air' || base === 'void_air';
}

export function isWaterBlock(name: string): boolean {
  const base = normalizeBlockName(name);
  return base === 'water' || base === 'flowing_water' || base === 'bubble_column';
}

export function isLavaBlock(name: string): boolean {
  const base = normalizeBlockName(name);
  return base === 'lava' || base === 'flowing_lava';
}

export function isTransparentBlock(name: string): boolean {
  const base = normalizeBlockName(name);
  return (
    isAirBlock(base) ||
    isWaterBlock(base) ||
    base === 'glass' ||
    base === 'glass_pane' ||
    base.endsWith('_leaves') ||
    base === 'short_grass' ||
    base === 'tall_grass' ||
    base === 'fern' ||
    base === 'torch' ||
    base === 'lantern' ||
    base === 'iron_bars' ||
    base === 'vine' ||
    base === 'ladder' ||
    base === 'scaffolding' ||
    base === 'snow' ||
    base.endsWith('_door') ||
    base.endsWith('_trapdoor') ||
    base.endsWith('_fence') ||
    base.endsWith('_fence_gate') ||
    base.endsWith('_sign') ||
    base.endsWith('_carpet') ||
    base.endsWith('_slab')
  );
}

export function isOreBlock(name: string): boolean {
  const base = normalizeBlockName(name);
  return ORE_PATTERN.test(base);
}

const GEM_ORES: Record<string, Rgb> = {
  coal_ore: [40, 40, 40],
  deepslate_coal_ore: [30, 30, 30],
  iron_ore: [199, 162, 127],
  deepslate_iron_ore: [180, 145, 110],
  copper_ore: [196, 116, 76],
  deepslate_copper_ore: [170, 100, 66],
  gold_ore: [247, 205, 80],
  deepslate_gold_ore: [220, 180, 60],
  redstone_ore: [230, 40, 40],
  deepslate_redstone_ore: [200, 30, 30],
  lapis_ore: [40, 90, 210],
  deepslate_lapis_ore: [34, 78, 180],
  diamond_ore: [90, 240, 220],
  deepslate_diamond_ore: [80, 210, 195],
  emerald_ore: [40, 230, 100],
  deepslate_emerald_ore: [34, 200, 90],
  nether_gold_ore: [240, 190, 60],
  nether_quartz_ore: [240, 230, 220],
  ancient_debris: [150, 80, 60],
};

export function oreHighlightColor(name: string): Rgb {
  const base = normalizeBlockName(name);
  return GEM_ORES[base] ?? blockColor(base);
}

export const VANILLA_ORES = [
  'coal_ore',
  'deepslate_coal_ore',
  'iron_ore',
  'deepslate_iron_ore',
  'copper_ore',
  'deepslate_copper_ore',
  'gold_ore',
  'deepslate_gold_ore',
  'redstone_ore',
  'deepslate_redstone_ore',
  'lapis_ore',
  'deepslate_lapis_ore',
  'diamond_ore',
  'deepslate_diamond_ore',
  'emerald_ore',
  'deepslate_emerald_ore',
  'nether_gold_ore',
  'nether_quartz_ore',
  'ancient_debris',
];

/** Engine ore ids use short names such as `ore_diamond`; map them to blocks. */
export function oreIdToBlock(ore: string): string {
  const map: Record<string, string> = {
    ore_coal: 'coal_ore',
    ore_coal_lower: 'coal_ore',
    ore_coal_upper: 'coal_ore',
    ore_iron: 'iron_ore',
    ore_iron_small: 'iron_ore',
    ore_iron_middle: 'iron_ore',
    ore_iron_upper: 'iron_ore',
    ore_copper: 'copper_ore',
    ore_copper_large: 'copper_ore',
    ore_gold: 'gold_ore',
    ore_gold_lower: 'gold_ore',
    ore_gold_extra: 'gold_ore',
    ore_gold_nether: 'nether_gold_ore',
    ore_redstone: 'redstone_ore',
    ore_redstone_lower: 'redstone_ore',
    ore_lapis: 'lapis_ore',
    ore_lapis_buried: 'lapis_ore',
    ore_diamond: 'diamond_ore',
    ore_diamond_large: 'diamond_ore',
    ore_diamond_medium: 'diamond_ore',
    ore_diamond_buried: 'diamond_ore',
    ore_emerald: 'emerald_ore',
    ore_quartz: 'nether_quartz_ore',
    ore_debris_small: 'ancient_debris',
    ore_debris_large: 'ancient_debris',
  };
  return map[ore] ?? normalizeBlockName(ore);
}
