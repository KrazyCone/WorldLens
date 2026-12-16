import { describe, expect, it } from 'vitest';
import {
  LOD_CLASS,
  LOD_N,
  LOD_STATE,
  LOD_STATES,
  lodBiomeCanopy,
  lodBiomeFrozen,
  lodBiomeTopState,
  lodNodeKey,
  lodSize,
  lodSurfaceState,
  lodVoxel,
  meshLodNode,
  plantLodTrees,
  selectLodNodes,
  voxelizeLodNode,
  type LodDensityGrid,
  type LodNodeRef,
} from '../src/renderer/features/viewer/gl/lodNode';
import { AUTO_2D_HEIGHT, shouldReturnTo2D } from '../src/renderer/features/viewer/autoReturn';
import { LOD_FS, LOD_VS, packChunk } from '../src/renderer/features/viewer/gl/glRenderer';
import {
  MAP_RETURN_SCALE,
  requestMapFocus,
  resetHandoffState,
  shouldHandOff,
  suppressHandOff,
  takeMapFocus,
} from '../src/renderer/features/map/handoff';
import { LOD_CACHE_VERSION, lodCacheKey } from '../src/renderer/features/viewer/gl/lodWorker';

/** Build a density grid like the engine export, from a height function. */
function makeGrid(
  level: number,
  dim: 'overworld' | 'end' = 'overworld',
  height: (x: number, z: number) => number = () => 64,
): LodDensityGrid {
  const s = lodVoxel(level);
  const G = dim === 'end' ? Math.max(8, s / 2) : Math.max(4, (level ? 2 : 1) * s);
  const Gy = dim === 'end' ? 4 : Math.max(8, (level ? 2 : 1) * s);
  const y0 = dim === 'end' ? 0 : -64;
  const top = dim === 'end' ? 128 : 320;
  const ny = Math.ceil((top - y0) / s);
  const gx0 = Math.floor(-s / G) * G;
  const gz0 = gx0;
  const gn = Math.ceil((0 + (LOD_N + 1) * s - gx0) / G) + 1;
  const gyn = Math.ceil((ny * s) / Gy) + 1;
  const density = new Float32Array(gn * gn * gyn);
  for (let gz = 0; gz < gn; gz++) {
    for (let gx = 0; gx < gn; gx++) {
      const h = height(gx0 + gx * G, gz0 + gz * G);
      for (let gy = 0; gy < gyn; gy++) {
        density[(gx + gz * gn) * gyn + gy] = h - (y0 + gy * Gy);
      }
    }
  }
  return { density, gx0, gz0, gn, gyn, G, Gy, y0, ny };
}

const grassTop = new Uint8Array(256).fill(LOD_STATE.GRASS);
const noCanopy = new Uint8Array(256).fill(255);
const noFrozen = new Uint8Array(256);

function decodeQuad(quads: Uint32Array, index: number) {
  const a = quads[index * 3];
  const b = quads[index * 3 + 1];
  const sh = quads[index * 3 + 2];
  return {
    x: a & 31,
    z: (a >> 5) & 31,
    y: (a >> 10) & 255,
    face: (a >> 18) & 7,
    width: ((a >> 21) & 31) + 1,
    fluid: ((a >> 26) & 1) === 1,
    skirt: ((a >> 27) & 1) === 1,
    wet: ((a >> 28) & 1) === 1,
    emissive: ((a >> 29) & 1) === 1,
    edge: ((a >> 30) & 1) === 1,
    height: (b & 255) + 1,
    state: (b >> 8) & 0xffff,
    biome: (b >> 24) & 255,
    ao: sh & 0xff,
    sky: (sh >> 8) & 15,
  };
}

function visibleQuads(mesh: { quads: Uint32Array; count: number }) {
  return Array.from({ length: mesh.count }, (_, i) => decodeQuad(mesh.quads, i)).filter((quad) => !quad.skirt && !quad.edge);
}

function buildMesh(
  level: number,
  options: {
    dim?: 'overworld' | 'end';
    height?: (x: number, z: number) => number;
    biome?: (x: number, z: number, h: number) => number;
    topState?: Uint8Array;
    canopy?: Uint8Array;
    frozen?: Uint8Array;
    trees?: boolean;
    seaLevel?: number;
    defaultFluid?: 'water' | 'lava' | 'air';
  } = {},
) {
  const dim = options.dim ?? 'overworld';
  const grid = makeGrid(level, dim, options.height);
  const vox = voxelizeLodNode({
    level,
    nx: 0,
    nz: 0,
    dim,
    grid,
    biomeAt: options.biome ?? (() => 1),
    seaLevel: options.seaLevel ?? (dim === 'end' ? 0 : 63),
    defaultFluid: options.defaultFluid ?? (dim === 'end' ? 'air' : 'water'),
  });
  if (options.trees) vox.trees = true;
  const mesh = meshLodNode(vox, {
    dim,
    seaLevel: dim === 'end' ? 0 : options.seaLevel ?? 63,
    topState: options.topState ?? grassTop,
    canopy: options.canopy ?? noCanopy,
    frozen: options.frozen ?? noFrozen,
  });
  return { grid, vox, mesh };
}

describe('LOD node voxelizer and mesher', () => {
  it('builds a flat terrain top as one greedy 32 x 32 quad', () => {
    const { mesh } = buildMesh(0);
    const quads = visibleQuads(mesh);
    expect(quads).toHaveLength(1);
    expect(mesh.water).toBe(0);
    // Interior chunk borders get skirts (3 state layers at each of 3 borders
    // per side); the 4 node edges get edge-wall faces instead.
    const all = Array.from({ length: mesh.count }, (_, i) => decodeQuad(mesh.quads, i));
    const skirts = all.filter((q) => q.skirt);
    const edgeWalls = all.filter((q) => q.edge);
    expect(skirts).toHaveLength(36);
    expect(edgeWalls).toHaveLength(12);
    expect(skirts.every((q) => q.width === 32)).toBe(true);
    expect(edgeWalls.every((q) => q.width === 32)).toBe(true);
    const quad = quads[0];
    expect(quad).toMatchObject({
      x: 0,
      y: 63,
      z: 0,
      face: 2,
      width: 32,
      height: 32,
      state: LOD_STATE.GRASS,
      biome: 1,
      fluid: false,
      ao: 0xff,
      sky: 15,
    });
    expect(mesh.heights[0]).toBe(64);
    expect(mesh.biomes[0]).toBe(1);
    expect(mesh.maxY).toBe(64);
  });

  it('fills water up to sea level with a translucent fluid top quad', () => {
    const { mesh } = buildMesh(0, { height: () => 50 });
    // The dry ground top under the water (flagged wet) plus the water top.
    const quads = visibleQuads(mesh);
    expect(quads).toHaveLength(2);
    expect(mesh.water).toBe(1);
    // Translucent quads sit at the end of the buffer, after the opaque ones.
    expect(decodeQuad(mesh.quads, mesh.count - 1).fluid).toBe(true);
    const ground = quads[0];
    expect(ground).toMatchObject({ face: 2, width: 32, height: 32, state: LOD_STATE.GRASS, wet: true, fluid: false });
    const fluid = quads[1];
    expect(fluid).toMatchObject({
      y: 63,
      face: 2,
      width: 32,
      height: 32,
      state: LOD_STATE.WATER,
      fluid: true,
      emissive: false,
    });
  });

  it('freezes the fluid top in frozen biomes and keeps lava emissive', () => {
    const frozen = new Uint8Array(256);
    frozen[1] = 1;
    const { mesh } = buildMesh(0, { height: () => 50, frozen });
    const fluid = visibleQuads(mesh).find((quad) => quad.fluid);
    expect(fluid?.state).toBe(LOD_STATE.ICE);
    expect(fluid?.fluid).toBe(true);
    expect(fluid?.emissive).toBe(false);

    const grid = makeGrid(0, 'overworld', () => 20);
    const vox = voxelizeLodNode({
      level: 0,
      nx: 0,
      nz: 0,
      dim: 'overworld',
      grid,
      biomeAt: () => 1,
      seaLevel: 32,
      defaultFluid: 'lava',
    });
    const lava = meshLodNode(vox, {
      dim: 'overworld',
      seaLevel: 32,
      topState: grassTop,
      canopy: noCanopy,
      frozen: noFrozen,
    });
    const top = visibleQuads(lava).find((quad) => quad.fluid);
    expect(top?.state).toBe(LOD_STATE.LAVA);
    expect(top?.fluid).toBe(true);
    expect(top?.emissive).toBe(true);
  });

  it('merges cliff walls greedily and shades them with AO and sky light', () => {
    const { mesh } = buildMesh(0, { height: (x) => (x >= 0 ? 64 : 48) });
    const sideQuads = visibleQuads(mesh).filter((quad) => quad.face !== 2 && quad.face !== 3);
    // One west wall along the whole z edge: the top block and the under
    // layer split into greedy bands whose heights add up to the 2-voxel step
    // between the node column (height 64) and the interpolated ring (60).
    expect(sideQuads.length).toBeGreaterThan(0);
    for (const side of sideQuads) {
      expect(side.face).toBe(1);
      expect(side.width).toBe(32);
      expect([LOD_STATE.GRASS, LOD_STATE.DIRT, LOD_STATE.STONE]).toContain(side.state);
      expect(side.sky).toBeGreaterThan(0);
    }
    expect(sideQuads.some((side) => side.state === LOD_STATE.GRASS)).toBe(true);
    expect(sideQuads.reduce((sum, side) => sum + side.height, 0)).toBe(2);
    // The top face is one merged 32 x 32 quad.
    const topQuads = visibleQuads(mesh).filter((q) => q.face === 2);
    expect(topQuads.length).toBe(1);
    expect(topQuads[0].width).toBe(32);
    expect(topQuads[0].height).toBe(32);
  });

  it('shows the canopy as the top block when there are no tree voxels', () => {
    const canopy = new Uint8Array(256).fill(255);
    canopy[1] = LOD_STATE.OAK_LEAVES;
    const withoutTrees = buildMesh(0, { canopy });
    expect(visibleQuads(withoutTrees.mesh)[0].state).toBe(LOD_STATE.OAK_LEAVES);

    const withTrees = buildMesh(0, { canopy, trees: true });
    expect(visibleQuads(withTrees.mesh)[0].state).toBe(LOD_STATE.GRASS);
  });

  it('keeps an End island solid when any grid point inside a coarse voxel is solid', () => {
    const grid = makeGrid(4, 'end', () => 0);
    const { gn, gyn } = grid;
    // Grid point (x = 16, z = 16, y = 8): strictly inside voxel 0 of padded
    // column (1, 1), but not one of the points its centre interpolation reads.
    grid.density[(3 + 3 * gn) * gyn + 2] = 1;
    const vox = voxelizeLodNode({
      level: 4,
      nx: 0,
      nz: 0,
      dim: 'end',
      grid,
      biomeAt: () => 2,
      seaLevel: 0,
      defaultFluid: 'air',
    });
    const P = LOD_N + 2;
    const C = P * P;
    expect(vox.cls[0 * C + 1 * P + 1]).toBe(LOD_CLASS.SOLID);
    expect(vox.cls[1 * C + 2 * P + 2]).toBe(LOD_CLASS.AIR);
    const mesh = meshLodNode(vox, {
      dim: 'end',
      seaLevel: 0,
      topState: new Uint8Array(256).fill(LOD_STATE.END_STONE),
      canopy: noCanopy,
      frozen: noFrozen,
    });
    expect(visibleQuads(mesh).some((quad) => quad.state === LOD_STATE.END_STONE)).toBe(true);
  });

  it('uses larger voxels at higher levels', () => {
    expect([0, 1, 2, 3, 4, 5].map(lodVoxel)).toEqual([2, 4, 8, 16, 32, 64]);
    expect(lodSize(5)).toBe(2048);
    const { mesh } = buildMesh(5, { height: () => 64 });
    expect(mesh.maxY).toBeGreaterThan(0);
    expect(mesh.count).toBeGreaterThan(0);
  });

  it('aligns coarse biome groups with the interior columns they colour', () => {
    const s = lodVoxel(1);
    const P = LOD_N + 2;
    const calls: [number, number, number][] = [];
    const vox = voxelizeLodNode({
      level: 1,
      nx: 0,
      nz: 0,
      dim: 'overworld',
      grid: makeGrid(1),
      seaLevel: 63,
      defaultFluid: 'water',
      biomeAt: (x, z, h) => {
        calls.push([x, z, h]);
        return (20 + Math.floor(x / s)) & 255;
      },
    });
    // Group 0 (interior columns 0 and 1) samples at the group centre (4, 4),
    // not at the padded ring outside the node (-2, -2).
    expect(calls).toHaveLength(16 * 16);
    expect(calls[0][0]).toBe(s);
    expect(calls[0][1]).toBe(s);
    expect(vox.bio[1 * P + 1]).toBe(21);
    expect(vox.bio[1 * P + 2]).toBe(21);
    expect(vox.bio[1 * P + 3]).toBe(23);
    expect(vox.bio[1 * P + 4]).toBe(23);
    // The padded ring copies the nearest interior column's biome.
    expect(vox.bio[0]).toBe(vox.bio[1 * P + 1]);
    expect(vox.bio[P - 1]).toBe(vox.bio[1 * P + (P - 2)]);
  });

  it('writes the deterministic Overworld trees into fine nodes', () => {
    const biomeNames: string[] = ['', 'forest'];
    const grid = makeGrid(0);
    const vox = voxelizeLodNode({
      level: 0,
      nx: 0,
      nz: 0,
      dim: 'overworld',
      grid,
      biomeAt: () => 1,
      seaLevel: 63,
      defaultFluid: 'water',
    });
    const placed = plantLodTrees(vox, { seedNumber: 262, seedText: '262', biomeNames, seaLevel: 63 });
    expect(placed).toBeGreaterThan(0);
    let treeVoxels = 0;
    for (const value of vox.cls) if (value >= 16) treeVoxels++;
    expect(treeVoxels).toBeGreaterThan(0);
    const mesh = meshLodNode(vox, {
      dim: 'overworld',
      seaLevel: 63,
      topState: grassTop,
      canopy: noCanopy,
      frozen: noFrozen,
    });
    const quads = Array.from({ length: mesh.count }, (_, i) => decodeQuad(mesh.quads, i));
    const leafStates: number[] = [
      LOD_STATE.OAK_LEAVES,
      LOD_STATE.SPRUCE_LEAVES,
      LOD_STATE.BIRCH_LEAVES,
      LOD_STATE.JUNGLE_LEAVES,
      LOD_STATE.ACACIA_LEAVES,
      LOD_STATE.DARK_OAK_LEAVES,
      LOD_STATE.MANGROVE_LEAVES,
      LOD_STATE.CHERRY_LEAVES,
    ];
    expect(quads.some((quad) => leafStates.includes(quad.state))).toBe(true);
    expect(quads.some((quad) => quad.state === LOD_STATE.OAK_LOG)).toBe(true);
  });

  it('maps biomes to surface, canopy and frozen tables', () => {
    expect(lodSurfaceState('snowy_taiga')).toBe(LOD_STATE.SNOW);
    expect(lodSurfaceState('badlands')).toBe(LOD_STATE.RED_SAND);
    expect(lodSurfaceState('desert')).toBe(LOD_STATE.SAND);
    expect(lodSurfaceState('mushroom_fields')).toBe(LOD_STATE.MYCELIUM);
    expect(lodSurfaceState('stony_peaks')).toBe(LOD_STATE.STONE);
    expect(lodSurfaceState('plains')).toBe(LOD_STATE.GRASS);
    expect(lodBiomeTopState('soul_sand_valley', 'nether')).toBe(LOD_STATE.SOUL_SAND);
    expect(lodBiomeTopState('basalt_deltas', 'nether')).toBe(LOD_STATE.BASALT);
    expect(lodBiomeTopState('the_end', 'end')).toBe(LOD_STATE.END_STONE);
    expect(lodBiomeCanopy('forest')).toBe(LOD_STATE.OAK_LEAVES);
    expect(lodBiomeCanopy('pale_garden')).toBe(LOD_STATE.PALE_OAK_LEAVES);
    expect(lodBiomeCanopy('plains')).toBe(-1);
    expect(lodBiomeCanopy('forest', 'nether')).toBe(-1);
    expect(lodBiomeFrozen('deep_frozen_ocean')).toBe(true);
    expect(lodBiomeFrozen('ocean')).toBe(false);
    // State ids stay inside the tint table and are all distinct.
    expect(new Set(LOD_STATES.map((state) => state.name)).size).toBe(LOD_STATES.length);
    expect(LOD_STATES.length).toBeLessThanOrEqual(64);
  });
});

describe('LOD quadtree selection', () => {
  const camera = { x: 0, y: 90, z: 0 };
  const target = { x: 0, z: 0 };
  const splitK = 40;

  it('asks for nodes when nothing is built, across several levels', () => {
    const selection = selectLodNodes({ camera, target, far: 1024, splitK, built: () => false });
    expect(selection.draw).toHaveLength(0);
    expect(selection.want.length).toBeGreaterThan(0);
    const levels = new Set(selection.want.map((ref) => ref.level));
    expect(levels.size).toBeGreaterThan(1);
    // Detail follows screen size: somewhere there are level 0-2 nodes wanted.
    expect([...levels].some((level) => level <= 2)).toBe(true);
  });

  it('draws a built root as a stand-in for its missing children', () => {
    const root: LodNodeRef = { level: 5, nx: -1, nz: -1 };
    const selection = selectLodNodes({
      camera,
      target,
      far: 1024,
      splitK,
      built: (ref) => (ref.level === 5 && ref.nx === -1 && ref.nz === -1 ? { y0: 40, y1: 100 } : null),
    });
    expect(selection.draw.map(lodNodeKey)).toContain(lodNodeKey(root));
    expect(selection.want.some((ref) => ref.level < 5)).toBe(true);
  });

  it('never draws a node and an ancestor of it together', () => {
    const selection = selectLodNodes({ camera, target, far: 1024, splitK, built: () => true });
    const keys = selection.draw.map(lodNodeKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(0);
    for (const entry of selection.draw) {
      for (let level = entry.level + 1; level <= 5; level++) {
        const scale = 2 ** (level - entry.level);
        const ancestor = { level, nx: Math.floor(entry.nx / scale), nz: Math.floor(entry.nz / scale) };
        expect(keys).not.toContain(lodNodeKey(ancestor));
      }
    }
  });

  it('skips nodes wholly covered by exact chunks', () => {
    const selection = selectLodNodes({
      camera,
      target,
      far: 1024,
      splitK,
      built: () => false,
      covered: () => true,
    });
    expect(selection.draw).toHaveLength(0);
    expect(selection.want).toHaveLength(0);
  });

  it('stands in built children when the parent node is missing', () => {
    const kids: LodNodeRef[] = [0, 1, 2, 3].map((c) => ({ level: 0, nx: c & 1, nz: c >> 1 }));
    const sizes = new Set(kids.map((kid) => lodSize(kid.level)));
    expect(sizes.has(64)).toBe(true);
    const selection = selectLodNodes({
      camera: { x: 32, y: 90, z: 32 },
      target: { x: 32, z: 32 },
      far: 300,
      splitK: 0.001,
      built: (ref) => (ref.level === 0 && ref.nx >= 0 && ref.nx <= 1 && ref.nz >= 0 && ref.nz <= 1 ? true : null),
    });
    const keys = selection.draw.map(lodNodeKey);
    for (const kid of kids) expect(keys).toContain(lodNodeKey(kid));
  });
});

describe('full-detail chunk packing', () => {
  it('interleaves position, normal, colour and uv at 11 floats per vertex', () => {
    const packed = packChunk({
      positions: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      colors: new Float32Array([1, 0.5, 0.25, 1, 0.5, 0.25, 1, 0.5, 0.25]),
      uvs: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
    });
    expect(packed.length).toBe(33);
    expect(Array.from(packed.slice(0, 11))).toEqual([1, 2, 3, 0, 1, 0, 1, 0.5, 0.25, 0.1, 0.2].map(Math.fround));
    expect(Array.from(packed.slice(22, 33))).toEqual([7, 8, 9, 0, 1, 0, 1, 0.5, 0.25, 0.5, 0.6].map(Math.fround));
  });

  it('handles an empty part without throwing', () => {
    const packed = packChunk({
      positions: new Float32Array(),
      normals: new Float32Array(),
      colors: new Float32Array(),
      uvs: new Float32Array(),
    });
    expect(packed.length).toBe(0);
  });
});

describe('high-altitude return to the map', () => {
  it('only fires above the threshold', () => {
    expect(AUTO_2D_HEIGHT).toBe(300);
    expect(shouldReturnTo2D(120, true)).toBe(false);
    expect(shouldReturnTo2D(300, true)).toBe(false);
    expect(shouldReturnTo2D(301, true)).toBe(true);
  });

  it('can be turned off', () => {
    expect(shouldReturnTo2D(500, false)).toBe(false);
  });

  it('ignores a missing or broken camera height', () => {
    expect(shouldReturnTo2D(Number.NaN, true)).toBe(false);
    expect(shouldReturnTo2D(-50, true)).toBe(false);
  });
});

describe('2D to 3D hand-off guard', () => {
  it('does not fire until the map has been seen zoomed out', () => {
    resetHandoffState();
    expect(shouldHandOff(1, true)).toBe(false);
    expect(shouldHandOff(4, true)).toBe(false);
    expect(shouldHandOff(2, true)).toBe(false);
    expect(shouldHandOff(1, true)).toBe(true);
  });

  it('stays quiet right after a hand-off, then needs a re-arm', () => {
    resetHandoffState();
    shouldHandOff(4, true);
    expect(shouldHandOff(1, true)).toBe(true);
    expect(shouldHandOff(1, true)).toBe(false);
    expect(shouldHandOff(1, true, Date.now() + 5000)).toBe(false);
    expect(shouldHandOff(4, true, Date.now() + 6000)).toBe(false);
    expect(shouldHandOff(1, true, Date.now() + 7000)).toBe(true);
  });

  it('can be suppressed when the viewer returns to 2D', () => {
    resetHandoffState();
    shouldHandOff(4, true);
    suppressHandOff();
    expect(shouldHandOff(1, true)).toBe(false);
    expect(shouldHandOff(4, true, Date.now() + 4000)).toBe(false);
    expect(shouldHandOff(1, true, Date.now() + 4000)).toBe(true);
  });

  it('keeps one map focus request with its wide zoom', () => {
    resetHandoffState();
    requestMapFocus(120, -340, MAP_RETURN_SCALE);
    expect(takeMapFocus()).toEqual({ x: 120, z: -340, scale: MAP_RETURN_SCALE });
    expect(takeMapFocus()).toBeNull();
  });

  it('ignores the hand-off when the setting is off', () => {
    resetHandoffState();
    expect(shouldHandOff(1, false)).toBe(false);
    expect(shouldHandOff(4, false)).toBe(false);
    expect(shouldHandOff(1, false)).toBe(false);
  });
});

describe('LOD shaders', () => {
  const varyings = (source: string, keyword: 'in' | 'out') =>
    [...source.matchAll(new RegExp(`^\\s*(flat\\s+)?${keyword}\\s+\\w+\\s+\\w+;`, 'gm'))].map((match) => {
      const name = match[0].trim().replace(';', '').split(/\s+/).pop();
      return `${match[1] ? 'flat ' : ''}${name}`;
    });

  it('passes the same varyings from the vertex shader to the fragment shader', () => {
    expect(varyings(LOD_VS, 'out').sort()).toEqual(varyings(LOD_FS, 'in').sort());
    expect(varyings(LOD_VS, 'out').length).toBeGreaterThan(8);
  });

  it('declares state layers, AO, lighting, coverage, fades and edges', () => {
    expect(LOD_VS).toContain('uniform int uLayers[192];');
    expect(LOD_VS).toContain('uniform int uStateTint[64];');
    expect(LOD_VS).toContain('uniform float uFluid;');
    expect(LOD_VS).toContain('uniform int uEdges;');
    expect(LOD_FS).toContain('uniform sampler2D uCov;');
    expect(LOD_FS).toContain('uniform vec2 uFade;');
    expect(LOD_FS).toContain('textureGrad(uTex');
    expect(LOD_FS).toContain('vSkirt');
    expect(LOD_FS).toContain('/ 0.35');
    expect(LOD_VS).not.toContain('uMask');
  });
});

describe('LOD worker helpers', () => {
  it('keys the node cache by version, dimension, seed and node', () => {
    const key = lodCacheKey('262', { level: 1, nx: 2, nz: -3 });
    expect(key.startsWith(`${LOD_CACHE_VERSION}:`)).toBe(true);
    expect(key).toContain(':overworld:');
    expect(key).not.toBe(lodCacheKey('42', { level: 1, nx: 2, nz: -3 }));
    expect(key).not.toBe(lodCacheKey('262', { level: 1, nx: 2, nz: 3 }));
    expect(key).not.toBe(lodCacheKey('262', { level: 1, nx: 2, nz: -3 }, 'nether', 100, '26.4'));
    const netherKey = lodCacheKey('262', { level: 1, nx: 2, nz: -3 }, 'nether', 100, '26.4');
    expect(netherKey).toContain(':nether:100:');
  });

  it('keeps the cache key separate from the node draw key', () => {
    const ref = { level: 2, nx: 1, nz: -1 };
    expect(lodNodeKey(ref)).toBe('2:1:-1');
    expect(lodCacheKey('262', ref)).not.toBe(lodNodeKey(ref));
  });
});
