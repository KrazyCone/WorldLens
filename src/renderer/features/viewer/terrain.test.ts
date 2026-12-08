import { describe, expect, it } from 'vitest';
import type { ChunkTerrain } from '../../engine/client';
import { seedToNumber, treeForColumn } from './features';
import { buildChunkGeometry } from './terrain';
import type { ViewerAtlas } from './textures';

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

  it('renders water as a volume from imported palettes, including sides', () => {
    const height = 64;
    const indices = new Uint16Array(256 * height);
    const column = 0;
    indices[column * height + 60] = 1;
    const biomes = new Int32Array(256);
    const surface = new Int32Array(256).fill(61);
    const chunk: ChunkTerrain = {
      cx: 0,
      cz: 0,
      dimension: 'overworld',
      minY: 0,
      height,
      solid: new Uint8Array(256 * height),
      surface,
      biomes,
      palette: ['air', 'water', 'stone'],
      indices,
    };
    const result = buildChunkGeometry(chunk, {}, ['plains'], 'overworld', { caves: true });
    expect(result.water).not.toBeNull();
    // Top, bottom, east and south faces are exposed; the two unloaded chunk
    // edges stay closed, so the result is four quads.
    expect(result.water!.triangles).toBe(8);
    const ys = Array.from(result.water!.positions).filter((_, index) => index % 3 === 1);
    expect(Math.max(...ys)).toBe(61);
    expect(Math.min(...ys)).toBe(60);
  });

  it('keeps side textures upright on every horizontal face', () => {
    const height = 64;
    const indices = new Uint16Array(256 * height);
    const column = 8 * 16 + 8;
    indices[column * height + 10] = 1;
    const chunk: ChunkTerrain = {
      cx: 0,
      cz: 0,
      dimension: 'overworld',
      minY: 0,
      height,
      solid: new Uint8Array(256 * height),
      surface: new Int32Array(256).fill(11),
      biomes: new Int32Array(256),
      palette: ['air', 'stone'],
      indices,
    };
    const atlas = {
      uv: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
    } as unknown as ViewerAtlas;
    const result = buildChunkGeometry(chunk, {}, ['plains'], 'overworld', { caves: true, atlas });
    const geometry = result.solid!;
    const sides: Record<string, [number, number, number]> = {
      east: [1, 0, 0],
      west: [-1, 0, 0],
      south: [0, 0, 1],
      north: [0, 0, -1],
    };
    // Screen-right when viewed from outside each face. The texture's u=1
    // edge must sit on that side, so side textures are not mirrored.
    const rightEdge: Record<string, { axis: 'x' | 'z'; value: number }> = {
      east: { axis: 'z', value: 8 },
      west: { axis: 'z', value: 9 },
      south: { axis: 'x', value: 9 },
      north: { axis: 'x', value: 8 },
    };
    for (const [name, normal] of Object.entries(sides)) {
      let low = 0;
      let high = 0;
      let lowWrong = 0;
      let highWrong = 0;
      let uWrong = 0;
      for (let vertex = 0; vertex < geometry.triangles * 3; vertex++) {
        const nx = geometry.normals[vertex * 3];
        const ny = geometry.normals[vertex * 3 + 1];
        const nz = geometry.normals[vertex * 3 + 2];
        if (nx !== normal[0] || ny !== normal[1] || nz !== normal[2]) continue;
        const x = geometry.positions[vertex * 3];
        const y = geometry.positions[vertex * 3 + 1];
        const z = geometry.positions[vertex * 3 + 2];
        const v = geometry.uvs[vertex * 2 + 1];
        const u = geometry.uvs[vertex * 2];
        if (y === 10) {
          low++;
          if (v > 0.01) lowWrong++;
        } else if (y === 11) {
          high++;
          if (v < 0.99) highWrong++;
        }
        const edge = rightEdge[name];
        const onRight = (edge.axis === 'x' ? x : z) === edge.value;
        if (Math.abs(u - (onRight ? 1 : 0)) > 0.01) uWrong++;
      }
      expect(low, `${name} bottom vertices`).toBeGreaterThan(0);
      expect(high, `${name} top vertices`).toBeGreaterThan(0);
      expect(lowWrong, `${name} bottom UVs`).toBe(0);
      expect(highWrong, `${name} top UVs`).toBe(0);
      expect(uWrong, `${name} horizontal UVs`).toBe(0);
    }
  });

  it('adds trees in forest biomes', () => {
    let seed = '';
    let hasTree = false;
    for (let attempt = 0; attempt < 200 && !hasTree; attempt++) {
      seed = `tree-${attempt}`;
      for (let x = 0; x < 16 && !hasTree; x++) {
        for (let z = 0; z < 16 && !hasTree; z++) {
          hasTree = treeForColumn(seedToNumber(seed), x, z, 'forest') !== null;
        }
      }
    }
    expect(hasTree).toBe(true);
    const forestChunk = () => {
      const chunk = flatChunk({ surface: 64, biome: 4 });
      chunk.biomes.fill(4);
      return chunk;
    };
    const withTrees = buildChunkGeometry(forestChunk(), {}, ['plains', '', '', '', 'forest'], 'overworld', {
      caves: true,
      seed,
      trees: true,
    });
    const withoutTrees = buildChunkGeometry(forestChunk(), {}, ['plains', '', '', '', 'forest'], 'overworld', {
      caves: true,
      seed,
      trees: false,
    });
    expect(withTrees.triangles).toBeGreaterThan(withoutTrees.triangles);
  });
});
