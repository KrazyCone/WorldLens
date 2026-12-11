import type { Rgb } from '../../world/blocks';

/**
 * Distant-terrain LOD geometry.
 *
 * Full-detail chunks stay at one block per voxel. Past that radius, terrain is
 * rebuilt as a stepped height field: each cell is a square of 4 or 8 blocks and
 * carries the surface height and biome colour of that square. Side faces are
 * added wherever a neighbour is lower, so cliffs and valleys keep their shape,
 * and an optional skirt hides the seam between two LOD rings.
 *
 * This is deliberately a surface representation. Caves exist only in the
 * full-detail chunks; at 1 km the player sees the same mountains, valleys,
 * water and forests, not the underground.
 */
export interface LodGeometryData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  triangles: number;
}

export interface LodGeometry {
  solid: LodGeometryData | null;
  water: LodGeometryData | null;
  triangles: number;
}

export interface LodBuildInput {
  /** Surface height per cell, row-major with `cells` entries per row. */
  heights: Float32Array;
  /** Biome id per cell, same layout as heights. */
  biomes?: Int32Array;
  /** 256 x 3 biome colours. */
  biomeColors?: Uint8Array;
  cells: number;
  cellBlocks: number;
  originX: number;
  originZ: number;
  seaLevel?: number;
  /** Drop the outer edge by this many blocks to hide seams between rings. */
  skirt?: number;
  /** Optional flat colour used when no biome colour is available. */
  fallback?: Rgb;
  /** Skip cells inside the full-detail radius; the chunk meshes cover those. */
  skipCell?: (worldX: number, worldZ: number) => boolean;
}

const WATER: Rgb = [45, 92, 190];
const SIDE_SHADE = 0.82;
const BOTTOM_SHADE = 0.62;

function srgbToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function linear(rgb: Rgb, shade: number): [number, number, number] {
  return [srgbToLinear(rgb[0]) * shade, srgbToLinear(rgb[1]) * shade, srgbToLinear(rgb[2]) * shade];
}

class Builder {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  triangles = 0;

  quad(
    points: [number, number, number][],
    normal: [number, number, number],
    color: [number, number, number],
  ) {
    const [a, b, c, d] = points;
    for (const p of [a, b, c, a, c, d]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.colors.push(color[0], color[1], color[2]);
    }
    this.triangles += 2;
  }

  build(): LodGeometryData | null {
    if (!this.triangles) return null;
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
      triangles: this.triangles,
    };
  }
}

export function buildLodGeometry(input: LodBuildInput): LodGeometry {
  const { cells, cellBlocks, originX, originZ } = input;
  if (cells <= 0 || cellBlocks <= 0 || input.heights.length < cells * cells) {
    return { solid: null, water: null, triangles: 0 };
  }
  const seaLevel = input.seaLevel ?? 63;
  const skirt = Math.max(0, input.skirt ?? 0);
  const fallback = input.fallback ?? ([120, 132, 116] as Rgb);
  const heightAt = (x: number, z: number) => input.heights[z * cells + x] ?? 0;
  const colourAt = (x: number, z: number): Rgb => {
    const index = z * cells + x;
    const biome = input.biomes?.[index] ?? -1;
    if (biome >= 0 && input.biomeColors && input.biomeColors.length >= (biome + 1) * 3) {
      const p = biome * 3;
      return [input.biomeColors[p], input.biomeColors[p + 1], input.biomeColors[p + 2]];
    }
    return fallback;
  };
  const topOf = (x: number, z: number) => {
    const h = heightAt(x, z);
    return h < seaLevel ? seaLevel : h;
  };

  const solid = new Builder();
  const water = new Builder();
  const span = cellBlocks;

  for (let z = 0; z < cells; z++) {
    for (let x = 0; x < cells; x++) {
      const h = heightAt(x, z);
      const isWater = h < seaLevel;
      const top = isWater ? seaLevel : h;
      const wx = originX + x * span;
      const wz = originZ + z * span;
      if (input.skipCell?.(wx + span / 2, wz + span / 2)) continue;
      const biomeColour = colourAt(x, z);

      // Slope shading from the four neighbours.
      const left = topOf(Math.max(0, x - 1), z);
      const right = topOf(Math.min(cells - 1, x + 1), z);
      const up = topOf(x, Math.max(0, z - 1));
      const down = topOf(x, Math.min(cells - 1, z + 1));
      const dx = (left - right) / (span * 2);
      const dz = (up - down) / (span * 2);
      const length = Math.hypot(dx, 1, dz);
      const normal: [number, number, number] = [dx / length, 1 / length, dz / length];

      let colour: Rgb;
      let target = solid;
      if (isWater) {
        const depth = Math.min(1, (seaLevel - h) / 48);
        colour = [
          Math.round(WATER[0] + (10 - WATER[0]) * depth * 0.25),
          Math.round(WATER[1] + (30 - WATER[1]) * depth * 0.25),
          Math.round(WATER[2] + (80 - WATER[2]) * depth * 0.25),
        ];
        target = water;
      } else {
        const slope = Math.max(0.72, Math.min(1, normal[1] + 0.1));
        const altitude = Math.max(-0.12, Math.min(0.22, (top - 70) / 400));
        colour = [
          Math.round(biomeColour[0] * slope * (1 + altitude)),
          Math.round(biomeColour[1] * slope * (1 + altitude)),
          Math.round(biomeColour[2] * slope * (1 + altitude)),
        ];
      }
      target.quad(
        [
          [wx, top, wz],
          [wx + span, top, wz],
          [wx + span, top, wz + span],
          [wx, top, wz + span],
        ],
        normal,
        linear(colour, 1),
      );

      // Side walls toward lower neighbours. Water cells only need a wall where
      // they meet land, so the surface stays flat over the sea.
      const neighbours: [number, number, string, [number, number, number], [number, number, number][]][] = [
        [x, z - 1, 'north', [0, 0, -1], [[wx, 0, wz], [wx + span, 0, wz], [wx + span, 0, wz], [wx, 0, wz]]],
        [x + 1, z, 'east', [1, 0, 0], [[wx + span, 0, wz], [wx + span, 0, wz + span], [wx + span, 0, wz + span], [wx + span, 0, wz]]],
        [x, z + 1, 'south', [0, 0, 1], [[wx + span, 0, wz + span], [wx, 0, wz + span], [wx, 0, wz + span], [wx + span, 0, wz + span]]],
        [x - 1, z, 'west', [-1, 0, 0], [[wx, 0, wz + span], [wx, 0, wz], [wx, 0, wz], [wx, 0, wz + span]]],
      ];
      for (const [nx, nz, , nrm, corners] of neighbours) {
        if (nx < 0 || nz < 0 || nx >= cells || nz >= cells) continue;
        // Water is drawn as a flat top surface. A side wall on a water cell
        // becomes a tall blue slab at every coastline, which reads as a bug.
        if (isWater) continue;
        const neighbourTop = topOf(nx, nz);
        if (neighbourTop >= top - 0.01) continue;
        const bottom = Math.max(neighbourTop, top - 64);
        const a: [number, number, number] = [corners[0][0], bottom, corners[0][2]];
        const b: [number, number, number] = [corners[1][0], bottom, corners[1][2]];
        const c: [number, number, number] = [corners[1][0], top, corners[1][2]];
        const d: [number, number, number] = [corners[0][0], top, corners[0][2]];
        target.quad([a, b, c, d], nrm as [number, number, number], linear(colour, SIDE_SHADE));
      }

      // Skirt on the outer edge: hides the crack between 4-block and 8-block
      // rings and between a tile and the next tile along the same ring.
      if (skirt > 0 && !isWater) {
        const edges: [boolean, [number, number, number], [number, number, number][]][] = [
          [z === 0, [0, 0, -1], [[wx, 0, wz], [wx + span, 0, wz], [wx + span, 0, wz], [wx, 0, wz]]],
          [x === cells - 1, [1, 0, 0], [[wx + span, 0, wz], [wx + span, 0, wz + span], [wx + span, 0, wz + span], [wx + span, 0, wz]]],
          [z === cells - 1, [0, 0, 1], [[wx + span, 0, wz + span], [wx, 0, wz + span], [wx, 0, wz + span], [wx + span, 0, wz + span]]],
          [x === 0, [-1, 0, 0], [[wx, 0, wz + span], [wx, 0, wz], [wx, 0, wz], [wx, 0, wz + span]]],
        ];
        for (const [onEdge, nrm, corners] of edges) {
          if (!onEdge) continue;
          const a: [number, number, number] = [corners[0][0], top - skirt, corners[0][2]];
          const b: [number, number, number] = [corners[1][0], top - skirt, corners[1][2]];
          const c: [number, number, number] = [corners[1][0], top, corners[1][2]];
          const d: [number, number, number] = [corners[0][0], top, corners[0][2]];
          target.quad([a, b, c, d], nrm, linear(colour, BOTTOM_SHADE));
        }
      }
    }
  }

  const solidGeometry = solid.build();
  const waterGeometry = water.build();
  return {
    solid: solidGeometry,
    water: waterGeometry,
    triangles: (solidGeometry?.triangles ?? 0) + (waterGeometry?.triangles ?? 0),
  };
}

/**
 * Downsample a 4-block height grid to larger LOD cells. Averaging the four
 * samples keeps ridges from jumping between zoom levels; the highest sample is
 * used when the spread is large so a cliff does not disappear.
 */
export function resampleHeights(
  source: Float32Array,
  samples: number,
  cells: number,
  stride: number,
): Float32Array {
  const out = new Float32Array(cells * cells);
  if (stride <= 1) {
    for (let i = 0; i < Math.min(out.length, source.length); i++) out[i] = source[i];
    return out;
  }
  for (let z = 0; z < cells; z++) {
    for (let x = 0; x < cells; x++) {
      let sum = 0;
      let max = -Infinity;
      let min = Infinity;
      let count = 0;
      for (let dz = 0; dz < stride; dz++) {
        for (let dx = 0; dx < stride; dx++) {
          const sx = x * stride + dx;
          const sz = z * stride + dz;
          if (sx >= samples || sz >= samples) continue;
          const value = source[sz * samples + sx];
          if (!Number.isFinite(value)) continue;
          sum += value;
          max = Math.max(max, value);
          min = Math.min(min, value);
          count++;
        }
      }
      out[z * cells + x] = count ? (max - min > 24 ? max : sum / count) : 0;
    }
  }
  return out;
}
