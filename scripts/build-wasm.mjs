#!/usr/bin/env node
/*
 * Builds native/wl_engine.c plus the vendored cubiomes sources into
 * engine/wl_engine.wasm.
 *
 * Requires a WASI SDK (https://github.com/WebAssembly/wasi-sdk). Point
 * WASI_SDK_PATH at it, or unpack it to .wasi-sdk/ in the repo root. The
 * resulting .wasm is committed so the desktop app builds without a C
 * toolchain; rerun this only when the native code changes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const sdkPath = process.env.WASI_SDK_PATH || path.join(root, '.wasi-sdk');
const clang = path.join(sdkPath, 'bin', 'clang');
if (!existsSync(clang)) {
  console.error(`WASI SDK not found. Set WASI_SDK_PATH or unpack it to ${sdkPath}`);
  process.exit(1);
}

function sourcesIn(dir, skipDirs = new Set(), skipFiles = new Set()) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (skipDirs.has(entry)) continue;
      out.push(...sourcesIn(full, skipDirs, skipFiles));
    } else if (entry.endsWith('.c') && !skipFiles.has(entry)) {
      out.push(full);
    }
  }
  return out;
}

const cubiomes = path.join(root, 'native', 'cubiomes');
// quadbase.c is the multi-threaded seed-finder queue; it needs pthreads, which
// the single-threaded WASM build does not have and does not use.
const sources = [
  path.join(root, 'native', 'wl_engine.c'),
  ...sourcesIn(cubiomes, new Set(['loot']), new Set(['quadbase.c'])),
];
const target = path.join(root, 'engine', 'wl_engine.wasm');
mkdirSync(path.dirname(target), { recursive: true });

const args = [
  '--target=wasm32-wasip1',
  '-std=gnu11',
  '-O3',
  '-fwrapv',
  '-fno-strict-aliasing',
  '-ffunction-sections',
  '-fdata-sections',
  '-mexec-model=reactor',
  '-Wno-unused-parameter',
  '-I', cubiomes,
  '-Wl,--gc-sections',
  '-Wl,--export-all',
  '-Wl,--no-entry',
  '-Wl,--initial-memory=67108864',
  '-Wl,--max-memory=1073741824',
  '-o', target,
  ...sources,
];

console.log(`Compiling ${sources.length} C files -> ${path.relative(root, target)}`);
execFileSync(clang, args, { stdio: 'inherit' });
const size = statSync(target).size;
console.log(`Built ${path.relative(root, target)} (${(size / 1024).toFixed(1)} KiB)`);
