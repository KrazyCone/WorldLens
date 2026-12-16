import { describe, expect, it } from 'vitest';
import {
  ANIMATION,
  ANIMATION_TILES,
  LAVA_FRAMES,
  LAVA_FPS,
  LAVA_TICKS,
  WATER_FRAMES,
  WATER_FPS,
  WATER_TICKS,
  buildAnimationClasses,
  framePixels,
  mcmetaAnimation,
  parseMcmeta,
  planAnimation,
  stripFrames,
  textureAnimation,
  tileAnimation,
  tileFrames,
  tileTicks,
} from '../src/renderer/features/viewer/animation';

describe('viewer texture animation classes', () => {
  it('animates water and lava under the names every version uses', () => {
    expect(textureAnimation('water_still')).toBe(ANIMATION.WATER);
    expect(textureAnimation('minecraft:water_flow')).toBe(ANIMATION.WATER);
    expect(textureAnimation('water_overlay')).toBe(ANIMATION.WATER);
    expect(textureAnimation('lava_still')).toBe(ANIMATION.LAVA);
    expect(textureAnimation('lava_flow')).toBe(ANIMATION.LAVA);
    expect(textureAnimation('magma')).toBe(ANIMATION.LAVA);
    expect(textureAnimation('magma_block')).toBe(ANIMATION.LAVA);
    expect(textureAnimation('fire_0')).toBe(ANIMATION.LAVA);
    expect(textureAnimation('soul_fire_1')).toBe(ANIMATION.LAVA);
  });

  it('sways foliage under modern and legacy leaf names', () => {
    expect(textureAnimation('oak_leaves')).toBe(ANIMATION.FOLIAGE);
    expect(textureAnimation('leaves_oak')).toBe(ANIMATION.FOLIAGE);
    expect(textureAnimation('cherry_leaves')).toBe(ANIMATION.FOLIAGE);
    expect(textureAnimation('vine')).toBe(ANIMATION.FOLIAGE);
    expect(textureAnimation('lily_pad')).toBe(ANIMATION.FOLIAGE);
  });

  it('leaves solid blocks and grass tops still', () => {
    expect(textureAnimation('stone')).toBe(ANIMATION.NONE);
    expect(textureAnimation('grass_block_top')).toBe(ANIMATION.NONE);
    expect(textureAnimation('snow')).toBe(ANIMATION.NONE);
    expect(textureAnimation('deepslate_tiles')).toBe(ANIMATION.NONE);
  });

  it('builds one class texel per atlas tile in tile order', () => {
    const table = buildAnimationClasses(['stone', 'water_still', 'lava_still', 'oak_leaves']);
    expect(table.length).toBe(ANIMATION_TILES * 4);
    expect(tileAnimation(table, 0)).toBe(ANIMATION.NONE);
    expect(tileAnimation(table, 1)).toBe(ANIMATION.WATER);
    expect(tileAnimation(table, 2)).toBe(ANIMATION.LAVA);
    expect(tileAnimation(table, 3)).toBe(ANIMATION.FOLIAGE);
    expect(tileAnimation(table, 4)).toBe(ANIMATION.NONE);
    expect(tileAnimation(table, -1)).toBe(ANIMATION.NONE);
    expect(tileAnimation(table, ANIMATION_TILES)).toBe(ANIMATION.NONE);
  });

  it('keeps a missing atlas tile still', () => {
    const table = buildAnimationClasses(['water_still']);
    expect(tileAnimation(table, 200)).toBe(ANIMATION.NONE);
  });
});

describe('mcmeta animation data', () => {
  it('reads frame order and ticks per frame', () => {
    expect(parseMcmeta('{"animation":{"frametime":3,"frames":[0,1,2,3,2,1]}}')).toEqual({
      frametime: 3,
      frames: [0, 1, 2, 3, 2, 1],
    });
    expect(parseMcmeta('{"animation":{}}')).toEqual({ frametime: 1 });
    expect(parseMcmeta('{"animation":{"frametime":0,"frames":[]}}')).toEqual({ frametime: 1 });
    expect(parseMcmeta('{"texture":{"blur":true}}')).toBeNull();
    expect(parseMcmeta('not json')).toBeNull();
    expect(parseMcmeta(undefined)).toBeNull();
  });

  it('reads frame objects with an index and an optional time', () => {
    expect(parseMcmeta('{"animation":{"frametime":3,"frames":[0,{"index":2,"time":4},1]}}')).toEqual({
      frametime: 3,
      frames: [0, 2, 1],
      times: [3, 4, 3],
    });
    // An index-only frame keeps the global frametime, so no times list is needed.
    expect(parseMcmeta('{"animation":{"frametime":3,"frames":[0,{"index":2}]}}')).toEqual({
      frametime: 3,
      frames: [0, 2],
    });
  });

  it('turns mcmeta frames and times into an atlas sequence', () => {
    const meta = parseMcmeta('{"animation":{"frametime":3,"frames":[0,{"index":2,"time":4},1]}}')!;
    // 4 strip frames; frame 2 lasts 4 ticks, the others 3 ticks, so the
    // sequence repeats each index by its duration at 1 tick per entry.
    const plan = mcmetaAnimation(meta, 4, 32);
    expect(plan.frames).toBe(10);
    expect(plan.ticks).toBe(1);
    expect(plan.order).toEqual([0, 0, 0, 2, 2, 2, 2, 1, 1, 1]);
    const ordered = mcmetaAnimation({ frametime: 2, frames: [3, 1] }, 4, 16);
    expect(ordered).toEqual({ frames: 2, ticks: 2, order: [3, 1] });
    const plain = mcmetaAnimation({ frametime: 2 }, 8, 4);
    expect(plain).toEqual({ frames: 4, ticks: 2 });
  });

  it('stores ticks and frame order on the atlas class table', () => {
    const plan = planAnimation(['stone', 'water_still'], (name) =>
      name === 'water_still' ? { frames: 4, ticks: 3, order: [3, 2, 1, 0] } : undefined,
    );
    expect(plan.count[1]).toBe(4);
    expect(plan.first[1]).toBe(2);
    expect(tileTicks(plan.classes, 1)).toBe(3);
    expect(tileTicks(plan.classes, 0)).toBe(0);
    expect(tileFrames(plan.classes, 1)).toEqual({ first: 2, count: 4 });
  });

  it('keeps vanilla timing as the class default when mcmeta has no frametime', () => {
    const plan = planAnimation(['water_still', 'lava_still']);
    expect(tileTicks(plan.classes, 0)).toBe(0);
    expect(tileTicks(plan.classes, 1)).toBe(0);
    expect(WATER_TICKS).toBe(2);
    expect(LAVA_TICKS).toBe(3);
    expect(WATER_FPS).toBe(10);
    expect(LAVA_FPS).toBeCloseTo(20 / 3);
  });
});

describe('frame strips', () => {
  it('lays frame tiles out after the base tiles', () => {
    const names = ['stone', 'water_still', 'oak_leaves', 'lava_still'];
    const plan = planAnimation(names);
    expect(plan.count[0]).toBe(0);
    expect(plan.count[1]).toBe(WATER_FRAMES);
    expect(plan.count[2]).toBe(0);
    expect(plan.count[3]).toBe(LAVA_FRAMES);
    expect(plan.first[1]).toBe(4);
    expect(plan.first[3]).toBe(4 + WATER_FRAMES);
    expect(plan.tileCount).toBe(4 + WATER_FRAMES + LAVA_FRAMES);
    // The class table points at the strip and its length.
    expect(tileFrames(plan.classes, 1)).toEqual({ first: 4, count: WATER_FRAMES });
    expect(tileFrames(plan.classes, 3)).toEqual({ first: 4 + WATER_FRAMES, count: LAVA_FRAMES });
    expect(tileFrames(plan.classes, 0)).toEqual({ first: 0, count: 0 });
    // Foliage sways in the vertex shader and needs no frames.
    expect(tileFrames(plan.classes, 2)).toEqual({ first: 0, count: 0 });
  });

  it('uses real strip frame counts when a tile has a strip', () => {
    // water_still is a 16 x 256 strip (16 frames), magma a 16 x 64 strip (4).
    expect(stripFrames(16, 256, WATER_FRAMES)).toBe(16);
    expect(stripFrames(16, 64, LAVA_FRAMES)).toBe(4);
    expect(stripFrames(16, 16, WATER_FRAMES)).toBe(0);
    expect(stripFrames(16, 40, WATER_FRAMES)).toBe(0);
    expect(stripFrames(16, 512, WATER_FRAMES)).toBe(WATER_FRAMES);
    const names = ['stone', 'magma', 'lava_still'];
    const plan = planAnimation(names, (name) => (name === 'magma' ? 4 : name === 'lava_still' ? 16 : undefined));
    expect(plan.count[1]).toBe(4);
    expect(plan.first[1]).toBe(3);
    expect(plan.count[2]).toBe(16);
    expect(plan.first[2]).toBe(7);
    expect(plan.tileCount).toBe(3 + 4 + 16);
    expect(tileFrames(plan.classes, 1)).toEqual({ first: 3, count: 4 });
  });

  it('animates any real strip, not only water and lava', () => {
    // Crimson and warped stems are animated vanilla textures with mcmeta.
    const plan = planAnimation(['stone', 'crimson_stem', 'warped_stem'], (name) =>
      name === 'crimson_stem'
        ? { frames: 5, ticks: 10 }
        : name === 'warped_stem'
          ? { frames: 3, ticks: 1, order: [2, 0, 1] }
          : undefined,
    );
    expect(plan.count[1]).toBe(5);
    expect(plan.first[1]).toBe(3);
    expect(tileTicks(plan.classes, 1)).toBe(10);
    expect(tileAnimation(plan.classes, 1)).toBe(ANIMATION.NONE);
    expect(tileFrames(plan.classes, 2)).toEqual({ first: 8, count: 3 });
    expect(tileTicks(plan.classes, 2)).toBe(1);
    expect(plan.tileCount).toBe(11);
  });

  it('gives no frames when the atlas is full', () => {
    const names = Array.from({ length: ANIMATION_TILES - 4 }, () => 'stone');
    names.push('water_still');
    const plan = planAnimation(names);
    // 16 frames do not fit in the 4 tiles that are left.
    expect(plan.count[names.length - 1]).toBe(0);
    expect(plan.first[names.length - 1]).toBe(-1);
    expect(plan.tileCount).toBe(names.length);
    // The tile is still water, it just does not animate.
    expect(tileAnimation(plan.classes, names.length - 1)).toBe(ANIMATION.WATER);
    expect(tileFrames(plan.classes, names.length - 1)).toEqual({ first: 0, count: 0 });
  });

  it('makes frame 0 the base tile and later frames shifted stills', () => {
    const size = 4;
    const base = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      base[i * 4] = (i * 10) % 256;
      base[i * 4 + 1] = 100;
      base[i * 4 + 2] = 50;
      base[i * 4 + 3] = 200;
    }
    const zero = framePixels(base, size, 0, WATER_FRAMES, ANIMATION.WATER);
    expect(Array.from(zero)).toEqual(Array.from(base));
    const one = framePixels(base, size, 1, WATER_FRAMES, ANIMATION.WATER);
    // The last pixel moves to (0, 0) after a one-texel diagonal shift, with
    // the same brightness step every pixel gets on frame 1.
    const gain = 1 + 0.06 * Math.sin((1 / WATER_FRAMES) * Math.PI * 2);
    const scale = (value: number) => Math.min(255, Math.max(0, Math.round(value * gain)));
    expect(one[0]).toBe(scale(base[(size * size - 1) * 4]));
    // Alpha is copied, never scaled with the brightness step.
    for (let i = 0; i < size * size; i++) expect(one[i * 4 + 3]).toBe(200);
    // Frame 1 is a different still from frame 0.
    expect(Array.from(one)).not.toEqual(Array.from(zero));
  });

  it('loops water back to the base tile after 16 frames', () => {
    const size = 4;
    const base = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) base[i * 4] = i * 15;
    expect(framePixels(base, size, WATER_FRAMES, WATER_FRAMES, ANIMATION.WATER)[0]).toBe(base[0]);
    // Lava moves two texels across per frame and is slower.
    const lava1 = framePixels(base, size, 1, LAVA_FRAMES, ANIMATION.LAVA);
    const water1 = framePixels(base, size, 1, WATER_FRAMES, ANIMATION.WATER);
    expect(Array.from(lava1)).not.toEqual(Array.from(water1));
  });
});
