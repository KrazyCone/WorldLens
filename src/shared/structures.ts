import type { Dimension } from './types';

export interface StructureDefinition {
  type: number;
  key: string;
  label: string;
  dimension: Dimension;
  color: string;
  icon: string;
  searchable: boolean;
  /** Rough Y used for labels when no exact height is available. */
  yHint: number;
  lootTables?: string[];
  note?: string;
}

export const STRUCTURES: StructureDefinition[] = [
  { type: 1, key: 'desert_pyramid', label: 'Desert Pyramid', dimension: 'overworld', color: '#e2b84b', icon: 'pyramid', searchable: true, yHint: 64, lootTables: ['chests/desert_pyramid'] },
  { type: 2, key: 'jungle_temple', label: 'Jungle Temple', dimension: 'overworld', color: '#4aa564', icon: 'temple', searchable: true, yHint: 64, lootTables: ['chests/jungle_temple', 'chests/jungle_temple_dispenser'] },
  { type: 3, key: 'swamp_hut', label: 'Witch Hut', dimension: 'overworld', color: '#6b7d55', icon: 'hut', searchable: true, yHint: 64 },
  { type: 4, key: 'igloo', label: 'Igloo', dimension: 'overworld', color: '#cfe3f2', icon: 'igloo', searchable: true, yHint: 64, lootTables: ['chests/igloo_chest'] },
  { type: 5, key: 'village', label: 'Village', dimension: 'overworld', color: '#d8a35d', icon: 'village', searchable: true, yHint: 64, lootTables: ['chests/village/village_plains_house', 'chests/village/village_desert_house'] },
  { type: 6, key: 'ocean_ruin', label: 'Ocean Ruin', dimension: 'overworld', color: '#5aa7b8', icon: 'ruin', searchable: true, yHint: 44, lootTables: ['chests/underwater_ruin_big', 'chests/underwater_ruin_small'] },
  { type: 7, key: 'shipwreck', label: 'Shipwreck', dimension: 'overworld', color: '#9b7a52', icon: 'ship', searchable: true, yHint: 50, lootTables: ['chests/shipwreck_treasure', 'chests/shipwreck_supply', 'chests/shipwreck_map'] },
  { type: 8, key: 'monument', label: 'Ocean Monument', dimension: 'overworld', color: '#43c0c9', icon: 'monument', searchable: true, yHint: 45 },
  { type: 9, key: 'mansion', label: 'Woodland Mansion', dimension: 'overworld', color: '#8a5b3d', icon: 'mansion', searchable: true, yHint: 70, lootTables: ['chests/woodland_mansion'] },
  { type: 10, key: 'outpost', label: 'Pillager Outpost', dimension: 'overworld', color: '#a8503f', icon: 'tower', searchable: true, yHint: 70, lootTables: ['chests/pillager_outpost'] },
  { type: 11, key: 'ruined_portal', label: 'Ruined Portal', dimension: 'overworld', color: '#8d6fb0', icon: 'portal', searchable: true, yHint: 64, lootTables: ['chests/ruined_portal'] },
  { type: 12, key: 'ruined_portal_nether', label: 'Ruined Portal (Nether)', dimension: 'nether', color: '#8d6fb0', icon: 'portal', searchable: true, yHint: 48, lootTables: ['chests/ruined_portal'] },
  { type: 13, key: 'ancient_city', label: 'Ancient City', dimension: 'overworld', color: '#3f5f6f', icon: 'city', searchable: true, yHint: -51, lootTables: ['chests/ancient_city', 'chests/ancient_city_ice_box'], note: 'Underground; Y varies with the deep dark.' },
  { type: 14, key: 'treasure', label: 'Buried Treasure', dimension: 'overworld', color: '#d4c06a', icon: 'chest', searchable: true, yHint: 60, lootTables: ['chests/buried_treasure'] },
  { type: 15, key: 'mineshaft', label: 'Mineshaft', dimension: 'overworld', color: '#7d6a54', icon: 'mine', searchable: true, yHint: 35, lootTables: ['chests/abandoned_mineshaft'], note: 'The 3D view draws an approximate timbered layout at this start position.' },
  { type: 16, key: 'desert_well', label: 'Desert Well', dimension: 'overworld', color: '#c9b072', icon: 'well', searchable: true, yHint: 64 },
  { type: 17, key: 'geode', label: 'Amethyst Geode', dimension: 'overworld', color: '#9b7fd4', icon: 'geode', searchable: true, yHint: 30, note: 'The 3D view places an approximate geode at this position and depth.' },
  { type: 18, key: 'fortress', label: 'Nether Fortress', dimension: 'nether', color: '#a2463c', icon: 'fortress', searchable: true, yHint: 60, lootTables: ['chests/nether_bridge'] },
  { type: 19, key: 'bastion', label: 'Bastion Remnant', dimension: 'nether', color: '#6d5a4e', icon: 'bastion', searchable: true, yHint: 60, lootTables: ['chests/bastion_treasure', 'chests/bastion_other'] },
  { type: 20, key: 'nether_fossil', label: 'Nether Fossil', dimension: 'nether', color: '#b9a58a', icon: 'fossil', searchable: true, yHint: 40 },
  { type: 21, key: 'end_city', label: 'End City', dimension: 'end', color: '#c9b3e0', icon: 'endcity', searchable: true, yHint: 90, lootTables: ['chests/end_city_treasure'] },
  { type: 24, key: 'trail_ruins', label: 'Trail Ruins', dimension: 'overworld', color: '#b5875e', icon: 'ruin', searchable: true, yHint: 60, lootTables: ['archaeology/trail_ruins_common'] },
  { type: 25, key: 'trial_chambers', label: 'Trial Chambers', dimension: 'overworld', color: '#5f8fa8', icon: 'trial', searchable: true, yHint: -10, lootTables: ['chests/trial_chambers/reward'], note: 'Underground; Y varies.' },
  { type: 26, key: 'abandoned_camp', label: 'Abandoned Camp', dimension: 'overworld', color: '#7a8a5a', icon: 'camp', searchable: true, yHint: 64 },
  { type: 27, key: 'stronghold', label: 'Stronghold', dimension: 'overworld', color: '#8fa8c9', icon: 'stronghold', searchable: true, yHint: 32, lootTables: ['chests/stronghold_library', 'chests/stronghold_corridor'] },
];

export const STRUCTURE_BY_TYPE = new Map(STRUCTURES.map((s) => [s.type, s]));
export const STRUCTURE_BY_KEY = new Map(STRUCTURES.map((s) => [s.key, s]));

export function structureLabel(key: string): string {
  return STRUCTURE_BY_KEY.get(key)?.label ?? key;
}
