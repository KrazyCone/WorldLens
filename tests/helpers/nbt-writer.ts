import { gzipSync, deflateSync } from 'node:zlib';

export type Tag =
  | { type: 'byte'; value: number }
  | { type: 'short'; value: number }
  | { type: 'int'; value: number }
  | { type: 'long'; value: bigint }
  | { type: 'float'; value: number }
  | { type: 'double'; value: number }
  | { type: 'string'; value: string }
  | { type: 'list'; item: string; values: Tag[] }
  | { type: 'compound'; value: Record<string, Tag> }
  | { type: 'intArray'; value: number[] }
  | { type: 'longArray'; value: bigint[] }
  | { type: 'byteArray'; value: number[] };

const IDS: Record<Tag['type'], number> = {
  byte: 1,
  short: 2,
  int: 3,
  long: 4,
  float: 5,
  double: 6,
  string: 8,
  list: 9,
  compound: 10,
  intArray: 11,
  longArray: 12,
  byteArray: 7,
};

class Writer {
  private chunks: Buffer[] = [];
  private scratch = Buffer.alloc(8);

  bytes(buffer: Buffer) {
    this.chunks.push(buffer);
  }

  u8(value: number) {
    this.scratch.writeUInt8(value & 0xff, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 1)));
  }

  i16(value: number) {
    this.scratch.writeInt16BE(value, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 2)));
  }

  u16(value: number) {
    this.scratch.writeUInt16BE(value, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 2)));
  }

  i32(value: number) {
    this.scratch.writeInt32BE(value, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 4)));
  }

  i64(value: bigint) {
    this.scratch.writeBigInt64BE(value, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 8)));
  }

  f32(value: number) {
    this.scratch.writeFloatBE(value, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 4)));
  }

  f64(value: number) {
    this.scratch.writeDoubleBE(value, 0);
    this.bytes(Buffer.from(this.scratch.subarray(0, 8)));
  }

  string(value: string) {
    const buffer = Buffer.from(value, 'utf8');
    this.u16(buffer.length);
    this.bytes(buffer);
  }

  payload(tag: Tag) {
    switch (tag.type) {
      case 'byte':
        this.u8(tag.value);
        break;
      case 'short':
        this.i16(tag.value);
        break;
      case 'int':
        this.i32(tag.value);
        break;
      case 'long':
        this.i64(tag.value);
        break;
      case 'float':
        this.f32(tag.value);
        break;
      case 'double':
        this.f64(tag.value);
        break;
      case 'string':
        this.string(tag.value);
        break;
      case 'byteArray':
        this.i32(tag.value.length);
        for (const entry of tag.value) this.u8(entry);
        break;
      case 'intArray':
        this.i32(tag.value.length);
        for (const entry of tag.value) this.i32(entry);
        break;
      case 'longArray':
        this.i32(tag.value.length);
        for (const entry of tag.value) this.i64(entry);
        break;
      case 'list': {
        this.u8(IDS[tag.item as Tag['type']]);
        this.i32(tag.values.length);
        for (const entry of tag.values) this.payload(entry);
        break;
      }
      case 'compound':
        for (const [name, child] of Object.entries(tag.value)) {
          this.u8(IDS[child.type]);
          this.string(name);
          this.payload(child);
        }
        this.u8(0);
        break;
    }
  }

  finish(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

export function writeNbt(rootName: string, root: Tag): Buffer {
  const writer = new Writer();
  writer.u8(IDS.compound);
  writer.string(rootName);
  writer.payload(root);
  return writer.finish();
}

export function writeGzipNbt(rootName: string, root: Tag): Buffer {
  return gzipSync(writeNbt(rootName, root));
}

export function encodePalette(indices: number[], bits: number): bigint[] {
  const perLong = Math.floor(64 / bits);
  const longs: bigint[] = [];
  for (let i = 0; i < indices.length; i += perLong) {
    let value = 0n;
    let shift = 0n;
    for (let j = 0; j < perLong && i + j < indices.length; j++) {
      value |= BigInt(indices[i + j] & ((1 << bits) - 1)) << shift;
      shift += BigInt(bits);
    }
    longs.push(value);
  }
  return longs;
}

export interface SyntheticWorldOptions {
  seed?: bigint;
  levelName?: string;
  version?: string;
  chunks?: { cx: number; cz: number; topBlock?: string }[];
}

export function levelDat(options: SyntheticWorldOptions): Buffer {
  return writeGzipNbt('', {
    type: 'compound',
    value: {
      Data: {
        type: 'compound',
        value: {
          LevelName: { type: 'string', value: options.levelName ?? 'Test World' },
          DataVersion: { type: 'int', value: 3465 },
          Version: { type: 'compound', value: { Name: { type: 'string', value: options.version ?? '1.20.1' } } },
          Seed: { type: 'long', value: options.seed ?? 262n },
          SpawnX: { type: 'int', value: 12 },
          SpawnY: { type: 'int', value: 70 },
          SpawnZ: { type: 'int', value: -34 },
          LastPlayed: { type: 'long', value: 1700000000000n },
        },
      },
    },
  });
}

function chunkNbt(cx: number, cz: number, topBlock: string): Buffer {
  const palette = [
    { type: 'compound' as const, value: { Name: { type: 'string' as const, value: 'minecraft:air' } } },
    { type: 'compound' as const, value: { Name: { type: 'string' as const, value: 'minecraft:stone' } } },
    { type: 'compound' as const, value: { Name: { type: 'string' as const, value: topBlock } } },
  ];
  const indices = new Array<number>(4096).fill(1);
  for (let y = 12; y < 16; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) indices[(y << 8) | (z << 4) | x] = y === 15 ? 2 : 1;
    }
  }
  const data = encodePalette(indices, 4);
  return writeNbt('', {
    type: 'compound',
    value: {
      DataVersion: { type: 'int', value: 3465 },
      xPos: { type: 'int', value: cx },
      zPos: { type: 'int', value: cz },
      Status: { type: 'string', value: 'full' },
      sections: {
        type: 'list',
        item: 'compound',
        values: [
          {
            type: 'compound',
            value: {
              Y: { type: 'byte', value: 0 },
              block_states: {
                type: 'compound',
                value: {
                  palette: { type: 'list', item: 'compound', values: palette },
                  data: { type: 'longArray', value: data },
                },
              },
              biomes: {
                type: 'compound',
                value: {
                  palette: { type: 'list', item: 'int', values: [{ type: 'int', value: 1 }] },
                },
              },
            },
          },
        ],
      },
      structures: {
        type: 'compound',
        value: {
          starts: {
            type: 'compound',
            value: {
              'minecraft:village_plains': {
                type: 'compound',
                value: { x: { type: 'int', value: cx * 16 + 8 }, z: { type: 'int', value: cz * 16 + 8 } },
              },
            },
          },
        },
      },
    },
  });
}

export function regionFile(chunks: { cx: number; cz: number; topBlock?: string }[]): Buffer {
  const header = Buffer.alloc(8192);
  const sectors: Buffer[] = [];
  let sector = 2;
  for (const chunk of chunks) {
    const compressed = deflateSync(chunkNbt(chunk.cx, chunk.cz, chunk.topBlock ?? 'minecraft:grass_block'));
    const record = Buffer.alloc(5 + compressed.length);
    record.writeUInt32BE(compressed.length + 1, 0);
    record.writeUInt8(2, 4);
    compressed.copy(record, 5);
    const padded = Buffer.alloc(Math.ceil(record.length / 4096) * 4096);
    record.copy(padded);
    const index = (((chunk.cx & 31) << 5) | (chunk.cz & 31)) * 4;
    header.writeUIntBE(sector, index, 3);
    header.writeUInt8(padded.length / 4096, index + 3);
    sectors.push(padded);
    sector += padded.length / 4096;
  }
  return Buffer.concat([header, ...sectors]);
}
