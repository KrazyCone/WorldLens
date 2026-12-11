import { describe, expect, it } from 'vitest';
import { buildLodGeometry, resampleHeights } from '../src/renderer/features/viewer/lod';

function flat(cells: number, height: number) {
  return new Float32Array(cells * cells).fill(height);
}

describe('distant terrain LOD geometry', () => {
  it('builds one top quad per cell with upward normals', () => {
    const cells = 4;
    const geometry = buildLodGeometry({
      heights: flat(cells, 70),
      cells,
      cellBlocks: 8,
      originX: 0,
      originZ: 0,
      biomeColors: new Uint8Array(256 * 3),
    });
    expect(geometry.solid).not.toBeNull();
    expect(geometry.solid!.triangles).toBe(cells * cells * 2);
    expect(geometry.solid!.positions.length).toBe(geometry.solid!.triangles * 3 * 3);
    for (let i = 1; i < geometry.solid!.positions.length; i += 3) {
      expect(geometry.solid!.positions[i]).toBeCloseTo(70);
    }
    for (let i = 1; i < geometry.solid!.normals.length; i += 3) {
      expect(geometry.solid!.normals[i]).toBeGreaterThan(0.9);
    }
    expect(geometry.water).toBeNull();
  });

  it('fills water to sea level and keeps it in the transparent bucket', () => {
    const cells = 3;
    const geometry = buildLodGeometry({
      heights: flat(cells, 50),
      cells,
      cellBlocks: 4,
      originX: 0,
      originZ: 0,
      seaLevel: 63,
      biomeColors: new Uint8Array(256 * 3),
    });
    expect(geometry.solid).toBeNull();
    expect(geometry.water).not.toBeNull();
    expect(geometry.water!.triangles).toBe(cells * cells * 2);
    for (let i = 1; i < geometry.water!.positions.length; i += 3) {
      expect(geometry.water!.positions[i]).toBeCloseTo(63);
    }
  });

  it('does not build blue side slabs on deep water', () => {
    const heights = new Float32Array(4 * 4);
    for (let i = 0; i < heights.length; i++) heights[i] = 40 + i;
    const geometry = buildLodGeometry({
      heights,
      cells: 4,
      cellBlocks: 8,
      originX: 0,
      originZ: 0,
      seaLevel: 63,
      skirt: 20,
      biomeColors: new Uint8Array(256 * 3),
    });
    expect(geometry.solid).toBeNull();
    expect(geometry.water!.triangles).toBe(4 * 4 * 2);
  });

  it('adds side walls at a cliff instead of a floating sheet', () => {
    const heights = new Float32Array(4 * 4);
    // Keep both levels above sea level so this test measures only solid walls.
    for (let z = 0; z < 4; z++) {
      for (let x = 0; x < 4; x++) heights[z * 4 + x] = x === 0 ? 70 : 66;
    }
    const geometry = buildLodGeometry({
      heights,
      cells: 4,
      cellBlocks: 4,
      originX: 0,
      originZ: 0,
      biomeColors: new Uint8Array(256 * 3),
    });
    // 16 top quads plus at least one wall on the 70 -> 66 edge.
    expect(geometry.solid!.triangles).toBeGreaterThan(16 * 2);
  });

  it('adds a skirt on the outer edge to hide ring seams', () => {
    const cells = 2;
    const without = buildLodGeometry({
      heights: flat(cells, 64),
      cells,
      cellBlocks: 8,
      originX: 0,
      originZ: 0,
      biomeColors: new Uint8Array(256 * 3),
    });
    const withSkirt = buildLodGeometry({
      heights: flat(cells, 64),
      cells,
      cellBlocks: 8,
      originX: 0,
      originZ: 0,
      skirt: 20,
      biomeColors: new Uint8Array(256 * 3),
    });
    expect(withSkirt.solid!.triangles).toBeGreaterThan(without.solid!.triangles);
  });

  it('skips cells covered by full detail', () => {
    const geometry = buildLodGeometry({
      heights: flat(4, 70),
      cells: 4,
      cellBlocks: 8,
      originX: 0,
      originZ: 0,
      skipCell: () => true,
      biomeColors: new Uint8Array(256 * 3),
    });
    expect(geometry.triangles).toBe(0);
    expect(geometry.solid).toBeNull();
  });

  it('downsamples a coarse grid without dropping a cliff', () => {
    const samples = 4;
    const source = new Float32Array(samples * samples).fill(60);
    source[0] = 100;
    const averaged = resampleHeights(source, samples, 2, 2);
    expect(averaged[0]).toBe(100);
    const small = new Float32Array([60, 62, 58, 61]);
    const average = resampleHeights(small, 2, 1, 2);
    expect(average[0]).toBeCloseTo(60.25);
  });

  it('keeps every position and colour finite on a noisy surface', () => {
    const cells = 8;
    const heights = new Float32Array(cells * cells);
    for (let i = 0; i < heights.length; i++) heights[i] = 40 + (i % 37);
    const geometry = buildLodGeometry({
      heights,
      cells,
      cellBlocks: 4,
      originX: -1024,
      originZ: 512,
      biomeColors: new Uint8Array(256 * 3).fill(120),
    });
    for (const value of geometry.solid!.positions) expect(Number.isFinite(value)).toBe(true);
    for (const value of geometry.solid!.colors) expect(Number.isFinite(value)).toBe(true);
    expect(geometry.solid!.positions.length).toBe(geometry.solid!.triangles * 9);
  });
});
