import type { StructureMarker } from '../../../shared/types';
import { featureY, hash2, seedToNumber, structureDepth } from '../../../shared/features';
import { BLOCK, type PlantSpecies } from './blocks';

export { featureY, seedToNumber, structureDepth };

export type TreeSpecies = 'oak' | 'birch' | 'spruce' | 'jungle' | 'acacia' | 'dark_oak' | 'cherry' | 'mangrove';

export interface TreePlacement {
  species: TreeSpecies;
  height: number;
}

type SetBlock = (x: number, y: number, z: number, id: number, replace: boolean) => void;

const HEIGHT_RANGE: Record<TreeSpecies, { base: number; spread: number }> = {
  oak: { base: 4, spread: 3 },
  birch: { base: 5, spread: 2 },
  spruce: { base: 7, spread: 4 },
  jungle: { base: 6, spread: 4 },
  acacia: { base: 4, spread: 3 },
  dark_oak: { base: 5, spread: 3 },
  cherry: { base: 5, spread: 3 },
  mangrove: { base: 6, spread: 3 },
};

const BIOME_TREES: { match: (biome: string) => boolean; species: TreeSpecies; chance: number }[] = [
  { match: (b) => b.includes('mangrove_swamp'), species: 'mangrove', chance: 0.022 },
  { match: (b) => b.includes('swamp'), species: 'oak', chance: 0.01 },
  { match: (b) => b.includes('dark_forest'), species: 'dark_oak', chance: 0.03 },
  { match: (b) => b.includes('birch'), species: 'birch', chance: 0.025 },
  { match: (b) => b.includes('sparse_jungle'), species: 'jungle', chance: 0.009 },
  { match: (b) => b.includes('jungle'), species: 'jungle', chance: 0.034 },
  { match: (b) => b.includes('snowy_taiga') || b.includes('taiga') || b.includes('grove'), species: 'spruce', chance: 0.022 },
  { match: (b) => b.includes('cherry'), species: 'cherry', chance: 0.014 },
  { match: (b) => b.includes('savanna'), species: 'acacia', chance: 0.008 },
  { match: (b) => b.includes('forest'), species: 'oak', chance: 0.028 },
  { match: (b) => b.includes('snowy_plains'), species: 'spruce', chance: 0.0015 },
  { match: (b) => b.includes('plains') || b.includes('meadow') || b.includes('sunflower'), species: 'oak', chance: 0.004 },
];

export interface PlantPlacement {
  species: PlantSpecies;
  /** Tall grass fills two voxels: a lower plant and an upper plant. */
  tall: boolean;
}

type FlowerSpecies = Exclude<PlantSpecies, 'short_grass' | 'fern' | 'tall_grass'>;

const FLOWER_MIX = {
  dandelion: 0.16,
  poppy: 0.16,
  cornflower: 0.12,
  oxeye_daisy: 0.12,
  azure_bluet: 0.1,
  allium: 0.1,
  red_tulip: 0.06,
  orange_tulip: 0.06,
  white_tulip: 0.06,
  pink_tulip: 0.06,
  lily_of_the_valley: 0.1,
} satisfies Record<FlowerSpecies, number>;

function flowerMix(species: FlowerSpecies[]): { species: FlowerSpecies; weight: number }[] {
  const total = species.reduce((sum, entry) => sum + FLOWER_MIX[entry], 0);
  return species.map((entry) => ({ species: entry, weight: FLOWER_MIX[entry] / total }));
}

const MEADOW_FLOWERS = flowerMix([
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
]);
const FLOWER_FOREST_FLOWERS = flowerMix([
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
]);
const SUNFLOWER_PLAINS_FLOWERS = flowerMix(['dandelion', 'poppy', 'cornflower', 'oxeye_daisy']);
const WILD_FLOWERS = flowerMix(['dandelion', 'poppy', 'oxeye_daisy']);
const FOREST_FLOWERS = flowerMix(['dandelion', 'poppy', 'lily_of_the_valley']);

const PLANT_RULES: {
  match: (biome: string) => boolean;
  grass: number;
  fern: number;
  tall: number;
  flowers: number;
  mix: { species: FlowerSpecies; weight: number }[];
}[] = [
  { match: (b) => b === 'flower_forest', grass: 0.08, fern: 0, tall: 0.03, flowers: 0.14, mix: FLOWER_FOREST_FLOWERS },
  { match: (b) => b === 'meadow', grass: 0.05, fern: 0, tall: 0.04, flowers: 0.13, mix: MEADOW_FLOWERS },
  { match: (b) => b === 'sunflower_plains', grass: 0.06, fern: 0, tall: 0.03, flowers: 0.08, mix: SUNFLOWER_PLAINS_FLOWERS },
  { match: (b) => b === 'plains', grass: 0.05, fern: 0, tall: 0.015, flowers: 0.018, mix: WILD_FLOWERS },
  { match: (b) => b === 'cherry_grove', grass: 0.04, fern: 0, tall: 0.02, flowers: 0.012, mix: WILD_FLOWERS },
  { match: (b) => b === 'forest' || b === 'birch_forest' || b === 'old_growth_birch_forest', grass: 0.03, fern: 0, tall: 0.02, flowers: 0.018, mix: FOREST_FLOWERS },
  { match: (b) => b === 'dark_forest' || b === 'pale_garden', grass: 0.025, fern: 0, tall: 0.01, flowers: 0.008, mix: FOREST_FLOWERS },
  { match: (b) => b === 'taiga' || b === 'old_growth_pine_taiga' || b === 'old_growth_spruce_taiga', grass: 0.02, fern: 0.04, tall: 0.01, flowers: 0, mix: [] },
  { match: (b) => b === 'savanna' || b === 'savanna_plateau' || b === 'windswept_savanna', grass: 0.06, fern: 0, tall: 0.02, flowers: 0.005, mix: WILD_FLOWERS },
  { match: (b) => b === 'jungle' || b === 'sparse_jungle' || b === 'bamboo_jungle', grass: 0.04, fern: 0.03, tall: 0.02, flowers: 0.004, mix: WILD_FLOWERS },
  { match: (b) => b === 'swamp' || b === 'mangrove_swamp', grass: 0.025, fern: 0, tall: 0.01, flowers: 0, mix: [] },
];

function pickFlower(mix: { species: FlowerSpecies; weight: number }[], roll: number): FlowerSpecies | null {
  let remaining = roll;
  for (const entry of mix) {
    if (remaining < entry.weight) return entry.species;
    remaining -= entry.weight;
  }
  return mix.length ? mix[mix.length - 1].species : null;
}

/** Deterministic ground cover for a grass/moss column, matching the biome flora mix. */
export function plantForColumn(seed: number, wx: number, wz: number, biomeName: string): PlantPlacement | null {
  const biome = biomeName.toLowerCase();
  if (!biome || biome.includes('ocean') || biome.includes('river') || biome.includes('beach') || biome.includes('snow') || biome.includes('frozen') || biome.includes('ice')) return null;
  const rule = PLANT_RULES.find((entry) => entry.match(biome));
  if (!rule) return null;
  const roll = hash2(seed, wx, wz, 0x9a3f1c27) / 0x100000000;
  if (roll < rule.tall) return { species: 'tall_grass', tall: true };
  if (roll < rule.tall + rule.grass) return { species: 'short_grass', tall: false };
  if (roll < rule.tall + rule.grass + rule.fern) return { species: 'fern', tall: false };
  if (roll < rule.tall + rule.grass + rule.fern + rule.flowers) {
    const flower = pickFlower(rule.mix, hash2(seed, wx, wz, 0x3c6ef372) / 0x100000000);
    return flower ? { species: flower, tall: false } : null;
  }
  return null;
}

export function treeForColumn(seed: number, wx: number, wz: number, biomeName: string): TreePlacement | null {
  const biome = biomeName.toLowerCase();
  if (biome.includes('ocean') || biome.includes('river') || biome.includes('beach')) return null;
  const match = BIOME_TREES.find((entry) => entry.match(biome));
  if (!match) return null;
  const roll = hash2(seed, wx, wz, 0x51ed270b) / 0x100000000;
  if (roll >= match.chance) return null;
  const range = HEIGHT_RANGE[match.species];
  const height = range.base + (hash2(seed, wx, wz, 0x2f6e2b1) % range.spread);
  return { species: match.species, height };
}

/**
 * Rasterise a tree in Minecraft proportions. Blocks are written with
 * `replace = false`, so terrain is never overwritten; only air is filled.
 */
export function emitTree(
  placement: TreePlacement,
  wx: number,
  wy: number,
  wz: number,
  seed: string | undefined,
  setBlock: SetBlock,
) {
  const { species, height } = placement;
  const log = BLOCK[`${species.toUpperCase()}_LOG`];
  const leaves = BLOCK[`${species.toUpperCase()}_LEAVES`];
  if (log == null || leaves == null) return;

  const leaf = (x: number, y: number, z: number) => setBlock(x, y, z, leaves, false);
  const trunk = (x: number, y: number, z: number) => setBlock(x, y, z, log, false);
  const hash = seedToNumber(seed);

  if (species === 'dark_oak') {
    for (let y = wy; y < wy + height; y++) {
      trunk(wx, y, wz);
      trunk(wx + 1, y, wz);
      trunk(wx, y, wz + 1);
      trunk(wx + 1, y, wz + 1);
    }
    canopy(leaf, wx, wy + height - 2, wz, 3, hash);
    canopy(leaf, wx, wy + height - 1, wz, 2, hash);
    canopy(leaf, wx, wy + height, wz, 1, hash);
    return;
  }

  if (species === 'spruce') {
    for (let y = wy; y < wy + height; y++) trunk(wx, y, wz);
    for (let i = 0; i < height; i++) {
      const radius = i === 0 ? 0 : i < height - 4 ? (i % 2 === 0 ? 2 : 1) : 1;
      canopy(leaf, wx, wy + i, wz, radius, hash);
    }
    leaf(wx, wy + height, wz);
    return;
  }

  if (species === 'acacia') {
    const bend = Math.max(2, height - 3);
    for (let i = 0; i < height; i++) {
      const bx = i >= bend ? wx + 1 : wx;
      const bz = i >= bend ? wz + 1 : wz;
      trunk(bx, wy + i, bz);
    }
    const topX = wx + 1;
    const topZ = wz + 1;
    canopy(leaf, topX, wy + height - 2, topZ, 3, hash);
    canopy(leaf, topX, wy + height - 1, topZ, 2, hash);
    canopy(leaf, topX, wy + height, topZ, 1, hash);
    return;
  }

  for (let y = wy; y < wy + height; y++) trunk(wx, y, wz);
  canopy(leaf, wx, wy + height - 3, wz, species === 'jungle' || species === 'cherry' ? 3 : 2, hash);
  canopy(leaf, wx, wy + height - 2, wz, 2, hash);
  canopy(leaf, wx, wy + height - 1, wz, 2, hash);
  canopy(leaf, wx, wy + height, wz, 1, hash);
  leaf(wx, wy + height, wz);

  if (species === 'mangrove') {
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      setBlock(wx + dx, wy, wz + dz, log, false);
      setBlock(wx + dx * 2, wy - 1, wz + dz * 2, log, false);
    }
  }
}

function canopy(
  leaf: (x: number, y: number, z: number) => void,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  hash: number,
) {
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (radius > 1 && Math.abs(dx) === radius && Math.abs(dz) === radius) {
        // Round the corners the way vanilla canopies do.
        if ((hash ^ Math.imul(dx + radius + 1, 31) ^ Math.imul(dz + radius + 1, 17)) % 3 !== 0) continue;
      }
      leaf(cx + dx, cy, cz + dz);
    }
  }
}

/** Build an amethyst geode at a structure position, replacing terrain. */
export function geodeAt(
  structure: StructureMarker,
  seed: string | undefined,
  setBlock: SetBlock,
) {
  const seedNumber = seedToNumber(seed);
  const radius = 5 + (hash2(seedNumber, structure.x, structure.z, 0x1a2b3c4d) % 4);
  // The marker Y is the single source of truth. Using the surface height here
  // made the same feature land at different depths depending on which
  // neighbour chunks happened to be loaded.
  const centerY = structure.y ?? featureY('geode', structure.x, structure.z, seed);
  const centerX = structure.x;
  const centerZ = structure.z;

  for (let dx = -radius; dx <= radius; dx++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const distance = Math.sqrt((dx / radius) ** 2 + (dy / radius) ** 2 + (dz / radius) ** 2);
        const noise = (hash2(seedNumber, centerX + dx * 3, centerZ + dz * 3, dy + 90) % 1000) / 1000;
        const shape = distance + (noise - 0.5) * 0.14;
        if (shape > 1.02) continue;
        let id = BLOCK.SMOOTH_BASALT;
        if (shape <= 0.82) id = BLOCK.CALCITE;
        if (shape <= 0.62) {
          id = (hash2(seedNumber, centerX + dx, centerZ + dz, dy) & 15) === 0 ? BLOCK.BUDDING_AMETHYST : BLOCK.AMETHYST;
        }
        if (shape <= 0.32) id = BLOCK.AIR;
        setBlock(centerX + dx, centerY + dy, centerZ + dz, id, true);
      }
    }
  }
}

interface Segment {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * A representative mineshaft layout: a start room and straight, timbered
 * corridors. The map marker gives the real start position; the exact piece
 * graph is not exposed by the generator, so this is a readable stand-in.
 */
export function mineshaftAt(
  structure: StructureMarker,
  seed: string | undefined,
  setBlock: SetBlock,
) {
  const y = structure.y ?? featureY('mineshaft', structure.x, structure.z, seed);
  const segments = mineshaftSegments(structure, seed);
  for (const segment of segments) {
    for (let x = segment.x0; x <= segment.x1; x++) {
      for (let z = segment.z0; z <= segment.z1; z++) {
        for (let dy = 0; dy < 3; dy++) setBlock(x, y + dy, z, BLOCK.AIR, true);
      }
    }
  }

  for (const segment of segments) {
    const alongX = segment.x1 - segment.x0 >= segment.z1 - segment.z0;
    if (alongX) {
      for (let x = segment.x0; x <= segment.x1; x += 6) {
        for (let dy = 0; dy < 3; dy++) {
          setBlock(x, y + dy, segment.z0, BLOCK.OAK_PLANKS, false);
          setBlock(x, y + dy, segment.z1, BLOCK.OAK_PLANKS, false);
        }
        for (let z = segment.z0; z <= segment.z1; z++) setBlock(x, y + 2, z, BLOCK.OAK_PLANKS, false);
      }
    } else {
      for (let z = segment.z0; z <= segment.z1; z += 6) {
        for (let dy = 0; dy < 3; dy++) {
          setBlock(segment.x0, y + dy, z, BLOCK.OAK_PLANKS, false);
          setBlock(segment.x1, y + dy, z, BLOCK.OAK_PLANKS, false);
        }
        for (let x = segment.x0; x <= segment.x1; x++) setBlock(x, y + 2, z, BLOCK.OAK_PLANKS, false);
      }
    }
  }
}

function mineshaftSegments(structure: StructureMarker, seed: string | undefined): Segment[] {
  const hash = hash2(seedToNumber(seed), structure.x, structure.z, 0x77aa33cc);
  const centreX = structure.x;
  const centreZ = structure.z;
  const segments: Segment[] = [{ x0: centreX - 3, x1: centreX + 3, z0: centreZ - 3, z1: centreZ + 3 }];
  const directions: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].filter((_, index) => (hash >> index) & 1) as [number, number][];
  if (directions.length < 2) directions.push([1, 0], [0, 1]);

  directions.slice(0, 4).forEach(([dx, dz], index) => {
    const length = 18 + ((hash >> (index * 3 + 4)) % 26);
    const endX = centreX + dx * length;
    const endZ = centreZ + dz * length;
    segments.push({
      x0: Math.min(centreX, endX) - (dx === 0 ? 1 : 0),
      x1: Math.max(centreX, endX) + (dx === 0 ? 1 : 0),
      z0: Math.min(centreZ, endZ) - (dz === 0 ? 1 : 0),
      z1: Math.max(centreZ, endZ) + (dz === 0 ? 1 : 0),
    });

    const branchLength = 10 + ((hash >> (index * 5 + 2)) % 18);
    if (branchLength > 12) {
      const branchStartX = centreX + dx * Math.floor(length * 0.65);
      const branchStartZ = centreZ + dz * Math.floor(length * 0.65);
      const branchX = branchStartX + (dz === 0 ? 0 : dx === 0 ? branchLength : 0);
      const branchZ = branchStartZ + (dx === 0 ? 0 : dz === 0 ? branchLength : 0);
      segments.push({
        x0: Math.min(branchStartX, branchX) - 1,
        x1: Math.max(branchStartX, branchX) + 1,
        z0: Math.min(branchStartZ, branchZ) - 1,
        z1: Math.max(branchStartZ, branchZ) + 1,
      });
    }
  });

  return segments;
}
