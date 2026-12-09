import * as THREE from 'three';
import type { BlockTexturePayload } from '../../../shared/api';
import type { TextureStyle } from '../../../shared/types';
import { api } from '../../platform';
import { BLOCK_DEFS, TINTED_TEXTURES } from './blocks';
import { blockColor } from '../../world/blocks';
import { drawFallbackTile, TILE as TILE_SIZE } from './fallbackTextures';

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

interface RawTexture {
  name: string;
  data: string;
}

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function decodeTexture(entry: RawTexture): Promise<{ name: string; bitmap: ImageBitmap | null }> {
  try {
    const bytes = decodeBase64(entry.data);
    const buffer = new ArrayBuffer(bytes.length);
    new Uint8Array(buffer).set(bytes);
    const blob = new Blob([buffer], { type: 'image/png' });
    const bitmap = await createImageBitmap(blob);
    return { name: entry.name, bitmap };
  } catch {
    return { name: entry.name, bitmap: null };
  }
}

/** Decode images in small batches instead of opening a thousand at once. */
async function decodeAll(entries: RawTexture[]): Promise<Map<string, ImageBitmap>> {
  const out = new Map<string, ImageBitmap>();
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= entries.length) return;
      const decoded = await decodeTexture(entries[index]);
      if (decoded.bitmap) out.set(decoded.name.toLowerCase(), decoded.bitmap);
    }
  };
  await Promise.all(Array.from({ length: Math.min(24, entries.length) }, worker));
  return out;
}

function fallbackTile(name: string, style: TextureStyle): HTMLCanvasElement {
  return drawFallbackTile(name, style, blockColor(name.replace(/^minecraft:/, '')), TINTED_TEXTURES.has(name));
}

function buildAtlas(
  raw: Map<string, ImageBitmap>,
  payload: BlockTexturePayload,
  style: TextureStyle,
): ViewerAtlas {
  const names = new Set<string>();
  for (const name of raw.keys()) names.add(name);
  // Make sure every texture the block catalogue can ask for exists, even when
  // the installed assets are incomplete or an older naming scheme is in use.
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
      // Animated textures are vertical strips; the first frame is representative.
      ctx.drawImage(bitmap, 0, 0, frame, frame, x, y, TILE_SIZE, TILE_SIZE);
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

  return {
    texture,
    columns: COLUMNS,
    rows,
    tileSize: TILE_SIZE,
    label: payload.source
      ? payload.source.replace(/\s*\([^)]*\)$/, '')
      : style === 'minecraft'
        ? 'Built-in Minecraft-style textures'
        : 'WorldLens original textures',
    source: payload.source,
    exact: Boolean(payload.source),
    tileOf: resolve,
    has: (name) => resolve(name) != null,
    uv: (name) => {
      const tile = resolve(name);
      return tile == null ? null : uvFor(tile);
    },
    dispose: () => texture.dispose(),
  };
}

/**
 * Load block textures from the user's Minecraft install, with a generated
 * fallback. `style` picks the generated art when a texture is missing.
 */
export async function loadViewerAtlas(version: string, style: TextureStyle = 'minecraft'): Promise<ViewerAtlas> {
  let payload: BlockTexturePayload = { source: null, textures: [] };
  try {
    payload = await api.loadBlockTextures(version);
  } catch {
    payload = { source: null, textures: [] };
  }

  let raw = new Map<string, ImageBitmap>();
  if (payload.textures.length) raw = await decodeAll(payload.textures);
  const atlas = buildAtlas(raw, payload, style);
  for (const bitmap of raw.values()) bitmap.close();
  raw.clear();
  return atlas;
}
