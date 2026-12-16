# Development

## Stack

- Electron 38 for the desktop shell, with `contextIsolation`, `sandbox` and a preload bridge. The renderer is loaded from a privileged `app://` protocol in production so `fetch` works for the WASM engine.
- React 19 and Vite 7 for the interface. No CSS framework; a small token-based stylesheet in `src/renderer/styles/app.css`.
- Raw WebGL2 for the 3D viewer; three.js for the X-ray ore cloud and print preview.
- cubiomes, compiled to WebAssembly, for Minecraft world generation.
- A TypeScript Anvil reader in the main process for imported saves.
- `ws` for the localhost companion bridge, `yauzl` for archive import, `electron-updater` for releases.

## Processes

```
main process                     preload                  renderer
  world import (NBT/Anvil)  <-->  typed API  <-->  React pages
  dialogs, store, updater                            engine Web Worker (WASM)
  live WebSocket bridge                              map paint worker
```

The renderer never touches the filesystem. All world data comes through `window.worldlens`, which is exposed from `src/preload/index.ts` and implemented by IPC handlers in `src/main/index.ts`. The engine worker is loaded from `src/renderer/engine/worker.ts` and is the only place the WASM module is instantiated.

## World generation

`native/wl_engine.c` wraps cubiomes with a flat ABI: version lookup, generator handles, biome grids, surface heights, block terrain, structures, strongholds, mineshafts, slime chunks and ores.

To rebuild the WASM:

1. Download a WASI SDK (24.0 is what this build used) and unpack it to `.wasi-sdk/`, or set `WASI_SDK_PATH`.
2. Run `npm run build:wasm`.
3. Commit the updated `engine/wl_engine.wasm`.

`native/cubiomes` is a pinned copy of the active fork at https://github.com/xpple/cubiomes, which adds ore generation, terrain density, structure loot and newer versions on top of Cubitect's original. It is MIT licensed. Keep its `LICENSE` file when updating.

The terrain function returns a solid/air mask per block, not block IDs. Surface materials are derived from the biome in the renderer. That is deliberate: cubiomes reconstructs density, not the full block registry, so claiming exact block identity would be wrong.

## Imported saves

`src/main/nbt.ts` is a bounds-checked big-endian NBT reader. `src/main/anvil.ts` decodes region headers, zlib/gzip chunks, paletted block states (both spanning and non-spanning long layouts), biomes, heightmaps and structure starts. `src/main/world.ts` indexes dimensions, caches a few region files, scans structures and owns the temporary folder for ZIP imports.

Chunk summaries (surface, biome, surface block) are cheap and used by the map. Full volumes are only built on demand for the 3D viewer, X-ray and printing.

## Data and security

Everything is stored under Electron's user data directory in `data/worldlens.json`. Writes go to a temporary file and are renamed, and a corrupt file is moved aside rather than crashing the app. No world data leaves the machine. The live bridge binds to `127.0.0.1`, requires a per-session token, and writes the pairing file into each detected game directory's `config` folder.

ZIP imports reject absolute paths and `..` entries, cap entries at 50,000 and extracted data at 2 GB, and never execute anything from the archive.

## Adding a block colour

`src/renderer/world/blocks.ts` maps registry names to average texture colours. Unknown names fall back to a deterministic hue, so a missing entry is cosmetic rather than fatal. Add an entry when a commonly used block looks wrong.

## Releases

`.github/workflows/release.yml` builds Windows, macOS arm64, macOS x64 and Linux artifacts on a `v*` tag and publishes them as a GitHub Release; electron-updater reads that release. `.github/workflows/ci.yml` runs type checks, tests and the renderer build on every push.

The companion mod has its own manual workflow in `.github/workflows/mod.yml`. It is intentionally separate from the app release: a mod JAR should only be published after someone has loaded it in the matching Minecraft version.
