import { blockColor, normalizeBlockName, type Rgb } from '../../world/blocks';
import { grassTint } from '../../world/materials';

export type TintKind = 'grass' | 'foliage' | null;
export type PlantSpecies =
  | 'short_grass'
  | 'fern'
  | 'tall_grass'
  | 'dandelion'
  | 'poppy'
  | 'cornflower'
  | 'oxeye_daisy'
  | 'azure_bluet'
  | 'allium'
  | 'red_tulip'
  | 'orange_tulip'
  | 'white_tulip'
  | 'pink_tulip'
  | 'lily_of_the_valley';
export type LiquidKind = 'water' | 'lava' | null;

export interface BlockTextures {
  top: string;
  side: string;
  bottom: string;
}

export interface BlockDef {
  id: number;
  key: string;
  name: string;
  textures: BlockTextures;
  tint: TintKind;
  /** Opaque for face culling. Leaves are opaque even though their texture has holes. */
  opaque: boolean;
  liquid: LiquidKind;
  /** Drawn as a two-plane cross inside its block instead of a cube. */
  plant: boolean;
}

type DefSeed = Omit<BlockDef, 'id'>;

const SEEDS: DefSeed[] = [];

function add(
  key: string,
  name: string,
  textures: string | Partial<BlockTextures>,
  options: { tint?: TintKind; opaque?: boolean; liquid?: LiquidKind; plant?: boolean } = {},
) {
  const sides: BlockTextures =
    typeof textures === 'string'
      ? { top: textures, side: textures, bottom: textures }
      : { top: textures.top ?? textures.side ?? '', side: textures.side ?? '', bottom: textures.bottom ?? textures.side ?? '' };
  SEEDS.push({
    key,
    name,
    textures: sides,
    tint: options.tint ?? null,
    opaque: options.opaque ?? true,
    liquid: options.liquid ?? null,
    plant: options.plant ?? false,
  });
}

// Air is always id 0; everything else gets a compact id.
SEEDS.push({
  key: 'AIR',
  name: 'air',
  textures: { top: '', side: '', bottom: '' },
  tint: null,
  opaque: false,
  liquid: null,
  plant: false,
});

add('WATER', 'water', 'water_still', { opaque: false, liquid: 'water' });
add('LAVA', 'lava', 'lava_still', { opaque: false, liquid: 'lava' });
add('BEDROCK', 'bedrock', 'bedrock');
add('STONE', 'stone', 'stone');
add('DEEPSLATE', 'deepslate', { top: 'deepslate_top', side: 'deepslate', bottom: 'deepslate_top' });
add('DIRT', 'dirt', 'dirt');
add('GRASS', 'grass_block', { top: 'grass_block_top', side: 'grass_block_side', bottom: 'dirt' }, { tint: 'grass' });
add('SAND', 'sand', 'sand');
add('RED_SAND', 'red_sand', 'red_sand');
add('GRAVEL', 'gravel', 'gravel');
add('SNOW_BLOCK', 'snow_block', 'snow');
add('MYCELIUM', 'mycelium', { top: 'mycelium_top', side: 'mycelium_side', bottom: 'dirt' });
add('PODZOL', 'podzol', { top: 'podzol_top', side: 'podzol_side', bottom: 'dirt' });
add('MOSS', 'moss_block', 'moss_block');
add('MUD', 'mud', 'mud');
add('CLAY', 'clay', 'clay');
add('NETHERRACK', 'netherrack', 'netherrack');
add('END_STONE', 'end_stone', 'end_stone');
add('OBSIDIAN', 'obsidian', 'obsidian');
add('ICE', 'ice', 'ice');
add('PACKED_ICE', 'packed_ice', 'packed_ice');
add('SANDSTONE', 'sandstone', { top: 'sandstone_top', side: 'sandstone', bottom: 'sandstone_bottom' });
add('RED_SANDSTONE', 'red_sandstone', { top: 'red_sandstone_top', side: 'red_sandstone', bottom: 'red_sandstone_bottom' });
add('TERRACOTTA', 'terracotta', 'terracotta');
add('COBBLESTONE', 'cobblestone', 'cobblestone');
add('MOSSY_COBBLESTONE', 'mossy_cobblestone', 'mossy_cobblestone');
add('STONE_BRICKS', 'stone_bricks', 'stone_bricks');
add('COBBLED_DEEPSLATE', 'cobbled_deepslate', 'cobbled_deepslate');
add('TUFF', 'tuff', 'tuff');
add('OAK_PLANKS', 'oak_planks', { top: 'oak_planks', side: 'oak_planks', bottom: 'oak_planks' });
add('SPRUCE_PLANKS', 'spruce_planks', 'spruce_planks');
add('BIRCH_PLANKS', 'birch_planks', 'birch_planks');
add('DARK_OAK_PLANKS', 'dark_oak_planks', 'dark_oak_planks');
add('GLASS', 'glass', 'glass', { opaque: true });
add('NETHER_BRICKS', 'nether_bricks', 'nether_bricks');
add('PRISMARINE', 'prismarine', 'prismarine');
add('DARK_PRISMARINE', 'dark_prismarine', 'dark_prismarine');
add('SEA_LANTERN', 'sea_lantern', 'sea_lantern');
add('SOUL_SAND', 'soul_sand', 'soul_sand');
add('BASALT', 'basalt', { top: 'basalt_top', side: 'basalt_side', bottom: 'basalt_top' });
add('BLACKSTONE', 'blackstone', { top: 'blackstone_top', side: 'blackstone', bottom: 'blackstone_top' });
add('MAGMA', 'magma_block', 'magma');
add('GLOWSTONE', 'glowstone', 'glowstone');
add('CRIMSON_NYLIUM', 'crimson_nylium', { top: 'crimson_nylium', side: 'crimson_nylium_side', bottom: 'netherrack' });
add('WARPED_NYLIUM', 'warped_nylium', { top: 'warped_nylium', side: 'warped_nylium_side', bottom: 'netherrack' });
add('CRIMSON_STEM', 'crimson_stem', { top: 'crimson_stem_top', side: 'crimson_stem', bottom: 'crimson_stem_top' });
add('WARPED_STEM', 'warped_stem', { top: 'warped_stem_top', side: 'warped_stem', bottom: 'warped_stem_top' });
add('NETHER_WART_BLOCK', 'nether_wart_block', 'nether_wart_block');
add('WARPED_WART_BLOCK', 'warped_wart_block', 'warped_wart_block');
add('SHROOMLIGHT', 'shroomlight', 'shroomlight');
add('PURPUR_BLOCK', 'purpur_block', 'purpur_block');
add('END_STONE_BRICKS', 'end_stone_bricks', 'end_stone_bricks');
add('AMETHYST', 'amethyst_block', 'amethyst_block');
add('BUDDING_AMETHYST', 'budding_amethyst', 'budding_amethyst');
add('CALCITE', 'calcite', 'calcite');
add('SMOOTH_BASALT', 'smooth_basalt', 'smooth_basalt');
add('CACTUS', 'cactus', { top: 'cactus_top', side: 'cactus_side', bottom: 'cactus_bottom' });

// Decorative ground cover generated on grass and moss surfaces. These use
// cross geometry, real game textures and the biome grass tint.
add('SHORT_GRASS', 'short_grass', 'short_grass', { tint: 'grass', opaque: false, plant: true });
add('FERN', 'fern', 'fern', { tint: 'grass', opaque: false, plant: true });
add('TALL_GRASS', 'tall_grass', 'tall_grass_bottom', { tint: 'grass', opaque: false, plant: true });
add('TALL_GRASS_TOP', 'tall_grass_top', 'tall_grass_top', { tint: 'grass', opaque: false, plant: true });
const FLOWERS = [
  'dandelion',
  'poppy',
  'cornflower',
  'oxeye_daisy',
  'azure_bluet',
  'allium',
  'red_tulip',
  'orange_tulip',
  'white_tulip',
  'pink_tulip',
  'lily_of_the_valley',
] as const;
for (const flower of FLOWERS) add(flower.toUpperCase(), flower, flower, { opaque: false, plant: true });

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'cherry', 'mangrove'] as const;
type Wood = (typeof WOODS)[number];

for (const wood of WOODS) {
  add(wood.toUpperCase() + '_LOG', `${wood}_log`, { top: `${wood}_log_top`, side: `${wood}_log`, bottom: `${wood}_log_top` });
}
for (const wood of WOODS) {
  add(wood.toUpperCase() + '_LEAVES', `${wood}_leaves`, `${wood}_leaves`, {
    tint: wood === 'cherry' ? null : 'foliage',
  });
}

const WOOL_COLORS = [
  'white',
  'orange',
  'magenta',
  'light_blue',
  'yellow',
  'lime',
  'pink',
  'gray',
  'light_gray',
  'cyan',
  'purple',
  'blue',
  'brown',
  'green',
  'red',
  'black',
] as const;
for (const color of WOOL_COLORS) {
  add(`${color.toUpperCase()}_WOOL`, `${color}_wool`, `${color}_wool`);
}

const ORES = [
  'coal',
  'iron',
  'copper',
  'gold',
  'redstone',
  'lapis',
  'diamond',
  'emerald',
] as const;
for (const ore of ORES) {
  add(`${ore.toUpperCase()}_ORE`, `${ore}_ore`, `${ore}_ore`);
  add(`DEEPSLATE_${ore.toUpperCase()}_ORE`, `deepslate_${ore}_ore`, `deepslate_${ore}_ore`);
}
add('NETHER_GOLD_ORE', 'nether_gold_ore', 'nether_gold_ore');
add('NETHER_QUARTZ_ORE', 'nether_quartz_ore', 'nether_quartz_ore');
add('ANCIENT_DEBRIS', 'ancient_debris', { top: 'ancient_debris_top', side: 'ancient_debris_side', bottom: 'ancient_debris_top' });

export const BLOCK = Object.fromEntries(
  SEEDS.map((def, index) => [def.key, index]),
) as Record<string, number>;

export const BLOCK_DEFS: BlockDef[] = SEEDS.map((def, index) => ({ ...def, id: index }));

export const GRASS_BLOCK = BLOCK.GRASS;
export const AIR = 0;

const NAME_TO_ID = new Map<string, number>();
for (const def of BLOCK_DEFS) {
  if (!def.name) continue;
  NAME_TO_ID.set(def.name.toLowerCase(), def.id);
}

// Common names that map onto the same rendered block.
const ALIASES: Record<string, string> = {
  grass_block: 'grass_block',
  flowing_water: 'water',
  flowing_lava: 'lava',
  dirt_path: 'dirt',
  farmland: 'dirt',
  coarse_dirt: 'dirt',
  rooted_dirt: 'dirt',
  podzol: 'podzol',
  mycelium: 'mycelium',
  snow: 'snow_block',
  powder_snow: 'snow_block',
  stone: 'stone',
  granite: 'stone',
  diorite: 'stone',
  andesite: 'stone',
  polished_granite: 'stone',
  polished_diorite: 'stone',
  polished_andesite: 'stone',
  smooth_stone: 'stone',
  cobblestone: 'cobblestone',
  mossy_cobblestone: 'mossy_cobblestone',
  stone_bricks: 'stone_bricks',
  mossy_stone_bricks: 'stone_bricks',
  cracked_stone_bricks: 'stone_bricks',
  chiseled_stone_bricks: 'stone_bricks',
  deepslate: 'deepslate',
  cobbled_deepslate: 'deepslate',
  tuff: 'tuff',
  clay: 'clay',
  gravel: 'gravel',
  sand: 'sand',
  red_sand: 'red_sand',
  sandstone: 'sandstone',
  red_sandstone: 'red_sandstone',
  terracotta: 'terracotta',
  hardened_clay: 'terracotta',
  netherrack: 'netherrack',
  end_stone: 'end_stone',
  obsidian: 'obsidian',
  ice: 'ice',
  packed_ice: 'packed_ice',
  amethyst_block: 'amethyst_block',
  budding_amethyst: 'budding_amethyst',
  calcite: 'calcite',
  smooth_basalt: 'smooth_basalt',
  basalt: 'basalt',
  blackstone: 'blackstone',
  gilded_blackstone: 'blackstone',
  soul_sand: 'soul_sand',
  soul_soil: 'soul_sand',
  nether_bricks: 'nether_bricks',
  glass: 'glass',
  glass_pane: 'glass',
  crimson_hyphae: 'crimson_stem',
  warped_hyphae: 'warped_stem',
  stripped_crimson_stem: 'crimson_stem',
  stripped_crimson_hyphae: 'crimson_stem',
  stripped_warped_stem: 'warped_stem',
  stripped_warped_hyphae: 'warped_stem',
  quartz_ore: 'nether_quartz_ore',
  cactus: 'cactus',
  oak_planks: 'oak_planks',
  spruce_planks: 'spruce_planks',
  birch_planks: 'birch_planks',
  dark_oak_planks: 'dark_oak_planks',
  nether_gold_ore: 'nether_gold_ore',
  nether_quartz_ore: 'nether_quartz_ore',
  ancient_debris: 'ancient_debris',
};
for (const [alias, target] of Object.entries(ALIASES)) {
  const id = NAME_TO_ID.get(target.toLowerCase());
  if (id != null) NAME_TO_ID.set(alias, id);
}
for (const wood of WOODS) {
  const log = NAME_TO_ID.get(`${wood}_log`);
  const leaves = NAME_TO_ID.get(`${wood}_leaves`);
  if (log != null) {
    NAME_TO_ID.set(`${wood}_wood`, log);
    NAME_TO_ID.set(`stripped_${wood}_log`, log);
    NAME_TO_ID.set(`stripped_${wood}_wood`, log);
  }
  if (leaves != null) NAME_TO_ID.set(`azalea_${wood}_leaves`, leaves);
}

const AIR_NAMES = new Set(['air', 'cave_air', 'void_air', 'structure_void', 'light', 'barrier', 'moving_piston']);

const NO_BLOCK_NAMES = new Set([
  'short_grass',
  'grass',
  'tall_grass',
  'fern',
  'large_fern',
  'dead_bush',
  'dandelion',
  'poppy',
  'blue_orchid',
  'allium',
  'azure_bluet',
  'red_tulip',
  'orange_tulip',
  'white_tulip',
  'pink_tulip',
  'oxeye_daisy',
  'cornflower',
  'lily_of_the_valley',
  'wither_rose',
  'sunflower',
  'lilac',
  'rose_bush',
  'peony',
  'torchflower',
  'pitcher_plant',
  'sugar_cane',
  'wheat',
  'carrots',
  'potatoes',
  'beetroots',
  'melon_stem',
  'pumpkin_stem',
  'attached_melon_stem',
  'attached_pumpkin_stem',
  'sweet_berry_bush',
  'cave_vines',
  'cave_vines_plant',
  'vine',
  'glow_lichen',
  'sculk_vein',
  'hanging_roots',
  'big_dripleaf',
  'small_dripleaf',
  'azalea',
  'flowering_azalea',
  'spore_blossom',
  'brown_mushroom',
  'red_mushroom',
  'crimson_fungus',
  'warped_fungus',
  'crimson_roots',
  'warped_roots',
  'nether_sprouts',
  'weeping_vines',
  'weeping_vines_plant',
  'twisting_vines',
  'twisting_vines_plant',
  'chorus_flower',
  'chorus_plant',
  'sea_pickle',
  'kelp',
  'kelp_plant',
  'seagrass',
  'tall_seagrass',
  'lily_pad',
  'torch',
  'wall_torch',
  'soul_torch',
  'soul_wall_torch',
  'redstone_torch',
  'redstone_wall_torch',
  'lantern',
  'soul_lantern',
  'campfire',
  'soul_campfire',
  'redstone_wire',
  'tripwire',
  'tripwire_hook',
  'rail',
  'powered_rail',
  'detector_rail',
  'activator_rail',
  'cobweb',
  'amethyst_cluster',
  'large_amethyst_bud',
  'medium_amethyst_bud',
  'small_amethyst_bud',
  'chest',
  'trapped_chest',
  'barrel',
  'lever',
]);

/** Map a Minecraft block-state name from a save to a rendered block. */
export function blockIdForName(name: string): number {
  const base = normalizeBlockName(name).toLowerCase();
  if (AIR_NAMES.has(base)) return AIR;

  // Plants, rails and wires from imported saves are dropped so they do not
  // turn into full blocks; generated seed terrain places its own cross plants.
  if (NO_BLOCK_NAMES.has(base)) return AIR;
  const direct = NAME_TO_ID.get(base);
  if (direct != null) return direct;
  if (base.endsWith('_fence') || base.endsWith('_fence_gate') || base.endsWith('_door') || base.endsWith('_trapdoor')) {
    return BLOCK.OAK_PLANKS;
  }
  if (base.endsWith('_rail')) return AIR;
  if (base.endsWith('_nylium') || base.includes('mycelium')) return BLOCK.NETHERRACK;
  if (base.endsWith('_stem') || base.endsWith('_hyphae')) return BLOCK.OAK_LOG;
  if (base.endsWith('_wart_block')) return BLOCK.OAK_LEAVES;

  if (base.endsWith('_ore')) {
    const deep = NAME_TO_ID.get(`deepslate_${base}`);
    if (deep != null) return deep;
    return BLOCK.STONE;
  }
  if (base.endsWith('_planks')) return BLOCK.OAK_PLANKS;
  if (base.endsWith('_leaves') || base.endsWith('_leaves_flowering')) return BLOCK.OAK_LEAVES;
  if (base.endsWith('_log') || base.endsWith('_wood')) {
    const wood = base.replace(/^stripped_/, '').replace(/_(log|wood)$/, '');
    const id = NAME_TO_ID.get(`${wood}_log`);
    if (id != null) return id;
    return BLOCK.OAK_LOG;
  }
  if (base.includes('terracotta')) return BLOCK.TERRACOTTA;
  if (base.includes('glass')) return BLOCK.GLASS;
  if (base.endsWith('_carpet')) return AIR;
  if (base.endsWith('_wool')) return BLOCK.WHITE_WOOL;
  if (base.endsWith('_slab') || base.endsWith('_stairs') || base.endsWith('_wall')) {
    const material = base.replace(/_(slab|stairs|wall)$/, '');
    const planks = NAME_TO_ID.get(`${material}_planks`);
    if (planks != null) return planks;
    const direct = NAME_TO_ID.get(material) ?? NAME_TO_ID.get(`${material}s`);
    if (direct != null) return direct;
    return blockIdForName(material);
  }
  return BLOCK.STONE;
}

export function blockDef(id: number): BlockDef {
  return BLOCK_DEFS[id] ?? BLOCK_DEFS[BLOCK.STONE];
}

export function isOpaqueBlock(id: number): boolean {
  return blockDef(id).opaque;
}

export function isLiquidBlock(id: number): boolean {
  return blockDef(id).liquid != null;
}

export function isWaterBlock(id: number): boolean {
  return blockDef(id).liquid === 'water';
}

export function isPlantBlock(id: number): boolean {
  return blockDef(id).plant;
}

export function textureForFace(id: number, face: 'top' | 'side' | 'bottom'): string {
  return blockDef(id).textures[face];
}

/** Texture names whose baked image is greyscale and needs a biome tint. */
export const TINTED_TEXTURES = new Set<string>();
for (const def of BLOCK_DEFS) {
  if (def.tint === 'grass') TINTED_TEXTURES.add(def.textures.top);
  if (def.tint === 'foliage') {
    TINTED_TEXTURES.add(def.textures.top);
    TINTED_TEXTURES.add(def.textures.side);
    TINTED_TEXTURES.add(def.textures.bottom);
  }
}

export function tintForBlock(id: number, face: 'top' | 'side' | 'bottom', biomeName: string): Rgb | null {
  const def = blockDef(id);
  if (def.tint === null) return null;
  if (def.tint === 'grass') return face === 'top' ? grassTint(biomeName) : null;
  if (def.tint === 'foliage') {
    const base = grassTint(biomeName);
    if (def.name === 'spruce_leaves') return [66, 96, 68];
    if (def.name === 'dark_oak_leaves') return [64, 100, 48];
    if (def.name === 'mangrove_leaves') return [76, 124, 54];
    return [Math.round(base[0] * 0.86), Math.round(base[1] * 0.94), Math.round(base[2] * 0.74)];
  }
  return null;
}

export function blockColorForId(id: number): Rgb {
  const def = blockDef(id);
  if (!def.name) return [0, 0, 0];
  return blockColor(def.name);
}

export const FACE_SHADE = {
  top: 1,
  bottom: 0.55,
  east: 0.86,
  west: 0.78,
  south: 0.8,
  north: 0.72,
} as const;

export { WOODS };
export type { Wood };
