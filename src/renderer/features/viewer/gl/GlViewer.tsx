import { useEffect, useRef, useState } from 'react';
import type { Dimension, StructureMarker } from '../../../../shared/types';
import { STRUCTURES } from '../../../../shared/structures';
import type { ChunkTerrain } from '../../../engine/client';
import { useApp } from '../../../state/store';
import { provider } from '../../../world/provider';
import { grassTint } from '../../../world/materials';
import type { CameraMode, TextureInfo, ViewerStats } from '../types';
import { loadViewerAtlas } from '../textures';
import { buildChunkGeometry, type NeighborChunks } from '../terrain';
import { MAP_NETHER_CUT } from '../../map/mapPalette';
import {
  LOD_N,
  LOD_STATES,
  lodBiomeCanopy,
  lodBiomeFrozen,
  lodBiomeTopState,
  lodNodeKey,
  lodNodeOrigin,
  lodSize,
  lodVoxel,
  selectLodNodes,
  type LodDimension,
  type LodNodeRef,
} from './lodNode';
import { GlRenderer, cameraForward, type GlNodeMark, type GlTextureSet } from './glRenderer';

interface GlViewerProps {
  worldKey: string;
  dimension: Dimension;
  initialFocus: { x: number; y: number; z: number } | null;
  initialCenter: { x: number; z: number };
  caves: boolean;
  trees: boolean;
  mode: CameraMode;
  teleport: { x: number; y: number; z: number; nonce: number; near?: boolean } | null;
  onCreateWaypoint: (point: { x: number; y: number; z: number }) => void;
  onStats: (stats: ViewerStats) => void;
  onModeChange: (mode: CameraMode) => void;
  onTextureInfo?: (info: TextureInfo | null) => void;
}

/** 512-block tiles of 4-block height and biome samples. */
const TILE_BLOCKS = 512;
const TILE_SAMPLES = 128;
/** Wanted voxel size on screen, in CSS pixels; smaller voxels split the node. */
const WANTED_PIXELS = 12;
const PRUNE_NODES = 400;
const BUILD_BUDGET = 2;
const MAX_IN_FLIGHT = 3;
/** Keep the generator worker from being flooded with height grids. */
const MAX_TILE_REQUESTS = 10;
const LOD_SEA: Record<LodDimension, number> = { overworld: 63, nether: 32, end: 0 };
const LOD_FLUID: Record<LodDimension, 'water' | 'lava' | 'air'> = { overworld: 'water', nether: 'lava', end: 'air' };

interface TileData {
  heights: Float32Array;
  biomes: Int32Array;
  loaded: boolean;
  requested: boolean;
}

interface BuiltNode {
  ref: LodNodeRef;
  /** Total quad count (opaque and translucent). */
  count: number;
  water: number;
  yMin: number;
  yMax: number;
  yBase: number;
  used: number;
  /** Surface height per 32 x 32 column (LOD picking outside the Overworld). */
  heights: Float32Array;
}

type LodWorkerMessage =
  | {
      type: 'node';
      key: string;
      level: number;
      nx: number;
      nz: number;
      quads: ArrayBuffer;
      count: number;
      water: number;
      heights: ArrayBuffer;
      yMin: number;
      yMax: number;
      yBase: number;
      cached: boolean;
    }
  | { type: 'failed'; key: string; error: string };

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ControlLeft', 'ControlRight', 'KeyQ', 'KeyE']);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const OVERWORLD_HORIZON: [number, number, number] = [0.79, 0.88, 0.95];
const OVERWORLD_ZENITH: [number, number, number] = [0.38, 0.58, 0.82];
const DIM_SKY: Record<LodDimension, { horizon: [number, number, number]; zenith: [number, number, number] }> = {
  overworld: { horizon: OVERWORLD_HORIZON, zenith: OVERWORLD_ZENITH },
  nether: { horizon: [0.3, 0.12, 0.08], zenith: [0.16, 0.06, 0.05] },
  end: { horizon: [0.16, 0.12, 0.24], zenith: [0.05, 0.04, 0.1] },
};

export function GlViewer(props: GlViewerProps) {
  const { worldKey, dimension, initialFocus, initialCenter, mode, teleport, onTextureInfo } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const propsRef = useRef(props);
  propsRef.current = props;
  const onTextureInfoRef = useRef(onTextureInfo);
  onTextureInfoRef.current = onTextureInfo;
  const teleportRef = useRef(teleport);
  const requestLookRef = useRef<(() => void) | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Teleports come from the page HUD (a waypoint click, Fly there, Reset).
  useEffect(() => {
    if (teleport) teleportRef.current = teleport;
  }, [teleport]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setError(null);
    setLocked(false);

    const canvas = document.createElement('canvas');
    canvas.className = 'viewer-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Interactive WebGL2 view of the Minecraft world');
    container.appendChild(canvas);

    let renderer: GlRenderer;
    try {
      renderer = new GlRenderer(canvas);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not start WebGL 2.');
      return;
    }

    let alive = true;
    let raf = 0;
    const world = provider();
    const seedLod = world.kind === 'seed';
    const lodDim: LodDimension = dimension;
    const dimCut = lodDim === 'nether' ? MAP_NETHER_CUT : 0;
    const biomeNames = world.biomeNames;
    const spawn = world.spawn ?? { x: 0, z: 0 };
    const center = initialCenter ?? spawn;

    // ---- Camera ---------------------------------------------------------
    const cam = {
      x: initialFocus ? initialFocus.x + 12 : center.x,
      y: initialFocus ? initialFocus.y + 14 : 210,
      z: initialFocus ? initialFocus.z + 12 : center.z + 120,
      yaw: 0,
      pitch: initialFocus ? -0.35 : -0.3,
      speed: 26 * useApp.getState().settings.cameraSpeed,
      mode: modeRef.current,
      // Orbit state: distance from the target point.
      distance: 160,
      targetX: initialFocus ? initialFocus.x : center.x,
      targetY: initialFocus ? initialFocus.y : 80,
      targetZ: initialFocus ? initialFocus.z : center.z,
    };
    if (cam.mode === 'orbit') {
      cam.targetX = cam.x;
      cam.targetY = cam.y;
      cam.targetZ = cam.z;
    }
    const keys = new Set<string>();
    let dragging = false;
    let dragMoved = 0;
    let lastX = 0;
    let lastY = 0;
    let lastTeleportNonce = 0;

    const applyTeleport = (point: { x: number; y: number; z: number; near?: boolean }) => {
      if (point.near) {
        cam.x = point.x + 10;
        cam.y = point.y + 8;
        cam.z = point.z + 10;
        cam.yaw = Math.atan2(10, 10);
        cam.pitch = -0.5;
      } else {
        cam.x = point.x;
        cam.y = point.y + 24;
        cam.z = point.z + 34;
        cam.yaw = 0;
        cam.pitch = -0.45;
      }
      cam.targetX = point.x;
      cam.targetY = point.y;
      cam.targetZ = point.z;
    };

    // ---- Tiles (4-block height and biome samples) -----------------------
    const tiles = new Map<string, TileData>();
    let tilesPending = 0;
    const tileKey = (tx: number, tz: number) => `${tx}:${tz}`;
    const requestTile = (tx: number, tz: number) => {
      const key = tileKey(tx, tz);
      const existing = tiles.get(key);
      if (existing) {
        // A placeholder waits for room in the request queue; try again now.
        if (!existing.loaded && !existing.requested) startTile(key, existing, tx, tz);
        return existing;
      }
      const tile: TileData = { heights: new Float32Array(0), biomes: new Int32Array(0), loaded: false, requested: false };
      tiles.set(key, tile);
      startTile(key, tile, tx, tz);
      return tile;
    };
    const startTile = (key: string, tile: TileData, tx: number, tz: number) => {
      if (tile.loaded || tile.requested || tilesPending >= MAX_TILE_REQUESTS) return;
      tile.requested = true;
      tilesPending++;
      const originX = tx * TILE_BLOCKS;
      const originZ = tz * TILE_BLOCKS;
      void Promise.all([
        world.heights(originX >> 2, originZ >> 2, TILE_SAMPLES, TILE_SAMPLES),
        world.biomes(originX, originZ, TILE_SAMPLES, TILE_SAMPLES),
      ])
        .then(([heights, biomes]) => {
          tilesPending = Math.max(0, tilesPending - 1);
          if (!alive) return;
          tile.heights = heights;
          tile.biomes = biomes;
          tile.loaded = true;
        })
        .catch(() => {
          tilesPending = Math.max(0, tilesPending - 1);
          if (tiles.get(key) === tile) tiles.delete(key);
        });
    };
    const readTile = (tx: number, tz: number): TileData | null => {
      const tile = tiles.get(tileKey(tx, tz));
      return tile && tile.loaded ? tile : null;
    };
    const surfaceAt = (x: number, z: number): number | null => {
      const cx = Math.floor(x / 4);
      const cz = Math.floor(z / 4);
      const tx = Math.floor((cx * 4) / TILE_BLOCKS);
      const tz = Math.floor((cz * 4) / TILE_BLOCKS);
      const tile = readTile(tx, tz);
      if (!tile) return null;
      const ix = clamp(cx - tx * TILE_SAMPLES, 0, TILE_SAMPLES - 1);
      const iz = clamp(cz - tz * TILE_SAMPLES, 0, TILE_SAMPLES - 1);
      const h = tile.heights[iz * TILE_SAMPLES + ix];
      return Number.isFinite(h) ? h : null;
    };

    // ---- LOD nodes ------------------------------------------------------
    const nodes = new Map<string, BuiltNode>();
    const inFlight = new Set<string>();
    const blocked = new Set<string>();
    let frameNo = 0;
    let drawKeys: string[] = [];
    let nodeMarks: Record<string, GlNodeMark> = {};
    let want: LodNodeRef[] = [];
    let lastSchedule = 0;
    let lastPlan = { x: Number.NaN, z: Number.NaN };
    let coverR = 0;

    // Biome tables for the LOD worker: top block, canopy and ice per biome.
    const topStateTable = new Uint8Array(256);
    const canopyTable = new Uint8Array(256).fill(255);
    const frozenTable = new Uint8Array(256);
    for (let biome = 0; biome < 256; biome++) {
      const name = biomeNames[biome] ?? '';
      topStateTable[biome] = lodBiomeTopState(name, lodDim);
      const canopyState = lodBiomeCanopy(name, lodDim);
      canopyTable[biome] = canopyState < 0 ? 255 : canopyState;
      frozenTable[biome] = lodBiomeFrozen(name) ? 1 : 0;
    }

    // ---- LOD worker and cache -------------------------------------------
    // Node meshes build off the main thread and land in IndexedDB, so a
    // revisit costs a cache read instead of a fresh density sampling.
    let lodWorker: Worker | null = null;
    try {
      lodWorker = new Worker(new URL('./lod.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      lodWorker = null;
    }
    if (lodWorker) {
      const worker = lodWorker;
      worker.postMessage({
        type: 'init',
        version: world.version ?? '',
        seedText: world.seed ?? '0',
        dim: lodDim,
        cutY: dimCut,
        seaLevel: LOD_SEA[lodDim],
        defaultFluid: LOD_FLUID[lodDim],
        topStates: Array.from(topStateTable),
        canopy: Array.from(canopyTable),
        frozen: Array.from(frozenTable),
        biomeNames: biomeNames.slice(),
      });
      worker.onmessage = (event: MessageEvent<LodWorkerMessage>) => {
        if (!alive || lodWorker !== worker) return;
        const message = event.data;
        if (message.type === 'failed') {
          inFlight.delete(message.key);
          blocked.add(message.key);
          return;
        }
        inFlight.delete(message.key);
        blocked.delete(message.key);
        renderer.upload(message.key, new Uint32Array(message.quads), message.count, message.water, {
          yBase: message.yBase,
          minY: message.yMin,
          maxY: message.yMax,
        });
        nodes.set(message.key, {
          ref: { level: message.level, nx: message.nx, nz: message.nz },
          count: message.count,
          water: message.water,
          yMin: message.yMin,
          yMax: message.yMax,
          yBase: message.yBase,
          used: frameNo,
          heights: new Float32Array(message.heights),
        });
      };
      worker.onerror = () => {
        if (lodWorker === worker) lodWorker = null;
        inFlight.clear();
      };
    }

    const pruneNodes = () => {
      if (nodes.size <= PRUNE_NODES) return;
      const drawSet = new Set(drawKeys);
      const sorted = [...nodes.values()].sort((a, b) => a.used - b.used);
      // Drawn nodes are never evicted, so a wide view can hold more than
      // PRUNE_NODES; this trims the unused backlog back under it.
      const remove = Math.max(1, nodes.size - Math.floor(PRUNE_NODES * 0.8));
      let removed = 0;
      for (let i = 0; i < sorted.length && removed < remove; i++) {
        const entry = sorted[i];
        const key = lodNodeKey(entry.ref);
        if (drawSet.has(key)) continue;
        renderer.remove(key);
        nodes.delete(key);
        removed++;
      }
    };

    const rectDistance = (x: number, z: number, x0: number, z0: number, size: number) =>
      Math.hypot(Math.max(x0 - x, 0, x - x0 - size), Math.max(z0 - z, 0, z - z0 - size));

    // Surface height from the finest built LOD node covering (x, z). Used for
    // picking in the Nether and End, where Overworld height tiles do not apply.
    const lodSurfaceAt = (x: number, z: number): number | null => {
      let best: { node: BuiltNode; i: number; k: number } | null = null;
      for (const node of nodes.values()) {
        const s = lodVoxel(node.ref.level);
        const size = LOD_N * s;
        const x0 = node.ref.nx * size;
        const z0 = node.ref.nz * size;
        if (x < x0 || z < z0 || x >= x0 + size || z >= z0 + size) continue;
        if (!best || s < lodVoxel(best.node.ref.level)) {
          best = { node, i: Math.floor((x - x0) / s), k: Math.floor((z - z0) / s) };
        }
      }
      if (!best) return null;
      const h = best.node.heights[best.k * LOD_N + best.i];
      return Number.isFinite(h) ? h : null;
    };

    const nodeFullyCovered = (ref: LodNodeRef): boolean => {
      if (ref.level > 1) return false;
      const S = lodSize(ref.level);
      const x0 = ref.nx * S;
      const z0 = ref.nz * S;
      if (rectDistance(cam.x, cam.z, x0, z0, S) > coverR) return false;
      const chunks = S / 16;
      for (let cz = ref.nz * chunks; cz < ref.nz * chunks + chunks; cz++) {
        for (let cx = ref.nx * chunks; cx < ref.nx * chunks + chunks; cx++) {
          if (!builtChunks.has(chunkKeyOf(cx, cz))) return false;
        }
      }
      return true;
    };

    const planLod = (now: number) => {
      const perf = useApp.getState().settings.performance;
      if (!seedLod || !perf.distantTerrain) {
        drawKeys = [];
        nodeMarks = {};
        want = [];
        lastSchedule = now;
        return;
      }
      const far = clamp(perf.farDistance, 512, 2048);
      const height = Math.max(1, container.clientHeight);
      const fov = 70;
      const pxScale = height / (2 * Math.tan(((fov * Math.PI) / 180) / 2));
      coverR = Math.max(2, Math.min(14, perf.renderDistance)) * 16;
      // Height tiles for camera placement and waypoint picking (Overworld).
      if (dimension === 'overworld') {
        const ctx = Math.floor(cam.x / TILE_BLOCKS);
        const ctz = Math.floor(cam.z / TILE_BLOCKS);
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) requestTile(ctx + dx, ctz + dz);
      }
      const selection = selectLodNodes({
        camera: cam,
        target: { x: cam.x, z: cam.z },
        far,
        splitK: pxScale / WANTED_PIXELS,
        built: (ref) => {
          const node = nodes.get(lodNodeKey(ref));
          return node ? { y0: node.yMin, y1: node.yMax } : null;
        },
        covered: nodeFullyCovered,
      });
      drawKeys = selection.draw.map((ref) => lodNodeKey(ref));
      for (const ref of selection.draw) {
        const node = nodes.get(lodNodeKey(ref));
        if (node) node.used = frameNo;
      }
      want = selection.want.sort((a, b) => {
        const oa = lodNodeOrigin(a);
        const ob = lodNodeOrigin(b);
        const da = rectDistance(cam.x, cam.z, oa.x, oa.z, oa.size);
        const db = rectDistance(cam.x, cam.z, ob.x, ob.z, ob.size);
        return da - db || a.level - b.level;
      });
      // Node walls where the same-level neighbour is not drawn, skirts next
      // to the exact chunk coverage, and the sink of coarse stand-ins.
      const picked = new Set(drawKeys);
      const marks: Record<string, GlNodeMark> = {};
      for (const ref of selection.draw) {
        const key = lodNodeKey(ref);
        const S = lodSize(ref.level);
        const x0 = ref.nx * S;
        const z0 = ref.nz * S;
        const rd = rectDistance(cam.x, cam.z, x0, z0, S);
        const edges =
          (picked.has(lodNodeKey({ level: ref.level, nx: ref.nx + 1, nz: ref.nz })) ? 0 : 1) |
          (picked.has(lodNodeKey({ level: ref.level, nx: ref.nx - 1, nz: ref.nz })) ? 0 : 2) |
          (picked.has(lodNodeKey({ level: ref.level, nx: ref.nx, nz: ref.nz + 1 })) ? 0 : 4) |
          (picked.has(lodNodeKey({ level: ref.level, nx: ref.nx, nz: ref.nz - 1 })) ? 0 : 8) |
          (ref.level <= 2 && rd < coverR + 32 ? 16 : 0);
        const sinkX = ref.level >= 1 && rd < coverR ? lodVoxel(ref.level) / 2 + 1 : 0;
        marks[key] = { edges, sinkX, sinkY: coverR };
      }
      nodeMarks = marks;
      lastSchedule = now;
    };

    const processWant = () => {
      if (!lodWorker || want.length === 0) {
        pruneNodes();
        return;
      }
      const jobs: { key: string; level: number; nx: number; nz: number }[] = [];
      let attempts = 0;
      for (const ref of want) {
        if (jobs.length >= BUILD_BUDGET || attempts >= 24 || inFlight.size + jobs.length >= MAX_IN_FLIGHT) break;
        const key = lodNodeKey(ref);
        if (nodes.has(key) || inFlight.has(key) || blocked.has(key)) continue;
        attempts++;
        inFlight.add(key);
        jobs.push({ key, level: ref.level, nx: ref.nx, nz: ref.nz });
      }
      if (jobs.length > 0) lodWorker.postMessage({ type: 'build', jobs });
      pruneNodes();
    };

    // ---- Full-detail chunks ---------------------------------------------
    const chunkData = new Map<string, ChunkTerrain>();
    const chunkInFlight = new Set<string>();
    const chunkMissing = new Map<string, number>();
    const chunkDirty = new Set<string>();
    const builtChunks = new Map<string, { triangles: number }>();
    /** Per-chunk draw time (s + 1) for the 128 x 128 coverage texture. */
    const chunkCoverage = new Float32Array(128 * 128);
    let coverageVersion = 0;
    let chunkQueue: { cx: number; cz: number; distance: number }[] = [];
    let chunkTriangles = 0;
    let lastChunkPlan = { x: Number.NaN, z: Number.NaN, at: -1e9 };
    let lastCaves = propsRef.current.caves;
    let lastTrees = propsRef.current.trees;
    let chunkSettled = false;
    let geodes: StructureMarker[] = [];
    let mineshafts: StructureMarker[] = [];
    let structures: StructureMarker[] = [];
    let lastFeatures = { x: Number.NaN, z: Number.NaN, at: -1e9 };
    let featureKey = '';
    const chunkKeyOf = (cx: number, cz: number) => `${cx},${cz}`;

    const dropChunk = (key: string) => {
      const built = builtChunks.get(key);
      if (!built) return;
      renderer.removeChunk(key);
      chunkTriangles -= built.triangles;
      builtChunks.delete(key);
      const [dcx, dcz] = key.split(',').map(Number);
      chunkCoverage[((dcz & 127) << 7) | (dcx & 127)] = 0;
      coverageVersion++;
    };

    const buildChunk = (cx: number, cz: number) => {
      const key = chunkKeyOf(cx, cz);
      const data = chunkData.get(key);
      if (!data) return;
      const neighbors: NeighborChunks = {
        negX: chunkData.get(chunkKeyOf(cx - 1, cz)),
        posX: chunkData.get(chunkKeyOf(cx + 1, cz)),
        negZ: chunkData.get(chunkKeyOf(cx, cz - 1)),
        posZ: chunkData.get(chunkKeyOf(cx, cz + 1)),
      };
      const geometry = buildChunkGeometry(data, neighbors, biomeNames, dimension, {
        caves: propsRef.current.caves,
        seed: world.seed,
        atlas,
        trees: propsRef.current.trees,
        geodes,
        mineshafts,
        structures,
      });
      renderer.uploadChunk(key, geometry.solid, geometry.water, cx * 16, cz * 16);
      const previous = builtChunks.get(key);
      if (previous) chunkTriangles -= previous.triangles;
      chunkTriangles += geometry.triangles;
      builtChunks.set(key, { triangles: geometry.triangles });
      chunkCoverage[((cz & 127) << 7) | (cx & 127)] = performance.now() / 1000 + 1;
      coverageVersion++;
      // The LOD settle handles seed Overworlds; other worlds settle on their
      // first full-detail chunk under the camera.
      if (!chunkSettled && !initialFocus && cx === Math.floor(cam.x / 16) && cz === Math.floor(cam.z / 16) && Number.isFinite(geometry.surfaceAverage)) {
        chunkSettled = true;
        cam.y = geometry.surfaceAverage + 14;
        cam.pitch = -0.25;
      }
    };

    const markChunkDirty = (cx: number, cz: number) => {
      const key = chunkKeyOf(cx, cz);
      if (chunkData.has(key)) chunkDirty.add(key);
    };
    const rebuildAround = (cx: number, cz: number) => {
      markChunkDirty(cx, cz);
      markChunkDirty(cx - 1, cz);
      markChunkDirty(cx + 1, cz);
      markChunkDirty(cx, cz - 1);
      markChunkDirty(cx, cz + 1);
    };
    const rebuildAllChunks = () => {
      for (const key of chunkData.keys()) chunkDirty.add(key);
    };

    const requestChunk = (cx: number, cz: number) => {
      const key = chunkKeyOf(cx, cz);
      if (chunkData.has(key) || chunkInFlight.has(key)) return;
      const until = chunkMissing.get(key);
      if (until && until > performance.now()) return;
      const bounds = world.bounds?.();
      if (bounds && (cx < bounds.minChunkX || cx > bounds.maxChunkX || cz < bounds.minChunkZ || cz > bounds.maxChunkZ)) {
        chunkMissing.set(key, performance.now() + 20000);
        return;
      }
      chunkInFlight.add(key);
      void world
        .terrain(dimension, [{ cx, cz }])
        .then((chunks) => {
          if (!alive) return;
          chunkInFlight.delete(key);
          const chunk = chunks[0];
          if (!chunk) {
            chunkMissing.set(key, performance.now() + 20000);
            return;
          }
          chunkData.set(key, chunk);
          setError(null);
          rebuildAround(cx, cz);
        })
        .catch((caught: unknown) => {
          if (!alive) return;
          chunkInFlight.delete(key);
          chunkMissing.set(key, performance.now() + 15000);
          if (builtChunks.size === 0) {
            setError(caught instanceof Error ? caught.message : 'Terrain generation failed.');
          }
        });
    };

    const planChunks = (now: number) => {
      const perf = useApp.getState().settings.performance;
      const radius = Math.max(2, Math.min(14, perf.renderDistance));
      const centerCx = Math.floor(cam.x / 16);
      const centerCz = Math.floor(cam.z / 16);
      for (const key of [...builtChunks.keys()]) {
        const [cx, cz] = key.split(',').map(Number);
        if (Math.hypot(cx - centerCx, cz - centerCz) > radius + 1.5) dropChunk(key);
      }
      for (const key of [...chunkData.keys()]) {
        const [cx, cz] = key.split(',').map(Number);
        if (Math.hypot(cx - centerCx, cz - centerCz) > radius + 2.5) chunkData.delete(key);
      }
      chunkQueue = [];
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (Math.hypot(dx, dz) > radius) continue;
          const cx = centerCx + dx;
          const cz = centerCz + dz;
          if (chunkData.has(chunkKeyOf(cx, cz))) continue;
          chunkQueue.push({ cx, cz, distance: Math.hypot(dx, dz) });
        }
      }
      chunkQueue.sort((a, b) => a.distance - b.distance);
      lastChunkPlan = { x: cam.x, z: cam.z, at: now };
    };

    const processChunks = () => {
      const perf = useApp.getState().settings.performance;
      const requestBudget = Math.max(1, Math.min(8, perf.chunkBudgetPerFrame));
      for (let i = 0; i < requestBudget && chunkQueue.length > 0; i++) {
        const next = chunkQueue.shift();
        if (next) requestChunk(next.cx, next.cz);
      }
      const buildBudget = Math.max(1, Math.min(4, perf.chunkBudgetPerFrame));
      for (let i = 0; i < buildBudget && chunkDirty.size > 0; i++) {
        const key = chunkDirty.values().next().value as string | undefined;
        if (!key) break;
        chunkDirty.delete(key);
        const [cx, cz] = key.split(',').map(Number);
        buildChunk(cx, cz);
      }
    };

    const fetchFeatures = (now: number) => {
      if (world.kind !== 'seed') return;
      if (now - lastFeatures.at < 2500) return;
      if (Number.isFinite(lastFeatures.x) && Math.hypot(cam.x - lastFeatures.x, cam.z - lastFeatures.z) < 128) return;
      lastFeatures = { x: cam.x, z: cam.z, at: now };
      const radius = Math.max(192, useApp.getState().settings.performance.renderDistance * 16 * 1.4);
      const structureTypes = STRUCTURES.filter((entry) => entry.dimension === dimension).map((entry) => entry.type);
      void Promise.all([
        world.structures({ dimension, types: [17], centerX: cam.x, centerZ: cam.z, radiusBlocks: radius * 1.25, limit: 80 }),
        world.structures({ dimension, types: [15], centerX: cam.x, centerZ: cam.z, radiusBlocks: radius * 1.25, limit: 40 }),
        world.structures({ dimension, types: structureTypes, centerX: cam.x, centerZ: cam.z, radiusBlocks: radius * 1.25, limit: 80 }),
      ])
        .then(([geodeList, shaftList, previewList]) => {
          if (!alive) return;
          const nextKey = [...geodeList, ...shaftList, ...previewList]
            .map((structure) => `${structure.id}:${structure.y ?? 0}`)
            .sort()
            .join('|');
          if (nextKey === featureKey) return;
          featureKey = nextKey;
          geodes = geodeList;
          mineshafts = shaftList;
          structures = previewList.filter((structure) => structure.key !== 'geode' && structure.key !== 'mineshaft');
          rebuildAllChunks();
        })
        .catch(() => undefined);
    };

    // ---- Textures -------------------------------------------------------
    let atlas: Awaited<ReturnType<typeof loadViewerAtlas>> | null = null;
    let atlasToken = 0;
    const makeTextureSet = (loaded: NonNullable<typeof atlas>): GlTextureSet => {
      const layerOf = new Map<string, number>();
      const images: (HTMLCanvasElement | null)[] = [];
      const layerFor = (name: string | undefined): number => {
        if (!name) return -1;
        const existing = layerOf.get(name);
        if (existing != null) return existing;
        const image = loaded.tileImage(name);
        const layer = images.length;
        images.push(image);
        layerOf.set(name, layer);
        return layer;
      };
      const stateLayers = new Int32Array(192);
      const overlayLayers = new Int32Array(192).fill(-1);
      const stateTint = new Uint8Array(64);
      LOD_STATES.forEach((state, index) => {
        stateLayers[index * 3] = Math.max(0, layerFor(state.top));
        stateLayers[index * 3 + 1] = Math.max(0, layerFor(state.side));
        stateLayers[index * 3 + 2] = Math.max(0, layerFor(state.bottom));
        if (state.overlay) overlayLayers[index * 3 + 1] = layerFor(state.overlay);
        stateTint[index] = state.name === 'water' ? 3 : state.tint === 'grass' ? 1 : state.tint === 'foliage' ? 2 : 0;
      });
      const tint = new Uint8Array(256 * 4);
      for (let biome = 0; biome < 256; biome++) {
        const rgb = grassTint(biomeNames[biome] ?? '');
        tint[biome * 4] = rgb[0];
        tint[biome * 4 + 1] = rgb[1];
        tint[biome * 4 + 2] = rgb[2];
        tint[biome * 4 + 3] = 255;
      }
      return { images, stateLayers, overlayLayers, stateTint, tint, animation: loaded.animation };
    };

    const loadAtlas = () => {
      const token = ++atlasToken;
      // Real block textures of this world's Minecraft version, from the user's
      // own installation.
      void loadViewerAtlas(world.version)
        .then((loaded) => {
          if (!alive || token !== atlasToken) {
            loaded.dispose();
            return;
          }
          const previous = atlas;
          atlas = loaded;
          renderer.setTextures(makeTextureSet(loaded));
          renderer.setAtlas(loaded.canvas, loaded.columns, loaded.rows);
          // Chunks built before the atlas had no real UVs; rebuild them.
          rebuildAllChunks();
          previous?.dispose();
          onTextureInfoRef.current?.({ label: loaded.label, source: loaded.source });
        })
        .catch(() => {
          if (!alive || token !== atlasToken) return;
          onTextureInfoRef.current?.({ label: 'Textures unavailable', source: null });
        });
    };
    loadAtlas();

    // ---- Input ----------------------------------------------------------
    const look = (dx: number, dy: number) => {
      const sensitivity = 0.0024;
      const invert = useApp.getState().settings.invertY ? -1 : 1;
      cam.yaw -= dx * sensitivity;
      cam.pitch -= dy * sensitivity * invert;
      cam.pitch = clamp(cam.pitch, -1.45, 1.45);
    };

    const pickTarget = (): { x: number; y: number; z: number } | null => {
      const fwd = cameraForward(cam.yaw, cam.pitch);
      for (let step = 2; step < 260; step += 1) {
        const x = cam.x + fwd[0] * step;
        const y = cam.y + fwd[1] * step;
        const z = cam.z + fwd[2] * step;
        const h = surfaceAt(x, z) ?? lodSurfaceAt(x, z);
        if (h == null) continue;
        const top = Math.max(h + 1, LOD_SEA[lodDim]);
        if (y <= top && y >= top - 6) return { x: Math.floor(x), y: Math.floor(top), z: Math.floor(z) };
      }
      return null;
    };

    const onPointerDown = (event: PointerEvent) => {
      canvas.focus();
      if (event.button === 2) {
        event.preventDefault();
        requestLook();
        return;
      }
      if (event.button !== 0) return;
      dragging = true;
      dragMoved = 0;
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (document.pointerLockElement === canvas) {
        look(event.movementX, event.movementY);
        return;
      }
      if (!dragging) return;
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      dragMoved += Math.abs(dx) + Math.abs(dy);
      if (cam.mode === 'orbit') {
        cam.yaw -= dx * 0.005;
        cam.pitch = clamp(cam.pitch - dy * 0.004, -1.3, 1.3);
      } else {
        look(dx * 2.2, dy * 2.2);
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      if (document.pointerLockElement === canvas) return;
      if (dragging && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      const wasClick = dragging && dragMoved < 5 && event.button === 0;
      dragging = false;
      if (!wasClick) return;
      const hit = pickTarget();
      if (hit) propsRef.current.onCreateWaypoint(hit);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (cam.mode === 'orbit') cam.distance = clamp(cam.distance * Math.exp(event.deltaY * 0.0012), 6, 900);
      else cam.speed = clamp(cam.speed * Math.exp(-event.deltaY * 0.0012), 2, 320);
    };
    const onContextMenu = (event: Event) => event.preventDefault();
    const requestLook = () => {
      if (cam.mode !== 'fly') return;
      try {
        const result = canvas.requestPointerLock() as unknown;
        if (result && typeof (result as Promise<void>).catch === 'function') (result as Promise<void>).catch(() => undefined);
      } catch {
        /* dragging still looks around */
      }
    };
    requestLookRef.current = requestLook;
    const onLockChange = () => {
      const next = document.pointerLockElement === canvas;
      if (alive) setLocked(next);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (MOVE_KEYS.has(event.code)) {
        keys.add(event.code);
        if (event.code === 'Space') event.preventDefault();
      }
      if (event.code === 'KeyO') {
        const next: CameraMode = cam.mode === 'fly' ? 'orbit' : 'fly';
        setMode(next);
        event.preventDefault();
      }
      if (event.code === 'KeyR') {
        cam.x = spawn.x;
        cam.y = 96;
        cam.z = spawn.z + 46;
        cam.yaw = 0;
        cam.pitch = -0.22;
        cam.targetX = spawn.x;
        cam.targetZ = spawn.z;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => keys.delete(event.code);
    const onBlur = () => keys.clear();

    const setMode = (next: CameraMode) => {
      if (cam.mode === next) return;
      if (next === 'orbit') {
        if (document.pointerLockElement === canvas) document.exitPointerLock();
        cam.targetX = cam.x;
        cam.targetY = cam.y;
        cam.targetZ = cam.z;
        cam.distance = 90;
      }
      cam.mode = next;
      propsRef.current.onModeChange(next);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('pointerlockchange', onLockChange);

    const resize = () => {
      const width = container.clientWidth || 1;
      const height = container.clientHeight || 1;
      renderer.resize(width, height, Math.min(window.devicePixelRatio || 1, useApp.getState().settings.performance.maxPixelRatio));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    // ---- Frame loop -----------------------------------------------------
    let last = performance.now();
    let frames = 0;
    let fpsWindow = 0;
    let fps = 0;
    let statsTimer = 0;
    let settled = false;
    const tmpForward: [number, number, number] = [0, 0, 0];

    const frame = (now: number) => {
      if (!alive) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      frameNo++;

      if (useApp.getState().settings.performance) {
        // keep the canvas in step with pixel ratio changes
        const ratio = Math.min(window.devicePixelRatio || 1, useApp.getState().settings.performance.maxPixelRatio);
        if (Math.abs(canvas.width / Math.max(1, container.clientWidth) - ratio) > 0.02) resize();
      }

      // Teleports from the page HUD.
      const pendingTeleport = teleportRef.current;
      if (pendingTeleport && pendingTeleport.nonce !== lastTeleportNonce) {
        lastTeleportNonce = pendingTeleport.nonce;
        applyTeleport(pendingTeleport);
      }
      if (propsRef.current.mode !== cam.mode) setMode(propsRef.current.mode);

      // Movement.
      tmpForward[0] = -Math.sin(cam.yaw) * Math.cos(cam.pitch);
      tmpForward[1] = Math.sin(cam.pitch);
      tmpForward[2] = -Math.cos(cam.yaw) * Math.cos(cam.pitch);
      const fwd = tmpForward;
      const rightX = Math.cos(cam.yaw);
      const rightZ = -Math.sin(cam.yaw);
      let mx = 0;
      let my = 0;
      let mz = 0;
      if (keys.has('KeyW')) { mx += fwd[0]; my += fwd[1]; mz += fwd[2]; }
      if (keys.has('KeyS')) { mx -= fwd[0]; my -= fwd[1]; mz -= fwd[2]; }
      if (keys.has('KeyD')) { mx += rightX; mz += rightZ; }
      if (keys.has('KeyA')) { mx -= rightX; mz -= rightZ; }
      if (keys.has('Space')) my += 1;
      if (keys.has('ControlLeft') || keys.has('ControlRight')) my -= 1;
      const moving = mx !== 0 || my !== 0 || mz !== 0;
      if (moving) {
        const len = Math.hypot(mx, my, mz) || 1;
        const step = (cam.speed * dt) / len;
        if (cam.mode === 'orbit') {
          cam.targetX += mx * step;
          cam.targetY += my * step;
          cam.targetZ += mz * step;
        } else {
          cam.x += mx * step;
          cam.y += my * step;
          cam.z += mz * step;
        }
      }
      if (cam.mode === 'orbit') {
        const cp = Math.cos(cam.pitch);
        cam.x = cam.targetX - Math.sin(cam.yaw) * cp * cam.distance;
        cam.y = cam.targetY - Math.sin(cam.pitch) * cam.distance;
        cam.z = cam.targetZ - Math.cos(cam.yaw) * cp * cam.distance;
      }

      if (propsRef.current.caves !== lastCaves || propsRef.current.trees !== lastTrees) {
        lastCaves = propsRef.current.caves;
        lastTrees = propsRef.current.trees;
        rebuildAllChunks();
      }

      if (now - lastSchedule > 150 || Math.hypot(cam.x - lastPlan.x, cam.z - lastPlan.z) > 16) {
        lastPlan = { x: cam.x, z: cam.z };
        planLod(now);
      }
      processWant();

      if (now - lastChunkPlan.at > 800 || Math.hypot(cam.x - lastChunkPlan.x, cam.z - lastChunkPlan.z) > 24) {
        planChunks(now);
      }
      processChunks();
      fetchFeatures(now);

      // Once the first 4-block tile under the camera is in, lift the camera
      // clear of the ground. The first frames can still be inside a hill
      // before that, because heights are fetched asynchronously.
      if (!settled) {
        const ground = surfaceAt(cam.x, cam.z);
        if (ground != null) {
          settled = true;
          // Drop to a first-person height once the ground is known. The
          // opening frames are high so the camera is never inside a hill
          // while the height tiles stream in.
          if (!initialFocus) {
            cam.y = ground + 34;
            cam.pitch = -0.18;
          } else if (cam.y < ground + 16) {
            cam.y = ground + 40;
          }
        }
      }

      const perf = useApp.getState().settings.performance;
      const far = seedLod && perf.distantTerrain ? clamp(perf.farDistance, 512, 2048) : 512;
      const width = container.clientWidth || 1;
      const height = container.clientHeight || 1;
      const sky = DIM_SKY[lodDim];
      renderer.draw({
        camera: { x: cam.x, y: cam.y, z: cam.z, yaw: cam.yaw, pitch: cam.pitch, fov: 70, aspect: width / height },
        target: { x: cam.x, z: cam.z },
        near: 0.4,
        fogNear: far * 0.55,
        fogFar: far * 0.98,
        fogColor: sky.horizon,
        horizon: sky.horizon,
        zenith: sky.zenith,
        seaLevel: LOD_SEA[lodDim],
        vertexClampY: lodDim === 'nether' ? dimCut + 1 : undefined,
        nodes: drawKeys,
        nodeMarks,
        coverage: chunkCoverage,
        coverageVersion,
        chunks: [...builtChunks.keys()],
        time: now / 1000,
      });

      frames++;
      fpsWindow += dt;
      if (fpsWindow >= 0.5) {
        fps = frames / fpsWindow;
        frames = 0;
        fpsWindow = 0;
      }
      statsTimer += dt;
      if (statsTimer >= 0.4) {
        statsTimer = 0;
        let drawnQuads = 0;
        let drawnNodes = 0;
        for (const key of drawKeys) {
          const node = nodes.get(key);
          if (!node) continue;
          drawnQuads += node.count;
          drawnNodes++;
        }
        const stats: ViewerStats = {
          chunks: builtChunks.size,
          triangles: chunkTriangles + drawnQuads * 2,
          fps,
          pending: chunkQueue.length + chunkDirty.size + Math.max(0, want.length - inFlight.size),
          x: cam.x,
          y: cam.y,
          z: cam.z,
          speed: cam.speed,
          mode: cam.mode,
          verifiedChunks: 0,
          lodTiles: drawnNodes,
          lodTriangles: drawnQuads * 2,
        };
        propsRef.current.onStats(stats);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerlockchange', onLockChange);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      tiles.clear();
      nodes.clear();
      lodWorker?.terminate();
      lodWorker = null;
      requestLookRef.current = null;
      atlas?.dispose();
      renderer.dispose();
      canvas.remove();
    };
    // The scene is rebuilt only when the world or dimension changes; every
    // callback is read through propsRef so new closures never restart it.
  }, [worldKey, dimension]);

  return (
    <div className="viewer-stage" ref={containerRef}>
      {!error && !locked && mode === 'fly' && (
        <button className="viewer-look-hint" onClick={() => requestLookRef.current?.()} type="button">
          <span className="viewer-look-mouse" aria-hidden="true" />
          <span>
            Click to look around
            <span className="viewer-look-sub">Drag to look too · Esc releases the mouse</span>
          </span>
        </button>
      )}
      {locked && <div className="viewer-crosshair" aria-hidden="true" />}
      {locked && (
        <div className="viewer-look-state">
          Mouse look · <kbd>Esc</kbd> to release
        </div>
      )}
      {error && (
        <div className="viewer-overlay">
          <div className="viewer-overlay-card">
            <strong>3D view unavailable</strong>
            <p className="hint">{error}</p>
          </div>
        </div>
      )}
      <div className="viewer-renderer-badge">WebGL2 renderer</div>
    </div>
  );
}

