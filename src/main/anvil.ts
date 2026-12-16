import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, inflateSync } from 'node:zlib';
import { asCompound, asNumber, parseNbt, type NbtCompound, type NbtValue } from './nbt';



export interface BlockState {
  name: string;
  properties?: Record<string, string>;
}

export interface DecodedSection {
  y: number;
  palette: BlockState[];
  indices: Uint16Array | null;
  blockCount: number;
}

export interface DecodedChunk {
  dataVersion: number;
  sections: Map<number, DecodedSection>;
  biomePalettes: Map<number, { palette: number[]; indices: Uint16Array | null }>;
  legacyBiomes: Int32Array | null;
  heightmap: Int32Array | null;
  structures: { key: string; x: number; z: number }[];
  status: string;
}

export interface ChunkSummary {
  cx: number;
  cz: number;
  minY: number;
  height: number;
  surface: Int32Array;
  surfaceBlock: Uint16Array;
  biomes: Uint8Array;
  palette: string[];
}

export interface ChunkVolume {
  cx: number;
  cz: number;
  minY: number;
  height: number;
  palette: string[];
  indices: Uint16Array;
}

interface RegionEntry {
  offset: number;
  length: number;
}

export class RegionFile {
  private buffer: Buffer | null = null;
  private entries: Map<number, RegionEntry> | null = null;

  constructor(readonly file: string) {}

  private key(cx: number, cz: number) {
    return ((cx & 31) << 5) | (cz & 31);
  }

  private async load() {
    if (this.buffer) return;
    this.buffer = await readFile(this.file);
    this.entries = new Map();
    if (this.buffer.length < 8192) return;
    for (let index = 0; index < 1024; index++) {
      const base = index * 4;
      const offset = this.buffer.readUIntBE(base, 3);
      const sectors = this.buffer[base + 3];
      if (offset === 0 || sectors === 0) continue;
      this.entries.set(index, { offset: offset * 4096, length: sectors * 4096 });
    }
  }

  async chunkData(cx: number, cz: number): Promise<DecodedChunk | null> {
    await this.load();
    const entry = this.entries?.get(this.key(cx, cz));
    if (!entry || !this.buffer) return null;
    const start = entry.offset;
    if (start + 5 > this.buffer.length) return null;
    const length = this.buffer.readUInt32BE(start);
    if (length === 0 || start + 4 + length > this.buffer.length) return null;
    const compression = this.buffer[start + 4];
    const payloadStart = start + 5;
    const payloadEnd = start + 4 + length;
    let compressed = this.buffer.subarray(payloadStart, payloadEnd);
    const external = (compression & 0x80) !== 0;
    const actualCompression = compression & 0x7f;
    if (external) {
      const externalPath = this.file.replace(/\.mca$/, `_${cx & 31}_${cz & 31}.mcc`);
      try {
        compressed = await readFile(externalPath);
      } catch {
        return null;
      }
    }
    let raw: Buffer;
    try {
      if (actualCompression === 1) raw = gunzipSync(compressed);
      else if (actualCompression === 2) raw = inflateSync(compressed);
      else if (actualCompression === 3) raw = compressed;
      else return null;
    } catch {
      return null;
    }
    const root = parseNbt(raw);
    return decodeChunk(root.value);
  }
}

function unpackIndices(data: BigInt64Array | undefined, count: number, bits: number): Uint16Array | null {
  if (!data || data.length === 0 || bits === 0) return null;
  const out = new Uint16Array(count);
  const perLong = Math.floor(64 / bits);
  const mask = (1n << BigInt(bits)) - 1n;
  const spanning = data.length < Math.ceil(count / perLong);
  if (!spanning) {
    for (let i = 0; i < count; i++) {
      const longIndex = Math.floor(i / perLong);
      const shift = BigInt((i % perLong) * bits);
      out[i] = Number((BigInt.asUintN(64, data[longIndex]) >> shift) & mask);
    }
    return out;
  }
  for (let i = 0; i < count; i++) {
    const bitIndex = i * bits;
    const longIndex = Math.floor(bitIndex / 64);
    const startBit = bitIndex % 64;
    const value = BigInt.asUintN(64, data[longIndex] ?? 0n);
    let extracted = value >> BigInt(startBit);
    if (startBit + bits > 64) {
      const next = BigInt.asUintN(64, data[longIndex + 1] ?? 0n);
      extracted |= next << BigInt(64 - startBit);
    }
    out[i] = Number(extracted & mask);
  }
  return out;
}

function stateKey(state: BlockState): string {
  const props = state.properties;
  if (!props || !Object.keys(props).length) return state.name;
  const values = Object.entries(props)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join(',');
  return `${state.name}[${values}]`;
}

function readPalette(container: NbtCompound | null): BlockState[] {
  const list = container?.palette;
  if (!Array.isArray(list)) return [{ name: 'minecraft:air' }];
  return list.map((entry) => {
    const compound = asCompound(entry as NbtValue);
    const name = typeof compound?.Name === 'string' ? compound.Name : 'minecraft:air';
    const properties = asCompound(compound?.Properties);
    return {
      name,
      properties: properties
        ? Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, String(value)]))
        : undefined,
    };
  });
}

function decodeChunk(root: NbtCompound): DecodedChunk {
  const level = asCompound(root.Level) ?? root;
  const dataVersion = asNumber(root.DataVersion ?? level.DataVersion, 0);
  const sections = new Map<number, DecodedSection>();
  const biomePalettes = new Map<number, { palette: number[]; indices: Uint16Array | null }>();
  const sectionList = level.sections;
  if (Array.isArray(sectionList)) {
    for (const raw of sectionList) {
      const section = asCompound(raw as NbtValue);
      if (!section) continue;
      const y = asNumber(section.Y, 0);
      const blockStates = asCompound(section.block_states) ?? section;
      const palette = readPalette(blockStates);
      const bits = palette.length <= 1 ? 0 : Math.max(4, Math.ceil(Math.log2(palette.length)));
      const data = (blockStates.data ?? section.BlockStates) as BigInt64Array | undefined;
      const indices = unpackIndices(data instanceof BigInt64Array ? data : undefined, 4096, bits);
      const blockCount = asNumber(section.block_count, 0);
      sections.set(y, { y, palette, indices, blockCount });

      if (section.biomes) {
        const biomeContainer = asCompound(section.biomes);
        if (biomeContainer) {
          const biomePaletteRaw = biomeContainer.palette;
          const paletteIds = Array.isArray(biomePaletteRaw)
            ? biomePaletteRaw.map((entry) => asNumber(entry as NbtValue))
            : [];
          const biomeBits = paletteIds.length <= 1 ? 0 : Math.max(1, Math.ceil(Math.log2(paletteIds.length)));
          const biomeData = biomeContainer.data as BigInt64Array | undefined;
          biomePalettes.set(y, {
            palette: paletteIds,
            indices: unpackIndices(biomeData instanceof BigInt64Array ? biomeData : undefined, 64, biomeBits),
          });
        }
      }
    }
  }

  let legacyBiomes: Int32Array | null = null;
  const legacy = level.Biomes;
  if (legacy instanceof Int32Array) legacyBiomes = legacy;
  else if (legacy instanceof Int8Array) legacyBiomes = Int32Array.from(legacy);
  else if (Array.isArray(legacy)) legacyBiomes = Int32Array.from(legacy.map((entry) => asNumber(entry as NbtValue)));

  let heightmap: Int32Array | null = null;
  const heightmaps = asCompound(level.Heightmaps);
  const worldSurface = heightmaps?.WORLD_SURFACE;
  if (worldSurface instanceof BigInt64Array) {
    heightmap = new Int32Array(256);
    const bits = 9;
    for (let i = 0; i < 256; i++) {
      const bitIndex = i * bits;
      const longIndex = Math.floor(bitIndex / 64);
      const startBit = bitIndex % 64;
      const value = BigInt.asUintN(64, worldSurface[longIndex] ?? 0n);
      let extracted = value >> BigInt(startBit);
      if (startBit + bits > 64) {
        const next = BigInt.asUintN(64, worldSurface[longIndex + 1] ?? 0n);
        extracted |= next << BigInt(64 - startBit);
      }
      heightmap[i] = Number(extracted & 0x1ffn);
    }
  }

  const structures: { key: string; x: number; z: number }[] = [];
  const structureContainer = asCompound(level.structures);
  const starts = asCompound(structureContainer?.starts);
  if (starts) {
    for (const [key, raw] of Object.entries(starts)) {
      const start = asCompound(raw);
      if (!start) continue;
      structures.push({ key, x: asNumber(start.x, 0), z: asNumber(start.z, 0) });
    }
  }

  return {
    dataVersion,
    sections,
    biomePalettes,
    legacyBiomes,
    heightmap,
    structures,
    status: typeof level.Status === 'string' ? level.Status : '',
  };
}

function blockAt(chunk: DecodedChunk, x: number, y: number, z: number): string {
  const section = chunk.sections.get(y >> 4);
  if (!section) return 'minecraft:air';
  const index = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15);
  const paletteIndex = section.indices ? section.indices[index] : 0;
  return section.palette[paletteIndex]?.name ?? 'minecraft:air';
}

export const DIMENSION_RANGE: Record<string, { minY: number; height: number }> = {
  overworld: { minY: -64, height: 384 },
  nether: { minY: 0, height: 256 },
  end: { minY: 0, height: 256 },
};

export function summariseChunk(
  chunk: DecodedChunk,
  cx: number,
  cz: number,
  dimension: string,
): ChunkSummary {
  const range = DIMENSION_RANGE[dimension] ?? DIMENSION_RANGE.overworld;
  const palette: string[] = [];
  const paletteIndex = new Map<string, number>();
  const paletteId = (name: string) => {
    let index = paletteIndex.get(name);
    if (index == null) {
      index = palette.length;
      palette.push(name);
      paletteIndex.set(name, index);
    }
    return index;
  };
  const surface = new Int32Array(256);
  const surfaceBlock = new Uint16Array(256);
  const biomes = new Uint8Array(256);

  const known = chunk.heightmap;
  const maxSection = Math.ceil((range.minY + range.height) / 16);

  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      const column = (x << 4) | z;
      let topY = -1;
      if (known) {
        // Heightmap values are relative to the minimum build height in 1.18+.
        const raw = known[column];
        topY = chunk.dataVersion >= 2825 ? raw + range.minY - 1 : raw - 1;
        if (topY >= range.minY + range.height) topY = range.minY + range.height - 1;
      }
      if (topY >= 0) {
        const block = blockAt(chunk, x, topY, z);
        if (block === 'minecraft:air' || block === 'minecraft:cave_air') {
          topY = -1;
        }
      }
      if (topY < 0) {
        const sectionYs = [...chunk.sections.keys()].sort((a, b) => b - a);
        for (const sectionY of sectionYs) {
          if (topY >= 0) break;
          if (sectionY * 16 > maxSection * 16) continue;
          const section = chunk.sections.get(sectionY)!;
          if (section.indices === null && section.palette.length === 1 && section.palette[0].name === 'minecraft:air') continue;
          for (let y = 15; y >= 0; y--) {
            const block = blockAt(chunk, x, sectionY * 16 + y, z);
            if (block !== 'minecraft:air' && block !== 'minecraft:cave_air') {
              topY = sectionY * 16 + y;
              break;
            }
          }
        }
      }
      if (topY < range.minY) topY = range.minY;
      const block = blockAt(chunk, x, topY, z);
      surface[column] = topY + 1;
      surfaceBlock[column] = paletteId(block);

      let biomeId = 0;
      const section = chunk.biomePalettes.get(topY >> 4);
      if (section && section.palette.length) {
        if (section.palette.length === 1 || !section.indices) {
          biomeId = section.palette[0] ?? 0;
        } else {
          const localY = (topY & 15) >> 2;
          const index = (localY << 4) | (((z & 15) >> 2) << 2) | ((x & 15) >> 2);
          biomeId = section.palette[section.indices[index]] ?? 0;
        }
      } else if (chunk.legacyBiomes && chunk.legacyBiomes.length >= 256) {
        biomeId = chunk.legacyBiomes[(z << 4) | x] ?? 0;
      }
      biomes[column] = biomeId > 255 ? 0 : biomeId;
    }
  }

  return { cx, cz, minY: range.minY, height: range.height, surface, surfaceBlock, biomes, palette };
}

export function volumeOfChunk(
  chunk: DecodedChunk,
  cx: number,
  cz: number,
  dimension: string,
): ChunkVolume {
  const range = DIMENSION_RANGE[dimension] ?? DIMENSION_RANGE.overworld;
  const palette: string[] = ['minecraft:air'];
  const paletteIndex = new Map<string, number>([['minecraft:air', 0]]);
  const indices = new Uint16Array(256 * range.height);
  const paletteId = (name: string) => {
    let index = paletteIndex.get(name);
    if (index == null) {
      index = palette.length;
      if (index > 65000) return 0;
      palette.push(name);
      paletteIndex.set(name, index);
    }
    return index;
  };
  for (const [sectionY, section] of chunk.sections) {
    if (section.palette.length === 1 && section.palette[0].name === 'minecraft:air') continue;
    const localPalette = section.palette.map((state) => paletteId(stateKey(state)));
    for (let y = 0; y < 16; y++) {
      const columnY = sectionY * 16 + y - range.minY;
      if (columnY < 0 || columnY >= range.height) continue;
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const source = ((y << 8) | (z << 4) | x);
          const value = section.indices ? section.indices[source] : 0;
          indices[(x * 16 + z) * range.height + columnY] = localPalette[value] ?? 0;
        }
      }
    }
  }
  return { cx, cz, minY: range.minY, height: range.height, palette, indices };
}

export function regionFileName(rx: number, rz: number) {
  return path.join(`r.${rx}.${rz}.mca`);
}

export function isUsableChunk(chunk: DecodedChunk) {
  return chunk.sections.size > 0;
}
