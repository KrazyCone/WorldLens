import { SEA_LEVEL } from '../../world/materials';
import { blockColorForId } from '../viewer/blocks';
import { emitTree, seedToNumber, treeForColumn } from '../viewer/features';
import { oreVeinsForChunk } from '../viewer/generatedFeatures';
import type { MeshData, SplitPlan, TerrainBuildInput, VoxelWorld, Rgb } from './types';

/** Water and lava are printed as solid volumes, so a printable slice is closed. */
const WATER_COLOR: Rgb = [56, 106, 190];
const LAVA_COLOR: Rgb = [207, 88, 18];

export function addMaterial(palette: Rgb[], cache: Map<number, number>, rgb: Rgb): number {
  const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  const existing = cache.get(key);
  if (existing != null) return existing;
  const index = palette.length;
  palette.push([rgb[0], rgb[1], rgb[2]]);
  cache.set(key, index);
  return index;
}

export function parseHexColor(value: string): Rgb {
  const hex = value.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const parsed = Number.parseInt(full, 16);
  if (!Number.isFinite(parsed)) return [128, 128, 128];
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

/**
 * Assembles a dense voxel volume from generated terrain masks. Columns are
 * filled from each chunk's solid mask, coloured by depth below the surface,
 * then an optional flat base is added and the interior is optionally hollowed.
 */
export function buildVoxelWorld(input: TerrainBuildInput): VoxelWorld {
  const chunks = input.chunks;
  if (!chunks.length) {
    return emptyWorld(0, 0, 0, 0, 0, 0);
  }
  let minChunkX = Infinity;
  let maxChunkX = -Infinity;
  let minChunkZ = Infinity;
  let maxChunkZ = -Infinity;
  for (const chunk of chunks) {
    minChunkX = Math.min(minChunkX, chunk.cx);
    maxChunkX = Math.max(maxChunkX, chunk.cx);
    minChunkZ = Math.min(minChunkZ, chunk.cz);
    maxChunkZ = Math.max(maxChunkZ, chunk.cz);
  }
  const width = (maxChunkX - minChunkX + 1) * 16;
  const depth = (maxChunkZ - minChunkZ + 1) * 16;
  const gridMinY = input.yMin - input.baseVoxels;
  const height = Math.max(0, input.yMax - gridMinY + 1);
  if (width <= 0 || depth <= 0 || height <= 0 || width > 1024 || depth > 1024) {
    return emptyWorld(width, depth, height, minChunkX * 16, gridMinY, minChunkZ * 16);
  }

  const size = width * depth * height;
  const solid = new Uint8Array(size);
  const color = new Uint16Array(size);
  const palette: Rgb[] = [];
  const cache = new Map<number, number>();
  const chunkMap = new Map<string, (typeof chunks)[number]>();
  for (const chunk of chunks) chunkMap.set(`${chunk.cx},${chunk.cz}`, chunk);

  const layerColors = new Map<string, { surface: number; soil: number; stone: number }>();
  let waterMaterial = -1;
  let lavaMaterial = -1;

  for (let x = 0; x < width; x++) {
    const wx = minChunkX * 16 + x;
    const cx = Math.floor(wx / 16);
    for (let z = 0; z < depth; z++) {
      const wz = minChunkZ * 16 + z;
      const cz = Math.floor(wz / 16);
      const chunk = chunkMap.get(`${cx},${cz}`);
      if (!chunk) continue;
      const lx = wx - cx * 16;
      const lz = wz - cz * 16;
      const column = lx * 16 + lz;
      const top = chunk.surface[column] ?? chunk.minY;
      const biome = chunk.biomes[column] ?? -1;
      const key = `${wx},${wz}`;
      let layers = layerColors.get(key);
      if (!layers) {
        const columnColors = input.columnPalette(wx, wz, top, biome);
        layers = {
          surface: addMaterial(palette, cache, columnColors.surface),
          soil: addMaterial(palette, cache, columnColors.soil),
          stone: addMaterial(palette, cache, columnColors.stone),
        };
        layerColors.set(key, layers);
      }
      const start = Math.max(gridMinY, chunk.minY);
      const end = Math.min(input.yMax, chunk.minY + chunk.height - 1);
      // Imported chunks already carry water and lava in their block palette.
      // Generated chunks only carry a solid mask, so the fluid volume above
      // the surface must be added here. This mirrors the 3D viewer, which
      // draws water to sea level and lava to Y 32 in the Nether.
      const generated = !(chunk.palette?.length && chunk.indices?.length);
      for (let y = start; y <= end; y++) {
        const localY = y - chunk.minY;
        const index = (y - gridMinY) * width * depth + x * depth + z;
        if (chunk.solid[column * chunk.height + localY]) {
          const depthBelow = top - 1 - y;
          const material = depthBelow <= 0 ? layers.surface : depthBelow <= 3 ? layers.soil : layers.stone;
          solid[index] = 1;
          color[index] = material;
          continue;
        }
        if (!generated) continue;
        const water = chunk.dimension === 'overworld' && y >= top && y < SEA_LEVEL;
        const lava = chunk.dimension === 'nether' && y >= top && y < 32;
        if (!water && !lava) continue;
        if (water && waterMaterial < 0) waterMaterial = addMaterial(palette, cache, WATER_COLOR);
        if (lava && lavaMaterial < 0) lavaMaterial = addMaterial(palette, cache, LAVA_COLOR);
        solid[index] = 1;
        color[index] = water ? waterMaterial : lavaMaterial;
      }
    }
  }

  let solidCount = 0;
  // Predicted trees and ores for seed worlds. The viewer uses the same
  // functions, so a printed model matches the terrain shown on screen.
  if (input.features && (input.features.seed || input.features.biomeNames)) {
    const seedNumber = seedToNumber(input.features.seed);
    const biomeNames = input.features.biomeNames ?? [];
    const materialFor = (id: number) => addMaterial(palette, cache, blockColorForId(id));
    const setFeature = (wx: number, wy: number, wz: number, id: number) => {
      if (wx < minChunkX * 16 || wx >= (maxChunkX + 1) * 16) return;
      if (wz < minChunkZ * 16 || wz >= (maxChunkZ + 1) * 16) return;
      if (wy < gridMinY || wy > input.yMax) return;
      const x = wx - minChunkX * 16;
      const z = wz - minChunkZ * 16;
      const index = (wy - gridMinY) * width * depth + x * depth + z;
      if (solid[index]) return;
      solid[index] = 1;
      color[index] = materialFor(id);
    };
    for (const chunk of chunks) {
      if (chunk.palette?.length && chunk.indices?.length) continue;
      for (const ore of oreVeinsForChunk(seedNumber, chunk.cx, chunk.cz, chunk.minY, chunk.height)) {
        const top = chunk.surface[(ore.x - chunk.cx * 16) * 16 + (ore.z - chunk.cz * 16)] ?? chunk.minY;
        if (ore.y >= top - 1) continue;
        const x = ore.x - minChunkX * 16;
        const z = ore.z - minChunkZ * 16;
        if (x < 0 || x >= width || z < 0 || z >= depth) continue;
        const index = (ore.y - gridMinY) * width * depth + x * depth + z;
        // Underground terrain is already solid, so an ore cannot use the
        // tree path (which only fills air). Recolour the existing stone cell
        // instead, exactly like the viewer replaces stone and deepslate.
        if (!solid[index]) continue;
        color[index] = materialFor(ore.id);
      }
      for (let lx = 0; lx < 16; lx++) {
        for (let lz = 0; lz < 16; lz++) {
          const column = lx * 16 + lz;
          const top = chunk.surface[column] ?? chunk.minY;
          const biome = biomeNames[chunk.biomes[column]] ?? 'plains';
          const placement = treeForColumn(seedNumber, chunk.cx * 16 + lx, chunk.cz * 16 + lz, biome);
          if (!placement) continue;
          emitTree(placement, chunk.cx * 16 + lx, Math.max(chunk.minY, top - 1), chunk.cz * 16 + lz, input.features.seed, (_x, _y, _z, id) => {
            setFeature(_x, _y, _z, id);
          });
        }
      }
    }
  }

  let lowest = Infinity;
  for (let y = 0; y < height; y++) {
    const offset = y * width * depth;
    for (let i = 0; i < width * depth; i++) {
      if (solid[offset + i]) {
        solidCount++;
        if (y < lowest) lowest = y;
      }
    }
  }

  if (input.baseVoxels > 0 && solidCount > 0) {
    const baseMaterial = addMaterial(palette, cache, input.baseColor);
    const from = Math.max(0, lowest - input.baseVoxels);
    for (let y = from; y < lowest; y++) {
      const offset = y * width * depth;
      for (let i = 0; i < width * depth; i++) {
        if (solid[offset + i]) continue;
        solid[offset + i] = 1;
        color[offset + i] = baseMaterial;
        solidCount++;
      }
    }
  }

  let world: VoxelWorld = {
    width,
    depth,
    height,
    minX: minChunkX * 16,
    minY: gridMinY,
    minZ: minChunkZ * 16,
    solid,
    color,
    palette,
    solidCount,
  };

  if (input.hollow && input.wallVoxels > 0) {
    world = applyHollow(world, input.wallVoxels);
  }
  world = repairNonManifoldContacts(world);
  if (input.singleColor) {
    const index = 0;
    world.palette = [[input.singleColor[0], input.singleColor[1], input.singleColor[2]]];
    world.color.fill(index);
  }
  return world;
}

export function emptyWorld(width: number, depth: number, height: number, minX: number, minY: number, minZ: number): VoxelWorld {
  return {
    width,
    depth,
    height,
    minX,
    minY,
    minZ,
    solid: new Uint8Array(0),
    color: new Uint16Array(0),
    palette: [],
    solidCount: 0,
  };
}

/**
 * Removes voxels that are more than `wallVoxels` away from any empty cell.
 * Thin features survive because only fully surrounded cells are eroded, and
 * every pass treats the grid boundary as air.
 */
export function applyHollow(world: VoxelWorld, wallVoxels: number): VoxelWorld {
  if (wallVoxels <= 0 || world.solidCount === 0) return world;
  const { width, depth, height } = world;
  let solid = world.solid;
  const layer = width * depth;
  for (let pass = 0; pass < wallVoxels; pass++) {
    const next = solid.slice();
    let removed = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let z = 0; z < depth; z++) {
          const index = y * layer + x * depth + z;
          if (!solid[index]) continue;
          const north = z > 0 && solid[index - 1];
          const south = z < depth - 1 && solid[index + 1];
          const west = x > 0 && solid[index - depth];
          const east = x < width - 1 && solid[index + depth];
          const below = y > 0 && solid[index - layer];
          const above = y < height - 1 && solid[index + layer];
          if (north && south && west && east && below && above) {
            next[index] = 0;
            removed++;
          }
        }
      }
    }
    solid = next;
    world = { ...world, solid, solidCount: world.solidCount - removed };
    if (removed === 0) break;
  }
  return world;
}

/**
 * Two voxels that touch only along an edge leave four faces around that edge,
 * which slicers reject as non-manifold. This fills one cell of each diagonal
 * contact, turning the pinch into a face connection. Hollow shells and
 * stepped terrain produce these contacts regularly.
 */
export function repairNonManifoldContacts(world: VoxelWorld): VoxelWorld {
  const { width, depth, height } = world;
  if (!world.solidCount) return world;
  const solid = world.solid.slice();
  const color = world.color.slice();
  const layer = width * depth;
  let added = 0;

  const get = (x: number, y: number, z: number) => solid[y * layer + x * depth + z] === 1;
  const neighbours = (x: number, y: number, z: number) => {
    let count = 0;
    if (x > 0 && get(x - 1, y, z)) count++;
    if (x < width - 1 && get(x + 1, y, z)) count++;
    if (y > 0 && get(x, y - 1, z)) count++;
    if (y < height - 1 && get(x, y + 1, z)) count++;
    if (z > 0 && get(x, y, z - 1)) count++;
    if (z < depth - 1 && get(x, y, z + 1)) count++;
    return count;
  };
  const fillBest = (
    candidates: [number, number, number][],
    source: [number, number, number],
  ): boolean => {
    let best = candidates[0];
    let bestScore = -1;
    for (const candidate of candidates) {
      const score = neighbours(...candidate);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    const index = best[1] * layer + best[0] * depth + best[2];
    if (solid[index]) return false;
    solid[index] = 1;
    color[index] = color[source[1] * layer + source[0] * depth + source[2]];
    added++;
    return true;
  };

  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width - 1; x++) {
        for (let y = 0; y < height - 1; y++) {
          const a = get(x, y, z);
          const b = get(x + 1, y, z);
          const c = get(x, y + 1, z);
          const d = get(x + 1, y + 1, z);
          if (a && d && !b && !c) {
            changed = fillBest([[x + 1, y, z], [x, y + 1, z]], [x, y, z]) || changed;
          } else if (b && c && !a && !d) {
            changed = fillBest([[x, y, z], [x + 1, y + 1, z]], [x + 1, y, z]) || changed;
          }
        }
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width - 1; x++) {
        for (let z = 0; z < depth - 1; z++) {
          const a = get(x, y, z);
          const b = get(x + 1, y, z);
          const c = get(x, y, z + 1);
          const d = get(x + 1, y, z + 1);
          if (a && d && !b && !c) {
            changed = fillBest([[x + 1, y, z], [x, y, z + 1]], [x, y, z]) || changed;
          } else if (b && c && !a && !d) {
            changed = fillBest([[x, y, z], [x + 1, y, z + 1]], [x + 1, y, z]) || changed;
          }
        }
      }
    }
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height - 1; y++) {
        for (let z = 0; z < depth - 1; z++) {
          const a = get(x, y, z);
          const b = get(x, y + 1, z);
          const c = get(x, y, z + 1);
          const d = get(x, y + 1, z + 1);
          if (a && d && !b && !c) {
            changed = fillBest([[x, y + 1, z], [x, y, z + 1]], [x, y, z]) || changed;
          } else if (b && c && !a && !d) {
            changed = fillBest([[x, y, z], [x, y + 1, z + 1]], [x, y + 1, z]) || changed;
          }
        }
      }
    }
    if (!changed) break;
  }

  if (!added) return world;
  return { ...world, solid, color, solidCount: world.solidCount + added };
}

export function sliceWorld(
  world: VoxelWorld,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
): VoxelWorld {
  const width = Math.max(0, x1 - x0);
  const depth = Math.max(0, z1 - z0);
  const height = Math.max(0, y1 - y0);
  const solid = new Uint8Array(width * depth * height);
  const color = new Uint16Array(width * depth * height);
  let solidCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let z = 0; z < depth; z++) {
        const source = (y0 + y) * world.width * world.depth + (x0 + x) * world.depth + (z0 + z);
        if (!world.solid[source]) continue;
        const target = y * width * depth + x * depth + z;
        solid[target] = 1;
        color[target] = world.color[source];
        solidCount++;
      }
    }
  }
  return {
    width,
    depth,
    height,
    minX: world.minX + x0,
    minY: world.minY + y0,
    minZ: world.minZ + z0,
    solid,
    color,
    palette: world.palette,
    solidCount,
  };
}

export function worldMeshSize(world: VoxelWorld) {
  return { width: world.width, depth: world.depth, height: world.height };
}

export function planSplit(
  size: { width: number; depth: number; height: number },
  scale: number,
  bed: { x: number; y: number; z: number },
  marginMm = 4,
): SplitPlan {
  const usableX = Math.max(10, bed.x - marginMm);
  const usableY = Math.max(10, bed.y - marginMm);
  const usableZ = Math.max(10, bed.z - marginMm);
  const nx = Math.max(1, Math.ceil((size.width * scale) / usableX));
  const nz = Math.max(1, Math.ceil((size.depth * scale) / usableY));
  const ny = Math.max(1, Math.ceil((size.height * scale) / usableZ));
  return { nx, ny, nz, count: nx * ny * nz, fits: nx * ny * nz === 1 };
}

export function splitWorld(world: VoxelWorld, plan: SplitPlan): { name: string; world: VoxelWorld }[] {
  const pieces: { name: string; world: VoxelWorld }[] = [];
  const sliceX = Math.ceil(world.width / plan.nx);
  const sliceY = Math.ceil(world.height / plan.ny);
  const sliceZ = Math.ceil(world.depth / plan.nz);
  let index = 1;
  for (let iy = 0; iy < plan.ny; iy++) {
    for (let ix = 0; ix < plan.nx; ix++) {
      for (let iz = 0; iz < plan.nz; iz++) {
        const x0 = ix * sliceX;
        const x1 = Math.min(world.width, x0 + sliceX);
        const y0 = iy * sliceY;
        const y1 = Math.min(world.height, y0 + sliceY);
        const z0 = iz * sliceZ;
        const z1 = Math.min(world.depth, z0 + sliceZ);
        if (x1 <= x0 || y1 <= y0 || z1 <= z0) continue;
        const piece = sliceWorld(world, x0, x1, y0, y1, z0, z1);
        pieces.push({ name: `piece-${index}`, world: piece });
        index++;
      }
    }
  }
  return pieces;
}

export function meshSizeMm(mesh: MeshData, scale: number) {
  return {
    width: mesh.width * scale,
    height: mesh.height * scale,
    depth: mesh.depth * scale,
  };
}
