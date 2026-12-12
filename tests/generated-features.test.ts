import { describe, expect, it } from 'vitest';
import { oreVeinsForChunk, structurePreview } from '../src/renderer/features/viewer/generatedFeatures';

describe('generated seed features', () => {
  it('places deterministic ore veins inside the chunk', () => {
    const first = oreVeinsForChunk(262, -3, 7, -64, 384);
    const second = oreVeinsForChunk(262, -3, 7, -64, 384);
    expect(first.length).toBeGreaterThan(20);
    expect(second).toEqual(first);
    for (const block of first) {
      expect(block.x).toBeGreaterThanOrEqual(-48);
      expect(block.x).toBeLessThan(-32);
      expect(block.z).toBeGreaterThanOrEqual(112);
      expect(block.z).toBeLessThan(128);
      expect(block.y).toBeGreaterThanOrEqual(-64);
      expect(block.y).toBeLessThan(320);
    }
  });

  it('gives a different seed different veins', () => {
    const a = oreVeinsForChunk(1, 0, 0, -64, 384);
    const b = oreVeinsForChunk(2, 0, 0, -64, 384);
    expect(b).not.toEqual(a);
  });

  it('does not stamp a generic platform on features with their own generator', () => {
    for (const key of ['geode', 'mineshaft', 'desert_well', 'treasure']) {
      const blocks = structurePreview({ id: key, type: 1, key, label: key, x: 0, y: 64, z: 0, dimension: 'overworld', source: 'generated' });
      expect(blocks).toEqual([]);
    }
  });

  it('builds a structure preview at the marker position', () => {
    const blocks = structurePreview({ id: 'v', type: 1, key: 'village', label: 'Village', x: 100, y: 70, z: -40, dimension: 'overworld', source: 'generated' });
    expect(blocks.length).toBeGreaterThan(40);
    expect(blocks.some((block) => Math.abs(block.x - 100) <= 3 && Math.abs(block.z + 40) <= 3)).toBe(true);
    expect(blocks.every((block) => Math.abs(block.x - 100) <= 10 && Math.abs(block.z + 40) <= 10)).toBe(true);
  });
});
