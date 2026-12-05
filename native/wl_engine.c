/*
 * WorldLens engine: a small, flat C ABI over cubiomes for WebAssembly.
 *
 * cubiomes reconstructs Minecraft Java Edition world generation (biomes,
 * structures, ores, and terrain density). Everything here delegates to it;
 * this file only manages per-world state and converts results to plain arrays
 * so the TypeScript side does not need to understand cubiomes' structs.
 *
 * Distributed under the MIT license together with cubiomes.
 */

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "biomenoise.h"
#include "features/mineshaft.h"
#include "features/ore.h"
#include "features/stronghold.h"
#include "finders.h"
#include "generator.h"
#include "terrainnoise.h"
#include "util.h"

#define WL_API __attribute__((used, visibility("default")))

enum { WL_MAX_DIM_STATE = 3 };

typedef struct {
    int mc;
    uint64_t seed;
    int seeded;
    Generator gen[WL_MAX_DIM_STATE];
    TerrainNoise terrain[WL_MAX_DIM_STATE];
    int terrainReady[WL_MAX_DIM_STATE];
    SurfaceNoise surface;
    int surfaceReady;
} WLGen;

static int dimIndex(int dim)
{
    switch (dim) {
    case DIM_NETHER: return 0;
    case DIM_OVERWORLD: return 1;
    case DIM_END: return 2;
    default: return -1;
    }
}

static Generator *dimGenerator(WLGen *w, int dim)
{
    int i = dimIndex(dim);
    return i < 0 ? NULL : &w->gen[i];
}

static int verticalRange(int mc, int dim, int *minY, int *cellCount, int *cellHeight)
{
    if (dim == DIM_OVERWORLD && mc >= MC_1_18) {
        *minY = -64;
        *cellHeight = 8;
        *cellCount = 48;
        return 1;
    }
    if (dim == DIM_END) {
        *minY = 0;
        *cellHeight = 4;
        *cellCount = 64;
        return 1;
    }
    *minY = 0;
    *cellHeight = 8;
    *cellCount = 32;
    return 1;
}

WL_API int wl_version_count(void)
{
    return MC_NEWEST;
}

WL_API int wl_version_id_at(int index)
{
    return index >= 1 && index <= MC_NEWEST ? index : -1;
}

WL_API const char *wl_version_name(int mc)
{
    return mc2str(mc);
}

WL_API int wl_version_from_name(const char *name)
{
    if (!name)
        return -1;
    return str2mc(name);
}

WL_API int wl_newest_version(void)
{
    return MC_NEWEST;
}

WL_API const char *wl_biome_name(int mc, int id)
{
    return biome2str(mc, id);
}

WL_API void wl_biome_colors(uint8_t *out)
{
    initBiomeColors((unsigned char (*)[3]) out);
}

WL_API int wl_version_has_terrain(int mc)
{
    return mc >= MC_1_14;
}

/* ------------------------------------------------------------------ */
/* Generator lifetime                                                  */
/* ------------------------------------------------------------------ */

WL_API void *wl_gen_new(int mc)
{
    if (mc <= MC_UNDEF || mc > MC_NEWEST)
        return NULL;
    WLGen *w = (WLGen *) calloc(1, sizeof(WLGen));
    if (!w)
        return NULL;
    w->mc = mc;
    for (int i = 0; i < WL_MAX_DIM_STATE; i++)
        setupGenerator(&w->gen[i], mc, 0);
    return w;
}

WL_API void wl_gen_free(void *handle)
{
    free(handle);
}

WL_API int wl_gen_set_seed(void *handle, uint64_t seed)
{
    WLGen *w = (WLGen *) handle;
    if (!w)
        return 0;
    static const int dims[WL_MAX_DIM_STATE] = { DIM_NETHER, DIM_OVERWORLD, DIM_END };
    for (int i = 0; i < WL_MAX_DIM_STATE; i++) {
        applySeed(&w->gen[i], dims[i], seed);
        w->terrainReady[i] = 0;
    }
    w->surfaceReady = 0;
    if (w->mc < MC_1_18) {
        initSurfaceNoise(&w->surface, DIM_OVERWORLD, seed, w->mc);
        w->surfaceReady = 1;
    }
    w->seed = seed;
    w->seeded = 1;
    return 1;
}

WL_API int wl_gen_biomes(void *handle, int dim, int scale, int x, int y, int z, int w, int h,
                         int32_t *out)
{
    WLGen *wl = (WLGen *) handle;
    Generator *g = dimGenerator(wl, dim);
    if (!g || !wl->seeded || scale <= 0)
        return 0;
    for (int j = 0; j < h; j++) {
        for (int i = 0; i < w; i++) {
            out[j * w + i] = getBiomeAt(g, scale, x + i * scale, y, z + j * scale);
        }
    }
    return 1;
}

WL_API int wl_gen_biome_at(void *handle, int dim, int x, int y, int z)
{
    WLGen *wl = (WLGen *) handle;
    Generator *g = dimGenerator(wl, dim);
    if (!g || !wl->seeded)
        return -1;
    return getBiomeAt(g, 1, x, y, z);
}

/*
 * Surface height approximation at 1:4 horizontal scale. Heights are in
 * blocks. Returns 0 on failure (e.g. nether, where heights are meaningless).
 */
WL_API int wl_gen_heights(void *handle, int x, int z, int w, int h, float *out)
{
    WLGen *wl = (WLGen *) handle;
    if (!wl || !wl->seeded)
        return 0;
    const SurfaceNoise *sn = wl->surfaceReady ? &wl->surface : NULL;
    return mapApproxHeight(out, NULL, &wl->gen[dimIndex(DIM_OVERWORLD)], sn, x, z, w, h) == 0;
}

/*
 * Block-level solid terrain for one chunk (16x16 columns), generated from
 * Minecraft's own terrain density functions. `solid` receives
 * 256 * height bytes laid out as solid[(x * 16 + z) * height + (y - minY)].
 * `heights` receives the surface Y per column (x * 16 + z).
 * `info` receives [height, minY, surfaceY or 0].
 */
WL_API int wl_gen_terrain_chunk(void *handle, int dim, int chunkX, int chunkZ, uint8_t *solid,
                                int32_t *heights, int32_t *info)
{
    WLGen *wl = (WLGen *) handle;
    int idx = dimIndex(dim);
    if (!wl || !wl->seeded || idx < 0 || wl->mc < MC_1_14)
        return 0;

    int minY, cellCount, cellHeight;
    verticalRange(wl->mc, dim, &minY, &cellCount, &cellHeight);
    const int height = cellCount * cellHeight;

    TerrainNoise *tn = &wl->terrain[idx];
    if (!wl->terrainReady[idx]) {
        memset(tn, 0, sizeof(*tn));
        setupTerrainNoise(tn, wl->mc, 0);
        initTerrainNoise(tn, wl->seed, dim);
        wl->terrainReady[idx] = 1;
    }

    // flag=0 fills the whole column; the stop-flag variant only writes down to
    // the first solid block, so the surface is derived from the full mask here.
    generateRegion(tn, chunkX, chunkZ, 1, 1, (uint8_t (*)[]) solid, 0, cellCount, NULL, 0);

    if (heights) {
        for (int x = 0; x < 16; x++) {
            for (int z = 0; z < 16; z++) {
                const uint8_t *column = solid + (x * 16 + z) * height;
                int y = height - 1;
                while (y >= 0 && column[y] == 0)
                    y--;
                heights[x * 16 + z] = minY + y + 1;
            }
        }
    }

    if (info) {
        info[0] = height;
        info[1] = minY;
        info[2] = minY + height;
    }
    return 1;
}

/* ------------------------------------------------------------------ */
/* Structures                                                          */
/* ------------------------------------------------------------------ */

WL_API int wl_structure_count(void)
{
    return FEATURE_NUM;
}

WL_API int wl_structure_config(int type, int mc, int32_t *out)
{
    StructureConfig conf;
    memset(&conf, 0, sizeof(conf));
    if (!getStructureConfig(type, mc, &conf))
        return 0;
    out[0] = conf.salt;
    out[1] = conf.regionSize;
    out[2] = conf.chunkRange;
    out[3] = conf.dim;
    out[4] = (int32_t) (conf.rarity * 1000.0f);
    return 1;
}

WL_API int wl_structure_pos(int type, int mc, uint64_t seed, int regX, int regZ, int32_t *out)
{
    Pos p;
    if (!getStructurePos(type, mc, seed, regX, regZ, &p))
        return 0;
    out[0] = p.x;
    out[1] = p.z;
    return 1;
}

WL_API int wl_structure_viable(void *handle, int type, int x, int z)
{
    WLGen *wl = (WLGen *) handle;
    if (!wl || !wl->seeded)
        return 0;

    StructureConfig conf;
    memset(&conf, 0, sizeof(conf));
    if (!getStructureConfig(type, wl->mc, &conf))
        return 0;
    Generator *g = dimGenerator(wl, conf.dim);
    if (!g)
        return 0;
    return isViableStructurePos(type, g, x, z, 0);
}

WL_API int wl_strongholds(int mc, uint64_t seed, int32_t *out, int maxCount)
{
    if (maxCount <= 0)
        return 0;
    Generator g;
    setupGenerator(&g, mc, 0);
    applySeed(&g, DIM_OVERWORLD, seed);

    StrongholdIter sh;
    memset(&sh, 0, sizeof(sh));
    initFirstStronghold(&sh, mc, seed);

    int count = 0;
    while (count < maxCount) {
        int remaining = nextStronghold(&sh, &g);
        if (remaining < 0)
            break;
        out[count * 2] = sh.pos.x;
        out[count * 2 + 1] = sh.pos.z;
        count++;
        if (remaining == 0)
            break;
    }
    return count;
}

WL_API int wl_mineshafts(int mc, uint64_t seed, int cx0, int cz0, int cx1, int cz1, int32_t *out,
                         int maxCount)
{
    if (maxCount <= 0)
        return 0;
    return getMineshafts(mc, seed, cx0, cz0, cx1, cz1, (Pos *) out, maxCount);
}

WL_API int wl_spawn(void *handle, int32_t *out)
{
    WLGen *wl = (WLGen *) handle;
    if (!wl || !wl->seeded)
        return 0;
    Pos p = getSpawn(&wl->gen[dimIndex(DIM_OVERWORLD)]);
    out[0] = p.x;
    out[1] = p.z;
    return 1;
}

WL_API int wl_slime_chunk(uint64_t seed, int chunkX, int chunkZ)
{
    return isSlimeChunk(seed, chunkX, chunkZ);
}

/* ------------------------------------------------------------------ */
/* Ores                                                                */
/* ------------------------------------------------------------------ */

WL_API int wl_ore_count(void)
{
    return ORE_NUM;
}

WL_API const char *wl_ore_name(int index)
{
    return ore2str(index);
}

WL_API int wl_ore_dim(int index, int mc)
{
    OreConfig conf;
    memset(&conf, 0, sizeof(conf));
    if (!getOreConfig(index, mc, -1, &conf))
        return 1000;
    return conf.dim;
}

/*
 * Candidate ore block positions for one chunk and one ore type, as
 * [x, y, z] triples. These are generation candidates from Minecraft's own
 * ore placement; replacement and air-exposure checks are applied in JS.
 * Returns -1 if the ore type does not exist in this version.
 */
WL_API int wl_ores_in_chunk(void *handle, int oreIndex, int chunkX, int chunkZ, int32_t *out,
                            int maxPositions)
{
    WLGen *wl = (WLGen *) handle;
    if (!wl || !wl->seeded || oreIndex < 0 || oreIndex >= ORE_NUM)
        return -1;

    OreConfig conf;
    memset(&conf, 0, sizeof(conf));
    if (!getOreConfig(oreIndex, wl->mc, -1, &conf))
        return -1;

    Generator *g = dimGenerator(wl, conf.dim);
    if (!g)
        return 0;

    int biome = getBiomeForOreGen(g, chunkX, chunkZ, 64);
    if (!getOreConfig(oreIndex, wl->mc, biome, &conf))
        return -1;
    if (!isViableOreBiome(wl->mc, oreIndex, biome))
        return 0;

    const SurfaceNoise *sn = (wl->surfaceReady && conf.dim == DIM_OVERWORLD) ? &wl->surface : NULL;
    Pos3List list = generateOres(g, sn, &conf, chunkX, chunkZ);
    int count = list.size < maxPositions ? list.size : maxPositions;
    for (int i = 0; i < count; i++) {
        out[i * 3] = list.pos3s[i].x;
        out[i * 3 + 1] = list.pos3s[i].y;
        out[i * 3 + 2] = list.pos3s[i].z;
    }
    freePos3List(&list);
    return count;
}
