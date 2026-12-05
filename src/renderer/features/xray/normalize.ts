import { normalizeBlockName, oreHighlightColor, prettyBlockName } from '../../world/blocks';
import { engineOreToBlock } from './engineOres';
import type { Hit, RawHit } from './types';

export function hitFromRaw(raw: RawHit, kind: 'seed' | 'import'): Hit {
  const block = normalizeBlockName(kind === 'seed' ? engineOreToBlock(raw.ore) : raw.ore);
  return buildHit({
    block,
    x: raw.x,
    y: raw.y,
    z: raw.z,
    verified: raw.verified,
    engineOre: kind === 'seed' ? raw.ore : undefined,
    distance: raw.distance,
  });
}

export function buildHit(input: {
  block: string;
  x: number;
  y: number;
  z: number;
  verified: boolean;
  engineOre?: string;
  distance?: number;
}): Hit {
  const block = normalizeBlockName(input.block);
  return {
    id: `${block}:${input.x}:${input.y}:${input.z}`,
    block,
    label: prettyBlockName(block),
    engineOre: input.engineOre,
    x: input.x,
    y: input.y,
    z: input.z,
    distance: input.distance ?? 0,
    verified: input.verified,
    color: oreHighlightColor(block),
  };
}

export function dedupeHits(hits: Hit[]): Hit[] {
  const map = new Map<string, Hit>();
  for (const hit of hits) if (!map.has(hit.id)) map.set(hit.id, hit);
  return [...map.values()];
}

export function rgbHex([r, g, b]: [number, number, number]): string {
  const to = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function csvForHits(hits: { block: string; x: number; y: number; z: number; distance: number; verified: boolean }[], dimension: string) {
  const rows = [
    ['block', 'x', 'y', 'z', 'y_level', 'distance_blocks', 'dimension', 'source'].join(','),
    ...hits.map((hit) =>
      [hit.block, hit.x, hit.y, hit.z, hit.y, Math.round(hit.distance), dimension, hit.verified ? 'world' : 'predicted'].join(','),
    ),
  ];
  return `${rows.join('\n')}\n`;
}
