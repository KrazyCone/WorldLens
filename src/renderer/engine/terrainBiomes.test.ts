import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sampleChunkBiomes } from './terrainBiomes';
import { loadEngine, type EngineWasm } from './wasm';

let engine: EngineWasm;
let handle = 0;
let names = new Map<number, string>();

beforeAll(async () => {
  engine = await loadEngine(readFileSync(new URL('../../../engine/wl_engine.wasm', import.meta.url)));
  const versionPtr = engine.writeString('26.4');
  const mc = engine.exports.wl_version_from_name(versionPtr);
  engine.free(versionPtr);
  expect(mc).toBeGreaterThan(0);
  for (let id = 0; id < 256; id++) {
    const ptr = engine.exports.wl_biome_name(mc, id);
    if (ptr) names.set(id, engine.readString(ptr));
  }
  handle = engine.exports.wl_gen_new(mc);
  expect(handle).toBeGreaterThan(0);
  expect(engine.exports.wl_gen_set_seed(handle, 262n)).toBe(1);
});

afterAll(() => {
  if (handle) engine.exports.wl_gen_free(handle);
});

describe('chunk biome sampling', () => {
  it('keeps a uniform chunk uniform (seed 262, 26.4, chunk 0 0)', () => {
    const biomes = sampleChunkBiomes(engine, handle, 0, 'overworld', 0, 0);
    expect(biomes).toHaveLength(256);
    expect(new Set(Array.from(biomes, (id) => names.get(id)))).toEqual(new Set(['mushroom_fields']));
  });

  it('samples the 4 x 4 quart grid of a mixed-biome chunk at the right positions', () => {
    // cubiomes 26.4 seed 262 at block (-880, -1648), quart Y 15:
    // rows qz 0..2 are all meadow; row qz 3 is plains, plains, meadow, meadow.
    const biomes = sampleChunkBiomes(engine, handle, 0, 'overworld', -55, -103);
    const counts: Record<string, number> = {};
    for (const id of biomes) {
      const name = names.get(id) ?? `unknown:${id}`;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    expect(counts).toEqual({ meadow: 224, plains: 32 });
    expect(names.get(biomes[0 * 16 + 0])).toBe('meadow');
    expect(names.get(biomes[0 * 16 + 12])).toBe('plains');
    expect(names.get(biomes[0 * 16 + 15])).toBe('plains');
    expect(names.get(biomes[7 * 16 + 12])).toBe('plains');
    expect(names.get(biomes[8 * 16 + 12])).toBe('meadow');
    expect(names.get(biomes[15 * 16 + 15])).toBe('meadow');
  });
});
