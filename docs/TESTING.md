# Testing

## Automated

```bash
npm run typecheck   # renderer, main, preload
npm test            # vitest, 106 tests
npm run build       # renderer bundle + main process
```

What the tests cover:

- **Engine vectors** (`tests/engine.test.ts`): known outputs for seed 262 on 1.18 — mushroom fields at the origin, village at 192,208, spawn at 420,-92, stronghold ring distances, a full 384-block terrain column with more than 20,000 solid blocks, and diamond candidates inside the valid height range.
- **Save import** (`tests/anvil.test.ts`): builds a synthetic level.dat and region file, then checks metadata, surface blocks and biomes per column, block volumes including air/stone/surface, structure starts with duplicate merging, region metadata, and missing chunks/dimensions.
- **3D printing** (`tests/print.test.ts`): a cube becomes 12 triangles and 8 welded vertices; adjacent cubes merge shared faces; hollowing keeps walls; a base closes the model; splitting produces the right number of pieces; STL, 3MF, OBJ/MTL and GLB outputs have valid headers, zip directory entries and accessor counts; non-manifold input is rejected.
- **Viewer meshing** (`src/renderer/features/viewer/*.test.ts`): terrain mesh construction, face winding, cave spans, water volumes from seed and imported palettes, upright side-face UVs, tree placement, geodes, mineshafts, block-name mapping, and meshing a real generated chunk from the WASM engine.
- **Texture loading** (`tests/textures.test.ts`): builds a temporary `.minecraft/assets` index and object store, then checks that `loadBlockTextures` finds the indexed block textures and returns their PNG bytes unchanged.
- **Xaero** (`tests/xaero.test.ts`, `tests/xaero-sync.test.ts`): export writes standard `dim%N` files, import round-trips coordinates, dimensions and visibility, malformed lines are skipped, and repeated synchronization produces stable IDs with no duplicates across dimensions.
- **Distant terrain** (`tests/lod.test.ts`): top quads, upward normals, water at sea level with no blue side slabs, cliff side walls, edge skirts, skipped cells under full detail, downsampling without losing a cliff, and finite geometry on a noisy surface.
- **Verified chunks** (`tests/live-chunks.test.ts`): run-length round-trip, palette and surface reconstruction, negative chunk coordinates, truncated payload rejection and invalid base64.
- **Portal calculator** (`tests/portal.test.ts`): two-way 8:1 conversion, negative flooring, fractional exact targets, search areas, world-border handling and linking explanations.
- **Print source** (`tests/print-source.test.ts`): staying on a matching live world, switching seeds at the player, preserving negative seeds, dimension-only changes, players in the right dimension, servers without a seed and imported worlds becoming seed worlds.

## Manual checks

These need a real machine, a GPU, or a Minecraft client. They have not been performed in this repository's build environment.

### Installers

- Build on Windows and macOS with `npm run dist:win` / `npm run dist:mac`, install, launch, confirm the app loads the dashboard.
- Confirm the custom `app://` protocol serves the renderer and the WASM engine loads in a packaged build.
- Check update detection with a published release newer than the installed version.

### Map and viewer

- Generate seeds 262 and -4172144997902289642 on 1.18.2 and 1.21.9. Compare the spawn biome and a village position with the in-game `/locate` result.
- Pan and zoom quickly; the interface should stay responsive while tiles arrive. Switch to another tab and back: the map camera, tiles and structures should be there without a scan, and cursor details should update within a frame.
- Zoom to one block per pixel and confirm the 720 ms dive opens the viewer at the same coordinates. Turn the switch off and confirm the map stays put.
- Fly to Y -50 underground and confirm caves appear; check water lines up with sea level in an ocean.
- Look at the horizon: distant terrain should continue past the full-detail chunks with no black gap or flicker at the boundary, and water should not have tall blue side walls. Change Distant terrain reach and LOD steps, then reopen the viewer.
- Press Space and Left Control; the camera must rise and fall, and no app shortcut may fire while the viewer has focus.
- Open Labels & structures: every label switch must work on its own. Hide a structure type in 3D, return to the map and confirm the same type is still visible there, then hide it in Map details and confirm only the 2D count changes.
- Click the viewer (or right-click) and confirm the mouse is captured, look works, and Esc releases it. Check the same in a packaged build.
- Confirm the HUD says **Minecraft-like (built in)** and that grass, stone, sand and water show pixel-art textures with no Minecraft installation present. Then switch Settings → Block textures to WorldLens original and confirm the flat set returns.
- Find an amethyst geode and a mineshaft in Structures, choose Fly there, and confirm the marker's depth stake leads to the generated feature underground. Confirm trees match the biome and the Trees toggle removes them.
- Switch dimension three times in a row and confirm old chunks are disposed (GPU memory should not keep growing).

### Import

- Import a 1.20 world with a large build, a Nether hub and an End city. Check the map's surface colours, a chest area in the viewer, and structure markers.
- Import a world ZIP with a nested `saves/` folder.
- Cancel an import of a corrupt archive and confirm the app reports the failure without leaving a temp folder.
- Try a 1.12 save and confirm it is rejected with an explanation rather than silently opened.

### Printing

- Export a small island and open it in Bambu Studio or PrusaSlicer. Check the scale, that the model sits on the bed, and that the slicer reports no non-manifold errors.
- Leave the Y range at the full world height and confirm the preview includes caves, water and blocks below the surface. Check that a full-height 4 × 4 chunk model finishes meshing and validation, and note how long it takes on the target machine. In an imported or live-verified chunk, check that real ore and building blocks keep their materials; in a seed world, confirm the UI does not claim feature blocks that were not generated.
- With the companion connected to a different seed, open 3D Printing and confirm the source bar switches to the live seed, dimension and player position instead of printing the old world.
- Export a multi-colour 3MF and confirm materials arrive separately.
- Export a model larger than the bed with Scale to fit off and confirm every numbered piece is written.

### Companion mod

- Build the Fabric JAR for 1.21.1 with `./gradlew build` in `mod/fabric` using JDK 21.
- Start WorldLens, launch Minecraft with the JAR, open a singleplayer world. The Live page should show paired, the player name, coordinates and the seed.
- Walk and look around; the marker should update about twice a second.
- Join a multiplayer server; the seed must be absent and the server address present.
- In singleplayer, open the viewer near loaded chunks. The HUD verified count should rise, the chunk should switch to real blocks, and the verified chunk should remain after reopening the world. Confirm generated terrain never replaces one.
- Change the world seed in Minecraft and confirm WorldLens stops applying verified chunks until the seeds match again.
- Turn on Xaero sync, change a waypoint in Xaero, and confirm WorldLens updates it without duplicates and without changing the Xaero file. Check Overworld, Nether and End points.
- Stop WorldLens while Minecraft is running; the mod should keep playing normally and reconnect when the app returns.

## Reporting a problem

Include the Minecraft version, the edition, whether the world was generated or imported, the seed or a description of the save, and the exact error text from the app. Screenshots of the map or viewer help for visual issues.
