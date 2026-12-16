import type { BlockTexture } from '../../../shared/api';
import { api } from '../../platform';
import { BLOCK_DEFS, TINTED_TEXTURES } from './blocks';
import {
  framePixels,
  mcmetaAnimation,
  parseMcmeta,
  planAnimation,
  stripFrames,
  textureAnimation,
  type AnimationSource,
} from './animation';
import { drawFallbackTile, TILE as TILE_SIZE } from './fallbackTextures';
import { LOD_STATES } from './gl/lodNode';

const COLUMNS = 32;
/** Most frame rows taken from a real game strip (vanilla water is 32). */
const MAX_STRIP_FRAMES = 64;

export interface ViewerAtlas {
  /** The painted atlas canvas; the WebGL2 renderer uploads it as one texture. */
  canvas: HTMLCanvasElement;
  columns: number;
  rows: number;
  tileSize: number;
  label: string;
  source: string | null;
  exact: boolean;
  /** Atlas tile index for a Minecraft texture name, with legacy-name aliases. */
  tileOf(name: string): number | null;
  has(name: string): boolean;
  uv(name: string): TextureUv | null;
  /** A standalone copy of one tile, for repeat-wrapped distant terrain. */
  tileImage(name: string): HTMLCanvasElement | null;
  /** One RGBA texel per tile: class, first frame, frame count, ticks per frame. */
  animation: Uint8Array;
  dispose(): void;
}

export interface TextureUv {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

interface RawTexture {
  bitmap: ImageBitmap;
  mcmeta?: string;
}

/**
 * Vanilla names changed in 1.13. Saves and older game files still use both,
 * so every lookup tries the modern name and then the legacy aliases.
 */
const LEGACY_ALIASES: Record<string, string[]> = {
  grass_block_top: ['grass_top'],
  grass_block_side: ['grass_side'],
  grass_block_side_overlay: ['grass_side_overlay'],
  podzol_top: ['dirt_podzol_top'],
  podzol_side: ['dirt_podzol_side'],
  oak_log: ['log_oak'],
  oak_log_top: ['log_oak_top'],
  oak_leaves: ['leaves_oak'],
  spruce_log: ['log_spruce'],
  spruce_log_top: ['log_spruce_top'],
  spruce_leaves: ['leaves_spruce'],
  birch_log: ['log_birch'],
  birch_log_top: ['log_birch_top'],
  birch_leaves: ['leaves_birch'],
  jungle_log: ['log_jungle'],
  jungle_log_top: ['log_jungle_top'],
  jungle_leaves: ['leaves_jungle'],
  acacia_log: ['log_acacia'],
  acacia_log_top: ['log_acacia_top'],
  acacia_leaves: ['leaves_acacia'],
  dark_oak_log: ['log_big_oak'],
  dark_oak_log_top: ['log_big_oak_top'],
  dark_oak_leaves: ['leaves_big_oak'],
};

/** Every texture name the block catalogue and the LOD state table can ask for. */
export function requiredTextureNames(): string[] {
  const names = new Set<string>();
  for (const def of BLOCK_DEFS) {
    for (const name of [def.textures.top, def.textures.side, def.textures.bottom]) {
      if (name) names.add(name);
    }
  }
  for (const state of LOD_STATES) {
    for (const name of [state.top, state.side, state.bottom, state.overlay]) {
      if (name) names.add(name);
    }
  }
  return Array.from(names).sort();
}

function cleanName(name: string): string {
  return name.toLowerCase().replace(/^minecraft:/, '').replace(/^textures\/(?:block|blocks)\//, '');
}

/** Decode the base64 PNG files from the Minecraft installation into bitmaps. */
async function decodeGameTextures(textures: BlockTexture[]): Promise<Map<string, RawTexture>> {
  const needed = requiredTextureNames();
  const available = new Map<string, BlockTexture>();
  for (const texture of textures) {
    const key = cleanName(texture.name);
    if (!available.has(key) || texture.name.toLowerCase().startsWith('minecraft:')) available.set(key, texture);
  }
  // Match only the tiles the viewer uses, trying the modern name then the
  // legacy aliases, so a full game asset dump does not decode hundreds of
  // unused textures.
  const picks: { name: string; texture: BlockTexture }[] = [];
  for (const name of needed) {
    for (const candidate of [name, ...(LEGACY_ALIASES[name] ?? [])]) {
      const texture = available.get(candidate.toLowerCase());
      if (texture) {
        picks.push({ name, texture });
        break;
      }
    }
  }
  const raw = new Map<string, RawTexture>();
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= picks.length) return;
      const { name, texture } = picks[index];
      try {
        const binary = atob(texture.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        });
        raw.set(name, texture.mcmeta ? { bitmap, mcmeta: texture.mcmeta } : { bitmap });
      } catch {
        // An unreadable file falls back to a generated preview tile.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(12, Math.max(1, picks.length)) }, worker));
  return raw;
}

function fallbackTile(name: string): HTMLCanvasElement {
  return drawFallbackTile(name, TINTED_TEXTURES.has(name));
}

function buildAtlas(
  raw: Map<string, RawTexture>,
  label: string,
  source: string | null,
  exact: boolean,
): ViewerAtlas {
  const ordered = requiredTextureNames();
  const sources = new Map<string, AnimationSource | undefined>();
  const animationSource = (name: string): AnimationSource | undefined => {
    if (sources.has(name)) return sources.get(name);
    let source: AnimationSource | undefined;
    const entry = raw.get(name);
    const strip = entry ? stripFrames(entry.bitmap.width, entry.bitmap.height, 1 << 20) : 0;
    if (strip > 0) {
      // The game's `.png.mcmeta` gives the frame order and timing; without
      // it, the strip is played straight at the class default rate.
      const meta = parseMcmeta(entry!.mcmeta);
      source = meta
        ? mcmetaAnimation(meta, strip, MAX_STRIP_FRAMES)
        : { frames: Math.min(strip, MAX_STRIP_FRAMES) };
    }
    sources.set(name, source);
    return source;
  };
  const animationPlan = planAnimation(ordered, (name) => animationSource(name));
  const rows = Math.max(1, Math.ceil(animationPlan.tileCount / COLUMNS));
  const width = COLUMNS * TILE_SIZE;
  const height = rows * TILE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not create the texture atlas.');
  ctx.imageSmoothingEnabled = false;

  const tiles = new Map<string, number>();

  ordered.forEach((name, index) => {
    tiles.set(name, index);
    const col = index % COLUMNS;
    const row = Math.floor(index / COLUMNS);
    const x = col * TILE_SIZE;
    const y = row * TILE_SIZE;
    const entry = raw.get(name);
    if (entry) {
      const frame = Math.min(entry.bitmap.width, entry.bitmap.height);
      // Animated textures are vertical strips; the first frame is representative.
      ctx.drawImage(entry.bitmap, 0, 0, frame, frame, x, y, TILE_SIZE, TILE_SIZE);
    } else {
      ctx.drawImage(fallbackTile(name), x, y);
    }
  });

  // Draw each animated tile's frames right after the base tiles. Every frame
  // is a whole tile, so the shader can swap frames without any blending.
  // Real game strips give the genuine frames; tiles without one get generated
  // frames from the base tile.
  ordered.forEach((name, index) => {
    const frames = animationPlan.count[index];
    if (!frames || animationPlan.first[index] < 0) return;
    const col = index % COLUMNS;
    const row = Math.floor(index / COLUMNS);
    const entry = raw.get(name);
    const source = animationSource(name);
    const strip = entry ? stripFrames(entry.bitmap.width, entry.bitmap.height, 1 << 20) : 0;
    const base = entry && strip > 0 ? null : ctx.getImageData(col * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE).data;
    const cls = textureAnimation(name);
    for (let frame = 0; frame < frames; frame++) {
      const tile = animationPlan.first[index] + frame;
      const destX = (tile % COLUMNS) * TILE_SIZE;
      const destY = Math.floor(tile / COLUMNS) * TILE_SIZE;
      if (entry && strip > 0) {
        const frameSize = entry.bitmap.width;
        const stripIndex = source?.order ? source.order[frame] ?? frame : frame;
        ctx.drawImage(
          entry.bitmap,
          0,
          stripIndex * frameSize,
          frameSize,
          frameSize,
          destX,
          destY,
          TILE_SIZE,
          TILE_SIZE,
        );
      } else if (base) {
        const pixels = framePixels(base, TILE_SIZE, frame, frames, cls);
        ctx.putImageData(new ImageData(pixels, TILE_SIZE, TILE_SIZE), destX, destY);
      }
    }
  });

  const texelU = 0.5 / width;
  const texelV = 0.5 / height;
  const animation = animationPlan.classes;

  const resolve = (name: string): number | null => {
    const key = name.toLowerCase();
    for (const candidate of [key, ...(LEGACY_ALIASES[key] ?? [])]) {
      const tile = tiles.get(candidate);
      if (tile != null) return tile;
    }
    return null;
  };

  const uvFor = (tile: number): TextureUv => {
    const col = tile % COLUMNS;
    const row = Math.floor(tile / COLUMNS);
    return {
      u0: (col * TILE_SIZE) / width + texelU,
      u1: ((col + 1) * TILE_SIZE) / width - texelU,
      v1: 1 - (row * TILE_SIZE) / height - texelV,
      v0: 1 - ((row + 1) * TILE_SIZE) / height + texelV,
    };
  };

  const tileImage = (name: string): HTMLCanvasElement | null => {
    const tile = resolve(name);
    if (tile == null) return null;
    const col = tile % COLUMNS;
    const row = Math.floor(tile / COLUMNS);
    const out = document.createElement('canvas');
    out.width = TILE_SIZE;
    out.height = TILE_SIZE;
    const octx = out.getContext('2d');
    if (!octx) return null;
    octx.imageSmoothingEnabled = false;
    octx.drawImage(canvas, col * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE, 0, 0, TILE_SIZE, TILE_SIZE);
    return out;
  };

  return {
    canvas,
    columns: COLUMNS,
    rows,
    tileSize: TILE_SIZE,
    label,
    source,
    exact,
    tileOf: resolve,
    has: (name) => resolve(name) != null,
    uv: (name) => {
      const tile = resolve(name);
      return tile == null ? null : uvFor(tile);
    },
    tileImage,
    animation,
    dispose: () => undefined,
  };
}

/**
 * Build the block atlas from the real Minecraft block textures of the open
 * world's version, read from the user's game installation (client jar, then
 * launcher asset index). No texture
 * pack ships inside WorldLens. Tiles that are not in the installation fall
 * back to generated preview tiles.
 */
export async function loadViewerAtlas(version?: string): Promise<ViewerAtlas> {
  let payload: { source: string | null; textures: BlockTexture[] } = { source: null, textures: [] };
  try {
    payload = await api.loadBlockTextures(version);
  } catch {
    payload = { source: null, textures: [] };
  }
  const raw = payload.textures.length ? await decodeGameTextures(payload.textures) : new Map<string, RawTexture>();
  const found = raw.size > 0;
  const atlas = buildAtlas(
    raw,
    found && payload.source ? payload.source : 'Preview textures (no Minecraft found)',
    found ? payload.source : null,
    found,
  );
  for (const entry of raw.values()) entry.bitmap.close();
  raw.clear();
  return atlas;
}
