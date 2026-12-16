import type { EngineWasm } from './wasm';

export type WorldDimension = 'overworld' | 'nether' | 'end';

/** Biome sample height (blocks) for terrain chunks, matching the map sample levels. */
export function yForDim(dimension: WorldDimension): number {
  return dimension === 'overworld' ? 63 : dimension === 'nether' ? 32 : 0;
}

/**
 * Sample a chunk's 16 x 16 biomes (x * 16 + z) from its 4 x 4 quart grid.
 * `wl_gen_biomes` advances 4 biome cells per index, so each quart cell is
 * requested with its own 1 x 1 call at the chunk's quart origin. Its output is
 * z-major (`out[j * w + i]`), so map it back to the chunk's x-major layout.
 */
export function sampleChunkBiomes(
  engine: EngineWasm,
  handle: number,
  dim: number,
  dimension: WorldDimension,
  cx: number,
  cz: number,
): Int32Array {
  const biomes = new Int32Array(256);
  const yq = Math.floor(yForDim(dimension) / 4);
  const qx0 = cx << 2;
  const qz0 = cz << 2;
  const point = engine.alloc(4);
  try {
    for (let qz = 0; qz < 4; qz++) {
      for (let qx = 0; qx < 4; qx++) {
        const ok = engine.exports.wl_gen_biomes(handle, dim, 4, qx0 + qx, yq, qz0 + qz, 1, 1, point);
        const id = ok ? new Int32Array(engine.exports.memory.buffer, point, 1)[0] : -1;
        for (let x = qx * 4; x < qx * 4 + 4; x++) {
          for (let z = qz * 4; z < qz * 4 + 4; z++) biomes[x * 16 + z] = id;
        }
      }
    }
  } finally {
    engine.free(point);
  }
  return biomes;
}
