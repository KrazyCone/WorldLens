# WorldLens

WorldLens is a desktop app for looking inside Minecraft Java worlds. Type a seed or open a save, then explore the terrain in 2D and 3D, find structures and ores, keep waypoints, and turn a build into a printable model.

It is built around real world generation rather than a lookalike. Biomes, structure positions, ore candidates and the 3D terrain come from [cubiomes](https://github.com/Cubitect/cubiomes), an MIT-licensed reconstruction of Minecraft's Java world-generation code. Imported worlds are read directly from their region files.

## What works today

- **Seed worlds** for Java Edition 1.7 through 1.21.11 and the newer 26.x releases. Biomes, spawn, slime chunks, structures, strongholds, mineshafts and ore candidates are generated from the seed and the selected version.
- **World import** from a folder, a ZIP backup, or a modpack archive. WorldLens reads `level.dat` and Anvil region files, including the 1.18+ section format, and shows the real surface, blocks and biomes from the save.
- **2D map** with structure, slime, grid and waypoint layers, structure markers, coordinates and a click inspector. Overworld, Nether and End are supported. Seed tiles are 64 × 64 pixels at 4, 16, 64… blocks per pixel; the view asks for two coarser levels first, so a zoomed-out view appears at once and sharpens as finer tiles arrive. Every pixel is a flat biome colour from the map palette, with three darker depth steps below sea level, drawn crisp with no smoothing or hillshade. The Nether uses cut-height sampling (default cut Y 100) and the End draws island density with a dark void colour for empty columns. Zoom in to block detail and the map opens the 3D viewer at the same spot; Settings → Map turns this off.
- **3D viewer with one WebGL2 renderer.** The viewer uses one WebGL2 renderer and nothing else: there is no Three.js scene. It draws full-detail voxel chunks around the camera from the game's solid/air volume at block resolution: mountains, water volumes, caves, overhangs, trees, amethyst geodes and mineshafts, with biome-tinted block textures, pointer-lock mouse look, and free-fly and orbit cameras with chunk streaming. It works for seed worlds and imported saves in the Overworld, Nether and End. Seed Overworlds also carry biome flowers, ferns, short grass and two-block tall grass, drawn as crossed planes with the real game textures.
- **Distant terrain (LOD)** past the loaded chunks for seed worlds in the Overworld, Nether and End: 32 × 32 voxel nodes in six sizes (2 to 64 blocks) chosen by a quadtree around the camera. Nodes are built from cubiomes density grids, with biome surface blocks, water, ice and lava, deterministic trees at the finest levels in the Overworld (leaf canopy on coarser levels), greedy-meshed faces with ambient occlusion and sky light, and skirts and edge walls between detail levels. They are drawn as textured quads with sky, fog, water and fade passes, and a coverage mask dissolves a node under loaded chunks. Settings → Performance sets the reach (capped at 2048 blocks in this renderer) and whether distant terrain is on. Flight is Space to rise and Left Control to descend. Above Y 300 the viewer returns to the 2D map at the same spot; Settings → Map turns this off. Renderer details and limits are in [docs/RENDERER_PORT.md](docs/RENDERER_PORT.md).
- **Independent display settings.** Biome, structure, waypoint and player label switches and the map's per-structure-type visibility list are saved with the map. The 3D structure, waypoint and player markers of the old viewer are not drawn by the new renderer yet (see the gaps below).
- **Real Minecraft block textures** in the 3D viewer. WorldLens ships no texture pack: it reads the game's own block PNG files and `.png.mcmeta` animation data from your Minecraft installation for the open world's version (the client jar first, then the launcher asset index). The HUD badge shows the source. When no Minecraft installation is found, tiles are drawn from code as a clearly marked preview. Water, lava and foliage animation still follow the texture frames and `mcmeta` timing.
- **X-ray and ore finder** with Y and distance filters. Seed results are marked predicted; imported results and chunks received from the companion mod are marked verified because they come from real blocks.
- **Nether portal calculator** with two-way 8:1 conversion, negative-coordinate rounding, the exact fractional target, the 257 × 257 search cube, recommended whole-block coordinates, a diagram and an explanation of existing-portal priority.
- **Structures** search with filters, a minimap, expected loot tables, and one-click waypoints or map/viewer jumps.
- **Waypoints** with names, colours, icons, descriptions and visibility. Xaero's waypoint files can be imported, exported and watched read-only every 30 seconds; names, coordinates, dimensions and colours are kept and repeated scans do not create duplicates.
- **3D printing** with chunk selection, Y range, flat base, hollowing, bed fitting, model splitting, and STL, 3MF, OBJ and GLB export. The page shows its source world, seed, dimension and verified chunks, follows the world open in Minecraft when the companion is connected, and starts at the full world height so caves, water and the whole selected volume are included. Imported saves and live chunks keep their real blocks, including ores and buildings; seed-world models use generated terrain with predicted trees and ores (buildings are not synthesized), and missing chunks are reported. Block coordinates centre the chunk grid, the selection defaults to 4 × 4 chunks and the preview follows every change. Every model is checked for closed, manifold geometry before export is offered.
- **Live Minecraft** connection through a local, token-protected WebSocket bridge and the companion mod source in [`mod/`](mod/README.md). The mod can stream the block palette of requested chunks for 3D printing and the data cache; the current WebGL2 viewer does not show verified live chunks yet, and generated terrain never replaces a verified chunk.
- **Map caching and fast cursor details.** Map tiles, structure scans, ore results and the camera survive tab switches. Cursor coordinates appear at once and biome/height come from a cached chunk column. Zooming to one block per pixel performs a short dive and opens the 3D viewer at the same place, without regenerating the world.
- Dark and light themes, an adjustable accent colour, performance presets and saved layout settings.

## Install

Download the latest installer from [GitHub Releases](https://github.com/KrazyCone/WorldLens/releases):

- Windows 10/11: `WorldLens-x.y.z-win-x64.exe`
- macOS: `WorldLens-x.y.z-mac-arm64.dmg` for Apple Silicon (M-series) Macs, or the `x64` DMG for Intel Macs. On an Apple Silicon Mac, use the `arm64` file rather than the Intel one.
- Linux: AppImage (built by the same workflow, not a primary target)

The builds are ad-hoc signed, not signed with an Apple Developer ID and not notarized, so macOS Gatekeeper and Windows SmartScreen will still warn. On macOS, right-click the app and choose Open, or allow it under System Settings → Privacy & Security. If macOS says the app is damaged, clear the quarantine flag:

```sh
xattr -cr /Applications/WorldLens.app
```

Windows SmartScreen will show a warning until releases are signed with a trusted certificate.

If WorldLens starts but no window appears:

1. Quit every running copy first (Activity Monitor → WorldLens → Quit), then open it once.
2. Every startup line is written to `~/Library/Logs/WorldLens/main.log` at the moment it happens, so the file exists even when the app hangs before it can open a window. If Electron itself does not finish starting, WorldLens shows a native error box after about 12 seconds with the last logged steps.
3. You can see the same messages live by starting the app from Terminal:

   ```sh
   /Applications/WorldLens.app/Contents/MacOS/WorldLens
   ```

4. If the log stops at a particular line, or the error box appears, collect a report and send `~/Desktop/WorldLens-report.txt`:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/KrazyCone/WorldLens/main/scripts/mac-diagnose.sh -o ~/Desktop/wl-diagnose.sh
   bash ~/Desktop/wl-diagnose.sh
   ```

   The report records the app version, code signature, Gatekeeper result, quarantine flags, startup log, crash reports, the macOS log for WorldLens, and 25 seconds of a direct launch. The script opens WorldLens once and closes it again.

5. Rule out a graphics driver stall with software rendering:

   ```sh
   WORLDLENS_DISABLE_GPU=1 /Applications/WorldLens.app/Contents/MacOS/WorldLens
   ```

6. macOS can keep a launch block on one particular copy of an app. If the Dock icon keeps bouncing, no window appears and the log file is not created at all, copy the app to a new location and open that copy:

   ```sh
   cp -R /Applications/WorldLens.app ~/Desktop/WorldLens.app
   open ~/Desktop/WorldLens.app
   ```

## Using it

1. Open the Dashboard.
2. Enter a seed, pick the Minecraft version, and press Generate world. Or use Import save folder / Import ZIP.
3. The World Map opens at spawn. Click a point to inspect its biome, surface height and coordinates.
4. Switch to 3D Viewer for the full terrain, or use Structures and X-ray to search.
5. Add waypoints from the map, a structure, or a 3D click.
6. In 3D Printing, select chunks, generate the model, check the validation result, and export.

More detail, including keyboard controls and the live setup, is in [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md).

## What is not finished

These are known gaps, not hidden behaviour:

- **The new renderer is the only 3D view, but some old viewer features are not in it yet.** The 3D structure, waypoint and player labels and markers, the block hover card, verified (live) chunks from the companion mod, and sun shadows were only in the deleted Three.js viewer. Waypoints still work through the list and the waypoint dialog; structures can still be sent here with Fly there.
- **Distant LOD is an approximation.** The far terrain uses biome-coloured block textures and deterministic trees (Overworld, finest levels), but it has no caves, structures or exact block identities, its finest voxels are 2 blocks, and neighbouring LOD levels can meet as visible steps. Distant terrain exists for seed worlds in the Overworld, Nether and End; imported saves stop at their generated chunks.
- **Seed-world printing cannot invent every feature block.** The generator gives a solid/air volume and biome colours, not exact block identities for every structure. A seed model therefore has correct terrain shape, caves, water and lava, plus predicted trees and ore veins, but building layouts and other feature blocks are not synthesized. Imported saves and verified live chunks do contain the saved palette. This is the remaining gap behind the “every block” printing goal for seed worlds.
- **Block models and rotations are simplified.** Most blocks are full cubes with the correct face textures; imported logs follow their axis and stairs and slabs use simple stepped or half-height boxes. Fences, doors and other modded block models are not reproduced; generated seed terrain draws short grass, ferns, tall grass and common flowers as crossed planes, while decorative plants from imported saves are still dropped. Block transparency is limited to the existing cutout handling. Modded textures are not loaded from mod JARs.
- **The live verified-chunk path is not tested against a running game.** The companion mod source in `mod/` was extended for 0.1.1 but cannot be compiled or run in this repository's environment, and no mod JAR is published. The desktop side is type-checked and unit-tested; a real Fabric/NeoForge/Forge session is still required.
- **The map cache is per session, not permanent.** Tiles, structure scans, ore hits and the map camera survive tab switches and are shared across the map view, but restarting WorldLens rebuilds them from the seed or save. Verified Minecraft chunks, settings, worlds and waypoints are stored on disk.
- **The 2D-to-3D hand-off is an animation, not one shared camera.** The map dives toward its centre and the viewer opens at the same coordinates; the viewer then streams its own chunks. It does not keep the map's WebGL scene alive or morph a perspective camera out of it. The return path is guarded: the map reopens at a wide zoom and does not dive straight back to 3D.
- **Xaero automatic sync runs while the Waypoints page is open.** WorldLens checks every 30 seconds on that page. Opening the page also syncs once, so changes made elsewhere are picked up then. Files are only read.

- **Bedrock Edition** world generation and world import are not implemented. Bedrock folders are detected and reported instead of being opened incorrectly.
- **Modded world generation** is not implementable without running the mods' own generators. Imported modded saves show unknown blocks by their registry names; seed generation only covers vanilla generation.
- **Ore positions from a seed are predictions** from Minecraft's ore placement code, not a scan of a save. The UI labels them as predicted.
- **Seed-world trees and underground features are representative.** Tree positions and species come from the seed and biome, and geode/mineshaft positions come from cubiomes, but WorldLens does not have a block-for-block copy of Minecraft's feature generators: tree shapes are reconstructed from each species, geode depth and shell layout are inferred deterministically, and mineshaft corridors are a timbered approximation of the start position. Imported saves use their saved blocks instead of synthesizing features, although block shapes are simplified to full cubes and blocks outside the catalogue fall back to stone.
- **The 2D map's detail follows its zoom level.** Pixels are 4-block biome samples at the closest zoom and a single point sample per pixel at coarser levels. Colours come from the flat map palette with no hillshade, and the map does not add block-accurate detail. The 3D viewer uses the full density volume, so the two can differ slightly at cliff edges.
- **The companion mod** source and build files are included, but this repository has not produced a published mod JAR. Build instructions and the wire protocol are in [`mod/README.md`](mod/README.md). No CurseForge page exists yet.
- **Multiplayer tracking** is client-side only. Other players appear only when the companion mod reports them, and only information the Minecraft client can see is sent.
- Installers are produced by the release workflow on Windows and macOS runners. Building them requires those operating systems; see [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Building from source

Requirements: Node.js 22 or newer, npm 10 or newer.

```bash
npm ci
npm run build
npm test
```

Run the renderer in a browser for development:

```bash
npm run dev:web
```

Run the desktop app (needs a graphical session):

```bash
npm start
```

The world generator is a committed WebAssembly build of cubiomes. You only need to rebuild it if you change `native/`:

```bash
# unpack a WASI SDK to .wasi-sdk/ or set WASI_SDK_PATH
npm run build:wasm
```

Packaging uses electron-builder:

```bash
npm run dist:win    # on Windows
npm run dist:mac    # on macOS
npm run dist:linux  # on Linux
```

Installers are written to `release/`. The updater reads GitHub Releases, so packaged builds should be published from this repository.

## Tests

`npm test` runs 168 tests with no network or game client:

- known seed-262 vectors from the generator, including the mushroom-fields biome at the origin, the village at 192,208, spawn, strongholds and block terrain
- a published seed verification vector (Java 26.4 seed -410552751819709174): spawn, surface height, biome, nearest structure positions and LOD density grids
- a synthetic Anvil save (level.dat plus region file) covering surface blocks, biomes, volumes, structure starts and missing chunks
- the 3D mesher and print exporters, including water volumes, upright side textures, trees, geodes, mineshafts, manifold checks, STL/3MF/OBJ/GLB output and model splitting
- block-name mapping from modern and legacy saves
- the texture loader against a synthetic Minecraft assets folder and client jar (PNG bytes and `.png.mcmeta`), plus the map palette, depth steps, pyramid levels and image sampler
- Xaero export/import round-trips and duplicate-free synchronization
- engine terrain meshing in the viewer, the density voxel LOD builder, mesher and quadtree, LOD shaders, the map hand-off guard, verified-chunk decoding, portal maths and print world selection

See [`docs/TESTING.md`](docs/TESTING.md) for manual checks and what still needs a real Minecraft client or GPU.

## Repository layout

```
src/main/        Electron main process: window, IPC, world import, Xaero, live bridge, updates
src/preload/     Typed bridge exposed to the renderer
src/renderer/    React interface, map, viewer, analysis and printing features
src/shared/      Types and contracts shared across processes
native/          cubiomes sources and the C wrapper compiled to WASM
engine/          Built WebAssembly engine
scripts/         WASM build and packaging helpers
mod/             Minecraft companion mod (Fabric, Forge, NeoForge)
tests/           Engine, save import, exporter and Waypoint tests
docs/            User guide, compatibility notes, development and testing docs
```

## License

MIT. See [LICENSE](LICENSE).

World generation would not be possible without cubiomes by Cubitect, also MIT licensed. Minecraft is a trademark of Mojang Synergies AB. WorldLens is an independent project and is not affiliated with Mojang or Microsoft.
