import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Checks the generator against a published Minecraft Java 26.4 seed:
 * -410552751819709174. The spawn, biome and structure coordinates below come
 * from the public seed listing at
 * https://serv-minecraft.com/blog/seed-minecraft and were cross-checked on a
 * live 26.4 world and against an independent seed-map tool. The engine must
 * find the same starts near spawn.
 */
interface Exports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  malloc: (n: number) => number;
  free: (p: number) => void;
  wl_version_from_name: (p: number) => number;
  wl_version_name: (mc: number) => number;
  wl_biome_name: (mc: number, id: number) => number;
  wl_gen_new: (mc: number) => number;
  wl_gen_free: (g: number) => void;
  wl_gen_set_seed: (g: number, seed: bigint) => number;
  wl_spawn: (g: number, out: number) => number;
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
  wl_structure_config: (type: number, mc: number, out: number) => number;
  wl_structure_pos: (type: number, mc: number, seed: bigint, rx: number, rz: number, out: number) => number;
  wl_structure_viable: (g: number, type: number, x: number, z: number) => number;
  wl_gen_lod_grid: (
    g: number,
    dim: number,
    level: number,
    nx: number,
    nz: number,
    out: number,
    meta: number,
  ) => number;
}

const VERSION = '26.4';
const SEED_TEXT = '-410552751819709174';
const SEED = BigInt.asUintN(64, BigInt(SEED_TEXT));
const SPAWN = { x: 48, z: 32 };

let ex: Exports;
let mc: number;
let handle: number;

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
  mc = ex.wl_version_from_name(writeString(VERSION));
  handle = ex.wl_gen_new(mc);
  expect(handle).toBeTruthy();
  expect(ex.wl_gen_set_seed(handle, SEED)).toBe(1);
});

function writeString(s: string): number {
  const bytes = Buffer.from(`${s}\0`);
  const ptr = ex.malloc(bytes.length);
  new Uint8Array(ex.memory.buffer).set(bytes, ptr);
  return ptr;
}

function readString(ptr: number): string {
  if (!ptr) return '';
  const bytes = new Uint8Array(ex.memory.buffer);
  let end = ptr;
  while (bytes[end]) end++;
  return Buffer.from(bytes.subarray(ptr, end)).toString('utf8');
}

function nearestStructure(type: number, cx: number, cz: number, radius: number): { x: number; z: number } | null {
  const cfgPtr = ex.malloc(20);
  const posPtr = ex.malloc(8);
  try {
    expect(ex.wl_structure_config(type, mc, cfgPtr)).toBe(1);
    const regionSize = new Int32Array(ex.memory.buffer, cfgPtr, 5)[1];
    const minChunkX = Math.floor((cx - radius) / 16);
    const maxChunkX = Math.floor((cx + radius) / 16);
    const minChunkZ = Math.floor((cz - radius) / 16);
    const maxChunkZ = Math.floor((cz + radius) / 16);
    let best: { x: number; z: number; d: number } | null = null;
    for (let rx = Math.floor(minChunkX / regionSize); rx <= Math.floor(maxChunkX / regionSize); rx++) {
      for (let rz = Math.floor(minChunkZ / regionSize); rz <= Math.floor(maxChunkZ / regionSize); rz++) {
        if (!ex.wl_structure_pos(type, mc, SEED, rx, rz, posPtr)) continue;
        const [x, z] = new Int32Array(ex.memory.buffer, posPtr, 2);
        const d = Math.hypot(x - cx, z - cz);
        if (d > radius) continue;
        if (!ex.wl_structure_viable(handle, type, x, z)) continue;
        if (!best || d < best.d) best = { x, z, d };
      }
    }
    return best ? { x: best.x, z: best.z } : null;
  } finally {
    ex.free(cfgPtr);
    ex.free(posPtr);
  }
}

describe('published 26.4 seed verification', () => {
  it('resolves version 26.4 and finds the published spawn', () => {
    expect(mc).toBeGreaterThan(0);
    expect(readString(ex.wl_version_name(mc))).toBe(VERSION);
    const out = ex.malloc(8);
    try {
      expect(ex.wl_spawn(handle, out)).toBe(1);
      const [x, z] = new Int32Array(ex.memory.buffer, out, 2);
      expect([x, z]).toEqual([SPAWN.x, SPAWN.z]);
    } finally {
      ex.free(out);
    }
  });

  it('puts the Grove biome at the published spawn', () => {
    const hPtr = ex.malloc(4);
    const bPtr = ex.malloc(4);
    try {
      expect(ex.wl_gen_map_heights(handle, 0, 100, SPAWN.x, SPAWN.z, 4, 1, 1, hPtr)).toBe(1);
      const h = new Float32Array(ex.memory.buffer, hPtr, 1)[0];
      expect(h).toBeGreaterThan(100);
      expect(h).toBeCloseTo(154.84, 1);
      // Quart biome at the height the map path samples (x >> 2, max(h, 63) >> 2, z >> 2).
      const qx = Math.floor(SPAWN.x / 4);
      const qy = Math.floor(Math.max(h, 63) / 4);
      const qz = Math.floor(SPAWN.z / 4);
      expect(ex.wl_gen_biomes(handle, 0, 4, qx, qy, qz, 1, 1, bPtr)).toBe(1);
      const biome = new Int32Array(ex.memory.buffer, bPtr, 1)[0];
      expect(readString(ex.wl_biome_name(mc, biome))).toBe('grove');
    } finally {
      ex.free(hPtr);
      ex.free(bPtr);
    }
  });

  it('matches the published structure starts near spawn', () => {
    const expected: [string, number, { x: number; z: number }, number][] = [
      ['Village', 5, { x: 0, z: 0 }, 1200],
      ['Ancient City', 13, { x: 208, z: 128 }, 1200],
      ['Trial Chambers', 25, { x: 144, z: 288 }, 1200],
      ['Woodland Mansion', 9, { x: 448, z: -544 }, 1200],
      ['Abandoned Camp', 26, { x: -336, z: -464 }, 1200],
      ['Pillager Outpost', 10, { x: -672, z: 240 }, 1200],
      ['Ruined Portal', 11, { x: 0, z: 224 }, 500],
    ];
    for (const [, type, position, radius] of expected) {
      expect(nearestStructure(type, SPAWN.x, SPAWN.z, radius)).toEqual(position);
    }
  });

  it('samples LOD density grids in every dimension', () => {
    const metaPtr = ex.malloc(40);
    try {
      const count = ex.wl_gen_lod_grid(handle, 0, 0, 0, 0, 0, metaPtr);
      expect(count).toBeGreaterThan(0);
      const out = ex.malloc(count * 4);
      try {
        expect(ex.wl_gen_lod_grid(handle, 0, 0, 0, 0, out, metaPtr)).toBe(1);
        const meta = Array.from(new Int32Array(ex.memory.buffer, metaPtr, 10));
        const [gx0, gz0, gn, gyn, G, Gy, y0, ny, s] = meta;
        expect([gx0, gz0, gn, gyn, G, Gy, y0, ny, s]).toEqual([-4, -4, 19, 49, 4, 8, -64, 192, 2]);
        const density = new Float32Array(ex.memory.buffer, out, count);
        const gx = (SPAWN.x - gx0) / G;
        const gz = (SPAWN.z - gz0) / G;
        const col = (gx + gz * gn) * gyn;
        const below = Math.round((0 - y0) / Gy);
        const above = Math.round((312 - y0) / Gy);
        expect(density[col + below]).toBeGreaterThan(0);
        expect(density[col + above]).toBeLessThan(0);
      } finally {
        ex.free(out);
      }
      for (const dim of [-1, 1]) {
        const n = ex.wl_gen_lod_grid(handle, dim, 0, 0, 0, 0, metaPtr);
        expect(n).toBeGreaterThan(0);
        const buf = ex.malloc(n * 4);
        try {
          expect(ex.wl_gen_lod_grid(handle, dim, 0, 0, 0, buf, metaPtr)).toBe(1);
          const m = new Int32Array(ex.memory.buffer, metaPtr, 10);
          expect(m[8]).toBe(2);
          expect(m[3]).toBeGreaterThan(1);
        } finally {
          ex.free(buf);
        }
      }
    } finally {
      ex.free(metaPtr);
    }
  });
});
