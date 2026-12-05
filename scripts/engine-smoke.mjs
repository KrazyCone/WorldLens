import { readFile } from 'node:fs/promises';

const module = await WebAssembly.compile(await readFile(new URL('../engine/wl_engine.wasm', import.meta.url)));

const imports = {};
for (const imp of WebAssembly.Module.imports(module)) {
  imports[imp.module] ??= {};
  if (imp.kind !== 'function') {
    console.error('unexpected import', imp);
    continue;
  }
  imports[imp.module][imp.name] = (name =>
    name === 'proc_exit'
      ? (code) => { throw new Error(`wasi proc_exit(${code})`); }
      : name === 'environ_sizes_get' || name === 'args_sizes_get'
        ? (_a, b) => { const view = new Int32Array(instance.exports.memory.buffer); view[b / 4] = 0; return 0; }
        : () => 0)(imp.name);
}

const result = await WebAssembly.instantiate(module, imports);
const instance = result.instance ?? result;
const ex = instance.exports;
const memory = () => new Uint8Array(ex.memory.buffer);
if (ex._initialize) ex._initialize();

const alloc = (bytes) => {
  const p = ex.malloc(bytes);
  if (!p) throw new Error('malloc failed');
  return p;
};
const writeStr = (s) => {
  const bytes = Buffer.from(s + '\0', 'utf8');
  const p = alloc(bytes.length);
  memory().set(bytes, p);
  return p;
};
const readStr = (p) => {
  if (!p) return null;
  const mem = memory();
  let end = p;
  while (mem[end] !== 0) end++;
  return Buffer.from(mem.subarray(p, end)).toString('utf8');
};
const i32 = (n) => alloc(n * 4);
const f32 = (n) => alloc(n * 4);
const i32v = (p, n) => Array.from(new Int32Array(ex.memory.buffer, p, n));
const f32v = (p, n) => Array.from(new Float32Array(ex.memory.buffer, p, n));

console.log('--- versions ---');
const count = ex.wl_version_count();
const versions = [];
for (let i = 1; i <= count; i++) versions.push(ex.wl_version_id_at(i));
console.log(versions.length, versions.slice(-8).map(v => `${v}:${readStr(ex.wl_version_name(v))}`).join(' '));

const v118 = ex.wl_version_from_name(writeStr('1.18'));
const v121 = ex.wl_version_from_name(writeStr('1.21.9'));
console.log('1.18 ->', v118, ' 1.21.9 ->', v121);

const gen = ex.wl_gen_new(v118);
console.log('gen', gen, 'seeded', ex.wl_gen_set_seed(gen, 262n));

const biomeP = i32(1);
console.log('biome @0,63,0 (1.18 seed 262):', ex.wl_gen_biome_at(gen, 0, 0, 63, 0), readStr(ex.wl_biome_name(v118, ex.wl_gen_biome_at(gen, 0, 0, 63, 0))));

console.log('--- heights 8x8 at origin ---');
const hp = f32(64);
const okH = ex.wl_gen_heights(gen, -4, -4, 8, 8, hp);
const heights = f32v(hp, 64);
console.log('ok', okH, 'min', Math.min(...heights).toFixed(1), 'max', Math.max(...heights).toFixed(1), heights.slice(0, 6).map(v => v.toFixed(1)).join(','));

console.log('--- structures (1.18, seed 262) ---');
const cfg = i32(8);
for (const type of [5, 9, 13, 25, 18, 20, 27]) {
  const ok = ex.wl_structure_config(type, v118, cfg);
  const pos = i32(2);
  const got = ex.wl_structure_pos(type, v118, 262n, 0, 0, pos);
  console.log('type', type, 'cfg', ok ? i32v(cfg, 5) : null, 'pos', got ? i32v(pos, 2) : null, 'viable', got ? ex.wl_structure_viable(gen, type, ...i32v(pos, 2)) : '-');
}

console.log('--- spawn / strongholds / slime ---');
const sp = i32(2);
console.log('spawn', ex.wl_spawn(gen, sp) ? i32v(sp, 2) : null);
const shp = i32(2 * 5);
const shCount = ex.wl_strongholds(v118, 262n, shp, 5);
console.log('strongholds', shCount, shCount ? i32v(shp, shCount * 2) : []);
console.log('slime 0,0', ex.wl_slime_chunk(262n, 0, 0), 'chunk 5,5', ex.wl_slime_chunk(262n, 5, 5));

console.log('--- terrain chunk 0,0 ---');
const solid = alloc(256 * 384);
const hs = i32(256);
const info = i32(4);
const okT = ex.wl_gen_terrain_chunk(gen, 0, 0, 0, solid, hs, info);
const infoV = i32v(info, 3);
const hV = i32v(hs, 256);
let solidCount = 0;
const sb = memory().subarray(solid, solid + 256 * infoV[0]);
for (const b of sb) solidCount += b;
console.log('ok', okT, 'info', infoV, 'solidBlocks', solidCount, 'surface', Math.min(...hV), Math.max(...hV));

console.log('--- ores (chunk 0,0) ---');
const oreCount = ex.wl_ore_count();
const oreNames = [];
for (let i = 0; i < oreCount; i++) oreNames.push(readStr(ex.wl_ore_name(i)));
const oreOut = i32(3 * 4096);
for (const name of ['DiamondOre', 'IronOre', 'CoalOre', 'AncientDebris'.replace('AncientDebris', 'SmallDebrisOre')]) {
  const idx = oreNames.indexOf(name);
  const n = idx < 0 ? -99 : ex.wl_ores_in_chunk(gen, idx, 0, 0, oreOut, 4096);
  console.log(name, idx, 'count', n, n > 0 ? i32v(oreOut, Math.min(n, 4) * 3) : []);
}
console.log('total ore types', oreCount);

console.log('--- biome colors ---');
const colors = alloc(256 * 3);
ex.wl_biome_colors(colors);
console.log('colors bytes', Array.from(memory().subarray(colors, colors + 9)));

ex.wl_gen_free(gen);
