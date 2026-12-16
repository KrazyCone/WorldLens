import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChunkTerrain } from '../../engine/client';
import { sampleChunkBiomes } from '../../engine/terrainBiomes';
import { loadEngine, type EngineWasm } from '../../engine/wasm';
import { buildChunkGeometry } from './terrain';

let engine: EngineWasm;
let chunk: ChunkTerrain;
let biomeNames: string[] = [];
let seed = 0;

function readString(e: EngineWasm, pointer: number) {
  return e.readString(pointer);
}

beforeAll(async () => {
  const wasm = readFileSync(new URL('../../../../engine/wl_engine.wasm', import.meta.url));
  engine = await loadEngine(wasm);
  const e = engine;
  const versionPtr = e.writeString('1.18');
  const mc = e.exports.wl_version_from_name(versionPtr);
  e.free(versionPtr);
  expect(mc).toBeGreaterThan(0);

  biomeNames = [];
  for (let id = 0; id < 256; id++) biomeNames[id] = readString(e, e.exports.wl_biome_name(mc, id));

  const handle = e.exports.wl_gen_new(mc);
  expect(handle).toBeGreaterThan(0);
  expect(e.exports.wl_gen_set_seed(handle, 262n)).toBe(1);
  seed = 262;

  const solidPtr = e.alloc(256 * 384);
  const heightsPtr = e.alloc(256 * 4);
  const infoPtr = e.alloc(4 * 4);
  expect(e.exports.wl_gen_terrain_chunk(handle, 0, 0, 0, solidPtr, heightsPtr, infoPtr)).toBe(1);
  const info = new Int32Array(e.exports.memory.buffer, infoPtr, 4);
  const height = info[0];
  const minY = info[1];
  const solid = new Uint8Array(e.exports.memory.buffer, solidPtr, 256 * height).slice();
  const surface = new Int32Array(e.exports.memory.buffer, heightsPtr, 256).slice();
  const biomes = sampleChunkBiomes(e, handle, 0, 'overworld', 0, 0);
  chunk = { cx: 0, cz: 0, dimension: 'overworld', minY, height, solid, surface, biomes };
  e.free(solidPtr);
  e.free(heightsPtr);
  e.free(infoPtr);
  e.exports.wl_gen_free(handle);
});

describe('real seed terrain', () => {
  it('generates a block volume for 1.18 seed 262', () => {
    expect(seed).toBe(262);
    expect(chunk.height).toBe(384);
    expect(chunk.minY).toBe(-64);
    const solids = chunk.solid.reduce((total, value) => total + value, 0);
    expect(solids).toBeGreaterThan(10_000);
    expect(Math.min(...chunk.surface)).toBeGreaterThan(0);
    expect(biomeNames[chunk.biomes[0]]).toBe('mushroom_fields');
  });

  it('meshes real terrain with consistent face winding', () => {
    const geometry = buildChunkGeometry(chunk, {}, biomeNames, 'overworld', { caves: true });
    expect(geometry.solid).not.toBeNull();
    expect(geometry.triangles).toBeGreaterThan(1000);
    const { positions, normals } = geometry.solid!;
    expect(positions.every((value) => Number.isFinite(value))).toBe(true);
    let minimumDot = Number.POSITIVE_INFINITY;
    for (let i = 0; i < positions.length; i += 9) {
      const ux = positions[i + 3] - positions[i];
      const uy = positions[i + 4] - positions[i + 1];
      const uz = positions[i + 5] - positions[i + 2];
      const vx = positions[i + 6] - positions[i];
      const vy = positions[i + 7] - positions[i + 1];
      const vz = positions[i + 8] - positions[i + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      minimumDot = Math.min(minimumDot, nx * normals[i] + ny * normals[i + 1] + nz * normals[i + 2]);
    }
    expect(minimumDot).toBeGreaterThan(0);
    expect(geometry.surfaceAverage).toBeGreaterThan(50);
    expect(geometry.surfaceAverage).toBeLessThan(110);
  });
});
