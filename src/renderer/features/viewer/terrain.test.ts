import { describe, expect, it } from 'vitest';
import type { ChunkTerrain } from '../../engine/client';
import { buildChunkGeometry } from './terrain';

function flatChunk(options: {
  surface?: number;
  biome?: number;
  biomeName?: string;
  minY?: number;
  height?: number;
  gaps?: boolean;
} = {}): ChunkTerrain {
  const minY = options.minY ?? -64;
  const height = options.height ?? 384;
  const surface = options.surface ?? 64;
  const solid = new Uint8Array(256 * height);
  const surfaceHeights = new Int32Array(256);
  const biomes = new Int32Array(256);
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      const column = x * 16 + z;
      for (let y = minY; y < surface; y++) {
        const index = y - minY;
        if (index >= 0 && index < height) solid[column * height + index] = 1;
      }
      if (options.gaps && x === 8 && z === 8) {
        // A small cave under the surface.
        for (let y = 10; y < 20; y++) solid[column * height + (y - minY)] = 0;
      }
      surfaceHeights[column] = surface;
      biomes[column] = options.biome ?? 1;
    }
  }
  return {
    cx: 0,
    cz: 0,
    dimension: 'overworld',
    minY,
    height,
    solid,
    surface: surfaceHeights,
    biomes,
  };
}

function assertWinding(data: { positions: Float32Array; normals: Float32Array }) {
  const positions = data.positions;
  const normals = data.normals;
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const dot = nx * normals[i] + ny * normals[i + 1] + nz * normals[i + 2];
    expect(dot).toBeGreaterThan(0);
  }
}

describe('chunk terrain meshing', () => {
  it('creates a top face per column plus a bedrock floor', () => {
    const result = buildChunkGeometry(flatChunk(), {}, ['plains'], 'overworld', { caves: true });
    expect(result.solid).not.toBeNull();
    // 256 top faces + 256 bedrock bottom faces.
    expect(result.triangles).toBe(256 * 2 * 2);
    assertWinding(result.solid!);
    const positions = result.solid!.positions;
    const xs = Array.from(positions).filter((_, index) => index % 3 === 0);
    const ys = Array.from(positions).filter((_, index) => index % 3 === 1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(16);
    expect(Math.max(...ys)).toBeLessThanOrEqual(64);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-64);
    expect(result.surfaceAverage).toBe(64);
  });

  it('adds water at sea level for ocean biomes below it', () => {
    const chunk = flatChunk({ surface: 48, biome: 0, biomeName: 'deep_ocean' });
    const result = buildChunkGeometry(chunk, {}, ['deep_ocean'], 'overworld', { caves: true });
    expect(result.water).not.toBeNull();
    expect(result.water!.triangles).toBe(512);
    const ys = Array.from(result.water!.positions).filter((_, index) => index % 3 === 1);
    expect(Math.max(...ys)).toBe(63);
    assertWinding(result.water!);
  });

  it('emits vertical faces where a neighbour column is lower', () => {
    const chunk = flatChunk({ surface: 64 });
    // Lower the eastern border columns by 8 blocks.
    for (let z = 0; z < 16; z++) {
      const column = 15 * 16 + z;
      for (let y = 56; y < 64; y++) chunk.solid[column * chunk.height + (y - chunk.minY)] = 0;
      chunk.surface[column] = 56;
    }
    const result = buildChunkGeometry(chunk, {}, ['plains'], 'overworld', { caves: true });
    expect(result.triangles).toBeGreaterThan(256 * 2 * 2);
    assertWinding(result.solid!);
  });

  it('exposes cave ceilings and floors when caves are enabled', () => {
    const withCaves = buildChunkGeometry(flatChunk({ gaps: true }), {}, ['plains'], 'overworld', { caves: true });
    const surfaceOnly = buildChunkGeometry(flatChunk({ gaps: true }), {}, ['plains'], 'overworld', { caves: false });
    expect(withCaves.triangles).toBeGreaterThan(surfaceOnly.triangles);
    assertWinding(withCaves.solid!);
  });

  it('does not build walls against unloaded neighbours', () => {
    const result = buildChunkGeometry(flatChunk(), {}, ['plains'], 'overworld', { caves: true });
    const positions = Array.from(result.solid!.positions);
    const xValues = positions.filter((_, index) => index % 3 === 0);
    expect(Math.max(...xValues)).toBeLessThanOrEqual(16);
    expect(Math.min(...xValues)).toBeGreaterThanOrEqual(0);
  });
});
