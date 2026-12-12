import * as THREE from 'three';
import type { TextureStyle } from '../../../shared/types';
import { BLOCK_DEFS, TINTED_TEXTURES } from './blocks';
import { blockColor } from '../../world/blocks';
import { drawFallbackTile, TILE as TILE_SIZE } from './fallbackTextures';
import { BUNDLED_TEXTURES_CREDIT, loadBundledTextures } from './bundledTextures';
import { api } from '../../platform';

const COLUMNS = 32;

export interface ViewerAtlas {
  texture: THREE.Texture;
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
  /** Advance animated water, lava and fire tiles. Safe to call every frame. */
  animate(time: number): void;
  dispose(): void;
}

export interface TextureUv {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * Vanilla names changed in 1.13. Saves and resource packs still use both, so
 * every lookup tries the modern name and then the legacy aliases.
 */
const LEGACY_ALIASES: Record<string, string[]> = {
  grass_block_top: ['grass_top'],
  grass_block_side: ['grass_side'],
  grass_block_side_overlay: ['grass_side_overlay'],
  mycelium_top: ['mycelium_top'],
  mycelium_side: ['mycelium_side'],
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
  water_still: ['water_still'],
  lava_still: ['lava_still'],
};

function fallbackTile(name: string, style: TextureStyle): HTMLCanvasElement {
  return drawFallbackTile(name, style, blockColor(name.replace(/^minecraft:/, '')), TINTED_TEXTURES.has(name));
}

interface AnimatedTile {
  bitmap: ImageBitmap;
  x: number;
  y: number;
  frameWidth: number;
  frameHeight: number;
  frames: number;
  lastFrame: number;
}

function buildAtlas(
  raw: Map<string, ImageBitmap>,
  style: TextureStyle,
  label: string,
  source: string | null,
  exact: boolean,
): ViewerAtlas {
  const names = new Set<string>();
  for (const name of raw.keys()) names.add(name);
  // Make sure every texture the block catalogue can ask for exists, even when
  // the bundled pack is incomplete or an older naming scheme is in use.
  for (const def of BLOCK_DEFS) {
    for (const name of [def.textures.top, def.textures.side, def.textures.bottom]) {
      if (name) names.add(name);
    }
  }

  const ordered = Array.from(names).sort();
  const rows = Math.max(1, Math.ceil(ordered.length / COLUMNS));
  const width = COLUMNS * TILE_SIZE;
  const height = rows * TILE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create the texture atlas.');
  ctx.imageSmoothingEnabled = false;

  const tiles = new Map<string, number>();
  const drawn = new Set<string>();
  const animated: AnimatedTile[] = [];

  ordered.forEach((name, index) => {
    tiles.set(name, index);
    const col = index % COLUMNS;
    const row = Math.floor(index / COLUMNS);
    const x = col * TILE_SIZE;
    const y = row * TILE_SIZE;

    // Modern name first, then legacy aliases.
    const candidates = [name, ...(LEGACY_ALIASES[name] ?? [])];
    let bitmap: ImageBitmap | undefined;
    for (const candidate of candidates) {
      bitmap = raw.get(candidate.toLowerCase());
      if (bitmap) break;
    }
    if (bitmap) {
      const frame = Math.min(bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, 0, 0, frame, frame, x, y, TILE_SIZE, TILE_SIZE);
      // Animated block textures are vertical strips. Keep the strip so the
      // atlas can show the next frame, as the game does.
      if (bitmap.height > bitmap.width && bitmap.height % bitmap.width === 0) {
        animated.push({ bitmap, x, y, frameWidth: bitmap.width, frameHeight: bitmap.width, frames: bitmap.height / bitmap.width, lastFrame: -1 });
      }
      drawn.add(name);
    } else if (!drawn.has(name)) {
      ctx.drawImage(fallbackTile(name, style), x, y);
    }
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  const texelU = 0.5 / width;
  const texelV = 0.5 / height;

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

  let lastSwap = -1;
  const animate = (time: number) => {
    if (!animated.length) return;
    const frame = Math.floor(time * 10);
    if (frame === lastSwap) return;
    lastSwap = frame;
    let changed = false;
    for (const tile of animated) {
      const next = frame % tile.frames;
      if (next === tile.lastFrame) continue;
      tile.lastFrame = next;
      ctx.clearRect(tile.x, tile.y, TILE_SIZE, TILE_SIZE);
      ctx.drawImage(
        tile.bitmap,
        0,
        next * tile.frameHeight,
        tile.frameWidth,
        tile.frameHeight,
        tile.x,
        tile.y,
        TILE_SIZE,
        TILE_SIZE,
      );
      changed = true;
    }
    if (changed) texture.needsUpdate = true;
  };

  return {
    texture,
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
    animate,
    dispose: () => {
      // The source bitmaps belong to the bundled/local texture caches and are
      // reused by the next atlas. Closing them here made a reopened viewer
      // draw from closed ImageBitmaps and lose its textures.
      texture.dispose();
    }
  };
}

/**
 * Build the block atlas. `minecraft` uses the texture pack that ships inside
 * the app, so no Minecraft installation is needed; `worldlens` uses the
 * original flat art. Missing tiles are painted from code in both styles.
 */
const localCache = new Map<string, Map<string, ImageBitmap>>();

async function loadLocalTextures(version?: string): Promise<{ source: string; textures: Map<string, ImageBitmap> } | null> {
  const key = version?.trim() ?? '';
  let decoded = localCache.get(key);
  if (!decoded) {
    decoded = new Map();
    try {
      const payload = await api.loadBlockTextures(version);
      for (const entry of payload.textures) {
        try {
          const bytes = Uint8Array.from(atob(entry.data), (char) => char.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          decoded.set(entry.name.toLowerCase(), bitmap);
        } catch {
          /* a broken texture is replaced by the fallback tile */
        }
      }
      if (payload.source && decoded.size >= 8) localCache.set(key, decoded);
      else if (decoded.size < 8) decoded = new Map();
    } catch {
      decoded = new Map();
    }
  }
  if (decoded.size < 8) return null;
  return { source: `Your Minecraft installation (${decoded.size} block textures)`, textures: decoded };
}

/**
 * Build the block atlas. `minecraft` prefers the textures from the player's
 * own Minecraft installation, then the bundled Pixel Perfection pack, then
 * tiles painted from code. No Mojang image is shipped with WorldLens.
 */
export async function loadViewerAtlas(style: TextureStyle = 'minecraft', version?: string): Promise<ViewerAtlas> {
  if (style === 'worldlens') {
    return buildAtlas(new Map(), style, 'WorldLens original textures', null, false);
  }

  const bundled = await loadBundledTextures();
  const local = await loadLocalTextures(version);
  const raw = new Map(bundled);
  if (local) for (const [name, bitmap] of local.textures) raw.set(name, bitmap);
  const atlas = buildAtlas(
    raw,
    style,
    local ? 'Minecraft (your installed game)' : 'Minecraft-like (built in)',
    local ? local.source : BUNDLED_TEXTURES_CREDIT,
    raw.size > 0,
  );
  // Both caches keep their bitmaps for later style changes and animations.
  return atlas;
}
