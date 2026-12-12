import { hash2 } from '../../../shared/features';
import type { StructureMarker } from '../../../shared/types';
import { BLOCK } from './blocks';

export interface PlacedBlock {
  x: number;
  y: number;
  z: number;
  id: number;
}

/**
 * Deterministic, seed-based ore veins for generated chunks. These are a
 * prediction, not real Minecraft data. Imported and verified chunks keep the
 * real ore blocks the game saved or streamed.
 */
const ORES: { id: number; size: number; veins: number; minY: number; maxY: number }[] = [
  { id: BLOCK.COAL_ORE, size: 14, veins: 18, minY: 0, maxY: 190 },
  { id: BLOCK.IRON_ORE, size: 9, veins: 16, minY: -56, maxY: 72 },
  { id: BLOCK.COPPER_ORE, size: 10, veins: 12, minY: -16, maxY: 112 },
  { id: BLOCK.GOLD_ORE, size: 7, veins: 4, minY: -56, maxY: 32 },
  { id: BLOCK.REDSTONE_ORE, size: 8, veins: 6, minY: -64, maxY: -16 },
  { id: BLOCK.LAPIS_ORE, size: 6, veins: 3, minY: -48, maxY: 48 },
  { id: BLOCK.DIAMOND_ORE, size: 6, veins: 2, minY: -64, maxY: 16 },
  { id: BLOCK.EMERALD_ORE, size: 3, veins: 1, minY: -16, maxY: 300 },
];

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function oreVeinsForChunk(seed: number, cx: number, cz: number, minY: number, height: number): PlacedBlock[] {
  const out: PlacedBlock[] = [];
  const baseX = cx * 16;
  const baseZ = cz * 16;
  for (const ore of ORES) {
    for (let vein = 0; vein < ore.veins; vein++) {
      const rand = random(hash2(seed, cx * 31 + vein, cz * 17 - vein, ore.id));
      const startX = Math.floor(rand() * 16);
      const startZ = Math.floor(rand() * 16);
      const span = Math.max(1, Math.min(height, ore.maxY - ore.minY));
      const startY = ore.minY + Math.floor(rand() * span);
      let x = startX;
      let y = startY;
      let z = startZ;
      const length = Math.max(2, Math.floor(ore.size * (0.5 + rand() * 0.9)));
      for (let step = 0; step < length; step++) {
        if (x >= 0 && x < 16 && z >= 0 && z < 16 && y >= minY && y < minY + height) {
          const deep = y < 0;
          const id =
            deep && (ore.id === BLOCK.IRON_ORE || ore.id === BLOCK.GOLD_ORE || ore.id === BLOCK.DIAMOND_ORE ||
              ore.id === BLOCK.REDSTONE_ORE || ore.id === BLOCK.LAPIS_ORE || ore.id === BLOCK.COAL_ORE)
              ? BLOCK[`DEEPSLATE_${oreName(ore.id)}_ORE`]
              : ore.id;
          if (id != null) out.push({ x: baseX + x, y, z: baseZ + z, id });
        }
        const direction = Math.floor(rand() * 6);
        if (direction === 0) x++;
        else if (direction === 1) x--;
        else if (direction === 2) y++;
        else if (direction === 3) y--;
        else if (direction === 4) z++;
        else z--;
      }
    }
  }
  return out;
}

function oreName(id: number): string {
  const known: [number, string][] = [
    [BLOCK.COAL_ORE, 'COAL'],
    [BLOCK.IRON_ORE, 'IRON'],
    [BLOCK.GOLD_ORE, 'GOLD'],
    [BLOCK.DIAMOND_ORE, 'DIAMOND'],
    [BLOCK.REDSTONE_ORE, 'REDSTONE'],
    [BLOCK.LAPIS_ORE, 'LAPIS'],
  ];
  return known.find(([value]) => value === id)?.[1] ?? 'IRON';
}


/**
 * A small, deterministic block preview at a real structure position. The
 * layout is a readable approximation, not the game's exact jigsaw result.
 * It is only used for generated seed terrain.
 */
const previewCache = new Map<string, PlacedBlock[]>();

export function structurePreview(structure: StructureMarker): PlacedBlock[] {
  const cacheKey = `${structure.key}:${structure.x}:${structure.y ?? 64}:${structure.z}`;
  const cached = previewCache.get(cacheKey);
  if (cached) return cached;
  const out: PlacedBlock[] = [];
  const x = Math.floor(structure.x);
  const z = Math.floor(structure.z);
  const y = Math.floor(structure.y ?? 64);
  const put = (dx: number, dy: number, dz: number, id: number) => out.push({ x: x + dx, y: y + dy, z: z + dz, id });
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, id: number, hollow = true) => {
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        for (let bz = z0; bz <= z1; bz++) {
          if (hollow && bx > x0 && bx < x1 && by > y0 && by < y1 && bz > z0 && bz < z1) continue;
          put(bx, by, bz, id);
        }
      }
    }
  };
  switch (structure.key) {
    case 'village': {
      for (const [ox, oz] of [[-6, 0], [6, -4], [0, 6]] as [number, number][]) {
        box(ox - 3, 0, oz - 2, ox + 3, 3, oz + 2, BLOCK.OAK_PLANKS);
        box(ox - 3, 4, oz - 2, ox + 3, 4, oz + 2, BLOCK.OAK_LOG);
        put(ox, 1, oz + 2, BLOCK.GLASS);
        put(ox, 2, oz + 2, BLOCK.GLASS);
      }
      break;
    }
    case 'monument':
      box(-7, -2, -7, 7, 7, 7, BLOCK.PRISMARINE);
      box(-5, -1, -5, 5, 5, 5, BLOCK.DARK_PRISMARINE);
      for (const [px, pz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]] as [number, number][]) put(px, 8, pz, BLOCK.SEA_LANTERN);
      break;
    case 'mansion':
      box(-8, 0, -6, 8, 7, 6, BLOCK.DARK_OAK_PLANKS);
      box(-8, 8, -6, 8, 8, 6, BLOCK.DARK_OAK_LOG);
      for (const wx of [-5, 0, 5]) { put(wx, 2, 6, BLOCK.GLASS); put(wx, 4, 6, BLOCK.GLASS); }
      break;
    case 'fortress':
      box(-10, 0, -2, 10, 4, 2, BLOCK.NETHER_BRICKS);
      box(-2, 0, -8, 2, 4, 8, BLOCK.NETHER_BRICKS);
      break;
    case 'bastion':
      box(-6, 0, -6, 6, 7, 6, BLOCK.BLACKSTONE);
      box(-3, 8, -3, 3, 10, 3, BLOCK.BLACKSTONE);
      break;
    case 'end_city':
      box(-4, 0, -4, 4, 14, 4, BLOCK.PURPUR_BLOCK);
      for (const [px, pz] of [[-5, -5], [5, -5], [-5, 5], [5, 5]] as [number, number][]) put(px, 15, pz, BLOCK.PURPUR_BLOCK);
      break;
    case 'ancient_city':
      box(-10, 0, -10, 10, 7, 10, BLOCK.COBBLED_DEEPSLATE);
      box(-7, 8, -7, 7, 9, 7, BLOCK.DEEPSLATE);
      break;
    case 'trial_chambers':
      box(-8, 0, -8, 8, 6, 8, BLOCK.TUFF);
      box(-5, 1, -5, 5, 4, 5, BLOCK.STONE_BRICKS);
      break;
    case 'outpost':
      box(-2, 0, -2, 2, 12, 2, BLOCK.DARK_OAK_PLANKS);
      box(-4, 13, -4, 4, 14, 4, BLOCK.DARK_OAK_LOG);
      break;
    case 'desert_pyramid':
      for (let level = 0; level < 8; level++) box(-8 + level, level, -8 + level, 8 - level, level, 8 - level, BLOCK.SANDSTONE);
      break;
    case 'jungle_temple':
      box(-5, 0, -5, 5, 8, 5, BLOCK.MOSSY_COBBLESTONE);
      box(-6, 9, -6, 6, 10, 6, BLOCK.STONE_BRICKS);
      break;
    case 'swamp_hut':
      box(-3, 0, -3, 3, 4, 3, BLOCK.OAK_PLANKS);
      box(-4, 5, -4, 4, 5, 4, BLOCK.OAK_LOG);
      break;
    case 'igloo':
      box(-3, 0, -3, 3, 3, 3, BLOCK.SNOW_BLOCK);
      break;
    case 'shipwreck':
      box(-6, 0, -2, 6, 3, 2, BLOCK.OAK_PLANKS);
      box(-5, -2, -2, 5, -1, 2, BLOCK.OAK_LOG);
      break;
    case 'ocean_ruin':
    case 'ruined_portal':
    case 'ruined_portal_nether':
    case 'trail_ruins':
      box(-4, 0, -4, 4, 2, 4, structure.key.includes('portal') ? BLOCK.OBSIDIAN : BLOCK.COBBLESTONE, false);
      break;
    case 'stronghold':
      box(-8, 0, -3, 8, 5, 3, BLOCK.STONE_BRICKS);
      box(-3, 0, -8, 3, 5, 8, BLOCK.STONE_BRICKS);
      break;
    // Geodes, mineshafts and the other small features have their own
    // generators (or no visible building). An empty preview is better than
    // stamping a generic cobblestone platform into their real position.
    case 'geode':
    case 'mineshaft':
    case 'treasure':
    case 'desert_well':
    case 'nether_fossil':
    case 'abandoned_camp':
    default:
      break;
  }
  previewCache.set(cacheKey, out);
  return out;
}
