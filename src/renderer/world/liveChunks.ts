import type { ChunkTerrain } from '../engine/client';
import type { LiveChunk } from '../../shared/types';

/**
 * Decode the run-length payload the companion mod sends. The wire form is
 * base64 over byte pairs: palette index, run length (1-255). Runs never cross
 * a column: a column is 16 x 16 blocks, read from the lowest Y upward.
 */
export function decodeChunkRle(encoded: string): Uint8Array {
  if (!encoded) return new Uint8Array(0);
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw new Error('The live chunk payload is not valid base64.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const out: number[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const value = bytes[i];
    const run = bytes[i + 1] || 1;
    for (let n = 0; n < run; n++) out.push(value);
  }
  return Uint8Array.from(out);
}

export interface LiveTerrainOptions {
  /** Biome index used for tinting. Live blocks do not carry biome ids. */
  biomeIndex?: number;
}

/**
 * Turn a verified live chunk into the same shape the terrain mesher and the
 * printer already use. Every block stays in palette order, so the real block
 * names reach the renderer (and modded names are kept for the printer).
 */
export function liveChunkToTerrain(chunk: LiveChunk, options: LiveTerrainOptions = {}): ChunkTerrain {
  const width = 16;
  const height = Math.max(1, Math.min(1024, Math.floor(chunk.height)));
  const columns = width * width;
  const expected = columns * height;
  const decoded = decodeChunkRle(chunk.rle);
  if (decoded.length < expected) {
    // Never mark a short payload verified. Missing blocks would look like air
    // and the UI would claim the chunk is real Minecraft data.
    throw new Error('The live chunk payload is incomplete.');
  }
  const palette = chunk.palette.length ? chunk.palette : ['air'];
  const indices = new Uint16Array(expected);
  const solid = new Uint8Array(expected);
  const surface = new Int32Array(columns);
  const biomes = new Int32Array(columns);
  const biome = options.biomeIndex ?? -1;
  biomes.fill(biome);

  for (let column = 0; column < columns; column++) {
    const base = column * height;
    let top = chunk.minY;
    for (let y = 0; y < height; y++) {
      const index = decoded[base + y] ?? 0;
      const name = palette[index] ?? 'air';
      indices[base + y] = Math.min(index, 65535);
      // The mod sends registry names such as minecraft:air, while imported
      // saves use the same name without the namespace.
      const bare = name.replace(/^minecraft:/, '');
      const air = !bare || bare === 'air' || bare === 'cave_air' || bare === 'void_air';
      if (!air) {
        solid[base + y] = 1;
        top = chunk.minY + y + 1;
      }
    }
    surface[column] = top;
  }
  return {
    cx: chunk.cx,
    cz: chunk.cz,
    dimension: chunk.dimension,
    minY: chunk.minY,
    height,
    solid,
    surface,
    biomes,
    palette,
    indices,
    verified: true,
  };
}

/** True when a live payload carries a complete chunk volume. */
export function isCompleteLiveChunk(chunk: LiveChunk): boolean {
  if (!chunk.rle || !chunk.palette.length) return false;
  try {
    const expected = 256 * Math.max(1, Math.min(1024, Math.floor(chunk.height)));
    return decodeChunkRle(chunk.rle).length >= expected;
  } catch {
    return false;
  }
}
