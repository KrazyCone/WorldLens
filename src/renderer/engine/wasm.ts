export interface WlExports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  malloc: (size: number) => number;
  free: (ptr: number) => void;
  wl_version_count: () => number;
  wl_version_id_at: (index: number) => number;
  wl_version_name: (mc: number) => number;
  wl_version_from_name: (name: number) => number;
  wl_newest_version: () => number;
  wl_version_has_terrain: (mc: number) => number;
  wl_biome_name: (mc: number, id: number) => number;
  wl_biome_colors: (out: number) => void;
  wl_gen_new: (mc: number) => number;
  wl_gen_free: (handle: number) => void;
  wl_gen_set_seed: (handle: number, seed: bigint) => number;
  wl_gen_biomes: (
    handle: number,
    dim: number,
    scale: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    out: number,
  ) => number;
  wl_gen_biome_at: (handle: number, dim: number, x: number, y: number, z: number) => number;
  wl_gen_heights: (handle: number, x: number, z: number, w: number, h: number, out: number) => number;
  wl_gen_map_heights: (
    handle: number,
    dim: number,
    cut: number,
    x0: number,
    z0: number,
    step: number,
    w: number,
    h: number,
    out: number,
  ) => number;
  wl_gen_lod_grid: (
    handle: number,
    dim: number,
    level: number,
    nx: number,
    nz: number,
    out: number,
    meta: number,
  ) => number;
  wl_gen_terrain_chunk: (
    handle: number,
    dim: number,
    cx: number,
    cz: number,
    solid: number,
    heights: number,
    info: number,
  ) => number;
  wl_structure_count: () => number;
  wl_structure_config: (type: number, mc: number, out: number) => number;
  wl_structure_pos: (type: number, mc: number, seed: bigint, rx: number, rz: number, out: number) => number;
  wl_structure_viable: (handle: number, type: number, x: number, z: number) => number;
  wl_strongholds: (mc: number, seed: bigint, out: number, max: number) => number;
  wl_mineshafts: (
    mc: number,
    seed: bigint,
    cx0: number,
    cz0: number,
    cx1: number,
    cz1: number,
    out: number,
    max: number,
  ) => number;
  wl_spawn: (handle: number, out: number) => number;
  wl_slime_chunk: (seed: bigint, cx: number, cz: number) => number;
  wl_ore_count: () => number;
  wl_ore_name: (index: number) => number;
  wl_ore_dim: (index: number, mc: number) => number;
  wl_ores_in_chunk: (handle: number, ore: number, cx: number, cz: number, out: number, max: number) => number;
}

export interface EngineWasm {
  exports: WlExports;
  memory: () => Uint8Array;
  readString: (ptr: number) => string;
  writeString: (value: string) => number;
  alloc: (bytes: number) => number;
  free: (ptr: number) => void;
}

export const DIM_ENUM = { nether: -1, overworld: 0, end: 1 } as const;

function wasiImports(): Record<string, WebAssembly.ImportValue> {
  const noop = () => 0;
  const imports: Record<string, WebAssembly.ImportValue> = {
    args_sizes_get: (argc: number, size: number) => {
      const view = new DataView(memoryBuffer!);
      view.setUint32(argc, 0, true);
      view.setUint32(size, 0, true);
      return 0;
    },
    args_get: noop,
    environ_sizes_get: (count: number, size: number) => {
      const view = new DataView(memoryBuffer!);
      view.setUint32(count, 0, true);
      view.setUint32(size, 0, true);
      return 0;
    },
    environ_get: noop,
    fd_write: noop,
    fd_read: noop,
    fd_close: noop,
    fd_seek: noop,
    fd_fdstat_get: noop,
    fd_fdstat_set_flags: noop,
    fd_prestat_get: () => 8,
    fd_prestat_dir_name: noop,
    proc_exit: (code: number) => {
      throw new Error(`WASM exited with code ${code}`);
    },
    random_get: (ptr: number, len: number) => {
      const target = new Uint8Array(memoryBuffer!, ptr, len);
      if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(target);
      return 0;
    },
    clock_time_get: (_id: number, _precision: bigint, out: number) => {
      const view = new DataView(memoryBuffer!);
      view.setBigUint64(out, BigInt(Date.now()) * 1000000n, true);
      return 0;
    },
    sched_yield: noop,
  };
  return imports;
}

let memoryBuffer: ArrayBuffer | null = null;

export async function loadEngine(source: ArrayBuffer | WebAssembly.Module): Promise<EngineWasm> {
  const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  const imports: Record<string, Record<string, WebAssembly.ImportValue>> = {};
  for (const descriptor of WebAssembly.Module.imports(module)) {
    imports[descriptor.module] ??= {};
    imports[descriptor.module][descriptor.name] =
      imports[descriptor.module][descriptor.name] ??
      (wasiImports()[descriptor.name] as WebAssembly.ImportValue) ??
      (() => 0);
  }
  const result = await WebAssembly.instantiate(module, imports);
  const instance = (result as { instance?: WebAssembly.Instance }).instance ?? (result as WebAssembly.Instance);
  const exports = instance.exports as unknown as WlExports;
  memoryBuffer = exports.memory.buffer;
  exports._initialize?.();

  const memory = () => {
    if (exports.memory.buffer !== memoryBuffer) memoryBuffer = exports.memory.buffer;
    return new Uint8Array(memoryBuffer);
  };
  const readString = (ptr: number) => {
    if (!ptr) return '';
    const mem = memory();
    let end = ptr;
    while (end < mem.length && mem[end] !== 0) end++;
    return new TextDecoder().decode(mem.subarray(ptr, end));
  };
  const writeString = (value: string) => {
    const bytes = new TextEncoder().encode(value + '\0');
    const ptr = exports.malloc(bytes.length);
    memory().set(bytes, ptr);
    return ptr;
  };
  return {
    exports,
    memory,
    readString,
    writeString,
    alloc: (bytes) => exports.malloc(bytes),
    free: (ptr) => exports.free(ptr),
  };
}
