import type { Dimension } from '../../../shared/types';
import { STRUCTURE_BY_KEY } from '../../../shared/structures';

const ICON_FALLBACKS: Record<string, string> = {
  village: 'castle',
  mansion: 'castle',
  stronghold: 'castle',
  fortress: 'castle',
  bastion: 'castle',
  end_city: 'castle',
  ancient_city: 'castle',
  trial_chambers: 'castle',
  abandoned_camp: 'box',
  geode: 'gem',
  treasure: 'gem',
  mineshaft: 'pickaxe',
  monument: 'water',
  ocean_ruin: 'water',
  shipwreck: 'water',
  desert_pyramid: 'mountain',
  jungle_temple: 'tree',
  swamp_hut: 'tree',
  outpost: 'castle',
  igloo: 'box',
  ruined_portal: 'compass',
  ruined_portal_nether: 'compass',
  nether_fossil: 'box',
  desert_well: 'water',
  trail_ruins: 'compass',
};

export function structureIcon(key: string): string {
  return ICON_FALLBACKS[key] ?? 'pin';
}

export function structureColor(key: string): string {
  return STRUCTURE_BY_KEY.get(key)?.color ?? '#8fa8c9';
}

export function formatBlocks(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatDistance(value: number): string {
  if (value >= 10000) return `${(value / 1000).toFixed(1)}k blocks`;
  if (value >= 1000) return `${(value / 1000).toFixed(2)}k blocks`;
  return `${Math.round(value)} blocks`;
}

export function formatCoords(marker: { x: number; z: number; y?: number }): string {
  return marker.y == null ? `${marker.x}, ${marker.z}` : `${marker.x}, ${marker.y}, ${marker.z}`;
}

export const DEFAULT_TYPES: Record<Dimension, number[]> = {
  overworld: [5, 27, 9, 8, 13, 25, 15],
  nether: [18, 19],
  end: [21],
};

export const RADIUS_PRESETS = [1000, 4000, 10000, 25000];

export const SOURCE_LABEL: Record<string, string> = {
  generated: 'generated',
  world: 'from save',
  manual: 'placed',
};
