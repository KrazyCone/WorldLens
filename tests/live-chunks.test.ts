import { describe, expect, it } from 'vitest';
import { decodeChunkRle, isCompleteLiveChunk, liveChunkToTerrain } from '../src/renderer/world/liveChunks';
import type { LiveChunk } from '../src/shared/types';

function encodeRle(values: number[]): string {
  const bytes: number[] = [];
  let index = 0;
  while (index < values.length) {
    const value = values[index];
    let run = 1;
    while (index + run < values.length && values[index + run] === value && run < 255) run++;
    bytes.push(value, run);
    index += run;
  }
  return Buffer.from(bytes).toString('base64');
}

function makeChunk(height = 8): LiveChunk {
  const palette = ['minecraft:air', 'minecraft:stone', 'minecraft:water', 'minecraft:diamond_ore'];
  const values: number[] = [];
  for (let column = 0; column < 256; column++) {
    for (let y = 0; y < height; y++) {
      if (y === 0) values.push(1);
      else if (y === 1) values.push(3);
      else if (y < 6) values.push(2);
      else values.push(0);
    }
  }
  return {
    dimension: 'overworld',
    cx: -3,
    cz: 7,
    minY: -64,
    height,
    palette,
    rle: encodeRle(values),
    receivedAt: 1,
  };
}

describe('verified live chunks', () => {
  it('round-trips a run-length payload', () => {
    const values = [1, 1, 1, 2, 0, 0, 0, 0];
    expect([...decodeChunkRle(encodeRle(values))]).toEqual(values);
  });

  it('builds a terrain chunk with the real palette and surface', () => {
    const chunk = makeChunk();
    const terrain = liveChunkToTerrain(chunk, { biomeIndex: 4 });
    expect(terrain.verified).toBe(true);
    expect(terrain.palette).toEqual(chunk.palette);
    expect(terrain.minY).toBe(-64);
    expect(terrain.height).toBe(8);
    // Column 0: blocks at -64..(-57). Water runs to -59, air above.
    expect(terrain.indices![0]).toBe(1);
    expect(terrain.indices![1]).toBe(3);
    expect(terrain.indices![2]).toBe(2);
    expect(terrain.solid[0]).toBe(1);
    expect(terrain.solid[6]).toBe(0);
    expect(terrain.surface[0]).toBe(-58);
    expect(terrain.biomes[0]).toBe(4);
  });

  it('keeps negatives and chunk coordinates exact', () => {
    const terrain = liveChunkToTerrain(makeChunk());
    expect(terrain.cx).toBe(-3);
    expect(terrain.cz).toBe(7);
    expect(terrain.surface.length).toBe(256);
    expect(terrain.solid.length).toBe(256 * 8);
  });

  it('detects and refuses a truncated payload', () => {
    const chunk = makeChunk();
    const short = { ...chunk, rle: chunk.rle.slice(0, 20) };
    expect(isCompleteLiveChunk(short)).toBe(false);
    expect(isCompleteLiveChunk(chunk)).toBe(true);
    expect(() => liveChunkToTerrain(short)).toThrow(/incomplete/i);
  });

  it('rejects invalid base64', () => {
    expect(() => decodeChunkRle('%%%not-base64%%%')).toThrow();
  });
});
