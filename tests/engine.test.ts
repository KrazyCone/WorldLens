import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAP_NETHER_CUT,
  buildMapPalette,
  mapTileHeight,
  paintMapTile,
} from '../src/renderer/features/map/mapPalette';

interface Exports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  malloc: (n: number) => number;
  free: (p: number) => void;
  wl_version_count: () => number;
  wl_version_id_at: (i: number) => number;
  wl_version_name: (mc: number) => number;
  wl_version_from_name: (p: number) => number;
  wl_gen_new: (mc: number) => number;
  wl_gen_free: (g: number) => void;
  wl_gen_set_seed: (g: number, seed: bigint) => number;
  wl_gen_biome_at: (g: number, dim: number, x: number, y: number, z: number) => number;
  wl_gen_biomes: (
    g: number,
    dim: number,
    scale: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    out: number,
  ) => number;
  wl_gen_map_heights: (
    g: number,
    dim: number,
    cut: number,
    x0: number,
    z0: number,
    step: number,
    w: number,
    h: number,
    out: number,
  ) => number;
  wl_biome_name: (mc: number, i: number) => number;
  wl_gen_terrain_chunk: (g: number, dim: number, cx: number, cz: number, solid: number, heights: number, info: number) => number;
  wl_structure_pos: (type: number, mc: number, seed: bigint, rx: number, rz: number, out: number) => number;
  wl_strongholds: (mc: number, seed: bigint, out: number, max: number) => number;
  wl_spawn: (g: number, out: number) => number;
  wl_ores_in_chunk: (g: number, ore: number, cx: number, cz: number, out: number, max: number) => number;
  wl_ore_count: () => number;
  wl_ore_name: (i: number) => number;
  wl_ore_dim: (i: number, mc: number) => number;
}

let ex: Exports;
let handle: number;
const mc118 = 22;

beforeAll(async () => {
  const module = await WebAssembly.compile(await readFile('engine/wl_engine.wasm'));
  const imports: Record<string, Record<string, WebAssembly.ImportValue>> = {};
  for (const descriptor of WebAssembly.Module.imports(module)) {
    imports[descriptor.module] ??= {};
    imports[descriptor.module][descriptor.name] = (() => 0) as WebAssembly.ImportValue;
  }
  const result = await WebAssembly.instantiate(module, imports);
  const instance = (result as { instance?: WebAssembly.Instance }).instance ?? (result as WebAssembly.Instance);
  ex = instance.exports as unknown as Exports;
  ex._initialize?.();
  handle = ex.wl_gen_new(mc118);
  expect(handle).toBeTruthy();
  expect(ex.wl_gen_set_seed(handle, 262n)).toBe(1);
});

function writeString(s: string): number {
  const bytes = Buffer.from(`${s}\0`);
  const ptr = ex.malloc(bytes.length);
  new Uint8Array(ex.memory.buffer).set(bytes, ptr);
  return ptr;
}

function readString(ptr: number): string {
  const bytes = new Uint8Array(ex.memory.buffer);
  let end = ptr;
  while (bytes[end]) end++;
  return Buffer.from(bytes.subarray(ptr, end)).toString('utf8');
}

function mapHeights(g: number, dim: number, x0: number, z0: number, step: number, n = 9): number[] {
  const out = ex.malloc(n * n * 4);
  try {
    expect(ex.wl_gen_map_heights(g, dim, MAP_NETHER_CUT, x0, z0, step, n, n, out)).toBe(1);
    return Array.from(new Float32Array(ex.memory.buffer, out, n * n));
  } finally {
    ex.free(out);
  }
}

function biomeNamesFor(mc: number): string[] {
  const names: string[] = [];
  for (let i = 0; i < 256; i++) {
    const ptr = ex.wl_biome_name(mc, i);
    names[i] = ptr ? readString(ptr) : '';
  }
  return names;
}

describe('world generation engine (cubiomes)', () => {
  it('lists Minecraft versions including 1.18', () => {
    expect(ex.wl_version_count()).toBeGreaterThan(30);
    expect(ex.wl_version_id_at(22)).toBe(22);
  });

  it('matches the known biome for seed 262 at the origin', () => {
    expect(ex.wl_gen_biome_at(handle, 0, 0, 63, 0)).toBe(14); // mushroom_fields
  });

  it('matches the known village position for seed 262', () => {
    const out = ex.malloc(8);
    try {
      expect(ex.wl_structure_pos(5, mc118, 262n, 0, 0, out)).toBe(1);
      const [x, z] = new Int32Array(ex.memory.buffer, out, 2);
      expect([x, z]).toEqual([192, 208]);
    } finally {
      ex.free(out);
    }
  });

  it('produces the expected spawn point', () => {
    const out = ex.malloc(8);
    try {
      expect(ex.wl_spawn(handle, out)).toBe(1);
      const [x, z] = new Int32Array(ex.memory.buffer, out, 2);
      expect([x, z]).toEqual([420, -92]);
    } finally {
      ex.free(out);
    }
  });

  it('generates full block terrain with a plausible surface', () => {
    const solid = ex.malloc(256 * 384);
    const heights = ex.malloc(256 * 4);
    const info = ex.malloc(16);
    try {
      expect(ex.wl_gen_terrain_chunk(handle, 0, 0, 0, solid, heights, info)).toBe(1);
      const [height, minY] = new Int32Array(ex.memory.buffer, info, 3);
      expect(height).toBe(384);
      expect(minY).toBe(-64);
      const blocks = new Uint8Array(ex.memory.buffer, solid, 256 * height);
      let count = 0;
      for (const value of blocks) count += value;
      expect(count).toBeGreaterThan(20000);
      const surface = new Int32Array(ex.memory.buffer, heights, 256);
      expect(Math.min(...surface)).toBeGreaterThan(60);
      expect(Math.max(...surface)).toBeLessThan(90);
    } finally {
      ex.free(solid);
      ex.free(heights);
      ex.free(info);
    }
  });

  it('samples Nether cut heights (seed 262, 26.4)', () => {
    const mc = ex.wl_version_from_name(writeString('26.4'));
    const g = ex.wl_gen_new(mc);
    expect(g).toBeTruthy();
    expect(ex.wl_gen_set_seed(g, 262n)).toBe(1);
    try {
      // Reference heights at block (0, 0), 9 x 9 grid, step 32.
      const reference = [
        81.62, 85.83, 82.44, 68.44, 90.65, 101, 101, 101, 86.93, 84.85, 86.53, 101, 82.11, 81.16,
        82.43, 101, 101, 101, 101, 101, 101, 101, 101, 101, 101, 101, 101, 101, 101, 89.37, 101,
        50.37, 101, 52.68, 58.96, 84.6, 101, 101, 85.15, 101, 93.27, 101, 101, 101, 90.52, 83.95,
        82.37, 74.53, 22.71, 86.51, 101, 85.48, 90.99, 42.15, 70.18, 74.32, 21.86, 79.19, 101,
        101, 88.44, 101, 80.24, 23.32, 56.92, 85.14, 101, 101, 87.21, 88.52, 40.3, 88.56, 101,
        91.29, 93.39, 101, 90.32, 83.7, 63.62, 34.71, 23.42,
      ];
      const heights = mapHeights(g, -1, 0, 0, 32);
      expect(heights).toHaveLength(81);
      heights.forEach((h, i) => expect(h).toBeCloseTo(reference[i], 1));
      expect(Math.max(...heights)).toBe(101); // cut + 1
      expect(Math.min(...heights)).toBeCloseTo(21.86, 1);
      expect(Math.min(...heights)).toBeGreaterThan(-64);
    } finally {
      ex.wl_gen_free(g);
    }
  });

  it('samples End island heights and void (seed 262, 26.4)', () => {
    const mc = ex.wl_version_from_name(writeString('26.4'));
    const g = ex.wl_gen_new(mc);
    expect(g).toBeTruthy();
    expect(ex.wl_gen_set_seed(g, 262n)).toBe(1);
    try {
      const reference = [
        62.47, 61.81, 58.71, -64, -64, -64, -64, -64, -64,
        62.68, 62.86, 57.27, 43.16, -64, -64, -64, -64, -64,
        61.21, 58.22, 26.87, -64, -64, -64, -64, -64, -64,
        37.94, -64, 57.9, 56.45, -64, -64, -64, -64, -64,
        -64, -64, -64, -64, -64, -64, -64, -64, -64,
        -64, -64, -64, -64, -64, -64, -64, -64, -64,
        -64, -64, -64, -64, -64, -64, -64, -64, -64,
        -64, -64, -64, -64, -64, -64, -64, -64, -64,
        -64, -64, -64, -64, -64, -64, -64, -64, -64,
      ];
      expect(reference).toHaveLength(81);
      const heights = mapHeights(g, 1, 0, 0, 32);
      expect(heights).toHaveLength(81);
      heights.forEach((h, i) => expect(h).toBeCloseTo(reference[i], 1));
      expect(Math.min(...heights)).toBe(-64);
      expect(Math.max(...heights)).toBeCloseTo(62.87, 1);
      expect(heights.filter((h) => h <= -63).length).toBe(68);
      expect(heights[0]).toBeGreaterThan(-63);
    } finally {
      ex.wl_gen_free(g);
    }
  });

  it('paints Nether and End tiles pixel-for-pixel (seed 262, 26.4)', () => {
    const mc = ex.wl_version_from_name(writeString('26.4'));
    const g = ex.wl_gen_new(mc);
    expect(g).toBeTruthy();
    expect(ex.wl_gen_set_seed(g, 262n)).toBe(1);
    const size = 64;
    const bpp = 4;
    const hg = size / 8 + 1;
    const gridPtr = ex.malloc(hg * hg * 4);
    const pointPtr = ex.malloc(4);
    try {
      const palette = buildMapPalette(biomeNamesFor(mc));
      for (const [dim, name, expected] of [
        [-1, 'nether', { '191,59,59': 3454, '221,8,8': 352, '94,56,48': 290 }],
        [1, 'end', { '128,128,255': 1000, '16,12,22': 3096 }],
      ] as const) {
        expect(ex.wl_gen_map_heights(g, dim, MAP_NETHER_CUT, 0, 0, 8 * bpp, hg, hg, gridPtr)).toBe(1);
        const heights = new Float32Array(ex.memory.buffer, gridPtr, hg * hg).slice();
        const ids = new Int32Array(size * size);
        for (let j = 0; j < size; j++) {
          for (let i = 0; i < size; i++) {
            const h = mapTileHeight(heights, hg, i, j);
            const yq = Math.floor(Math.max(h, -1000)) >> 2;
            expect(ex.wl_gen_biomes(g, dim, 4, i, yq, j, 1, 1, pointPtr)).toBe(1);
            ids[j * size + i] = new Int32Array(ex.memory.buffer, pointPtr, 1)[0];
          }
        }
        const px = paintMapTile(palette, ids, heights, hg, size, name);
        const counts: Record<string, number> = {};
        for (let p = 0; p < size * size; p++) {
          const key = `${px[p * 4]},${px[p * 4 + 1]},${px[p * 4 + 2]}`;
          counts[key] = (counts[key] ?? 0) + 1;
        }
        expect(counts).toEqual(expected);
      }
    } finally {
      ex.free(gridPtr);
      ex.free(pointPtr);
      ex.wl_gen_free(g);
    }
  });

  it('generates map heights for the Overworld as well', () => {
    const heights = mapHeights(handle, 0, 0, 0, 32);
    expect(heights).toHaveLength(81);
    for (const h of heights) {
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeGreaterThan(-64);
    }
  });

  it('finds strongholds for the seed', () => {
    const out = ex.malloc(2 * 4 * 6);
    try {
      const count = ex.wl_strongholds(mc118, 262n, out, 6);
      expect(count).toBeGreaterThanOrEqual(3);
      const positions = new Int32Array(ex.memory.buffer, out, count * 2);
      expect(Math.hypot(positions[0], positions[1])).toBeGreaterThan(500);
    } finally {
      ex.free(out);
    }
  });

  it('predicts ore candidates that sit inside the world height range', () => {
    const out = ex.malloc(4096 * 3 * 4);
    try {
      const oreCount = ex.wl_ore_count();
      let diamondIndex = -1;
      for (let i = 0; i < oreCount; i++) {
        const ptr = ex.wl_ore_name(i);
        const mem = new Uint8Array(ex.memory.buffer);
        let end = ptr;
        while (mem[end]) end++;
        const name = Buffer.from(mem.subarray(ptr, end)).toString('utf8');
        if (name === 'ore_diamond') diamondIndex = i;
      }
      expect(diamondIndex).toBeGreaterThan(0);
      expect(ex.wl_ore_dim(diamondIndex, mc118)).toBe(0);

      let total = 0;
      for (let cx = 0; cx < 6; cx++) {
        for (let cz = 0; cz < 6; cz++) {
          const count = ex.wl_ores_in_chunk(handle, diamondIndex, cx, cz, out, 4096);
          if (count <= 0) continue;
          total += count;
          const view = new Int32Array(ex.memory.buffer, out, count * 3);
          for (let i = 0; i < count; i++) {
            expect(view[i * 3 + 1]).toBeGreaterThanOrEqual(-64);
            expect(view[i * 3 + 1]).toBeLessThanOrEqual(320);
          }
        }
      }
      expect(total).toBeGreaterThan(0);
    } finally {
      ex.free(out);
    }
  });
});
