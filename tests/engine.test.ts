import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';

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
