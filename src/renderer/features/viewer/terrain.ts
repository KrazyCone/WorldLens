import type { ChunkTerrain } from '../../engine/client';
import type { Dimension } from '../../../shared/types';
import type { Rgb } from '../../world/blocks';
import { SEA_LEVEL, grassTint, shade, surfaceColor, surfaceKindForBiome, type SurfaceKind } from '../../world/materials';

export const WATER_SURFACE_Y = SEA_LEVEL;

export interface GeometryData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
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

interface Span {
  start: number;
  end: number;
}

const DIRT: Rgb = [134, 96, 67];
const STONE: Rgb = [125, 125, 125];
const DEEPSLATE: Rgb = [80, 80, 85];
const BEDROCK: Rgb = [52, 52, 54];
const WATER: Rgb = [52, 96, 190];

const DIMENSION_DEFAULT: Record<Dimension, SurfaceKind> = {
  overworld: 'grass',
  nether: 'nether',
  end: 'end',
};

function isWaterBiome(name: string): boolean {
  const biome = name.toLowerCase();
  if (biome.includes('beach') || biome.includes('shore')) return false;
  return biome.includes('ocean') || biome.includes('river') || biome.includes('deep');
}

function columnSpans(chunk: ChunkTerrain, localX: number, localZ: number): Span[] {
  const height = chunk.height;
  const base = (localX * 16 + localZ) * height;
  const spans: Span[] = [];
  let y = height - 1;
  while (y >= 0) {
    while (y >= 0 && chunk.solid[base + y] === 0) y--;
    if (y < 0) break;
    const end = y;
    while (y >= 0 && chunk.solid[base + y] !== 0) y--;
    spans.push({ start: chunk.minY + y + 1, end: chunk.minY + end });
  }
  return spans;
}

function isSolidWorld(chunk: ChunkTerrain | undefined, localX: number, localZ: number, worldY: number): boolean {
  if (!chunk) return false;
  const index = worldY - chunk.minY;
  if (index < 0 || index >= chunk.height) return false;
  return chunk.solid[(localX * 16 + localZ) * chunk.height + index] !== 0;
}

function sideMaterial(kind: SurfaceKind, y: number, surfaceY: number): Rgb {
  if (y >= surfaceY - 4) {
    switch (kind) {
      case 'sand':
        return [205, 192, 148];
      case 'red_sand':
        return [175, 94, 32];
      case 'snow':
        return [222, 232, 236];
      case 'stone':
        return [118, 118, 120];
      case 'nether':
        return [92, 38, 38];
      case 'end':
        return [212, 214, 152];
      case 'mycelium':
        return [104, 92, 97];
      case 'moss':
        return [78, 102, 50];
      default:
        return DIRT;
    }
  }
  if (kind === 'nether') return [86, 34, 34];
  if (kind === 'end') return [200, 202, 146];
  return y < -16 ? DEEPSLATE : STONE;
}

function srgbToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

class GeometryBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private count = 0;

  quad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    normal: [number, number, number],
    color: Rgb,
    shadeFactor: number,
  ) {
    // Vertex colours go to the shader in linear space; the palette is sRGB.
    const r = srgbToLinear(color[0]) * shadeFactor;
    const g = srgbToLinear(color[1]) * shadeFactor;
    const bl = srgbToLinear(color[2]) * shadeFactor;
    const push = (point: [number, number, number]) => {
      this.positions.push(point[0], point[1], point[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.colors.push(r, g, bl);
    };
    push(a);
    push(c);
    push(b);
    push(a);
    push(d);
    push(c);
    this.count += 2;
  }

  build(): GeometryData | null {
    if (this.count === 0) return null;
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
      triangles: this.count,
    };
  }
}

/**
 * Builds a chunk mesh from the block-level solid mask. Every solid span gets a
 * top face (so cave floors are visible from inside), and vertical faces are
 * emitted wherever a neighbour column has air at that height.
 */
export function buildChunkGeometry(
  chunk: ChunkTerrain,
  neighbors: NeighborChunks,
  biomeNames: string[],
  dimension: Dimension,
  options: { caves: boolean } = { caves: true },
): ChunkGeometry {
  const solids = new GeometryBuilder();
  const water = new GeometryBuilder();
  const maxSpans = options.caves ? 4 : 1;
  let surfaceSum = 0;
  let surfaceSamples = 0;

  const neighborFor = (x: number, z: number): ChunkTerrain | undefined => {
    if (x < 0) return neighbors.negX;
    if (x > 15) return neighbors.posX;
    if (z < 0) return neighbors.negZ;
    if (z > 15) return neighbors.posZ;
    return chunk;
  };

  const solidAt = (x: number, z: number, worldY: number) => {
    const target = neighborFor(x, z);
    // An unloaded neighbour is treated as solid so the edge of the loaded area
    // does not grow a wall of quads. The chunk is rebuilt when it arrives.
    if (!target) return true;
    const lx = ((x % 16) + 16) % 16;
    const lz = ((z % 16) + 16) % 16;
    return isSolidWorld(target, lx, lz, worldY);
  };

  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      const column = x * 16 + z;
      const surfaceY = chunk.surface[column];
      const biomeId = chunk.biomes[column];
      const biomeName = biomeNames[biomeId] ?? '';
      const kind = biomeName ? surfaceKindForBiome(biomeName, surfaceY) : DIMENSION_DEFAULT[dimension];
      let topColor = surfaceColor(kind);
      if (kind === 'grass') topColor = grassTint(biomeName || 'plains');
      if (dimension === 'nether') topColor = surfaceColor('nether');
      if (dimension === 'end') topColor = surfaceColor('end');
      surfaceSum += surfaceY;
      surfaceSamples++;

      const spans = columnSpans(chunk, x, z);
      if (spans.length === 0) continue;

      const waterColumn = isWaterBiome(biomeName) && surfaceY < WATER_SURFACE_Y;

      for (let index = 0; index < Math.min(spans.length, maxSpans); index++) {
        const span = spans[index];
        const topY = span.end + 1;
        const isSurfaceSpan = index === 0;
        const topMaterial: Rgb =
          isSurfaceSpan && !waterColumn
            ? topColor
            : isSurfaceSpan && waterColumn
              ? shade(surfaceColor(kind), 0.9)
              : span.end < -16
                ? DEEPSLATE
                : dimension === 'nether'
                  ? [92, 38, 38]
                  : dimension === 'end'
                    ? [208, 210, 150]
                    : STONE;

        solids.quad(
          [x, topY, z],
          [x + 1, topY, z],
          [x + 1, topY, z + 1],
          [x, topY, z + 1],
          [0, 1, 0],
          topMaterial,
          1,
        );

        if (isSurfaceSpan && span.start <= chunk.minY + 2) {
          solids.quad(
            [x, span.start, z],
            [x, span.start, z + 1],
            [x + 1, span.start, z + 1],
            [x + 1, span.start, z],
            [0, -1, 0],
            BEDROCK,
            0.65,
          );
        }

        for (let y = span.start; y <= span.end; y++) {
          const material: Rgb =
            isSurfaceSpan && index === 0 ? sideMaterial(kind, y, surfaceY) : y < -16 ? DEEPSLATE : STONE;
          if (!solidAt(x - 1, z, y)) {
            solids.quad(
              [x, y, z],
              [x, y + 1, z],
              [x, y + 1, z + 1],
              [x, y, z + 1],
              [-1, 0, 0],
              material,
              0.78,
            );
          }
          if (!solidAt(x + 1, z, y)) {
            solids.quad(
              [x + 1, y, z],
              [x + 1, y, z + 1],
              [x + 1, y + 1, z + 1],
              [x + 1, y + 1, z],
              [1, 0, 0],
              material,
              0.86,
            );
          }
          if (!solidAt(x, z - 1, y)) {
            solids.quad(
              [x + 1, y, z],
              [x + 1, y + 1, z],
              [x, y + 1, z],
              [x, y, z],
              [0, 0, -1],
              material,
              0.72,
            );
          }
          if (!solidAt(x, z + 1, y)) {
            solids.quad(
              [x, y, z + 1],
              [x, y + 1, z + 1],
              [x + 1, y + 1, z + 1],
              [x + 1, y, z + 1],
              [0, 0, 1],
              material,
              0.8,
            );
          }
        }
      }

      if (waterColumn && surfaceY < WATER_SURFACE_Y) {
        water.quad(
          [x, WATER_SURFACE_Y, z],
          [x + 1, WATER_SURFACE_Y, z],
          [x + 1, WATER_SURFACE_Y, z + 1],
          [x, WATER_SURFACE_Y, z + 1],
          [0, 1, 0],
          WATER,
          1,
        );
      }
    }
  }

  const solid = solids.build();
  const waterGeometry = water.build();
  return {
    solid,
    water: waterGeometry,
    triangles: (solid?.triangles ?? 0) + (waterGeometry?.triangles ?? 0),
    surfaceAverage: surfaceSamples ? surfaceSum / surfaceSamples : 64,
  };
}
