import type { ChunkTerrain } from '../../engine/client';
import type { Dimension, StructureMarker } from '../../../shared/types';
import { normalizeBlockName, type Rgb } from '../../world/blocks';
import { SEA_LEVEL, surfaceKindForBiome, type SurfaceKind } from '../../world/materials';
import {
  BLOCK,
  blockColorForId,
  blockDef,
  blockIdForName,
  FACE_SHADE,
  isPlantBlock,
  isWaterBlock,
  tintForBlock,
} from './blocks';
import { emitTree, geodeAt, mineshaftAt, plantForColumn, seedToNumber, treeForColumn } from './features';
import { oreVeinsForChunk, structurePreview } from './generatedFeatures';
import type { TextureUv, ViewerAtlas } from './textures';

export const WATER_SURFACE_Y = SEA_LEVEL;

export interface GeometryData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  triangles: number;
}

export interface NeighborChunks {
  negX?: ChunkTerrain;
  posX?: ChunkTerrain;
  negZ?: ChunkTerrain;
  posZ?: ChunkTerrain;
}

export interface ChunkGeometry {
  solid: GeometryData | null;
  water: GeometryData | null;
  triangles: number;
  /** Average surface height, used to place the camera sensibly. */
  surfaceAverage: number;
}

export interface BuildOptions {
  caves?: boolean;
  /** Predicted ore veins in generated terrain. Imported data is unchanged. */
  ores?: boolean;
  /** Seed string used for trees, geodes and mineshafts in generated worlds. */
  seed?: string;
  atlas?: ViewerAtlas | null;
  trees?: boolean;
  geodes?: StructureMarker[];
  mineshafts?: StructureMarker[];
  /** Predicted structure shapes at real structure positions. */
  structures?: StructureMarker[];
}

type Dir = 'top' | 'bottom' | 'east' | 'west' | 'south' | 'north';

const DIRECTIONS: Dir[] = ['top', 'bottom', 'east', 'west', 'south', 'north'];
const OPAQUE = 1;
const WATER = 2;
const AIR = 0;

class GeometryBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private count = 0;

  quad(
    vertices: [number, number, number][],
    normal: [number, number, number],
    color: [number, number, number],
    uv: TextureUv | null,
    flipU = false,
  ) {
    const [a, b, c, d] = vertices;
    const u0 = uv ? (flipU ? uv.u1 : uv.u0) : 0;
    const u1 = uv ? (flipU ? uv.u0 : uv.u1) : 0;
    const uvOrder = uv
      ? [
          [u0, uv.v0],
          [u1, uv.v0],
          [u1, uv.v1],
          [u0, uv.v1],
        ]
      : [
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ];
    const push = (point: [number, number, number], uvPoint: number[]) => {
      this.positions.push(point[0], point[1], point[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.colors.push(color[0], color[1], color[2]);
      this.uvs.push(uvPoint[0], uvPoint[1]);
    };
    // Counter-clockwise winding gives the same orientation as the normal.
    push(a, uvOrder[0]);
    push(c, uvOrder[2]);
    push(b, uvOrder[1]);
    push(a, uvOrder[0]);
    push(d, uvOrder[3]);
    push(c, uvOrder[2]);
    this.count += 2;
  }

  /** Two crossed planes inside one block, visible from both sides. */
  cross(
    x: number,
    y: number,
    z: number,
    color: [number, number, number],
    uv: TextureUv | null,
  ) {
    const inset = 0.15;
    const normal: [number, number, number] = [0, 1, 0];
    const a: [number, number, number] = [x + inset, y, z + inset];
    const b: [number, number, number] = [x + 1 - inset, y, z + 1 - inset];
    const c: [number, number, number] = [x + 1 - inset, y + 1, z + 1 - inset];
    const d: [number, number, number] = [x + inset, y + 1, z + inset];
    const e: [number, number, number] = [x + 1 - inset, y, z + inset];
    const f: [number, number, number] = [x + inset, y, z + 1 - inset];
    const g: [number, number, number] = [x + inset, y + 1, z + 1 - inset];
    const h: [number, number, number] = [x + 1 - inset, y + 1, z + inset];
    this.quad([a, b, c, d], normal, color, uv);
    this.quad([b, a, d, c], normal, color, uv);
    this.quad([e, f, g, h], normal, color, uv);
    this.quad([f, e, h, g], normal, color, uv);
  }

  build(): GeometryData | null {
    if (this.count === 0) return null;
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
      uvs: new Float32Array(this.uvs),
      triangles: this.count,
    };
  }
}

function srgbToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function toLinear(rgb: Rgb): [number, number, number] {
  return [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])];
}

function faceColor(
  id: number,
  face: 'top' | 'side' | 'bottom',
  shade: number,
  atlas: ViewerAtlas | null | undefined,
  biomeName: string,
): [number, number, number] {
  if (!atlas) {
    const [r, g, b] = toLinear(blockColorForId(id));
    return [r * shade, g * shade, b * shade];
  }
  const tint = tintForBlock(id, face, biomeName);
  const [r, g, b] = toLinear(tint ?? [255, 255, 255]);
  return [r * shade, g * shade, b * shade];
}

function faceVertices(x: number, y: number, z: number, dir: Dir): [number, number, number][] {
  switch (dir) {
    case 'top':
      return [
        [x, y + 1, z],
        [x + 1, y + 1, z],
        [x + 1, y + 1, z + 1],
        [x, y + 1, z + 1],
      ];
    case 'bottom':
      return [
        [x, y, z],
        [x, y, z + 1],
        [x + 1, y, z + 1],
        [x + 1, y, z],
      ];
    case 'east':
      return [
        [x + 1, y, z],
        [x + 1, y, z + 1],
        [x + 1, y + 1, z + 1],
        [x + 1, y + 1, z],
      ];
    case 'west':
      // Corners are ordered bottom-left, bottom-right, top-right, top-left
      // from the outside so the texture reads upright on every face.
      return [
        [x, y, z + 1],
        [x, y, z],
        [x, y + 1, z],
        [x, y + 1, z + 1],
      ];
    case 'south':
      return [
        [x + 1, y, z + 1],
        [x, y, z + 1],
        [x, y + 1, z + 1],
        [x + 1, y + 1, z + 1],
      ];
    case 'north':
      return [
        [x, y, z],
        [x + 1, y, z],
        [x + 1, y + 1, z],
        [x, y + 1, z],
      ];
  }
}

const FACE_NORMAL: Record<Dir, [number, number, number]> = {
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  east: [1, 0, 0],
  west: [-1, 0, 0],
  south: [0, 0, 1],
  north: [0, 0, -1],
};

function stateProperties(state: string): Record<string, string> {
  const start = state.indexOf('[');
  if (start < 0 || !state.endsWith(']')) return {};
  const props: Record<string, string> = {};
  for (const pair of state.slice(start + 1, -1).split(',')) {
    const [key, value] = pair.split('=');
    if (key && value) props[key] = value;
  }
  return props;
}

function boxFacePoints(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, dir: Dir): [number, number, number][] {
  switch (dir) {
    case 'top': return [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    case 'bottom': return [[x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]];
    case 'east': return [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]];
    case 'west': return [[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1]];
    case 'south': return [[x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1]];
    case 'north': return [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]];
  }
}

function faceTexture(id: number, dir: Dir, state = ''): string {
  const def = blockDef(id);
  const props = state ? stateProperties(state) : {};
  if (props.axis && /_log$|_wood$|_stem$|_hyphae$|basalt|pillar/.test(def.name)) {
    if (props.axis === 'x') return dir === 'east' || dir === 'west' ? def.textures.top : def.textures.side;
    if (props.axis === 'z') return dir === 'south' || dir === 'north' ? def.textures.top : def.textures.side;
  }
  if (dir === 'top') return def.textures.top;
  if (dir === 'bottom') return def.textures.bottom;
  return def.textures.side;
}

function shadeFor(dir: Dir): number {
  if (dir === 'top') return FACE_SHADE.top;
  if (dir === 'bottom') return FACE_SHADE.bottom;
  return FACE_SHADE[dir];
}

function surfaceBlock(kind: SurfaceKind, biomeName: string): number {
  const biome = biomeName.toLowerCase();
  switch (kind) {
    case 'sand':
      return BLOCK.SAND;
    case 'red_sand':
      return BLOCK.RED_SAND;
    case 'snow':
      return BLOCK.SNOW_BLOCK;
    case 'stone':
      return BLOCK.STONE;
    case 'mycelium':
      return BLOCK.MYCELIUM;
    case 'mud':
      return BLOCK.MUD;
    case 'gravel':
      return BLOCK.GRAVEL;
    case 'moss':
      return BLOCK.MOSS;
    case 'nether':
      return BLOCK.NETHERRACK;
    case 'end':
      return BLOCK.END_STONE;
    case 'water':
      return BLOCK.GRAVEL;
    default:
      if (biome.includes('snowy') || biome.includes('frozen')) return BLOCK.SNOW_BLOCK;
      if (biome.includes('mangrove')) return BLOCK.MOSS;
      return BLOCK.GRASS;
  }
}

function subSurfaceBlock(kind: SurfaceKind): number {
  switch (kind) {
    case 'sand':
      return BLOCK.SANDSTONE;
    case 'red_sand':
      return BLOCK.RED_SANDSTONE;
    case 'snow':
    case 'mycelium':
    case 'moss':
    case 'grass':
      return BLOCK.DIRT;
    case 'mud':
      return BLOCK.MUD;
    case 'gravel':
      return BLOCK.GRAVEL;
    case 'nether':
      return BLOCK.NETHERRACK;
    case 'end':
      return BLOCK.END_STONE;
    default:
      return BLOCK.STONE;
  }
}

function seedMaterial(
  y: number,
  surfaceY: number,
  kind: SurfaceKind,
  biomeName: string,
  minY: number,
  dimension: Dimension,
): number {
  if (y <= minY + 1) return BLOCK.BEDROCK;
  if (dimension === 'nether') return BLOCK.NETHERRACK;
  if (dimension === 'end') return BLOCK.END_STONE;
  const depth = surfaceY - 1 - y;
  if (depth === 0) return surfaceBlock(kind, biomeName);
  if (depth <= 3) return subSurfaceBlock(kind);
  return y < -16 ? BLOCK.DEEPSLATE : BLOCK.STONE;
}

function chunkAt(
  chunk: ChunkTerrain,
  neighbors: NeighborChunks,
  cx: number,
  cz: number,
): ChunkTerrain | undefined {
  if (cx === chunk.cx && cz === chunk.cz) return chunk;
  if (cx === chunk.cx - 1 && cz === chunk.cz) return neighbors.negX;
  if (cx === chunk.cx + 1 && cz === chunk.cz) return neighbors.posX;
  if (cx === chunk.cx && cz === chunk.cz - 1) return neighbors.negZ;
  if (cx === chunk.cx && cz === chunk.cz + 1) return neighbors.posZ;
  return undefined;
}

/**
 * Builds a real voxel mesh for one chunk. Faces are emitted only where they
 * meet air (or water), so the result shows caves, overhangs, trees, water
 * volumes and underground features instead of a flat height field.
 */
export function buildChunkGeometry(
  chunk: ChunkTerrain,
  neighbors: NeighborChunks,
  biomeNames: string[],
  dimension: Dimension,
  options: BuildOptions = {},
): ChunkGeometry {
  const minY = chunk.minY;
  const height = chunk.height;
  const caves = options.caves !== false;
  const atlas = options.atlas ?? null;
  const voxels = new Uint8Array(16 * 16 * height);
  const originX = chunk.cx * 16;
  const originZ = chunk.cz * 16;
  const imported = Boolean(chunk.palette?.length && chunk.indices?.length);

  const paletteIds = new Uint8Array(imported ? chunk.palette!.length : 0);
  const stateIndices = imported ? new Uint16Array(256 * height) : null;
  if (imported) {
    chunk.palette!.forEach((name, index) => {
      paletteIds[index] = blockIdForName(name);
    });
  }

  const surfaceAt = (column: number) => {
    const value = chunk.surface[column] ?? minY;
    return Math.max(minY, Math.min(minY + height, value));
  };

  const biomeAt = (column: number) => biomeNames[chunk.biomes[column]] ?? '';
  const columnTop = new Int32Array(256);

  // ---- Base terrain -------------------------------------------------
  if (imported) {
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        const column = x * 16 + z;
        const base = column * height;
        for (let y = 0; y < height; y++) {
          const paletteIndex = chunk.indices![base + y];
          const id = paletteIds[paletteIndex] ?? 0;
          voxels[base + y] = id;
          stateIndices![base + y] = paletteIndex;
          if (id !== 0) columnTop[column] = minY + y + 1;
        }
      }
    }
  } else {
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        const column = x * 16 + z;
        const surfaceY = surfaceAt(column);
        const kind = surfaceKindForBiome(biomeAt(column), surfaceY);
        const biomeName = biomeAt(column);
        const base = column * height;
        const top =
          dimension === 'overworld'
            ? Math.max(surfaceY, SEA_LEVEL)
            : dimension === 'nether'
              ? Math.max(surfaceY, 32)
              : surfaceY;
        for (let y = minY; y < Math.min(minY + height, top); y++) {
          const index = y - minY;
          const solid = chunk.solid[base + index] !== 0 || (!caves && y < surfaceY);
          if (solid) {
            voxels[base + index] = seedMaterial(y, surfaceY, kind, biomeName, minY, dimension);
          } else if (dimension === 'overworld' && y >= surfaceY && y < SEA_LEVEL) {
            voxels[base + index] = BLOCK.WATER;
          } else if (dimension === 'nether' && y >= surfaceY && y < 32) {
            voxels[base + index] = BLOCK.LAVA;
          }
        }
        columnTop[column] = Math.min(minY + height, top);
      }
    }
  }

  const setVoxel = (wx: number, wy: number, wz: number, id: number, replace: boolean) => {
    const lx = wx - originX;
    const lz = wz - originZ;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
    const index = wy - minY;
    if (index < 0 || index >= height) return;
    const offset = (lx * 16 + lz) * height + index;
    if (!replace && voxels[offset] !== 0) return;
    voxels[offset] = id;
    if (id !== 0) columnTop[lx * 16 + lz] = Math.max(columnTop[lx * 16 + lz], wy + 1);
  };

  const seedNumber = seedToNumber(options.seed);
  // ---- Predicted ore veins -------------------------------------------
  // Seed chunks have no saved block data. Put deterministic veins into stone
  // and deepslate so the underground reads like a Minecraft world. Verified
  // and imported chunks never take this path.
  if (!imported && dimension === 'overworld' && options.ores !== false) {
    for (const ore of oreVeinsForChunk(seedNumber, chunk.cx, chunk.cz, minY, height)) {
      const lx = ore.x - originX;
      const lz = ore.z - originZ;
      const ly = ore.y - minY;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15 || ly < 0 || ly >= height) continue;
      const offset = (lx * 16 + lz) * height + ly;
      const current = voxels[offset];
      if (current === BLOCK.STONE || current === BLOCK.DEEPSLATE) voxels[offset] = ore.id;
    }
  }

  if (!imported && options.structures?.length) {
    for (const structure of options.structures) {
      if (Math.abs(structure.x - (originX + 8)) > 48 || Math.abs(structure.z - (originZ + 8)) > 48) continue;
      for (const block of structurePreview(structure)) {
        const lx = block.x - originX;
        const lz = block.z - originZ;
        const ly = block.y - minY;
        if (lx < 0 || lx > 15 || lz < 0 || lz > 15 || ly < 0 || ly >= height) continue;
        voxels[(lx * 16 + lz) * height + ly] = block.id;
      }
    }
  }

  const columnInfo = (wx: number, wz: number): { surface: number; biome: string; kind: SurfaceKind } | null => {
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const target = chunkAt(chunk, neighbors, cx, cz);
    if (!target) return null;
    const lx = ((wx % 16) + 16) % 16;
    const lz = ((wz % 16) + 16) % 16;
    const column = lx * 16 + lz;
    const surface = target.surface[column] ?? target.minY;
    const biome = biomeNames[target.biomes[column]] ?? '';
    return { surface, biome, kind: surfaceKindForBiome(biome, surface) };
  };

  // ---- Trees --------------------------------------------------------
  if (!imported && dimension === 'overworld' && options.trees !== false) {
    for (let wx = originX - 2; wx < originX + 18; wx++) {
      for (let wz = originZ - 2; wz < originZ + 18; wz++) {
        const info = columnInfo(wx, wz);
        if (!info || info.surface < SEA_LEVEL) continue;
        if (info.kind !== 'grass' && info.kind !== 'moss' && info.kind !== 'snow') continue;
        const placement = treeForColumn(seedNumber, wx, wz, info.biome);
        if (!placement) continue;
        emitTree(placement, wx, info.surface - 1, wz, options.seed, setVoxel);
      }
    }
  }

  const centreX = originX + 8;
  const centreZ = originZ + 8;

  // ---- Amethyst geodes ---------------------------------------------
  if (!imported && dimension === 'overworld' && options.geodes?.length) {
    for (const geode of options.geodes) {
      if (geode.key !== 'geode') continue;
      if (Math.abs(geode.x - centreX) > 20 || Math.abs(geode.z - centreZ) > 20) continue;
      geodeAt(geode, options.seed, setVoxel);
    }
  }

  // ---- Ground cover ---------------------------------------------------
  if (!imported && dimension === 'overworld') {
    for (let wx = originX; wx < originX + 16; wx++) {
      for (let wz = originZ; wz < originZ + 16; wz++) {
        const info = columnInfo(wx, wz);
        if (!info || info.surface < SEA_LEVEL) continue;
        if (info.kind !== 'grass' && info.kind !== 'moss') continue;
        const plant = plantForColumn(seedNumber, wx, wz, info.biome);
        if (!plant) continue;
        const lx = wx - originX;
        const lz = wz - originZ;
        const column = lx * 16 + lz;
        const base = column * height;
        const y0 = info.surface - minY;
        if (y0 < 0 || y0 >= height || voxels[base + y0] !== 0) continue;
        if (plant.tall) {
          if (y0 + 1 >= height || voxels[base + y0 + 1] !== 0) continue;
          setVoxel(wx, info.surface, wz, BLOCK.TALL_GRASS, false);
          setVoxel(wx, info.surface + 1, wz, BLOCK.TALL_GRASS_TOP, false);
        } else {
          const id = BLOCK[plant.species.toUpperCase()];
          if (id == null) continue;
          setVoxel(wx, info.surface, wz, id, false);
        }
      }
    }
  }

  // ---- Mineshafts ----------------------------------------------------
  if (!imported && dimension === 'overworld' && options.mineshafts?.length) {
    for (const shaft of options.mineshafts) {
      if (shaft.key !== 'mineshaft') continue;
      if (Math.abs(shaft.x - centreX) > 72 || Math.abs(shaft.z - centreZ) > 72) continue;
      mineshaftAt(shaft, options.seed, setVoxel);
    }
  }

  // ---- Opaque/water classification around the chunk -----------------
  const neighbourChunk = (lx: number, lz: number): ChunkTerrain | undefined => {
    if (lx < 0) return neighbors.negX;
    if (lx > 15) return neighbors.posX;
    if (lz < 0) return neighbors.negZ;
    if (lz > 15) return neighbors.posZ;
    return chunk;
  };

  const occupancyAt = (wx: number, wy: number, wz: number): number => {
    const lx = wx - originX;
    const lz = wz - originZ;
    if (lx >= 0 && lx < 16 && lz >= 0 && lz < 16) {
      const index = wy - minY;
      if (index < 0 || index >= height) return OPAQUE;
      const id = voxels[(lx * 16 + lz) * height + index];
      if (id === 0 || isPlantBlock(id)) return AIR;
      return isWaterBlock(id) ? WATER : OPAQUE;
    }

    const target = neighbourChunk(lx, lz);
    if (!target) return OPAQUE;
    const tlx = ((lx % 16) + 16) % 16;
    const tlz = ((lz % 16) + 16) % 16;
    const column = tlx * 16 + tlz;
    const index = wy - target.minY;
    if (index < 0) return OPAQUE;
    if (index >= target.height) return AIR;

    if (target.indices?.length && target.palette?.length) {
      const paletteIndex = target.indices[column * target.height + index] ?? 0;
      const name = normalizeBlockName(target.palette[paletteIndex] ?? '');
      if (!name || name === 'air' || name === 'cave_air' || name === 'void_air') return AIR;
      return name.includes('water') ? WATER : OPAQUE;
    }

    const surface = target.surface[column] ?? target.minY;
    const solid = target.solid[column * target.height + index] !== 0 || (!caves && wy < surface);
    if (solid) return OPAQUE;
    if (dimension === 'overworld' && wy >= surface && wy < SEA_LEVEL) return WATER;
    return AIR;
  };

  // ---- Mesh ----------------------------------------------------------
  const solids = new GeometryBuilder();
  const liquids = new GeometryBuilder();
  const uvCache = new Map<string, TextureUv | null>();

  const uvFor = (name: string): TextureUv | null => {
    if (!atlas) return null;
    if (uvCache.has(name)) return uvCache.get(name) ?? null;
    const uv = atlas.uv(name) ?? atlas.uv('stone');
    uvCache.set(name, uv);
    return uv;
  };

  const emitBox = (
    id: number,
    state: string,
    biomeName: string,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
  ) => {
    for (const dir of DIRECTIONS) {
      const face = dir === 'top' ? 'top' : dir === 'bottom' ? 'bottom' : 'side';
      const color = faceColor(id, face, shadeFor(dir), atlas, biomeName);
      solids.quad(
        boxFacePoints(x0, y0, z0, x1, y1, z1, dir),
        FACE_NORMAL[dir],
        color,
        uvFor(faceTexture(id, dir, state)),
        face === 'side',
      );
    }
  };

  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      const column = x * 16 + z;
      const biomeName = biomeAt(column);
      const limit = Math.min(minY + height, Math.max(columnTop[column], minY));
      for (let wy = minY; wy < limit; wy++) {
        const id = voxels[column * height + (wy - minY)];
        if (id === 0) continue;
        if (isPlantBlock(id)) {
          const textureName = blockDef(id).textures.top;
          const color = faceColor(id, 'top', 1, atlas, biomeName);
          solids.cross(x, wy, z, color, uvFor(textureName));
          continue;
        }
        const state = imported && stateIndices ? chunk.palette?.[stateIndices[column * height + (wy - minY)]] ?? '' : '';
        const props = state ? stateProperties(state) : {};
        const water = isWaterBlock(id);
        if (!water && (state.includes('_stairs') || state.includes('_slab'))) {
          const lower = props.half !== 'top';
          if (state.includes('_slab') && props.type !== 'double') {
            emitBox(id, state, biomeName, x, wy + (props.type === 'top' ? 0.5 : 0), z, x + 1, wy + (props.type === 'top' ? 1 : 0.5), z + 1);
          } else if (state.includes('_slab')) {
            emitBox(id, state, biomeName, x, wy, z, x + 1, wy + 1, z + 1);
          } else {
            const facing = props.facing ?? 'north';
            if (lower) emitBox(id, state, biomeName, x, wy, z, x + 1, wy + 0.5, z + 1);
            else emitBox(id, state, biomeName, x, wy + 0.5, z, x + 1, wy + 1, z + 1);
            const stepLow = lower ? wy + 0.5 : wy;
            const stepHigh = lower ? wy + 1 : wy + 0.5;
            if (facing === 'north') emitBox(id, state, biomeName, x, stepLow, z, x + 1, stepHigh, z + 0.5);
            else if (facing === 'south') emitBox(id, state, biomeName, x, stepLow, z + 0.5, x + 1, stepHigh, z + 1);
            else if (facing === 'west') emitBox(id, state, biomeName, x, stepLow, z, x + 0.5, stepHigh, z + 1);
            else emitBox(id, state, biomeName, x + 0.5, stepLow, z, x + 1, stepHigh, z + 1);
          }
          continue;
        }
        const target = water ? liquids : solids;
        for (const dir of DIRECTIONS) {
          const nx = x + (dir === 'east' ? 1 : dir === 'west' ? -1 : 0);
          const nz = z + (dir === 'south' ? 1 : dir === 'north' ? -1 : 0);
          const ny = wy + (dir === 'top' ? 1 : dir === 'bottom' ? -1 : 0);
          const occupancy = occupancyAt(originX + nx, ny, originZ + nz);
          const expose = water ? occupancy === AIR : occupancy !== OPAQUE;
          const worldFloor = !water && dir === 'bottom' && wy === minY;
          if (!expose && !worldFloor) continue;

          const face = dir === 'top' ? 'top' : dir === 'bottom' ? 'bottom' : 'side';
          const textureName = faceTexture(id, dir, state);
          const color = faceColor(id, face, shadeFor(dir), atlas, biomeName);
          target.quad(
            faceVertices(x, wy, z, dir),
            FACE_NORMAL[dir],
            color,
            uvFor(textureName),
            // Looking at a block from outside, screen-right runs opposite to
            // the naive +x/+z axis on every side face.
            face === 'side',
          );
        }
      }
    }
  }

  const solid = solids.build();
  const water = liquids.build();
  let surfaceSum = 0;
  for (let column = 0; column < 256; column++) surfaceSum += chunk.surface[column] ?? minY;

  return {
    solid,
    water,
    triangles: (solid?.triangles ?? 0) + (water?.triangles ?? 0),
    surfaceAverage: surfaceSum / 256,
  };
}
