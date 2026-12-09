# Testing

## Automated

```bash
npm run typecheck   # renderer, main, preload
npm test            # vitest, 59 tests
npm run build       # renderer bundle + main process
```

What the tests cover:

- **Engine vectors** (`tests/engine.test.ts`): known outputs for seed 262 on 1.18 — mushroom fields at the origin, village at 192,208, spawn at 420,-92, stronghold ring distances, a full 384-block terrain column with more than 20,000 solid blocks, and diamond candidates inside the valid height range.
- **Save import** (`tests/anvil.test.ts`): builds a synthetic level.dat and region file, then checks metadata, surface blocks and biomes per column, block volumes including air/stone/surface, structure starts with duplicate merging, region metadata, and missing chunks/dimensions.
- **3D printing** (`tests/print.test.ts`): a cube becomes 12 triangles and 8 welded vertices; adjacent cubes merge shared faces; hollowing keeps walls; a base closes the model; splitting produces the right number of pieces; STL, 3MF, OBJ/MTL and GLB outputs have valid headers, zip directory entries and accessor counts; non-manifold input is rejected.
- **Viewer meshing** (`src/renderer/features/viewer/*.test.ts`): terrain mesh construction, face winding, cave spans, water volumes from seed and imported palettes, upright side-face UVs, tree placement, geodes, mineshafts, block-name mapping, and meshing a real generated chunk from the WASM engine.
- **Texture loading** (`tests/textures.test.ts`): builds a temporary `.minecraft/assets` index and object store, then checks that `loadBlockTextures` finds the indexed block textures and returns their PNG bytes unchanged.
- **Xaero** (`tests/xaero.test.ts`): export writes standard `dim%N` files, import round-trips coordinates, dimensions and visibility, and malformed lines are skipped.

## Manual checks

These need a real machine, a GPU, or a Minecraft client. They have not been performed in this repository's build environment.

### Installers

- Build on Windows and macOS with `npm run dist:win` / `npm run dist:mac`, install, launch, confirm the app loads the dashboard.
- Confirm the custom `app://` protocol serves the renderer and the WASM engine loads in a packaged build.
- Check update detection with a published release newer than the installed version.

### Map and viewer

- Generate seeds 262 and -4172144997902289642 on 1.18.2 and 1.21.9. Compare the spawn biome and a village position with the in-game `/locate` result.
- Pan and zoom quickly; the interface should stay responsive while tiles arrive.
- Fly to Y -50 underground and confirm caves appear; check water lines up with sea level in an ocean.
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
- Export a multi-colour 3MF and confirm materials arrive separately.
- Export a model larger than the bed with Scale to fit off and confirm every numbered piece is written.

### Companion mod

- Build the Fabric JAR for 1.21.1 with `./gradlew build` in `mod/fabric` using JDK 21.
- Start WorldLens, launch Minecraft with the JAR, open a singleplayer world. The Live page should show paired, the player name, coordinates and the seed.
- Walk and look around; the marker should update about twice a second.
- Join a multiplayer server; the seed must be absent and the server address present.
- Stop WorldLens while Minecraft is running; the mod should keep playing normally and reconnect when the app returns.

## Reporting a problem

Include the Minecraft version, the edition, whether the world was generated or imported, the seed or a description of the save, and the exact error text from the app. Screenshots of the map or viewer help for visual issues.
