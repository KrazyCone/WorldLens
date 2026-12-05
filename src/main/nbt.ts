export type NbtValue =
  | number
  | bigint
  | string
  | NbtValue[]
  | NbtCompound
  | Int8Array
  | Int32Array
  | BigInt64Array;

export interface NbtCompound {
  [key: string]: NbtValue;
}

export interface NbtRoot {
  name: string;
  value: NbtCompound;
}

const TEXT = new TextDecoder('utf-8');

class Reader {
  private view: DataView;
  offset = 0;

  constructor(
    private buffer: Buffer,
    private little = false,
  ) {
    this.view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  private need(bytes: number) {
    if (this.offset + bytes > this.buffer.byteLength) throw new Error('NBT data is truncated.');
  }

  u8() {
    this.need(1);
    return this.buffer[this.offset++];
  }

  i8() {
    this.need(1);
    return this.view.getInt8(this.offset++);
  }

  i16() {
    this.need(2);
    const value = this.view.getInt16(this.offset, this.little);
    this.offset += 2;
    return value;
  }

  u16() {
    this.need(2);
    const value = this.view.getUint16(this.offset, this.little);
    this.offset += 2;
    return value;
  }

  i32() {
    this.need(4);
    const value = this.view.getInt32(this.offset, this.little);
    this.offset += 4;
    return value;
  }

  i64() {
    this.need(8);
    const value = this.view.getBigInt64(this.offset, this.little);
    this.offset += 8;
    return value;
  }

  f32() {
    this.need(4);
    const value = this.view.getFloat32(this.offset, this.little);
    this.offset += 4;
    return value;
  }

  f64() {
    this.need(8);
    const value = this.view.getFloat64(this.offset, this.little);
    this.offset += 8;
    return value;
  }

  str() {
    const length = this.u16();
    this.need(length);
    const value = TEXT.decode(this.buffer.subarray(this.offset, this.offset + length));
    this.offset += length;
    return value;
  }

  payload(type: number): NbtValue {
    switch (type) {
      case 1:
        return this.i8();
      case 2:
        return this.i16();
      case 3:
        return this.i32();
      case 4:
        return this.i64();
      case 5:
        return this.f32();
      case 6:
        return this.f64();
      case 7: {
        const length = this.i32();
        this.need(length);
        const out = new Int8Array(this.buffer.buffer, this.buffer.byteOffset + this.offset, length).slice();
        this.offset += length;
        return out;
      }
      case 8:
        return this.str();
      case 9: {
        const itemType = this.u8();
        const length = this.i32();
        if (length < 0 || length > 64_000_000) throw new Error('NBT list is too large.');
        const out: NbtValue[] = [];
        for (let i = 0; i < length; i++) out.push(this.payload(itemType));
        return out;
      }
      case 10: {
        const out: NbtCompound = {};
        for (;;) {
          const childType = this.u8();
          if (childType === 0) break;
          const name = this.str();
          out[name] = this.payload(childType);
        }
        return out;
      }
      case 11: {
        const length = this.i32();
        this.need(length * 4);
        const out = new Int32Array(length);
        for (let i = 0; i < length; i++) out[i] = this.i32();
        return out;
      }
      case 12: {
        const length = this.i32();
        this.need(length * 8);
        const out = new BigInt64Array(length);
        for (let i = 0; i < length; i++) out[i] = this.i64();
        return out;
      }
      default:
        throw new Error(`Unsupported NBT tag type ${type}.`);
    }
  }
}

export function parseNbt(buffer: Buffer, littleEndian = false): NbtRoot {
  const reader = new Reader(buffer, littleEndian);
  const type = reader.u8();
  if (type !== 10) throw new Error('NBT root is not a compound.');
  const name = reader.str();
  return { name, value: reader.payload(10) as NbtCompound };
}

export function asCompound(value: NbtValue | undefined): NbtCompound | null {
  return value && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value)
    ? (value as NbtCompound)
    : null;
}

export function asNumber(value: NbtValue | undefined, fallback = 0): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  return fallback;
}

export function asString(value: NbtValue | undefined, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asLong(value: NbtValue | undefined): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(value);
  return 0n;
}

/** Detects Bedrock's little-endian level.dat (it starts with a version and length). */
export function looksLikeBedrock(buffer: Buffer): boolean {
  if (buffer.length < 16) return false;
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) return false;
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const version = view.getUint32(0, true);
  const length = view.getUint32(4, true);
  return (version === 8 || version === 9 || version === 10 || version === 11) && length > 0 && length < buffer.length;
}
