/**
 * Which atlas tiles animate in the WebGL2 viewer, and how.
 *
 * Animated textures are vertical strips, like Minecraft's animated PNGs: one
 * frame per row. Real game textures also ship a `.png.mcmeta` file that gives
 * the frame order and how many ticks (1/20 s) each frame stays. The atlas
 * builder copies each real frame to its own tile (`planAnimation`,
 * `stripFrames`, `parseMcmeta`). When a tile has no strip, `framePixels`
 * paints a short fallback strip of still frames from the base tile instead.
 * The shader swaps whole tiles at the texture's own frame rate, so water and
 * lava step from frame to frame like Minecraft's animated textures instead of
 * sliding. Leaves sway in the chunk vertex shader instead and need no frames.
 *
 * Nothing here depends on the Minecraft version: the texture names have been
 * the same since 1.13, and the legacy names from older versions are matched
 * too.
 *
 * The class table is one RGBA texel per atlas tile:
 *   R = class (0 none, 1 water, 2 lava, 3 foliage)
 *   G = first frame tile index (0 when the tile has no frames)
 *   B = frame count (0 when the tile has no frames)
 *   A = ticks per frame from `.mcmeta` (0 means the class default)
 * A tile with frame count > 0 animates at its own ticks (20 / ticks fps);
 * without ticks it uses the class default (water 10 fps, lava 6.67 fps,
 * any other strip 20 fps). That covers every animated real game texture,
 * like crimson_stem and warped_stem, not only water and lava. A shader
 * reads a tile's entry with one texelFetch.
 */

export const ANIMATION = {
  NONE: 0,
  WATER: 1,
  LAVA: 2,
  FOLIAGE: 3,
} as const;

/** Width of the class texture, in tiles (also the most tiles the atlas can hold). */
export const ANIMATION_TILES = 256;

/** Most frames taken from a strip (or generated for a fallback strip). */
export const WATER_FRAMES = 16;
export const LAVA_FRAMES = 16;
/** Vanilla defaults when no `.mcmeta` says otherwise: water 2 ticks, lava 3. */
export const WATER_TICKS = 2;
export const LAVA_TICKS = 3;
/** Frames per second the shaders show by default. Water matches vanilla's 0.1s step. */
export const WATER_FPS = 20 / WATER_TICKS;
export const LAVA_FPS = 20 / LAVA_TICKS;

/**
 * Class for one texture name. Accepts modern names (`oak_leaves`) and the
 * legacy flat names (`leaves_oak`) that older versions and packs use.
 */
export function textureAnimation(name: string): number {
  const key = name.toLowerCase().replace(/^minecraft:/, '');
  // Water and lava names did not change between versions.
  if (key === 'water_still' || key === 'water_flow' || key.startsWith('water_')) return ANIMATION.WATER;
  if (key === 'lava_still' || key === 'lava_flow' || key === 'magma' || key === 'magma_block') return ANIMATION.LAVA;
  if (key === 'fire_0' || key === 'fire_1' || key === 'soul_fire_0' || key === 'soul_fire_1') return ANIMATION.LAVA;
  // Leaves moved from `leaves_oak` to `oak_leaves` in 1.13; both sway.
  if (key.endsWith('_leaves') || key.startsWith('leaves_')) return ANIMATION.FOLIAGE;
  if (key === 'vine' || key === 'lily_pad' || key === 'azalea' || key === 'flowering_azalea') return ANIMATION.FOLIAGE;
  return ANIMATION.NONE;
}

/** Timing and frame order read from a texture's `.png.mcmeta`. */
export interface McmetaAnimation {
  /** Frame indices into the strip, in display order. */
  frames?: number[];
  /** Ticks for each frame when `.mcmeta` gives per-frame `time` values. */
  times?: number[];
  /** Game ticks (1/20 s) each frame stays. */
  frametime: number;
}

/** Parse a `.png.mcmeta` file. Returns null when it has no animation block. */
export function parseMcmeta(text?: string | null): McmetaAnimation | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as { animation?: { frametime?: unknown; frames?: unknown } };
    const animation = parsed?.animation;
    if (!animation || typeof animation !== 'object') return null;
    const frametime =
      typeof animation.frametime === 'number' && Number.isFinite(animation.frametime) && animation.frametime >= 1
        ? Math.round(animation.frametime)
        : 1;
    let frames: number[] | undefined;
    let times: number[] | undefined;
    if (Array.isArray(animation.frames)) {
      const indices: number[] = [];
      const durations: number[] = [];
      let explicitTime = false;
      for (const value of animation.frames) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          indices.push(Math.floor(Math.abs(value)));
          durations.push(frametime);
        } else if (value && typeof value === 'object') {
          const frame = value as { index?: unknown; time?: unknown };
          if (typeof frame.index === 'number' && Number.isFinite(frame.index)) {
            indices.push(Math.floor(Math.abs(frame.index)));
            const time =
              typeof frame.time === 'number' && Number.isFinite(frame.time) && frame.time >= 1
                ? Math.round(frame.time)
                : frametime;
            if (time !== frametime) explicitTime = true;
            durations.push(time);
          }
        }
      }
      if (indices.length) {
        frames = indices;
        if (explicitTime) times = durations;
      }
    }
    if (!frames) return { frametime };
    return times ? { frames, times, frametime } : { frames, frametime };
  } catch {
    return null;
  }
}

export interface AnimationSource {
  /** Number of frames to draw from the strip. */
  frames: number;
  /** Ticks per frame from `.mcmeta`; omitted uses the class default. */
  ticks?: number;
  /** Strip frame index to show at each step (from `.mcmeta`); omitted is 0, 1, 2... */
  order?: number[];
}

/**
 * Turn a `.mcmeta` animation block into an atlas frame plan for a strip with
 * `strip` frames. Explicit per-frame `time` values are expanded into repeated
 * entries at 1 tick per entry; otherwise the single
 * `frametime` sets the ticks per frame.
 */
export function mcmetaAnimation(meta: McmetaAnimation, strip: number, maxFrames = 255): AnimationSource {
  const raw = Math.max(1, Math.floor(strip));
  const cap = Math.max(1, Math.min(255, Math.floor(maxFrames)));
  const wrap = (index: number) => ((index % raw) + raw) % raw;
  if (!meta.frames || meta.frames.length === 0) {
    return { frames: Math.min(raw, cap), ticks: meta.frametime };
  }
  let order = meta.frames.map(wrap);
  let ticks = meta.frametime;
  if (meta.times && meta.times.length === order.length && meta.times.some((time) => time !== meta.frametime)) {
    const sequence: number[] = [];
    for (let i = 0; i < order.length && sequence.length < cap; i++) {
      const repeats = Math.max(1, Math.min(cap, Math.round(meta.times[i] ?? meta.frametime)));
      for (let q = 0; q < repeats && sequence.length < cap; q++) sequence.push(order[i]);
    }
    order = sequence;
    ticks = 1;
  }
  order = order.slice(0, cap);
  return { frames: order.length, ticks, order };
}

export interface AnimationPlan {
  /** RGBA class table: class, first frame tile, frame count, ticks per frame. */
  classes: Uint8Array;
  /** First generated frame tile for each base tile, or -1. */
  first: Int32Array;
  /** Generated frame count for each base tile. */
  count: Uint8Array;
  /** Base tiles plus all generated frame tiles. */
  tileCount: number;
}

/**
 * Frames in a vertical animation strip (`width` x `height` pixels), capped
 * at `maxFrames`. Returns 0 for an ordinary square (or invalid) image.
 */
export function stripFrames(width: number, height: number, maxFrames: number): number {
  if (width <= 0 || height <= width || height % width !== 0) return 0;
  return Math.min(maxFrames, height / width);
}

/**
 * Lay out frame tiles after the base tiles. `names` is the atlas tile order.
 * `framesFor` can give the real frame plan of a strip for one tile; tiles
 * without a strip get the default water or lava frame count. If the atlas
 * has no room left, that tile keeps its class but gets 0 frames.
 */
export function planAnimation(
  names: string[],
  framesFor?: (name: string, cls: number) => number | AnimationSource | undefined,
): AnimationPlan {
  const classes = new Uint8Array(ANIMATION_TILES * 4);
  const first = new Int32Array(names.length).fill(-1);
  const count = new Uint8Array(names.length);
  let next = Math.min(names.length, ANIMATION_TILES);
  names.forEach((name, index) => {
    const cls = textureAnimation(name);
    const fallback = cls === ANIMATION.WATER ? WATER_FRAMES : cls === ANIMATION.LAVA ? LAVA_FRAMES : 0;
    // Ask for a real strip for every name: any animated vanilla texture
    // (water, lava, crimson_stem, warped_stem, magma...) can have frames.
    const given = framesFor?.(name, cls);
    const source: AnimationSource | undefined =
      typeof given === 'number' ? { frames: given } : given;
    let frames = Math.max(0, Math.min(255, Math.floor(source?.frames ?? fallback)));
    if (next + frames > ANIMATION_TILES) frames = 0;
    if (frames > 0 && index < ANIMATION_TILES) {
      first[index] = next;
      count[index] = frames;
      next += frames;
      classes[index * 4 + 1] = first[index];
    }
    if (index < ANIMATION_TILES) {
      classes[index * 4] = cls;
      classes[index * 4 + 2] = count[index];
      classes[index * 4 + 3] = source?.ticks ? Math.max(0, Math.min(255, Math.round(source.ticks))) : 0;
    }
  });
  return { classes, first, count, tileCount: next };
}

/** Per-tile class table only (used by tests and simple callers). */
export function buildAnimationClasses(names: string[]): Uint8Array {
  return planAnimation(names).classes;
}

/** Read one tile's class back out of the table. */
export function tileAnimation(classes: Uint8Array, index: number): number {
  if (index < 0 || index >= ANIMATION_TILES) return ANIMATION.NONE;
  return classes[index * 4] ?? ANIMATION.NONE;
}

/** Read one tile's frame strip out of the table. */
export function tileFrames(classes: Uint8Array, index: number): { first: number; count: number } {
  if (index < 0 || index >= ANIMATION_TILES) return { first: 0, count: 0 };
  return { first: classes[index * 4 + 1] ?? 0, count: classes[index * 4 + 2] ?? 0 };
}

/** Ticks per frame stored for one tile (0 means the class default). */
export function tileTicks(classes: Uint8Array, index: number): number {
  if (index < 0 || index >= ANIMATION_TILES) return 0;
  return classes[index * 4 + 3] ?? 0;
}

/**
 * Fallback frame for a tile with no strip, as a still image. Frame 0 is the
 * base tile unchanged. Later frames shift the pixels by whole texels and
 * nudge the brightness, so each frame is a distinct still tile.
 */
export function framePixels(base: Uint8ClampedArray, size: number, frame: number, count: number, cls: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(base.length);
  const water = cls === ANIMATION.WATER;
  const sx = water ? frame % size : (frame * 2) % size;
  const sy = frame % size;
  const amp = water ? 0.06 : 0.1;
  const gain = count > 0 ? 1 + amp * Math.sin((frame / count) * Math.PI * 2) : 1;
  const wrap = (value: number) => ((value % size) + size) % size;
  for (let y = 0; y < size; y++) {
    const srcY = wrap(y - sy);
    for (let x = 0; x < size; x++) {
      const srcX = wrap(x - sx);
      const si = (srcY * size + srcX) * 4;
      const di = (y * size + x) * 4;
      out[di] = Math.min(255, Math.max(0, Math.round(base[si] * gain)));
      out[di + 1] = Math.min(255, Math.max(0, Math.round(base[si + 1] * gain)));
      out[di + 2] = Math.min(255, Math.max(0, Math.round(base[si + 2] * gain)));
      out[di + 3] = base[si + 3];
    }
  }
  return out;
}
