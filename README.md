# WorldLens

WorldLens is a desktop app for looking inside Minecraft Java worlds. Type a seed or open a save, then explore the terrain in 2D and 3D, find structures and ores, keep waypoints, and turn a build into a printable model.

It is built around real world generation rather than a lookalike. Biomes, structure positions, ore candidates and the 3D terrain come from [cubiomes](https://github.com/Cubitect/cubiomes), an MIT-licensed reconstruction of Minecraft's Java world-generation code. Imported worlds are read directly from their region files.

## What works today

- **Seed worlds** for Java Edition 1.7 through 1.21.11 and the newer 26.x releases. Biomes, spawn, slime chunks, structures, strongholds, mineshafts and ore candidates are generated from the seed and the selected version.
- **World import** from a folder, a ZIP backup, or a modpack archive. WorldLens reads `level.dat` and Anvil region files, including the 1.18+ section format, and shows the real surface, blocks and biomes from the save.
- **2D map** with biome and shaded-terrain styles, layer toggles, structure markers, slime chunks, chunk grid, waypoints, coordinates and a click inspector. Overworld, Nether and End are supported. Zoom in to block detail and the map opens the 3D viewer at the same spot; Settings → Map turns this off.
- **3D viewer** that builds a real voxel mesh from the game's solid/air volume at block resolution: mountains, water volumes, caves, overhangs, trees, amethyst geodes and mineshafts, biome-tinted block textures, pointer-lock mouse look, and free-fly and orbit cameras with chunk streaming.
- **Distant terrain (LOD)** past the loaded chunks for seed worlds: 8-block cells near the player, 16-block cells farther out, 512-block tiles with skirts and a 600 ms fade, water at sea level, and an adjustable 512–4096 block reach. Caves remain in the full-detail chunks. Flight is Space to rise and Left Control to descend.
- **Independent display settings.** Terrain, block-cursor, structure, biome, waypoint and player labels each have their own saved switch. The 2D map and 3D viewer also keep separate per-structure-type visibility lists, with Show all and Hide all; changing one never hides the other. These filters do not throw away cached data.
- **Minecraft-like block textures** by default: a 16×16 pixel-art pack ships inside WorldLens, so the 3D view needs no Minecraft installation. It is Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by XSSheep, used under CC BY 4.0 (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)). Settings → Block textures switches to the original WorldLens set, and any missing tile is drawn from code.
- **X-ray and ore finder** with Y and distance filters. Seed results are marked predicted; imported results and chunks received from the companion mod are marked verified because they come from real blocks.
- **Nether portal calculator** with two-way 8:1 conversion, negative-coordinate rounding, the exact fractional target, the 257 × 257 search cube, recommended whole-block coordinates, a diagram and an explanation of existing-portal priority.
- **Structures** search with filters, a minimap, expected loot tables, and one-click waypoints or map/viewer jumps.
- **Waypoints** with names, colours, icons, descriptions and visibility. Xaero's waypoint files can be imported, exported and watched read-only every 30 seconds; names, coordinates, dimensions and colours are kept and repeated scans do not create duplicates.
- **3D printing** with chunk selection, Y range, flat base, hollowing, bed fitting, model splitting, and STL, 3MF, OBJ and GLB export. The page shows its source world, seed, dimension and verified chunks, follows the world open in Minecraft when the companion is connected, and starts at the full world height so caves, water and the whole selected volume are included. Imported saves and live chunks keep their real blocks, including ores and buildings; seed-world models use generated terrain and material colours without synthesized trees, structures or ore identity, and missing chunks are reported. Block coordinates centre the chunk grid, the selection defaults to 4 × 4 chunks and the preview follows every change. Every model is checked for closed, manifold geometry before export is offered.
- **Live Minecraft** connection through a local, token-protected WebSocket bridge and the companion mod source in [`mod/`](mod/README.md). The mod can stream the block palette of requested chunks; the viewer marks those chunks verified and never lets generated terrain replace them.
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
2. Since 0.1.4 every startup line is written to `~/Library/Logs/WorldLens/main.log` at the moment it happens, so the file exists even when the app hangs before it can open a window. If Electron itself does not finish starting, WorldLens shows a native error box after about 12 seconds with the last logged steps.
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

- **Distant LOD is untextured.** Simplified cells are flat biome-coloured surfaces with slope shading, not tiled Minecraft block textures. They preserve the shape and colour of the landscape but not its block detail. Distant terrain exists for seed worlds; imported saves stop at their explored chunks.
- **Seed-world printing adds trees and predicted ores, not buildings.** The generator gives a solid/air volume and biome colours, not block identities. A seed model therefore has correct terrain shape, caves, water, lava, trees and predicted ore veins, but the walls of villages and other structures are still terrain material, not a block-for-block copy. Imported saves and verified live chunks contain the saved palette.
- **Block models cover logs, stairs and slabs.** Saved block states keep their axis, facing, half and slab type, so those blocks are no longer full cubes. Fences, doors, plants and modded JSON block models are still drawn as cubes, and block transparency is limited to cutout handling. Modded textures are not loaded from mod JARs.
- **The live verified-chunk path is not tested against a running game.** The companion mod source in `mod/` cannot be compiled in this repository's environment, and no mod JAR is published. The desktop side is type-checked and unit-tested; a real Fabric/NeoForge/Forge session is still required.
- **The map cache is per session, not permanent.** Tiles, structure scans, ore hits and the map camera survive tab switches and are shared across the map view, but restarting WorldLens rebuilds them from the seed or save. Verified Minecraft chunks, settings, worlds and waypoints are stored on disk.
- **The 2D-to-3D hand-off is an animation, not one shared camera.** The map dives toward its centre and the viewer opens at the same coordinates; the viewer then streams its own chunks. It does not keep the map's WebGL scene alive or morph a perspective camera out of it.
- **Xaero automatic sync runs while the Waypoints page is open.** WorldLens checks every 30 seconds on that page. Opening the page also syncs once, so changes made elsewhere are picked up then. Files are only read.

- **Bedrock Edition** world generation and world import are not implemented. Bedrock folders are detected and reported instead of being opened incorrectly.
- **Modded world generation** is not implementable without running the mods' own generators. Imported modded saves show unknown blocks by their registry names; seed generation only covers vanilla generation.
- **Ore positions from a seed are predictions** from Minecraft's ore placement code, not a scan of a save. The UI labels them as predicted.
- **Seed-world trees and underground features are representative.** Tree positions and species come from the seed and biome, and geode/mineshaft positions come from cubiomes, but WorldLens does not have a block-for-block copy of Minecraft's feature generators: tree shapes are reconstructed from each species, geode depth and shell layout are inferred deterministically, and mineshaft corridors are a timbered approximation of the start position. Imported saves use their saved blocks instead of synthesizing features; log, stair and slab states keep their shape, other block shapes are cubes, and blocks outside the catalogue fall back to stone. Structure previews are readable approximations at real positions, not exact vanilla jigsaw layouts.
- **The 2D map's height shading** is sampled at 1:4 scale. The 3D viewer uses the full density volume, so the two can differ slightly at cliff edges.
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

`npm test` runs 119 tests with no network or game client:

- known seed-262 vectors from the generator, including the mushroom-fields biome at the origin, the village at 192,208, spawn, strongholds and block terrain
- a synthetic Anvil save (level.dat plus region file) covering surface blocks, biomes, volumes, structure starts and missing chunks
- the 3D mesher and print exporters, including water volumes, upright side textures, trees, geodes, mineshafts, manifold checks, STL/3MF/OBJ/GLB output and model splitting
- block-name mapping from modern and legacy saves
- the texture loader against a synthetic Minecraft assets folder
- Xaero export/import round-trips and duplicate-free synchronization
- engine terrain meshing in the viewer, distant LOD geometry, verified-chunk decoding, map LOD, generated ore and structure previews, portal maths and print world selection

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
