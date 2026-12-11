# Changelog

## 0.1.1 (2026-12-11)

This is the SeedCraft-inspired exploration release. It was built on top of the 0.1.0 fixed build.

- **Distant terrain (LOD).** The 3D viewer now keeps simplified terrain visible out to a configurable distance (1024 blocks by default, up to 4096) after the full-detail chunks end. Cells are 8 blocks near the player and 16 blocks farther out, grouped into 512-block tiles with skirts and a 600 ms cross-fade. Water is drawn at sea level; caves stay in full-detail chunks. Settings → Performance has distant reach and one- or two-step LOD. Seed worlds only; imported saves stop at the explored chunks.
- **3D flight controls changed.** Space rises and Left Control descends, as requested. The old Shift binding is gone, and viewer key presses no longer trigger navigation or other app shortcuts while the 3D view has focus. The Settings hint was updated to match.
- **Independent labels.** Terrain, block cursor, structure, biome, waypoint and player labels each have their own switch, saved with the other settings. Turning one off leaves the other markers and terrain visible. The switches are in Settings → 3D labels and in the viewer's Labels & structures dialog.
- **Independent structure visibility.** The 2D map and the 3D viewer keep separate per-type lists with Show all and Hide all. Switching a type hides or shows cached markers immediately; it never starts a rescan. These are rendering filters, not data deletion.
- **Verified live blocks.** The companion mod now streams requested chunks as run-length-encoded palette data. WorldLens asks for nearby chunks while the viewer is open, replaces the matching generated chunk when the payload is complete, marks it verified, and saves it under `userData/data/verified/<world-key>/<dimension>/`. Verified chunks are only applied when the live seed matches the open seed. Generated data is never allowed to overwrite a verified chunk.
- **3D printing follows the open Minecraft world.** The print page shows its source world, seed, dimension and verified-chunk count. When the companion is connected and the live seed is known, it reopens that seed at the player's position and dimension; servers without a seed keep the WorldLens world. The default Y range is now the full world height, so the whole selected volume is meshed, including caves, water and lava. Imported saves and verified live chunks keep their real block palettes (including ores and buildings); seed-world terrain uses the generator's solid mask and material colours, so trees, structures and ore identity are not synthesized in a seed model. Chunks with no readable data are reported instead of being silently dropped. Existing formats, preview, splitting and manifold validation remain.
- **Xaero waypoint sync.** Stable IDs and duplicate checks keep repeated scans from creating duplicates. A read-only watcher checks Xaero's folders every 30 seconds, preserves names, coordinates, dimensions and colours, and never edits Xaero's files. Manual import and export still work. Desktop only.
- **Faster map and cursor.** Tiles, decoded chunks, the structure scan, ore results and the camera now live in a session cache, so switching tabs does not regenerate them. Cursor details come from a cached 16×16 chunk column instead of a new scan, and the coordinate position appears immediately while the biome and height fill in.
- **2D to 3D zoom hand-off.** Zooming the map to one block per pixel dives toward the map centre for 720 ms and opens the 3D viewer at the same coordinates. The world is not reloaded; the viewer streams around that centre. Settings → Map can turn this off.
- **Nether portal calculator.** A new page converts both ways at 8:1, floors negative coordinates correctly, shows the exact fractional target, the 257 × 257 search area, the recommended blocks to build on, and an explanation of portal linking and existing-portal priority.
- **Rendering reference.** The distant terrain and interaction approach was studied from SeedCraft (MIT). No SeedCraft source code or assets are included; the implementation here is WorldLens's own. See `THIRD_PARTY_NOTICES.md`.

Known limits of this release are listed in the README and user guide. The three most important are: distant LOD surfaces use biome colours rather than tiled block textures; Minecraft block models and rotations (and therefore modded models) are still drawn as full cubes; and the companion mod JAR is still not built or tested against a live Minecraft client in this repository.

## 0.1.0

- Block textures now ship inside WorldLens. The 3D viewer uses a 16×16 pixel-art pack (Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by XSSheep, CC BY 4.0), so it keeps the Minecraft look with no Minecraft installation. Settings → Block textures still switches back to the original WorldLens art.
- Fixed a blank window after a seed world opened. The map reported its viewport on every parent render, which made the interface loop until React unmounted the whole page. Navigation is now stable and the map reports its position once.
- Faster launch: WorldLens no longer asks macOS for GPU details while starting. That query can freeze the GPU process, and a frozen GPU process cannot paint the window. The first-run performance preset still matches the CPU and memory. The interface loads in one step instead of a splash page plus a second load, and a small "Starting WorldLens…" screen fills the window until the interface mounts.
- If a page cannot draw, WorldLens now shows the error and a Reload button instead of a black window.
- Version reset: this build is 0.1.0. All older GitHub releases were removed.

## 0.1.5

- Faster launch: each screen is loaded only when you open it, so the 3D code (the largest part of the bundle) no longer delays the first screen. The GPU query no longer blocks the interface, and every startup log line now shows the elapsed milliseconds.
- Fixed yellow water in the 3D viewer. Water now uses Minecraft's blue water tint over the game texture, and a blue generated texture when no game installation is found.
- New default block textures: a pixel-art set that matches Minecraft's look, covering grass, dirt, stone, ores, wood, leaves, nether and end blocks. Settings → Block textures switches back to the original WorldLens set. Game textures are still read from your own Minecraft installation when present; no game files are bundled.
- The world map now opens the 3D viewer at the same spot when you zoom in to block detail. Settings → Map has the switch.
- 3D Printing: block coordinates now centre the chunk grid, the default selection is 4 × 4 chunks, the size list shows Custom as soon as you paint a different shape, and the preview rebuilds immediately.
- The Live Minecraft page now says Coming soon. The bridge and companion mod code stay in the app.
- Fixed the updater error that said it could not get the zip: macOS builds now publish the ZIP that electron-updater downloads, and one Mac build publishes both arm64 and Intel files in a single latest-mac.yml.

## 0.1.4

- Startup logging no longer buffers. Every line is written to the log file at the moment it happens, starting with the first line of the main process, so a launch that hangs before the window opens still leaves a log that shows the failing step. Before this build, a hang before Electron was ready wrote no log at all.
- If Electron does not become ready within 12 seconds, WorldLens shows a native error box with the last startup steps and the log path. That box also works when no window can be created.
- A second launch while another copy is running shows the already-running message at once instead of waiting for start-up.
- Startup error pages now list the last log lines, so the failing step is visible without opening the file.
- The Minecraft folder scanner and the settings store are loaded after the window is on screen.
- Added `WORLDLENS_DISABLE_GPU=1` to start with software rendering, and `scripts/mac-diagnose.sh` to collect a macOS launch report.

## 0.1.3

- Changed startup so the window is created and shows a “Starting WorldLens…” page immediately after Electron is ready, before settings, the updater, companion bridge, protocol or texture reader load. This targets the macOS arm64 launch that bounced with no window: if a later step stalls, the watchdog shows an error page naming the startup log instead of leaving a blank, unresponsive app.
- Kept the zip reader, WebSocket bridge, updater and world reader out of the main-process launch graph; they are imported only when needed. The Minecraft texture module is loaded only when the 3D viewer first asks for textures.
- Added startup-phase logging (shell window, settings, services, interface) and a regression test covering the window-before-settings order, lazy texture loading and the startup-error page.

## 0.1.2

- The 3D viewer now locks the mouse for proper first-person look: click the view or right-click to capture it, move the mouse to look, and press Esc to release it. The old drag-to-look fallback still works if a platform refuses the lock.
- Block textures are read from the user's installed Minecraft Java Edition (asset index and objects) and applied to the voxel meshes, including animated-texture first frames, legacy texture names and biome tinting. No Mojang assets are bundled; a generated fallback is used when no installation is found.
- The 3D viewer now renders a true voxel mesh instead of a height field: water is a volume to sea level, caves and overhangs are visible, and side textures read upright.
- Added biome-appropriate trees, hollow amethyst geodes and timbered mineshafts at their predicted seed positions. Feature depth is now one deterministic value shared by the marker and every chunk, so the depth stake cannot disagree with the generated geometry.
- Imported saves render their saved blocks, including water, logs, leaves, ores, geodes, mineshaft materials, stairs, slabs and wool. Shapes are full cubes and unsupported blocks become stone.
- Geode and mineshaft markers now include a depth stake down to the predicted Y, and Fly there places the camera next to the feature.
- Fly there in Structures now opens the 3D viewer at the selected feature instead of spawn, keeps the structure card open, and starts the camera beside it. Opening the viewer from the map without a selected structure starts at the map centre instead of spawn.
- The viewer HUD reports the texture source and has a Trees toggle. The structure panel marks seed-world geodes and mineshafts as approximate.

## 0.1.1 (earlier build, superseded)

- Fixed the macOS build starting with no visible window. The window now opens immediately instead of waiting for a first paint, so a slow or failed renderer can no longer leave WorldLens running in the background with nothing on screen.
- Startup steps, renderer crashes and page-load failures are written to `~/Library/Logs/WorldLens/main.log`, and a failed load now shows a readable error page instead of an empty window.
- Renderer files are read directly from the app bundle instead of going through Electron's file protocol.
- Opening WorldLens a second time now reveals the existing window rather than doing nothing.

## 0.1.0

First working build.

- Seed worlds for Java 1.7 through 1.21.11 and 26.x, with biomes, spawn, slime chunks, structures, strongholds, mineshafts and ore candidates generated by cubiomes compiled to WebAssembly.
- Save import from folders, ZIP backups and modpack archives, with an Anvil reader for 1.13+ saves, block volumes, biomes and saved structure starts.
- 2D map with biome and shaded terrain styles, layers, structure search, coordinates, chunk grid and an inspector.
- 3D viewer with block-level terrain from the density volume, water, caves, biome colours, free-fly and orbit cameras, and chunk streaming.
- X-ray and ore finder with predicted seed results and verified imported results, Y and distance filters, section view and 3D cloud.
- Structure discovery with filters, minimap, loot table hints, waypoints and viewer/map jumps.
- Waypoints with colours, icons, descriptions and Xaero import/export.
- 3D printing with chunk selection, base, hollowing, bed fitting, splitting and STL, 3MF, OBJ and GLB export with manifold validation.
- Live Minecraft bridge and companion mod source for Fabric, Forge and NeoForge.
- Dark and light themes, accent colours, performance presets and local persistence.
- Automated tests for the generator, save import, printing geometry, viewer meshing and Xaero files.
