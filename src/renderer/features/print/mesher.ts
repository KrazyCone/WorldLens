import type { MeshData, Rgb, VoxelWorld } from './types';

interface MeshOptions {
  singleColor?: Rgb | null;
}

/**
 * Generates the boundary surface of the voxel volume. Only faces next to an
 * empty cell are emitted, so adjacent cubes never produce interior triangles.
 * Vertices are welded by position and material, which keeps the surface
 * closed and lets the validator match every edge with exactly two triangles.
 */
export function meshVoxelWorld(world: VoxelWorld, options: MeshOptions = {}): MeshData {
  const single = options.singleColor ?? null;
  const palette: Rgb[] = single ? [[single[0], single[1], single[2]]] : world.palette.length ? world.palette : [[128, 128, 128]];
  if (world.width > 1024 || world.depth > 1024 || world.height > 1024) {
    throw new Error('Selection is too large for the mesher (maximum 1024 blocks per axis).');
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const triangleMaterial: number[] = [];
  const vertexMap = new Map<number, number>();

  const vertex = (x: number, y: number, z: number, material: number) => {
    const key = ((x * 2048 + z) * 2048 + y) * 512 + material;
    const existing = vertexMap.get(key);
    if (existing != null) return existing;
    const index = positions.length / 3;
    positions.push(x, y, z);
    const rgb = palette[material] ?? [128, 128, 128];
    colors.push(rgb[0], rgb[1], rgb[2]);
    vertexMap.set(key, index);
    return index;
  };

  const quad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    material: number,
  ) => {
    const v0 = vertex(ax, ay, az, material);
    const v1 = vertex(bx, by, bz, material);
    const v2 = vertex(cx, cy, cz, material);
    const v3 = vertex(dx, dy, dz, material);
    indices.push(v0, v1, v2, v0, v2, v3);
    triangleMaterial.push(material, material);
  };

  const layer = world.width * world.depth;
  const { width, depth, height, solid, color } = world;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rowBase = y * layer + x * depth;
      for (let z = 0; z < depth; z++) {
        const index = rowBase + z;
        if (!solid[index]) continue;
        const material = single ? 0 : (color[index] ?? 0);
        if (z === 0 || !solid[index - 1]) {
          quad(x, y, z, x, y + 1, z, x + 1, y + 1, z, x + 1, y, z, material);
        }
        if (z === depth - 1 || !solid[index + 1]) {
          quad(x, y, z + 1, x + 1, y, z + 1, x + 1, y + 1, z + 1, x, y + 1, z + 1, material);
        }
        if (x === 0 || !solid[index - depth]) {
          quad(x, y, z, x, y, z + 1, x, y + 1, z + 1, x, y + 1, z, material);
        }
        if (x === width - 1 || !solid[index + depth]) {
          quad(x + 1, y, z, x + 1, y + 1, z, x + 1, y + 1, z + 1, x + 1, y, z + 1, material);
        }
        if (y === 0 || !solid[index - layer]) {
          quad(x, y, z, x + 1, y, z, x + 1, y, z + 1, x, y, z + 1, material);
        }
        if (y === height - 1 || !solid[index + layer]) {
          quad(x, y + 1, z, x, y + 1, z + 1, x + 1, y + 1, z + 1, x + 1, y + 1, z, material);
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    colors: new Uint8Array(colors),
    triangleMaterial: new Uint16Array(triangleMaterial),
    materials: palette.map((rgb) => [rgb[0], rgb[1], rgb[2]] as Rgb),
    width: world.width,
    depth: world.depth,
    height: world.height,
    voxelCount: world.solidCount,
  };
}

export function scaleMesh(mesh: MeshData, scale: number): MeshData {
  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < positions.length; i++) positions[i] = mesh.positions[i] * scale;
  return { ...mesh, positions };
}

export function meshBounds(mesh: MeshData) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = mesh.positions[i + axis];
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}
