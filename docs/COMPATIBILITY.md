# Compatibility

## Minecraft versions

| Area | Supported |
| --- | --- |
| Seed generation | Java Edition Beta 1.7 through 1.21.11, plus 26.1–26.4 |
| Block-level 3D terrain | Java 1.14 and newer (1.18+ uses the modern density functions) |
| 2D biomes, heights, structures | Every version the generator supports |
| World import | Java saves using the Anvil palette format (1.13 and newer) |
| Full 1.18+ section format | Yes, including negative section indices and relative heightmaps |
| Pre-1.16 bit-packed block states | Yes, the spanning-long layout is detected from the data length |
| Pre-1.13 numeric block IDs | No. Those saves need a converter first |
| Bedrock worlds | Not implemented |

Block textures are read from the user's Minecraft installation for the selected version: the client jar first, then the launcher asset index (block PNG files and their `.png.mcmeta`). Legacy texture names (`grass_top`, `log_oak`, `leaves_oak`…) are matched to the modern names WorldLens asks for. With no installation, code-drawn preview tiles are used. Texture animation does not depend on the version: the viewer classifies atlas tiles by texture name (water, lava, foliage), cuts each real frame strip into atlas tiles, uses the `.mcmeta` frame order and `frametime` when present, and steps water and lava frame by frame in the shader. Leaves from old versions (`leaves_oak`) and new versions (`oak_leaves`) both sway.

The 2D seed map uses a 64 × 64 tile pyramid at 4, 16, 64… blocks per pixel with flat biome colours and three darker water depth steps in the Overworld. 1.18+ versions can sample up to 1,048,576 blocks per pixel; legacy layer generators stop at 4096 blocks per pixel and sample each pixel as a single point. The map height grid works in every dimension: Overworld approximate surface, Nether cut heights (a column solid at the cut returns cut + 1, otherwise the map meets the floor below; default cut Y 100), and End island density with columns at or below Y -63 drawn in the dark void colour `[16, 12, 22]`. Pixels sample biomes at `floor(max(h, sea)) >> 2` with sea 63 in the Overworld and -1000 in the Nether and End. Nether and End maps use flat biome colours without water depth steps; Nether versions older than 1.16.1 fall back to a constant height.

Version selection matters. Worldgen changed repeatedly: 1.13 (aquatic), 1.14 (villages), 1.16 (nether), 1.18 (terrain), 1.19 (ancient cities), 1.20 (trail ruins), 1.21 (trial chambers). Choosing the wrong version produces a plausible-looking but wrong map, so pick the version the world was created with.

## Structures

Positions come from the selected version's structure placement and biome checks. Terrain checks that depend on surface height are approximated by the generator; a small number of mansions, desert pyramids and jungle temples can still fail to place in the real game. Ancient Cities, Trial Chambers and Mineshafts are underground, so their Y value is an estimate or a known hint rather than a scanned floor.

Imported worlds list the structure starts saved in their region files. WorldLens scans up to 20,000 chunks during import and says so when it stops early.

## Ores

Seed-based ores are generation candidates. Vanilla ore placement has been part of the generator since 1.13, but two things are not simulated: whether a candidate block was replaced by later features, and air-exposure rules. Treat predicted positions as strong candidates, not guarantees.

Imported worlds are scanned block by block, so those hits are exact. Chunks streamed by the companion mod are also exact; they are kept for 3D printing, while the current WebGL2 viewer does not draw verified live chunks yet.

## Modded content

- Modded blocks in imported saves are shown with their registry name and properties. Unknown blocks get a deterministic colour derived from their name so they do not disappear from the map.
- Modded biomes in imported saves appear by numeric ID unless the version's biome registry is available. The import does not execute mod code.
- Modded world generation from a seed is not supported. Reproducing it would require running each mod's generator; WorldLens will not pretend vanilla output is modded terrain.
- Modpack archives are detected. WorldLens imports the save and lists mod jar names; it does not launch the pack.

## Live connection

| Loader | Target | Status |
| --- | --- | --- |
| Fabric | 1.21.1 | Source and build file included |
| NeoForge | 1.21.1 | Source and build file included |
| Forge | 1.20.1 | Source and build file included |

The desktop bridge side is tested by the app's type checks and protocol code. The 0.1.1 protocol adds `chunk_request` and `chunk` messages: the app asks for chunk coordinates, and the mod replies with a palette plus run-length-encoded block indices for one column-complete chunk per client tick. It only reads chunks the client has already loaded and never forces a chunk load. The mod JARs have not been compiled in this repository's environment because a Minecraft development setup and a JDK are required. No mod has been published to CurseForge, and the end-to-end verified-chunk path has not been run against a live client here.

## Distant terrain

LOD terrain is generated for seed worlds in all three dimensions. The WebGL2 renderer draws full-detail chunks everywhere and uses 32 × 32 voxel quadtree LOD with six levels (2- to 64-block voxels) past the chunks; the Overworld, Nether and End each use their own density range. Nodes carry biome surface blocks, water, ice and lava, greedy-meshed cliff faces with ambient occlusion and sky light, and deterministic trees at the finest levels in the Overworld. A coverage mask dissolves the LOD under loaded chunks, and nodes fade in and out as detail levels change. Distant terrain has no caves, structures or exact block identities. Imported saves render only their generated or explored chunks and do not use LOD. A server world without a seed cannot use LOD; it keeps the imported or generated world the user opened.

## Platforms

Windows 10/11 x64, macOS arm64 and x64, and Linux AppImage are packaged by electron-builder. The 3D viewer and the 2D map need WebGL2; without WebGL2 the viewer explains the problem instead of showing a blank canvas. There is no separate Three.js fallback viewer any more.
