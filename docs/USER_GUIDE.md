# WorldLens user guide

## Starting a world

The Dashboard has two ways in.

**From a seed.** Enter a whole number, choose the Minecraft version, and press Generate world. Seeds can be negative. The version matters: biome layouts and structure positions changed between releases, so a 1.16 seed map is not a 1.20 one. Versions marked *map only* can still be mapped but do not support the block-level 3D view.

**From a save.** Import save folder expects the world folder itself (the one containing `level.dat` and `region`). Import ZIP accepts world backups and modpack archives. WorldLens extracts the archive to a temporary folder, finds the world, and removes the temporary copy when you close it.

If a world cannot be read, the app shows the reason. A Bedrock world is rejected with an explanation rather than opened as if it were Java.

Recent worlds appear on the Dashboard. Seed worlds reopen from the seed and version; imported worlds reopen from their path.

## World map

- Drag to pan, scroll to zoom. Zoom goes from one block per pixel out to 64 blocks per pixel, and each step eases in instead of snapping. Zooming in to one block per pixel performs a short 3D dive and opens the viewer at the same centre; Settings → Map turns this off. Coming back from 3D reopens the map at a wide zoom, and it stays on the map until you zoom out and then in again.
- The seed map is drawn as 64 × 64 pixel tiles at 4, 16, 64 and coarser blocks per pixel, with flat biome colours from the map palette, darker water in three depth steps and crisp pixels. When you zoom out, two coarser tile levels are fetched first, so the new view appears at once and fills in with finer detail. Imported saves show their real block colours.
- The layer panel controls structures, slime chunks, the chunk grid, waypoints, players and the ore overlay.
- Map tiles, the structure scan, ore results and the camera are cached for the session. Switching to another tab and back does not regenerate the map or rescan structures.
- **Structures on this map** has one switch per type plus Show all and Hide all. These switches affect the 2D map only, and changing one filters the cached markers immediately; it does not start a scan. The 3D viewer has its own list.
- Clicking the map fills the inspector with the coordinate, biome, surface height and chunk. The coordinates update at once; biome and height come from a cached chunk column as soon as it is available. Imported worlds also show the surface block.
- Use the coordinate box to jump somewhere, or Go to spawn.
- The dimension switcher changes between Overworld, Nether and End. The Nether map uses cut-height sampling: columns solid at the cut stop at Y 101, otherwise the map samples the floor below Y 100. The End map samples the island density and paints empty columns in the dark void colour. Water depth steps are Overworld only; the Nether and End stay in flat biome colours.
- Hovering a structure marker shows its name. Clicking it opens the detail actions: create a waypoint, show it on the map, or open it in the 3D viewer.

Keyboard: arrow keys pan, `+`/`-` zoom, `B` creates a waypoint at the cursor, `C` returns to spawn.

## 3D viewer

The viewer loads 16×16 chunks around the camera and builds a voxel mesh from the actual solid/air volume for the version. Water is a real volume to sea level, caves appear where the density leaves air, and the surface colour follows the biome. Seed worlds also get trees for the biome, predicted ore veins in stone and deepslate, structure previews at generated positions, plus ground cover on grass and moss (short grass, ferns, two-block tall grass and biome flowers such as dandelions, poppies, cornflowers, oxeye daisies, alliums and tulips using the real game textures), amethyst geodes and mineshafts at their predicted positions. Imported saves render the saved blocks rather than synthesizing features; logs follow their axis and stairs and slabs use simple stepped or half-height boxes, while other blocks are drawn as full cubes and blocks outside WorldLens's catalogue become stone.

**Distant terrain.** Seed worlds continue past the loaded chunks in all three dimensions with level-of-detail terrain drawn by the same WebGL2 renderer: 32 × 32 voxel nodes at six sizes (2 to 64 blocks), picked by a quadtree around the camera. Nodes are built from cubiomes density grids and show biome surface blocks, water, ice and lava, deterministic trees at the finest levels in the Overworld (leaf canopy on coarser levels), shaded cliff faces and water surfaces. A coverage mask hides the LOD under loaded chunks and lets it fade in and out as detail levels change. Settings → Performance sets whether distant terrain is on; its reach is capped at 2048 blocks in this renderer. Imported saves do not use LOD.

**One WebGL2 renderer.** The 3D viewer uses one WebGL2 renderer with no Three.js. It draws full-detail chunks near the camera (caves, overhangs, trees, geodes, mineshafts, block textures, water) and the LOD horizon beyond them on seed worlds in the Overworld, Nether and End. Water and lava step through the real texture frames at the rate in each texture's `.png.mcmeta` (water 10 frames per second and lava about 6.7 by default), and leaves and vines sway; stone, planks and other solid blocks stay still. LOD water is static and the LOD dissolves under loaded chunks over about a third of a second. Not yet carried over from the old viewer: 3D structure, waypoint and player markers and labels, the block hover card, verified (live) chunks from the companion mod, and sun shadows. Above Y 300 the viewer returns to the map at the same spot; Settings → Map turns that off. Renderer details and limits are in `docs/RENDERER_PORT.md`.

**Verified chunks.** When the companion mod is connected and the live seed matches the open seed, WorldLens can request the chunks near the camera that Minecraft has loaded and keep their real 256-column palette in the local data cache. The current WebGL2 viewer does not draw verified live chunks yet; 3D printing can use saved verified chunks. Generated data never replaces a verified chunk.

Block textures are the real Minecraft textures of the open world's version. WorldLens ships no texture pack: it reads the block PNG files and their `.png.mcmeta` animation data from your own Minecraft installation (the client jar first, then the launcher asset index). The HUD badge shows the source, for example **Minecraft 26.3 (client jar)**. If no Minecraft installation is found, the tiles are drawn from code as a preview and the badge says **Preview textures (no Minecraft found)**. Minecraft must be installed locally for the real textures, but it does not need to be running.

Seed-world trees and underground features are representative rather than exact copies of Minecraft's own generation: their positions come from the seed, but the exact block layout is reconstructed. Imported saves show saved blocks, but not their exact shapes (stairs and slabs are cubes, and unsupported blocks become stone). The structure detail panel also says this for geodes and mineshafts.

Controls:

| Action | Input |
| --- | --- |
| Look | Click the view or right-click to lock the mouse, then move the mouse; `Esc` releases it |
| Move | W A S D |
| Up / down | Space / Left Control |
| Pan | Middle mouse drag |
| Change speed | Mouse wheel |
| Orbit mode | `O`, then drag to rotate around the focus point |
| Reset to spawn | `R` |
| Focus block | `F` on the block under the cursor |

The HUD shows loaded chunks, triangles, LOD nodes, frames per second, the texture source, and toggles for cave surfaces and trees. The performance preset in Settings controls render distance and how many chunks are built per frame; Distant terrain (LOD) has its own reach and step controls. Geode and mineshaft markers include a depth stake down to the predicted Y so they can be found while flying.

While the viewer has keyboard focus, its keys do not trigger app shortcuts. Labels & structures opens two lists. **Labels** switches terrain, block cursor, structure, biome, waypoint and player labels independently; turning one off does not hide markers or terrain. **Structures** is the 3D-only per-type list with Show all and Hide all. All switches persist and are separate from the 2D map's structure list.

## X-ray and ores

The X-ray workspace has two data sources and labels them clearly.

- **Seed world:** ore positions are candidates produced by Minecraft's ore placement. They are marked *predicted*. Replacement rules and air exposure are not simulated, so a candidate can be stone in the real game.
- **Imported world:** positions come from scanning real chunks, are marked *verified*, and can include arbitrary blocks as well as ores.

Filters combine Y range, radius, distance from the centre and the selected blocks. The section view plots hits on an X/Y plane; the 3D cloud shows them in space with an optional chunk outline. Results can be exported to CSV.

## Structures

Choose structure types, a centre, a radius and optional distance or biome filters, then Search. Results are grouped by distance. The detail panel lists the coordinates, dimension, biome and the loot tables normally attached to that structure. Loot table names are expectations, not a guarantee of what a chest contains.

Strongholds use a different algorithm from other structures; the Strongholds shortcut finds the first ring. Underground structures such as Ancient Cities and Trial Chambers have an approximate Y in the list because their exact floor depends on the terrain.

## Waypoints

Waypoints belong to the current world session and are stored locally. Each has a name, coordinates, dimension, colour, icon, description and visibility flag. They appear on the map and in the 3D viewer and can be edited or deleted from the Waypoints page.

**Xaero import/export.** WorldLens reads the `XaeroWaypoints` folder from a Minecraft installation, including `dim%0`, `dim%-1` and `dim%1` subfolders and the standard `waypoint:name:initials:x:y:z:color:disabled:...` lines. Export writes a `WorldLens` sub-world with the same format, so Xaero can load it. Xaero has no live API; this is a file-level integration.

**Automatic sync.** Turn on Xaero sync on the Waypoints page. While that page is open, WorldLens checks the Xaero folders every 30 seconds, keeps the Xaero identity so the same point is not added twice, preserves names, coordinates, dimensions and colours, and leaves native WorldLens waypoints alone. It only reads Xaero files. This needs the desktop app, because the browser build cannot read disk folders.

## 3D printing

1. Read the source bar. It names the world, seed, dimension and how many selected chunks are verified. When the companion is connected and the live seed is known, the page reopens that seed at the player's position and dimension; servers without a seed keep the WorldLens world.
2. Pick the chunks to include on the chunk grid.
3. The Y range starts at the full world height, so caves, water and the whole selected volume are part of the model. Surface only trims it for a landscape ornament. In imported and verified live chunks the real palette is used, including ores and buildings. A seed world is generated from the density volume and biome colours, with predicted trees and ore veins added; building layouts and other structure blocks are not synthesized. Chunks without readable data are reported and left out rather than silently replaced.
4. Choose a base thickness, hollowing and colours.
5. Generate the model and read the validation panel.
6. Export STL, 3MF, OBJ or GLB.

The model is built from exposed voxel faces. A flat base closes the bottom, hollowing removes enclosed interior blocks while keeping walls, and the exporter rejects open or non-manifold meshes. A full-height 4 × 4 chunk model is much larger than a surface slice and takes longer to mesh and preview; wait for the validation result before exporting. If the model is larger than the printer bed, turn off Scale to fit and export; WorldLens splits it into numbered pieces.

Colours survive in 3MF, OBJ/MTL and GLB. Binary STL has no colour, so use 3MF for Bambu Studio if colour matters.

## Live Minecraft

WorldLens runs a local WebSocket bridge on `127.0.0.1` port 41739 (or the next free port). When the companion mod is installed, it reads `config/worldlens-bridge.json` from the game directory, connects with the generated token, and sends the player's position, dimension, rotation, health and, in singleplayer, the world seed. The Live page shows the connection, the player list and detected Minecraft installations.

No server plugin is needed. The mod is client-side, so information the client cannot see is never available: other players' inventories, hidden entities or server-side data are not shown.

The mod can also send blocks for chunks the client already has loaded. The protocol keeps those verified chunks in the local data cache for 3D printing, and only accepts them when the open WorldLens seed matches the live seed. The current WebGL2 viewer does not draw verified live chunks yet. The 3D printing page follows the live seed as described above. The mod source is updated for this protocol, but no JAR is published yet.

## Settings

Appearance controls the theme and accent colour. Performance has four presets and individual sliders for render distance, chunk budget and pixel ratio, plus Distant terrain reach and one- or two-step LOD. Map defaults, the zoom-to-3D switch, the high-altitude return switch and camera speed live here as well. 3D labels has the six independent label switches. The printer profile sets bed dimensions, nozzle size and default base thickness. Map defaults, the zoom-to-3D switch and camera speed live here too.

## Nether portal calculator

The Portal Calculator converts both ways at the game's 8:1 scale. Type an Overworld X/Z or a Nether X/Z; each axis converts on its own and the other card updates as you type. Coordinates are whole blocks, and negative values are floored to the block that contains the exact position (Overworld 801 becomes Nether 100; -801 becomes -101). The recommended panel shows the exact fractional target, the 257 × 257 block search area in the destination dimension, the two portal positions to build, and a copy button. The explanation below it covers the 128-block search radius, existing portals taking priority, the Nether roof and Y not being converted.

Settings, waypoints and recent worlds are stored in the app's user data folder as a single JSON document with atomic writes and a corrupt-file fallback.
