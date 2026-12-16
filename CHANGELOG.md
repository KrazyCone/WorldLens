# Changelog

## 0.1.4 (2026-12-16)

- **New 3D viewer.** Every world and dimension now opens in one WebGL2 viewer, with full-detail chunks and distant terrain behind them.
- **Real game textures.** The viewer reads block textures and animations from your own Minecraft installation. Water and lava animate, leaves sway, and grass and leaves follow the biome colour.
- **Distant terrain in every dimension.** The Overworld, Nether and End each draw density-based terrain with trees, water, ice and lava. It builds in the background and is cached for faster return trips.
- **Flowers and grass.** Seed Overworlds now grow short grass, ferns, tall grass and vanilla flowers on grass and moss.
- **New seed map style.** The 2D map uses flat biome colours, darker water depth steps, Nether cut heights and End void columns. Coarse tiles appear first and sharpen as you zoom.

## 0.1.3 (2026-12-12)

This release makes the 3D viewer and the printer use the same generated world, adds the features that were promised in 0.1.2, and fixes the macOS updater.

- **Block textures really come from your game now.** When the 3D viewer opens, it asks the installed Minecraft Java client for the block textures of the selected version and puts them over the bundled fallback. Animated water, lava and fire advance every frame. The HUD names the source, for example “Minecraft (your installed game)” or “Minecraft-like (built in)”. No Mojang files are bundled or redistributed; a machine without Minecraft still gets the bundled pixel-art pack.
- **Structures appear in the 3D world.** Village, ocean monument, woodland mansion, fortress, bastion, end city, ancient city, trial chambers, outpost, pyramid, temple, hut, igloo, shipwreck, ruin, portal and stronghold positions from the generator now inject a deterministic preview of the building into the generated chunks. Newly found structures rebuild the affected chunks, so the building appears without a reload. The previews are consistent for a seed and position, but they are not a block-for-block copy of vanilla's jigsaw layout.
- **Ores appear underground.** Seed chunks get deterministic predicted veins in stone and deepslate, using the same functions in the viewer and the printer. Imported saves and verified live chunks keep their real ore blocks.
- **Trees and ores print.** The print page now asks for the open seed and biome list and adds trees and predicted ore veins to seed-world models. Imported and verified chunks still use their saved blocks. The block count is no longer inflated by feature blocks.
- **Rotations and shapes.** Saved block-state properties such as `minecraft:oak_log[axis=x]`, stair facing/half and slab type are preserved when a save is read or the companion mod exports a chunk. Logs turn their end grain to the correct face, and stairs and slabs use stepped and half-height geometry instead of a full cube.
- **Live Minecraft is a real page.** The placeholder is gone. It shows the bridge state, the paired mod, discovered installations, the player and dimension list, the world reported by the mod, and setup steps. It reports exactly what the client exposes and never invents a player. The desktop app owns the localhost bridge; the browser build explains why it cannot open the socket.
- **Shift flies faster.** Left or right Shift now multiplies fly speed by three instead of descending. Space and Left Control keep rising and descending.
- **The map zooms out over the whole world.** As the camera pulls out, map samples coarsen in powers of two and the tile size grows, so a 131,072× view renders the world instead of a handful of blocks. The composite is blurred at far zoom to remove sample noise and tile seams. The world border at ±29,999,984 is drawn at every zoom, and the fully zoomed-out view shows the complete square.
- **macOS updates download a disk image.** Mac builds are ad-hoc signed, so Squirrel cannot install an update. WorldLens now reads `latest-mac.yml`, picks the DMG for the running architecture, downloads it, checks the published SHA-512 and size, and opens the installer. The player drags WorldLens into Applications. Windows and Linux keep the normal automatic updater.
- **Startup fixes.** The window and its “Starting WorldLens…” page are shown before settings, the updater, the bridge, the protocol and the texture reader load. A stalled phase now shows the startup log path instead of a blank window.

Known limits: structure previews are approximations, not exact vanilla layouts; seed-world printing adds trees and ores but not buildings; log, stair and slab states are the supported model subset, and other block models still draw as cubes; local game textures need an installed Minecraft client; and the macOS installer is not notarized because there is no Apple Developer ID.

## 0.1.2 (unreleased build, folded into 0.1.3)

This build was prepared after 0.1.1 but was not published as a separate GitHub release. Its changes ship in 0.1.3.

- The 3D viewer locks the mouse for first-person look. Click the view or right-click to capture it, move the mouse to look, and press Esc to release it. Drag-to-look remains as a fallback.
- The viewer renders a volume mesh instead of a height field: water reaches sea level, caves and overhangs are visible, and side textures stay upright.
- Biome-appropriate trees, hollow amethyst geodes and timbered mineshafts are placed at deterministic seed positions. The marker and the generated geometry share one depth value.
- Imported saves render their saved blocks, including water, logs, leaves, ores, geodes, mineshaft materials, stairs, slabs and wool. Blocks outside the catalogue fall back to stone.
- Geode and mineshaft markers include a depth stake. Fly there opens the viewer beside the feature and keeps the structure card open.
- The viewer HUD reports the texture source and has a Trees switch. Structure labels, terrain labels, waypoints and players each have their own switch.

## 0.1.1 (2026-12-11)

- Distant terrain stays visible after the full-detail chunks, with biome-coloured LOD cells, skirts and a cross-fade.
- The companion mod streams loaded chunks as palette and run-length data. WorldLens applies a verified chunk only when the live seed matches the open seed and saves it under `userData/data/verified/`.
- 3D printing follows the open world, including dimension, player position and verified chunks. The default Y range covers the full world height.
- Xaero waypoint sync keeps stable IDs and duplicate checks; a read-only watcher checks every 30 seconds.
- Map tiles, decoded chunks, structure scans, ore results and the camera are cached for the session. The map-to-viewer hand-off zooms into the viewer at the same coordinates.
- Added the Nether portal calculator.
- Fixed the macOS build that started without a visible window. The window opens immediately, startup failures are written to `~/Library/Logs/WorldLens/main.log`, and a failed page shows an error instead of an empty window.

## 0.1.0

- Block textures ship inside WorldLens as a CC BY 4.0 pixel-art pack (Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by XSSheep).
- Fixed a blank window after a seed world opened. The map reported its viewport on every parent render, which made the interface loop; navigation is now stable.
- Faster launch: no blocking GPU query, one interface load instead of a splash plus a second load, and a small “Starting WorldLens…” screen until the interface mounts.
- If a page cannot draw, WorldLens shows the error and a Reload button instead of a black window.
- Version reset to 0.1.0.
