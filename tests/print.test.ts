import { describe, expect, it } from 'vitest';
import { to3MF, toBinarySTL, toGLB, toOBJ } from '../src/renderer/features/print/exporters';
import { meshVoxelWorld } from '../src/renderer/features/print/mesher';
import type { VoxelWorld } from '../src/renderer/features/print/types';
import { validateMesh } from '../src/renderer/features/print/validate';
import { applyHollow, buildVoxelWorld, planSplit, repairNonManifoldContacts, sliceWorld } from '../src/renderer/features/print/voxels';
import { listZipEntries } from '../src/renderer/features/print/zip';
import type { ChunkTerrain } from '../src/renderer/engine/client';

function makeWorld(
  width: number,
  depth: number,
  height: number,
  fill: (x: number, y: number, z: number) => boolean,
  palette: [number, number, number][] = [[120, 150, 90]],
): VoxelWorld {
  const solid = new Uint8Array(width * depth * height);
  const color = new Uint16Array(width * depth * height);
  let solidCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let z = 0; z < depth; z++) {
        if (!fill(x, y, z)) continue;
        const index = y * width * depth + x * depth + z;
        solid[index] = 1;
        color[index] = 0;
        solidCount++;
      }
    }
  }
  return { width, depth, height, minX: 0, minY: 0, minZ: 0, solid, color, palette, solidCount };
}

function flatChunk(): ChunkTerrain {
  const minY = 60;
  const height = 12;
  const solid = new Uint8Array(256 * height);
  const surface = new Int32Array(256).fill(65);
  const biomes = new Int32Array(256).fill(1);
  for (let column = 0; column < 256; column++) {
    solid[column * height + 4] = 1;
  }
  return { cx: 0, cz: 0, dimension: 'overworld', minY, height, solid, surface, biomes };
}

describe('mesher', () => {
  it('produces a closed 12-triangle cube', () => {
    const mesh = meshVoxelWorld(makeWorld(1, 1, 1, () => true));
    expect(mesh.indices.length / 3).toBe(12);
    expect(mesh.positions.length / 3).toBe(8);
    const report = validateMesh(mesh);
    expect(report.watertight).toBe(true);
    expect(report.shells).toBe(1);
    expect(report.ok).toBe(true);
  });

  it('merges the interior face of two adjacent cubes', () => {
    const mesh = meshVoxelWorld(makeWorld(2, 1, 1, () => true));
    expect(mesh.indices.length / 3).toBe(20);
    const report = validateMesh(mesh);
    expect(report.watertight).toBe(true);
    expect(report.nonManifoldEdges).toBe(0);
  });

  it('keeps a single layer when hollowing thin terrain', () => {
    const world = makeWorld(6, 6, 6, (_x, _y, z) => z === 0);
    const hollow = applyHollow(world, 3);
    expect(hollow.solidCount).toBe(world.solidCount);
    expect(validateMesh(meshVoxelWorld(hollow)).watertight).toBe(true);
  });

  it('hollows a solid cube without opening the surface', () => {
    const world = makeWorld(5, 5, 5, () => true);
    const hollow = applyHollow(world, 1);
    expect(hollow.solidCount).toBe(125 - 27);
    const report = validateMesh(meshVoxelWorld(hollow));
    expect(report.watertight).toBe(true);
    expect(report.shells).toBe(2);
  });

  it('fills diagonal pinch points so the surface is manifold', () => {
    const world = makeWorld(2, 1, 2, (x, y, z) => z === 0 && ((x === 0 && y === 0) || (x === 1 && y === 1)));
    expect(validateMesh(meshVoxelWorld(world)).watertight).toBe(false);
    const repaired = repairNonManifoldContacts(world);
    expect(repaired.solidCount).toBe(3);
    expect(validateMesh(meshVoxelWorld(repaired)).watertight).toBe(true);
  });

  it('slices a hollow model into closed pieces', () => {
    const world = makeWorld(40, 40, 40, () => true);
    const plan = planSplit({ width: 40, depth: 40, height: 40 }, 1, { x: 20, y: 20, z: 20 }, 0);
    expect(plan.count).toBe(8);
    const piece = sliceWorld(world, 0, 20, 0, 40, 0, 40);
    const report = validateMesh(meshVoxelWorld(piece));
    expect(report.watertight).toBe(true);
    expect(report.shells).toBe(1);
  });
});

describe('terrain assembly', () => {
  it('colours the surface and adds a flat base', () => {
    const world = buildVoxelWorld({
      chunks: [flatChunk()],
      unitsPerBlock: 1,
      yMin: 62,
      yMax: 70,
      baseVoxels: 2,
      hollow: false,
      wallVoxels: 1,
      baseColor: [80, 80, 80],
      columnPalette: () => ({ surface: [96, 158, 58], soil: [134, 96, 67], stone: [125, 125, 125] }),
    });
    expect(world.minY).toBe(60);
    expect(world.solidCount).toBe(256 * 3);
    expect(world.palette.length).toBeGreaterThanOrEqual(2);
    const report = validateMesh(meshVoxelWorld(world));
    expect(report.watertight).toBe(true);
    expect(report.blocks).toBe(768);
  });

  it('keeps every block in the selection: ore, cave void and water', () => {
    // One chunk, surface at Y 4. Column 0,0 holds an ore block at Y 1 and a
    // cave void at Y 3. Column 5,5 is open water from Y 4 to the sea floor.
    const minY = 0;
    const height = 10;
    const solid = new Uint8Array(256 * height);
    const surface = new Int32Array(256).fill(4);
    const biomes = new Int32Array(256).fill(1);
    const column = (x: number, z: number) => (x * 16 + z) * height;
    solid[column(0, 0) + 1] = 1; // ore / underground block
    solid[column(0, 0) + 9] = 1; // above the selected Y range
    solid[column(9, 9) + 1] = 1; // underground wall
    const chunk: ChunkTerrain = {
      cx: 0,
      cz: 0,
      dimension: 'overworld',
      minY,
      height,
      solid,
      surface,
      biomes,
    };
    const world = buildVoxelWorld({
      chunks: [chunk],
      unitsPerBlock: 1,
      yMin: 0,
      yMax: 7,
      baseVoxels: 0,
      hollow: false,
      wallVoxels: 1,
      baseColor: [80, 80, 80],
      columnPalette: () => ({ surface: [96, 158, 58], soil: [134, 96, 67], stone: [125, 125, 125] }),
    });
    const at = (x: number, y: number, z: number) =>
      world.solid[(y - world.minY) * world.width * world.depth + x * world.depth + z];
    expect(world.height).toBe(8);
    expect(at(0, 1, 0)).toBe(1); // ore is included
    expect(at(0, 3, 0)).toBe(0); // the cave void stays empty
    expect(at(5, 6, 5)).toBe(1); // water is a printable solid volume
    expect(at(9, 1, 9)).toBe(1); // underground wall, not just the surface
    expect(at(0, 8, 0)).toBeUndefined(); // nothing above yMax is written
    expect(world.palette.length).toBeGreaterThanOrEqual(2); // water gets a colour
  });

  it('adds predicted trees to a seed-world print and counts every block once', () => {
    const chunk = flatChunk();
    const base = {
      chunks: [chunk],
      unitsPerBlock: 1,
      yMin: 60,
      yMax: 78,
      baseVoxels: 0,
      hollow: false,
      wallVoxels: 1,
      baseColor: [80, 80, 80] as [number, number, number],
      columnPalette: () => ({ surface: [96, 158, 58] as [number, number, number], soil: [134, 96, 67] as [number, number, number], stone: [125, 125, 125] as [number, number, number] }),
    };
    const plain = buildVoxelWorld(base);
    const withTrees = buildVoxelWorld({ ...base, features: { seed: '262', biomeNames: ['plains', 'plains'] } });
    expect(withTrees.solidCount).toBeGreaterThan(plain.solidCount);
    let counted = 0;
    for (const value of withTrees.solid) if (value) counted++;
    expect(withTrees.solidCount).toBe(counted);
  });

  it('recolours underground stone with predicted seed ores', () => {
    const minY = -64;
    const height = 320;
    const solid = new Uint8Array(256 * height).fill(1);
    const biomes = new Int32Array(256).fill(1);
    const chunk: ChunkTerrain = {
      cx: 0,
      cz: 0,
      dimension: 'overworld',
      minY,
      height,
      solid,
      surface: new Int32Array(256).fill(64),
      biomes,
    };
    const base = {
      chunks: [chunk],
      unitsPerBlock: 1,
      yMin: -64,
      yMax: 60,
      baseVoxels: 0,
      hollow: false,
      wallVoxels: 1,
      baseColor: [80, 80, 80] as [number, number, number],
      columnPalette: () => ({ surface: [96, 158, 58] as [number, number, number], soil: [134, 96, 67] as [number, number, number], stone: [125, 125, 125] as [number, number, number] }),
    };
    const plain = buildVoxelWorld(base);
    const withOres = buildVoxelWorld({ ...base, features: { seed: '262', biomeNames: ['plains'] } });
    expect(withOres.palette.length).toBeGreaterThan(plain.palette.length);
    expect(withOres.solidCount).toBe(plain.solidCount);
  });

  it('scales and splits against the printer bed', () => {
    const plan = planSplit({ width: 200, depth: 50, height: 40 }, 2, { x: 200, y: 200, z: 200 });
    expect(plan.nx).toBe(3);
    expect(plan.nz).toBe(1);
    expect(plan.count).toBe(3);
  });
});

describe('exporters', () => {
  const mesh = meshVoxelWorld(makeWorld(2, 2, 2, () => true));

  it('writes a binary STL with the right triangle count', () => {
    const bytes = toBinarySTL(mesh, 2);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(80, true)).toBe(mesh.indices.length / 3);
    expect(bytes.length).toBe(84 + 50 * (mesh.indices.length / 3));
  });

  it('writes a valid 3MF zip with a model part', () => {
    const bytes = to3MF(mesh, 2, 'Test');
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const entries = listZipEntries(bytes);
    expect(entries).toContain('[Content_Types].xml');
    expect(entries).toContain('_rels/.rels');
    expect(entries).toContain('3D/3dmodel.model');
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('<basematerials');
    expect(text).toContain('<triangle');
  });

  it('writes OBJ and MTL content', () => {
    const { obj, mtl } = toOBJ(mesh, 1, 'model');
    expect(obj).toContain('mtllib model.mtl');
    expect(obj).toMatch(/^v \d/m);
    expect(obj).toMatch(/^f \d+ \d+ \d+/m);
    expect(mtl).toContain('newmtl worldlens_0');
  });

  it('writes a GLB with a valid glTF JSON chunk', () => {
    const bytes = toGLB(mesh, 1, 'Test');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    expect(view.getUint32(4, true)).toBe(2);
    const jsonLength = view.getUint32(12, true);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a);
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
    expect(json.meshes[0].primitives[0].attributes.POSITION).toBe(0);
    expect(json.accessors[0].count).toBe(mesh.positions.length / 3);
  });
});
