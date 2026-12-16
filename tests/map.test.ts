import { describe, expect, it } from 'vitest';
import {
  END_VOID,
  LEGACY_BIOME_COLORS,
  MAP_MINY,
  MAP_NETHER_CUT,
  MAP_SEA,
  MAP_COLORS,
  buildMapPalette,
  mapAlpha,
  mapShade,
  paintMapTile,
  mapBiomeColor,
} from '../src/renderer/features/map/mapPalette';
import {
  BASE_BPP,
  MAP_TILE,
  MAX_BPP_LEGACY,
  MAX_BPP_MODERN,
  isModernVersion,
  mapBpp,
  mapLevels,
  maxBppForVersion,
} from '../src/renderer/features/map/tiles';

describe('map palette', () => {
  it('uses the biome colours', () => {
    expect(MAP_COLORS.ocean).toEqual([0, 0, 112]);
    expect(MAP_COLORS.deep_ocean).toEqual([0, 0, 80]);
    expect(MAP_COLORS.plains).toEqual([141, 179, 96]);
    expect(MAP_COLORS.desert).toEqual([250, 148, 24]);
    expect(MAP_COLORS.swamp).toEqual([7, 249, 178]);
    expect(MAP_COLORS.cherry_grove).toEqual([255, 145, 200]);
    expect(MAP_COLORS.nether_wastes).toEqual([191, 59, 59]);
    expect(MAP_COLORS.the_end).toEqual([128, 128, 255]);
    expect(MAP_COLORS.dappled_forest).toEqual([200, 110, 40]);
    expect(MAP_COLORS.ice_caves).toEqual([150, 200, 230]);
  });

  it('folds older biome names onto the colour table', () => {
    expect(mapBiomeColor('mountains')).toEqual(MAP_COLORS.windswept_hills);
    expect(mapBiomeColor('wooded_mountains')).toEqual(MAP_COLORS.windswept_forest);
    expect(mapBiomeColor('snowy_tundra')).toEqual([255, 255, 255]);
    expect(mapBiomeColor('stone_shore')).toEqual(MAP_COLORS.stony_shore);
    expect(mapBiomeColor('giant_tree_taiga')).toEqual(MAP_COLORS.old_growth_pine_taiga);
    expect(mapBiomeColor('roofed_forest')).toEqual(MAP_COLORS.dark_forest);
    expect(mapBiomeColor('mesa')).toEqual(MAP_COLORS.badlands);
    expect(LEGACY_BIOME_COLORS.mountains).toBe('windswept_hills');
    expect(mapBiomeColor('not_a_biome')).toBeNull();
  });

  it('builds one colour per biome id and falls back to grey', () => {
    const palette = buildMapPalette(['ocean', 'mountains', 'not_a_biome']);
    expect(palette.colors[0]).toEqual([0, 0, 112]);
    expect(palette.colors[1]).toEqual([96, 96, 96]);
    expect(palette.colors[2]).toEqual([128, 128, 128]);
  });
});

describe('map shading', () => {
  it('has the three depth steps below sea level and nothing above', () => {
    expect(mapShade(63)).toBe(1);
    expect(mapShade(62)).toBe(1);
    expect(mapShade(61)).toBe(0.94);
    expect(mapShade(49)).toBe(0.94);
    expect(mapShade(48)).toBe(0.94);
    expect(mapShade(47)).toBe(0.86);
    expect(mapShade(37)).toBe(0.86);
    expect(mapShade(36)).toBe(0.86);
    expect(mapShade(35)).toBe(0.78);
    expect(mapShade(-40)).toBe(0.78);
    expect(mapShade(0, -1000)).toBe(1);
  });

  it('fades far-out pixel levels the same way', () => {
    expect(mapAlpha(256)).toBe(1);
    expect(mapAlpha(1024)).toBeCloseTo(0.8);
    expect(mapAlpha(4096)).toBeCloseTo(0.6);
    expect(mapAlpha(16384)).toBeCloseTo(0.4);
    expect(mapAlpha(1048576)).toBe(0.4);
  });

  it('paints flat biome colours with no hillshade at sea level', () => {
    const palette = buildMapPalette(['ocean', 'plains', 'desert']);
    const ids = new Int32Array(64).map((_, i) => i % 3);
    // A coarse height grid that is never flat, but every interpolated height
    // stays above sea level: no relief shading is applied at all.
    const heights = new Float32Array(9 * 9);
    for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) heights[j * 9 + i] = 64 + ((i + j) % 2) * 6;
    const px = paintMapTile(palette, ids, heights, 9, 8, 'overworld');
    expect(Array.from(px.subarray(0, 4))).toEqual([...palette.colors[0], 255]);
    expect(Array.from(px.subarray(4, 8))).toEqual([...palette.colors[1], 255]);
    expect(Array.from(px.subarray(8, 12))).toEqual([...palette.colors[2], 255]);
  });

  it('darkens the whole tile by the depth step in deeper water', () => {
    const palette = buildMapPalette(['ocean']);
    const ids = new Int32Array(64);
    const sea = new Float32Array(9 * 9).fill(63);
    const deep = new Float32Array(9 * 9).fill(10);
    const shallow = paintMapTile(palette, ids, sea, 9, 8, 'overworld');
    const deepPx = paintMapTile(palette, ids, deep, 9, 8, 'overworld');
    expect(Array.from(shallow.subarray(0, 4))).toEqual([0, 0, 112, 255]);
    expect(Array.from(deepPx.subarray(0, 4))).toEqual([0, 0, Math.round(112 * 0.78), 255]);
  });

  it('does not apply water depth shading in the Nether or End', () => {
    expect(MAP_NETHER_CUT).toBe(100);
    expect(MAP_MINY).toBe(-64);
    expect(END_VOID).toEqual([16, 12, 22]);
    const palette = buildMapPalette(['nether_wastes', 'the_end']);
    const ids = new Int32Array(64).map((_, i) => i % 2);
    const netherHeights = new Float32Array(9 * 9).fill(22);
    const px = paintMapTile(palette, ids, netherHeights, 9, 8, 'nether');
    expect(Array.from(px.subarray(0, 4))).toEqual([191, 59, 59, 255]);
    expect(Array.from(px.subarray(4, 8))).toEqual([128, 128, 255, 255]);
    // Nether cut-height columns still paint flat biome colours, never void.
    const cutHeights = new Float32Array(9 * 9).fill(101);
    const cutPx = paintMapTile(palette, new Int32Array(64).fill(0), cutHeights, 9, 8, 'nether');
    expect(Array.from(cutPx.subarray(0, 4))).toEqual([191, 59, 59, 255]);
    expect(Array.from(cutPx.subarray(-4))).toEqual([191, 59, 59, 255]);
  });

  it('paints End void in the threshold range and keeps island colours', () => {
    const palette = buildMapPalette(['the_end']);
    const ids = new Int32Array(64).fill(0);
    const paint = (height: number) =>
      Array.from(paintMapTile(palette, ids, new Float32Array(9 * 9).fill(height), 9, 8, 'end').subarray(0, 4));
    // End columns at or below MAP_MINY + 1 (-63) are void.
    expect(paint(-64)).toEqual([16, 12, 22, 255]);
    expect(paint(-63)).toEqual([16, 12, 22, 255]);
    expect(paint(-62)).toEqual([128, 128, 255, 255]);
    expect(paint(0)).toEqual([128, 128, 255, 255]);
    // No depth shading in the End, even for low island terrain.
    expect(paint(10)).toEqual([128, 128, 255, 255]);
  });
});

describe('map pyramid', () => {
  it('knows which versions can sample at 1M blocks per pixel', () => {
    expect(isModernVersion('1.14')).toBe(false);
    expect(isModernVersion('1.17.1')).toBe(false);
    expect(isModernVersion('1.18')).toBe(true);
    expect(isModernVersion('1.21.11')).toBe(true);
    expect(isModernVersion('26.3')).toBe(true);
    expect(maxBppForVersion('1.14')).toBe(MAX_BPP_LEGACY);
    expect(maxBppForVersion('26.3')).toBe(MAX_BPP_MODERN);
  });

  it('picks 4, 16, 64... blocks per pixel for the view scale', () => {
    expect(BASE_BPP).toBe(4);
    expect(MAP_TILE).toBe(64);
    expect(mapBpp(1, MAX_BPP_MODERN)).toBe(4);
    expect(mapBpp(4, MAX_BPP_MODERN)).toBe(4);
    expect(mapBpp(16, MAX_BPP_MODERN)).toBe(16);
    expect(mapBpp(32, MAX_BPP_MODERN)).toBe(64);
    expect(mapBpp(64, MAX_BPP_MODERN)).toBe(64);
    expect(mapBpp(128, MAX_BPP_MODERN)).toBe(256);
    expect(mapBpp(256, MAX_BPP_MODERN)).toBe(256);
    expect(mapBpp(512, MAX_BPP_MODERN)).toBe(1024);
    expect(mapBpp(1024, MAX_BPP_MODERN)).toBe(1024);
    expect(mapBpp(2048, MAX_BPP_MODERN)).toBe(4096);
    // Legacy generators stop at 4096 blocks per pixel.
    expect(mapBpp(512, MAX_BPP_LEGACY)).toBe(1024);
    expect(mapBpp(2048, MAX_BPP_LEGACY)).toBe(4096);
  });

  it('asks for two coarser ancestor levels before the view level', () => {
    expect(mapLevels(64, MAX_BPP_MODERN)).toEqual([1024, 256, 64]);
    expect(mapLevels(64, MAX_BPP_LEGACY)).toEqual([1024, 256, 64]);
    expect(mapLevels(4, MAX_BPP_MODERN)).toEqual([64, 16, 4]);
    expect(mapLevels(1, MAX_BPP_MODERN)).toEqual([64, 16, 4]);
    expect(mapLevels(16, MAX_BPP_MODERN)).toEqual([256, 64, 16]);
    expect(mapLevels(512, MAX_BPP_MODERN)).toEqual([16384, 4096, 1024]);
    // Near the top of the legacy range the levels clamp and de-duplicate.
    expect(mapLevels(2048, MAX_BPP_LEGACY)).toEqual([4096]);
    expect(MAP_SEA).toBe(63);
  });
});
