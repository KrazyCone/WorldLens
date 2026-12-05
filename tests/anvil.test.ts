import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WorldSession } from '../src/main/world';
import { levelDat, regionFile } from './helpers/nbt-writer';

let dir: string;
let world: string;
let session: WorldSession;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'worldlens-test-'));
  world = path.join(dir, 'TestWorld');
  await mkdir(path.join(world, 'region'), { recursive: true });
  await writeFile(path.join(world, 'level.dat'), levelDat({ seed: 262n, levelName: 'Synthetic World' }));
  await writeFile(
    path.join(world, 'region', 'r.0.0.mca'),
    regionFile([
      { cx: 0, cz: 0 },
      { cx: 1, cz: 0, topBlock: 'minecraft:sand' },
    ]),
  );
  session = await WorldSession.openFolder(world);
});

afterAll(async () => {
  await session?.close();
  await rm(dir, { recursive: true, force: true });
});

describe('anvil import', () => {
  it('reads level.dat metadata', () => {
    expect(session.level.name).toBe('Synthetic World');
    expect(session.level.version).toBe('1.20.1');
    expect(session.level.seed).toBe(262n);
    expect(session.level.spawn).toEqual({ x: 12, y: 70, z: -34 });
  });

  it('summarises a chunk with the real surface block', async () => {
    const summary = await session.summary(0, 0, 'overworld');
    expect(summary).not.toBeNull();
    expect(summary!.surface[0]).toBe(16);
    expect(summary!.palette[summary!.surfaceBlock[0]]).toBe('minecraft:grass_block');
    expect(summary!.biomes[0]).toBe(1);
  });

  it('reads a second chunk with different surface material', async () => {
    const summary = await session.summary(1, 0, 'overworld');
    expect(summary).not.toBeNull();
    expect(summary!.palette[summary!.surfaceBlock[5]]).toBe('minecraft:sand');
  });

  it('produces a full block volume with air and stone', async () => {
    const volume = await session.volume(0, 0, 'overworld');
    expect(volume).not.toBeNull();
    const { palette, indices, height, minY } = volume!;
    const air = palette.indexOf('minecraft:air');
    const stone = palette.indexOf('minecraft:stone');
    expect(indices[(0 * 16 + 0) * height + (15 - minY)]).toBe(palette.indexOf('minecraft:grass_block'));
    expect(indices[(0 * 16 + 0) * height + (0 - minY)]).toBe(stone);
    expect(indices[(0 * 16 + 0) * height + (300 - minY)]).toBe(air);
  });

  it('reports structures stored in the save, merging duplicate starts', () => {
    expect(session.structures).toHaveLength(1);
    expect(session.structures[0]).toMatchObject({ key: 'village', x: 8, z: 8 });
  });

  it('exposes region metadata in the open result', () => {
    const result = session.result();
    expect(result.chunkCount).toBe(2);
    expect(result.dimensions).toContain('overworld');
    expect(result.record.source).toBe('import');
    expect(result.spawn).toEqual({ x: 12, z: -34 });
  });

  it('returns null for a missing chunk instead of throwing', async () => {
    expect(await session.summary(20, 20, 'overworld')).toBeNull();
  });

  it('handles a missing dimension gracefully', async () => {
    expect(await session.summary(0, 0, 'nether')).toBeNull();
  });
});
