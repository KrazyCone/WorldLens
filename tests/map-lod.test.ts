import { describe, expect, it } from 'vitest';
import { blockScaleForZoom, TILE_BLOCKS } from '../src/renderer/features/map/tiles';

describe('map level of detail', () => {
  it('uses native detail when close', () => {
    expect(blockScaleForZoom(1)).toBe(1);
    expect(blockScaleForZoom(8)).toBe(1);
  });

  it('halves detail as the map zooms out', () => {
    expect(blockScaleForZoom(16)).toBe(8);
    expect(blockScaleForZoom(64)).toBe(32);
    expect(blockScaleForZoom(1024)).toBe(512);
    expect(blockScaleForZoom(131072)).toBe(65536);
  });

  it('keeps a far tile on screen', () => {
    const scale = 131072;
    const tileBlocks = TILE_BLOCKS * blockScaleForZoom(scale);
    expect(tileBlocks / scale).toBeGreaterThanOrEqual(64);
  });
});
