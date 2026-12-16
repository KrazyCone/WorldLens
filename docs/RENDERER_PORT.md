# WebGL2 renderer

WorldLens has one 3D renderer, written directly against WebGL2 with no Three.js
scene, in `src/renderer/features/viewer/gl/`. It draws full-detail chunks
around the camera and level-of-detail (LOD) terrain beyond them for seed worlds
in the Overworld, Nether and End. Portions of the LOD renderer, the 2D map and
texture loading are adapted from MIT-licensed open-source code; the required
notice is in [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

## LOD terrain

- **Density grid** (`wl_gen_lod_grid` in `native/wl_engine.c`): samples cubiomes
  final density at noise-cell corners around a padded node. Overworld uses
  Y -64 to 320 on 1.18+ (0 to 256 on older versions with 3D terrain), the
  Nether uses 0 to 256 (1.16.1+), and the End uses 0 to 128. Horizontal spacing
  is `s` blocks at level 0, `2s` above, and 8 (End: `s / 2`, at least 8);
  vertical spacing is 8 blocks (End: 4).
- **Node** (`lodNode.ts`): a node holds 32 × 32 voxels. There are six levels,
  with voxel sizes 2, 4, 8, 16, 32 and 64 blocks. `voxelizeLodNode` samples the
  density grid by trilinear interpolation and fills the top voxel with the
  biome surface state, fills fluid up to sea level (water or biome fluid), adds
  ice in frozen biomes, seals enclosed air and fluid, and places canopy states
  on coarse levels. The End treats a voxel as solid when any density grid point
  inside it is solid. `plantLodTrees` places deterministic Overworld trees in
  levels 0 to 2 from the same per-column tree rule as the chunk mesher.
- **Mesh** (`meshLodNode`): greedy meshing into 12-byte quads (three u32
  words: packed position, size, face and flags; height, state and biome;
  ambient occlusion and sky light). Opaque faces are emitted first, then fluid
  faces. Face states cover grass, dirt, stone, sand, snow, water, ice, lava,
  leaves, logs and the other Overworld, Nether and End surface materials.
  Interior chunk borders (every 16 blocks) get skirt quads, node edges get
  edge-wall quads, and a sink offset lets a node drop slightly under its
  neighbours when viewed from below.
- **Worker and cache** (`lod.worker.ts`, `lodWorker.ts`): the worker loads the
  WASM engine itself, builds nodes off the main thread and stores finished
  meshes and surface height grids in IndexedDB (`worldlens-lod`, store
  `nodes`). The cache key includes renderer version, seed, dimension, cut,
  level and node coordinates; a failed build reports its node key so the
  request slot is freed. If the worker cannot start, the viewer shows no LOD
  rather than building nodes on the main thread.
- **Selection** (`GlViewer.tsx`, `selectLodNodes`): a quadtree around the
  camera splits nodes while their voxels are larger than the wanted screen
  size. It draws parent nodes as stand-ins for missing children and built
  children as stand-ins for a missing parent, never draws a node together
  with its ancestor, and skips nodes wholly covered by exact chunks. Build
  requests are budgeted per frame (two jobs queued, three in flight).
  Overworld height tiles are requested for camera settling and waypoint
  picking; in the Nether and End, waypoint picking falls back to the height
  grid of the finest built LOD node under the cursor.
- **Shaders** (`glRenderer.ts`): the LOD vertex shader places quads with the
  node origin, voxel scale, sink, skirt and edge masks, and the fragment
  shader blends a state texture layer with biome tint and overlay maps, adds
  ambient occlusion, sky light, simple sun shading and height fog, and draws
  fluid pass water or lava. A 128 × 128 coverage texture records loaded chunks
  in each node's footprint; covered pixels dissolve out over 0.35 s. Nodes
  fade in and out with a screen-door pattern over 320 ms. LOD water is static
  (it does not step through animation frames).
- **Nether and End**: both use the same node builder with their own vertical
  ranges, default fluids (lava in the Nether) and sky and fog colours. The
  Nether uses the cut height as its ceiling; versions before 1.16.1 have no
  Nether grid and show chunks only. The End uses the max-grid-point rule and
  keeps its void dark under the End sky.

## Full-detail chunks

Chunks stream around the camera from `wl_gen_terrain_chunk` (or imported save
blocks) and are meshed by `terrain.ts`: caves, overhangs, trees, geodes,
mineshafts, ground cover and flowers, water and lava volumes. `packChunk` in
`glRenderer.ts` packs 11 floats per vertex (position, normal, colour, UV).
The chunk shaders add face shading, biome tints, distance fog, animated water
and lava frames, leaf and vine sway, and a sky gradient. Block textures come
from the user's Minecraft installation (client jar, then launcher asset
index) with `.png.mcmeta` frame timing; code-drawn preview tiles are used
when no installation is found. Texture upload builds a texture array and
table for LOD states.

## 2D map

`mapPalette.ts` paints 64 × 64 point-sampled tiles with flat biome colours,
three water depth steps in the Overworld, a dark void colour in the End, and a
far-zoom fade. `tiles.ts` and `MapCanvas.tsx` run the tile pyramid
(4, 16, 64… blocks per pixel, up to 1,048,576 on modern versions and 4096 on
legacy versions), request two coarser levels first, crop ancestors or finer
tiles while a tile loads, and cancel offscreen jobs. Heights and biome samples
come from the WASM engine: Overworld approximate surface, Nether cut heights
(default cut Y 100), and End island density.

## Known limits

- The 3D structure, waypoint and player markers and labels, the block hover
  card, verified live chunks from the companion mod, and sun shadows from the
  old Three.js viewer are not in this renderer yet.
- LOD terrain is an approximation. It has no caves, structures or exact block
  identities at distance beyond the deterministic tree and surface states.
  Nether and End LOD have no trees. LOD water does not animate.
- Waypoint picking samples Overworld height tiles in the Overworld, and built
  LOD node height grids in the Nether and End, so it is only as fine as the
  nodes built around the cursor there.
- There is no main-thread LOD fallback. Without a working Web Worker, the
  horizon stops at the loaded chunks.
