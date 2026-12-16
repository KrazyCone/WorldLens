import { describe, expect, it } from 'vitest';
import type { StructureMarker } from '../../../shared/types';
import { applyStructureDepth } from '../../../shared/features';
import { BLOCK, blockIdForName } from './blocks';
import { featureY, geodeAt, mineshaftAt, plantForColumn, seedToNumber, structureDepth, treeForColumn } from './features';

function marker(key: 'geode' | 'mineshaft', x: number, z: number, y?: number): StructureMarker {
  return {
    id: `${key}:${x}:${z}:${y ?? 'auto'}`,
    type: key === 'geode' ? 17 : 15,
    key,
    label: key === 'geode' ? 'Amethyst Geode' : 'Mineshaft',
    x,
    y,
    z,
    dimension: 'overworld',
    source: 'generated',
  };
}

describe('block catalogue', () => {
  it('maps modern and legacy save names to rendered blocks', () => {
    expect(blockIdForName('minecraft:grass_block')).toBe(BLOCK.GRASS);
    expect(blockIdForName('minecraft:air')).toBe(0);
    expect(blockIdForName('cave_air')).toBe(0);
    expect(blockIdForName('minecraft:oak_log')).toBe(BLOCK.OAK_LOG);
    expect(blockIdForName('minecraft:deepslate_diamond_ore')).toBe(BLOCK.DEEPSLATE_DIAMOND_ORE);
    expect(blockIdForName('minecraft:stone_stairs')).toBe(BLOCK.STONE);
    expect(blockIdForName('minecraft:oak_fence')).toBe(BLOCK.OAK_PLANKS);
    expect(blockIdForName('minecraft:oak_stairs')).toBe(BLOCK.OAK_PLANKS);
    expect(blockIdForName('minecraft:oak_slab')).toBe(BLOCK.OAK_PLANKS);
    expect(blockIdForName('minecraft:white_wool')).toBe(BLOCK.WHITE_WOOL);
    expect(blockIdForName('minecraft:short_grass')).toBe(0);
    expect(blockIdForName('minecraft:grass')).toBe(0);
    expect(blockIdForName('minecraft:flowing_water')).toBe(BLOCK.WATER);
    expect(blockIdForName('minecraft:rail')).toBe(0);
    expect(blockIdForName('minecraft:amethyst_cluster')).toBe(0);
    expect(blockIdForName('minecraft:crimson_nylium')).toBe(BLOCK.CRIMSON_NYLIUM);
  });
});

describe('feature placement', () => {
  it('keeps feature depth stable for a seed and position', () => {
    expect(featureY('geode', 120, -40, 'abc')).toBe(featureY('geode', 120, -40, 'abc'));
    expect(featureY('mineshaft', 120, -40, 'abc')).toBe(featureY('mineshaft', 120, -40, 'abc'));
    expect(new Set([0, 1, 2, 3].map((x) => featureY('geode', x, 0, 'abc'))).size).toBeGreaterThan(1);
    expect(structureDepth('geode', 120, -40, 'abc')).toBe(featureY('geode', 120, -40, 'abc'));
    expect(structureDepth('mineshaft', 120, -40, 'abc')).toBe(featureY('mineshaft', 120, -40, 'abc'));
    expect(structureDepth('village', 120, -40, 'abc')).toBeUndefined();
  });

  it('places trees in forest biomes', () => {
    let placement = null;
    let seed = 'forest';
    for (let attempt = 0; attempt < 80 && !placement; attempt++) {
      seed = `forest-${attempt}`;
      for (let x = 0; x < 16 && !placement; x++) {
        for (let z = 0; z < 16 && !placement; z++) {
          placement = treeForColumn(seedToNumber(seed), x, z, 'forest');
        }
      }
    }
    expect(placement).not.toBeNull();
    expect(placement!.height).toBeGreaterThan(3);
  });

  it('scatters real flowers and grass across meadows and flower forests', () => {
    for (const biome of ['flower_forest', 'meadow']) {
      const found = new Set<string>();
      let tall = false;
      for (let x = 0; x < 64; x++) {
        for (let z = 0; z < 64; z++) {
          const plant = plantForColumn(seedToNumber('flora'), x, z, biome);
          if (!plant) continue;
          found.add(plant.species);
          if (plant.tall) tall = true;
        }
      }
      expect(found.has('short_grass')).toBe(true);
      expect(found.has('poppy')).toBe(true);
      expect(found.has('dandelion')).toBe(true);
      expect(tall).toBe(true);
    }
    for (const biome of ['ocean', 'deep_ocean', 'beach', 'snowy_plains', 'frozen_river']) {
      for (let x = 0; x < 16; x++) {
        for (let z = 0; z < 16; z++) expect(plantForColumn(seedToNumber('flora'), x, z, biome)).toBeNull();
      }
    }
  });

  it('does not place trees on beaches or in oceans', () => {
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        expect(treeForColumn(seedToNumber('coast'), x, z, 'beach')).toBeNull();
        expect(treeForColumn(seedToNumber('coast'), x, z, 'deep_ocean')).toBeNull();
      }
    }
  });

  it('uses spruce for snowy plains instead of the generic plains oak', () => {
    let found = null;
    for (let x = 0; x < 64 && !found; x++) {
      for (let z = 0; z < 64 && !found; z++) {
        found = treeForColumn(seedToNumber('snow'), x, z, 'snowy_plains');
      }
    }
    expect(found?.species).toBe('spruce');
  });

  it('builds a hollow amethyst geode with all shell layers', () => {
    const blocks = new Map<string, number>();
    geodeAt(marker('geode', 8, 8), 'geode-seed', (x, y, z, id) => {
      blocks.set(`${x},${y},${z}`, id);
    });
    const ids = new Set(blocks.values());
    expect(blocks.size).toBeGreaterThan(200);
    expect(ids.has(BLOCK.SMOOTH_BASALT)).toBe(true);
    expect(ids.has(BLOCK.CALCITE)).toBe(true);
    expect(ids.has(BLOCK.AMETHYST)).toBe(true);
    expect(ids.has(BLOCK.AIR)).toBe(true);
    const ys = Array.from(blocks.keys()).map((key) => Number(key.split(',')[1]));
    expect(Math.max(...ys)).toBeLessThan(64);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-64);
  });

  it('carves a mineshaft with corridors and timber supports', () => {
    const blocks = new Map<string, number>();
    mineshaftAt(marker('mineshaft', 8, 8), 'mine-seed', (x, y, z, id) => {
      blocks.set(`${x},${y},${z}`, id);
    });
    const ids = new Set(blocks.values());
    expect(ids.has(BLOCK.AIR)).toBe(true);
    expect(ids.has(BLOCK.OAK_PLANKS)).toBe(true);
    const ys = Array.from(blocks.keys()).map((key) => Number(key.split(',')[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-64);
    expect(Math.max(...ys)).toBeLessThan(64);
  });

  it('makes the structure list and the geometry use the same depth', () => {
    const listed = applyStructureDepth([marker('geode', 8, 8, 67)], 'list-seed')[0];
    expect(listed.y).toBe(featureY('geode', 8, 8, 'list-seed'));
    expect(listed.y).not.toBe(67);
    const blocks = new Map<string, number>();
    geodeAt(listed, 'list-seed', (x, y, z, id) => {
      blocks.set(`${x},${y},${z}`, id);
    });
    expect(blocks.get(`8,${listed.y},8`)).toBe(BLOCK.AIR);
  });

  it('puts the geometry at the marker depth instead of a chunk-dependent surface clamp', () => {
    const blocks = new Map<string, number>();
    mineshaftAt(marker('mineshaft', 8, 8, 32), 'mine-seed', (x, y, z, id) => {
      blocks.set(`${x},${y},${z}`, id);
    });
    expect(blocks.get('8,32,8')).toBe(BLOCK.AIR);
    expect(
      [...blocks.entries()].some(([key, id]) => id === BLOCK.OAK_PLANKS && key.split(',')[1] === '34'),
    ).toBe(true);

    const geode = new Map<string, number>();
    geodeAt(marker('geode', 8, 8, 32), 'geode-seed', (x, y, z, id) => {
      geode.set(`${x},${y},${z}`, id);
    });
    expect(geode.get('8,32,8')).toBe(BLOCK.AIR);
  });
});
