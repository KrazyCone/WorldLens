# WorldLens user guide

## Starting a world

The Dashboard has two ways in.

**From a seed.** Enter a whole number, choose the Minecraft version, and press Generate world. Seeds can be negative. The version matters: biome layouts and structure positions changed between releases, so a 1.16 seed map is not a 1.20 one. Versions marked *map only* can still be mapped but do not support the block-level 3D view.

**From a save.** Import save folder expects the world folder itself (the one containing `level.dat` and `region`). Import ZIP accepts world backups and modpack archives. WorldLens extracts the archive to a temporary folder, finds the world, and removes the temporary copy when you close it.

If a world cannot be read, the app shows the reason. A Bedrock world is rejected with an explanation rather than opened as if it were Java.

Recent worlds appear on the Dashboard. Seed worlds reopen from the seed and version; imported worlds reopen from their path.

## World map

- Drag to pan, scroll to zoom. Zoom goes from one block per pixel out to a 64-block summary.
- The layer panel controls biomes, height shading, structures, slime chunks, the chunk grid, waypoints, players and the ore overlay.
- Clicking the map fills the inspector with the coordinate, biome, surface height and chunk. Imported worlds also show the surface block.
- Use the coordinate box to jump somewhere, or Go to spawn.
- The dimension switcher changes between Overworld, Nether and End. The Nether and End have no surface-height layer; the map falls back to biome colours and says so.
- Hovering a structure marker shows its name. Clicking it opens the detail actions: create a waypoint, show it on the map, or open it in the 3D viewer.

Keyboard: arrow keys pan, `+`/`-` zoom, `B` creates a waypoint at the cursor, `C` returns to spawn.

## 3D viewer

The viewer loads 16×16 chunks around the camera and builds a voxel mesh from the actual solid/air volume for the version. Water is a real volume to sea level, caves appear where the density leaves air, and the surface colour follows the biome. Seed worlds also get trees for the biome, plus amethyst geodes and mineshafts at their predicted positions. Imported saves render the saved blocks rather than synthesizing features, though every block is drawn as a full cube and blocks outside WorldLens's catalogue become stone.

Block textures come from a 16×16 pixel-art pack built into WorldLens, so the 3D view needs no Minecraft installation. The pack is Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by XSSheep, used under CC BY 4.0 (see `THIRD_PARTY_NOTICES.md`). The HUD badge says **Minecraft-like (built in)**. Settings → Block textures switches to the original WorldLens art.

Seed-world trees and underground features are representative rather than exact copies of Minecraft's own generation: their positions come from the seed, but the exact block layout is reconstructed. Imported saves show saved blocks, but not their exact shapes (stairs and slabs are cubes, and unsupported blocks become stone). The structure detail panel also says this for geodes and mineshafts.

Controls:

| Action | Input |
| --- | --- |
| Look | Click the view or right-click to lock the mouse, then move the mouse; `Esc` releases it |
| Move | W A S D |
| Up / down | Space / Shift |
| Pan | Middle mouse drag |
| Change speed | Mouse wheel |
| Orbit mode | `O`, then drag to rotate around the focus point |
| Reset to spawn | `R` |
| Focus block | `F` on the block under the cursor |

The HUD shows loaded chunks, triangles, frames per second, the texture source, and toggles for cave surfaces and trees. The performance preset in Settings controls render distance and how many chunks are built per frame. Geode and mineshaft markers include a depth stake down to the predicted Y so they can be found while flying.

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

## 3D printing

1. Pick the chunks to include on the chunk grid.
2. Set the Y range. Surface-only is useful for landscapes; the full column includes caves and underground builds.
3. Choose a base thickness, hollowing and colours.
4. Generate the model and read the validation panel.
5. Export STL, 3MF, OBJ or GLB.

The model is built from exposed voxel faces. A flat base closes the bottom, hollowing removes enclosed interior blocks while keeping walls, and the exporter rejects open or non-manifold meshes. If the model is larger than the printer bed, turn off Scale to fit and export; WorldLens splits it into numbered pieces.

Colours survive in 3MF, OBJ/MTL and GLB. Binary STL has no colour, so use 3MF for Bambu Studio if colour matters.

## Live Minecraft

WorldLens runs a local WebSocket bridge on `127.0.0.1` port 41739 (or the next free port). When the companion mod is installed, it reads `config/worldlens-bridge.json` from the game directory, connects with the generated token, and sends the player's position, dimension, rotation, health and, in singleplayer, the world seed. The Live page shows the connection, the player list and detected Minecraft installations.

No server plugin is needed. The mod is client-side, so information the client cannot see is never available: other players' inventories, hidden entities or server-side data are not shown.

## Settings

Appearance controls the theme and accent colour. Performance has four presets and individual sliders for render distance, chunk budget and pixel ratio. The printer profile sets bed dimensions, nozzle size and default base thickness. Map defaults and camera speed live here too.

Settings, waypoints and recent worlds are stored in the app's user data folder as a single JSON document with atomic writes and a corrupt-file fallback.
