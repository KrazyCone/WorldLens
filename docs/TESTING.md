# Testing

## Automated

```bash
npm run typecheck   # renderer, main, preload
npm test            # vitest, 178 tests
npm run build       # renderer bundle + main process
```

What the tests cover:

- **Engine vectors** (`tests/engine.test.ts`): known outputs for seed 262 on 1.18 — mushroom fields at the origin, village at 192,208, spawn at 420,-92, stronghold ring distances, a full 384-block terrain column with more than 20,000 solid blocks, and diamond candidates inside the valid height range. It also checks the 26.4 seed 262 9 × 9 map height grids for the Nether (cut Y 100, solid columns return 101) and the End (island density, void at -64), the Overworld map heights, and the exact Nether and End 64 × 64 tile pixel colour counts of seed 262.
- **Published seed check** (`tests/seed-verification.test.ts`): Java 26.4 seed `-410552751819709174` (from a public seed list) — version round-trip, spawn (48, 32), surface height 154.84, Grove biome at spawn, nearest village, ancient city, trial chambers, mansion, abandoned camp, outpost and ruined portal positions, and LOD density grids for the Overworld, Nether and End. Nether and End grid orders and heights are checked too.
- **Save import** (`tests/anvil.test.ts`): builds a synthetic level.dat and region file, then checks metadata, surface blocks and biomes per column, block volumes including air/stone/surface, structure starts with duplicate merging, region metadata, and missing chunks/dimensions.
- **3D printing** (`tests/print.test.ts`): a cube becomes 12 triangles and 8 welded vertices; adjacent cubes merge shared faces; hollowing keeps walls; a base closes the model; splitting produces the right number of pieces; STL, 3MF, OBJ/MTL and GLB outputs have valid headers, zip directory entries and accessor counts; non-manifold input is rejected; seed prints add predicted trees and recolour underground stone with predicted ores.
- **Generated features and updates** (`tests/generated-features.test.ts`, `tests/update-feed.test.ts`): deterministic ore veins and structure previews; update feed parsing, version comparison, macOS DMG selection and release URLs.
- **Viewer meshing** (`src/renderer/features/viewer/*.test.ts`): terrain mesh construction, face winding, cave spans, water volumes from seed and imported palettes, upright side-face UVs, tree placement, flower and grass ground cover by biome, geodes, mineshafts, block-name mapping, and meshing a real generated chunk from the WASM engine. `src/renderer/engine/terrainBiomes.test.ts` also checks the worker's chunk biome sampling on a mixed meadow/plains chunk (seed 262, 26.4).
- **Texture loading** (`tests/textures.test.ts`): builds a temporary `.minecraft` with an asset index and a client jar, then checks that `loadBlockTextures` reads indexed block textures and returns their PNG bytes unchanged, carries each `.png.mcmeta` animation file with its texture, and prefers the matching client jar.
- **Map palette** (`tests/map.test.ts`): the biome colour table and older-name aliases, the three depth steps and `mapAlpha` fade, flat pixel painting with no hillshade, Nether/End colours, the Nether cut-height fallback, the End void threshold (-64 and -63 draw void, -62 and above draw land), the 4/16/64 pyramid levels for modern and legacy versions, and the version-based maximum blocks per pixel.
- **Xaero** (`tests/xaero.test.ts`, `tests/xaero-sync.test.ts`): export writes standard `dim%N` files, import round-trips coordinates, dimensions and visibility, malformed lines are skipped, and repeated synchronization produces stable IDs with no duplicates across dimensions.
- **WebGL2 LOD** (`tests/gl-lod.test.ts`): the 32 × 32 voxel node density voxelizer and greedy mesher (one merged top quad, chunk-border skirts and edge walls, water and ice tops, emissive lava, wet ground under water, cliff walls with AO and sky light, canopy versus tree voxels, the End max-grid-point rule, coarser levels, deterministic Overworld trees and coarse biome group alignment), the u32 quad layout, LOD shader uniforms, the quadtree draw list (root and child stand-ins, covered skip, no parent/child overlap, bounds), the cache key, the hand-off guard (arm at wide zoom, cooldown, suppression, one focus request, off switch) and the high-altitude return decision.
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
- From the viewer, click World Map. The map must open at about 4 blocks per pixel and stay there for several seconds, not dive back to 3D. Zoom out, then in to block detail, and confirm one dive only.
- In the viewer, fly above Y 300 (raise camera speed with the wheel). The map must open at the camera spot; Settings → Map must turn this off.
- Open a seed world in the viewer and fly forward: full-detail chunks must stream in around the camera and textured LOD terrain must reach the fog. The HUD must count chunks and LOD nodes.
- Fly to Y -50 underground and confirm caves appear; check water lines up with sea level in an ocean. Ocean water and lava must step from frame to frame (water 10 fps, lava 6 fps), animated blocks such as crimson and warped stems must step at their `.mcmeta` rate, leaves must sway continuously, and stone and planks must stay still. Look at the distant water too: the LOD water steps through whole-texel shifts at the water cadence.
- Look at the horizon: full-detail chunks should end and textured LOD terrain should continue without z-fighting. Turn distant terrain off and confirm the horizon falls back to chunk-only fog.
- Press Space and Left Control; the camera must rise and fall, and no app shortcut may fire while the viewer has focus.
- Click the viewer (or right-click) and confirm the mouse is captured, look works, and Esc releases it. Check the same in a packaged build.
- With Minecraft installed, confirm the HUD badge shows the real source (for example **Minecraft 26.4 (client jar)** or **Minecraft 1.21 (Minecraft Launcher)**) and that grass, stone, sand, water and lava look like the game's own textures, with every animated texture (water, lava, crimson and warped stems) stepping in the `.mcmeta` frame order and rate, including per-frame `time` values. Rename the Minecraft folder briefly and reopen: the badge must say **Preview textures (no Minecraft found)** and show code-drawn tiles, not a bundled pack.
- Fly over a Flower Forest or Meadow and confirm short grass, ferns, two-block tall grass and flowers (dandelions, poppies, cornflowers, oxeye daisies, azure bluets, alliums, tulips, lily of the valley) appear on grass blocks as crossed sprites with the real textures and biome tints.
- On the seed map, zoom out quickly: the new view must fill at once with coarse tiles and sharpen as finer tiles arrive. Check that colours match the map palette (flat biome colours, darker water depth steps), pixels stay crisp with no smoothing or hillshade, and no settings offer a map style or texture pack switch.
- Switch the seed map to Nether and End on seed 262, version 26.4. The Nether must draw flat biome colours at the cut heights (no water depth shading), and the End must draw islands over the dark void. Compare both at 4 blocks per pixel with an external reference map tool.
- Open seed -410552751819709174 on 26.4: spawn should land on a Grove hill near (48, 32) with surface height about 154.84, and the nearest village, ancient city, trial chambers, ruined portal, abandoned camp, mansion and outpost should sit at the positions listed in `tests/seed-verification.test.ts`. Check the LOD horizon in the Overworld, Nether and End: nodes should fill in at 2- to 64-block detail, show trees at the finest Overworld levels and canopy on coarse levels, hide under loaded chunks and fade between levels.
- Find an amethyst geode and a mineshaft in Structures, choose Fly there, and confirm the marker's depth stake leads to the generated feature underground. Confirm trees match the biome and the Trees toggle removes them.
- Switch dimension three times in a row and confirm old chunks are disposed (GPU memory should not keep growing).

### Import

- Import a 1.20 world with a large build, a Nether hub and an End city. Check the map's surface colours, a chest area in the viewer, and structure markers.
- Import a world ZIP with a nested `saves/` folder.
- Cancel an import of a corrupt archive and confirm the app reports the failure without leaving a temp folder.
- Try a 1.12 save and confirm it is rejected with an explanation rather than silently opened.

### Printing

- Export a small island and open it in Bambu Studio or PrusaSlicer. Check the scale, that the model sits on the bed, and that the slicer reports no non-manifold errors.
- Leave the Y range at the full world height and confirm the preview includes caves, water and blocks below the surface. Check that a full-height 4 × 4 chunk model finishes meshing and validation, and note how long it takes on the target machine. In an imported or live-verified chunk, check that real ore and building blocks keep their materials; in a seed world, confirm predicted trees and ores appear and that buildings are not synthesized.
- With the companion connected to a different seed, open 3D Printing and confirm the source bar switches to the live seed, dimension and player position instead of printing the old world.
- Export a multi-colour 3MF and confirm materials arrive separately.
- Export a model larger than the bed with Scale to fit off and confirm every numbered piece is written.

### Companion mod

- Build the Fabric JAR for 1.21.1 with `./gradlew build` in `mod/fabric` using JDK 21.
- Start WorldLens, launch Minecraft with the JAR, open a singleplayer world. The Live page should show paired, the player name, coordinates and the seed.
- Walk and look around; the marker should update about twice a second.
- Join a multiplayer server; the seed must be absent and the server address present.
- In singleplayer, let the companion stream loaded chunks and open 3D Printing. Saved verified chunks should keep their real blocks and remain after reopening the world. Confirm generated terrain never replaces one.
- Change the world seed in Minecraft and confirm WorldLens stops applying verified chunks until the seeds match again.
- Turn on Xaero sync, change a waypoint in Xaero, and confirm WorldLens updates it without duplicates and without changing the Xaero file. Check Overworld, Nether and End points.
- Stop WorldLens while Minecraft is running; the mod should keep playing normally and reconnect when the app returns.

## Reporting a problem

Include the Minecraft version, the edition, whether the world was generated or imported, the seed or a description of the save, and the exact error text from the app. Screenshots of the map or viewer help for visual issues.
