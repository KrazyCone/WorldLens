import type { Dimension, Waypoint } from '../../../shared/types';

export const DIMENSION_LABELS: Record<Dimension, string> = {
  overworld: 'Overworld',
  nether: 'Nether',
  end: 'The End',
};

export const DIMENSION_COLORS: Record<Dimension, string> = {
  overworld: '#3fbf8f',
  nether: '#e05f6b',
  end: '#b98cf0',
};

/** Icons that exist in the shared icon set. */
export const WAYPOINT_ICON_OPTIONS = [
  { value: 'pin', label: 'Pin' },
  { value: 'sparkles', label: 'Star' },
  { value: 'castle', label: 'Base' },
  { value: 'gem', label: 'Treasure' },
  { value: 'pickaxe', label: 'Mine' },
  { value: 'tree', label: 'Nature' },
  { value: 'water', label: 'Water' },
  { value: 'compass', label: 'Point of interest' },
  { value: 'target', label: 'Target' },
  { value: 'box', label: 'Build' },
  { value: 'map', label: 'Region' },
  { value: 'mountain', label: 'Landmark' },
] as const;

const KNOWN_ICONS = new Set<string>(WAYPOINT_ICON_OPTIONS.map((entry) => entry.value));

/** Older or imported waypoints may carry icons that the app does not have; fall back to a pin. */
export function safeWaypointIcon(icon: string): string {
  return KNOWN_ICONS.has(icon) ? icon : 'pin';
}

export function waypointKey(waypoint: Pick<Waypoint, 'name' | 'x' | 'y' | 'z' | 'dimension'>): string {
  return `${waypoint.name.trim().toLowerCase()}|${Math.round(waypoint.x)}|${Math.round(waypoint.y)}|${Math.round(waypoint.z)}|${waypoint.dimension}`;
}

export function formatCoords(waypoint: Pick<Waypoint, 'x' | 'y' | 'z'>): string {
  return `${Math.round(waypoint.x)}, ${Math.round(waypoint.y)}, ${Math.round(waypoint.z)}`;
}

export function formatDistance(blocks: number): string {
  if (!Number.isFinite(blocks)) return '—';
  if (blocks >= 10000) return `${(blocks / 1000).toFixed(1)}k`;
  if (blocks >= 1000) return `${(blocks / 1000).toFixed(2)}k`;
  return `${Math.round(blocks)}`;
}

export function planarDistance(
  waypoint: Pick<Waypoint, 'x' | 'z'>,
  center: { x: number; z: number },
): number {
  return Math.hypot(waypoint.x - center.x, waypoint.z - center.z);
}

export function waypointId(): string {
  return `wp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function describeSource(waypoint: Waypoint): string {
  if (waypoint.source === 'xaero') return 'Xaero import';
  if (waypoint.source === 'structure') return 'From structure';
  return 'WorldLens';
}
