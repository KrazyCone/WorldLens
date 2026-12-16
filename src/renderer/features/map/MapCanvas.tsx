import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import type { Dimension, ImportedChunkSummary, LivePlayer, StructureMarker, Waypoint } from '../../../shared/types';
import { STRUCTURES } from '../../../shared/structures';
import type { WorldProvider } from '../../world/provider';
import { useApp } from '../../state/store';
import { MAP_TILE, mapLevels, type ChunkBitmapStore, type TileManager } from './tiles';
import { mapAlpha } from './mapPalette';
import {
  cameraFor,
  cachedOres,
  cachedSlime,
  mapSessionFor,
  saveCamera,
  structureScanCovers,
  type MapSession,
  type OrePoint,
} from './mapSession';
import './map.css';

export interface HoverInfo {
  x: number;
  z: number;
  y: number | null;
  biome: string;
  biomeId: number | null;
  chunkX: number;
  chunkZ: number;
  structure?: string;
}

export interface MapViewport {
  centerX: number;
  centerZ: number;
  scale: number;
}

export interface MapCanvasHandle {
  /** Pan to a point; the move eases unless `instant` is true. */
  centerOn: (x: number, z: number, scale?: number, instant?: boolean) => void;
  zoomBy: (factor: number) => void;
  getViewport: () => MapViewport;
  getCursor: () => { x: number; z: number };
  /** Throw away the cached structure scan and search this area again. */
  rescanStructures: () => void;
  /** The map is about to open 3D at block detail: reopen at a wide zoom next time. */
  prepareHandoff: () => void;
}

interface Props {
  provider: WorldProvider;
  dimension: Dimension;
  layers: Record<string, boolean>;
  waypoints: Waypoint[];
  players: LivePlayer[];
  selectedStructure: StructureMarker | null;
  onHover: (info: HoverInfo | null) => void;
  onViewport: (viewport: MapViewport) => void;
  onSelectStructure: (structure: StructureMarker | null) => void;
  onSelectWaypoint: (waypoint: Waypoint | null) => void;
  onRequestWaypoint: (x: number, z: number) => void;
  onError: (message: string) => void;
  onLoadingChange: (loading: boolean) => void;
  onCounts: (counts: { structures: number; ores: number }) => void;
  onStructures: (structures: StructureMarker[]) => void;
}

const STRUCTURE_COLORS = new Map(STRUCTURES.map((entry) => [entry.type, entry.color]));
const DIM_Y: Record<Dimension, number> = { overworld: 63, nether: 32, end: 0 };
const MIN_SCALE = 1;
const MAX_SCALE = 64;
const WORLD_LIMIT = 29_999_984;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** 64 blocks of 4-block generator samples for the seed world column cache. */
const SEED_CELL = 64;
const SEED_SAMPLES = 16;

interface SeedCell {
  heights?: Float32Array;
  biomes?: Int32Array;
  loading: boolean;
  failed: boolean;
}

interface ImportedCell {
  summary: ImportedChunkSummary | null;
  loading: boolean;
}

export const MapCanvas = forwardRef<MapCanvasHandle, Props>(function MapCanvas(props, ref) {
  const {
    provider,
    dimension,
    layers,
    waypoints,
    players,
    selectedStructure,
    onHover,
    onViewport,
    onSelectStructure,
    onSelectWaypoint,
    onRequestWaypoint,
    onError,
    onLoadingChange,
    onCounts,
    onStructures,
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camera = useRef<{ x: number; z: number; scale: number }>({
    x: provider.spawn?.x ?? 0,
    z: provider.spawn?.z ?? 0,
    scale: 4,
  });
  // Smooth camera: `goal` is where the camera is heading. Wheel zoom and
  // centerOn set the goal; the frame loop eases the camera toward it, so the
  // map glides instead of jumping between zoom steps.
  const goal = useRef({ x: camera.current.x, z: camera.current.z, scale: camera.current.scale });
  const animating = useRef(false);
  const handoffReturn = useRef(false);
  const lastViewportEmit = useRef(0);
  const lastFrameTime = useRef(0);
  const sessionRef = useRef<MapSession | null>(null);
  const structureVisibility = useApp((state) => state.settings.structureVisibility.map);
  const visibilityRef = useRef(structureVisibility);
  visibilityRef.current = structureVisibility;
  // Column samples are fetched once per 64x64 block cell (seed) or 16x16
  // block chunk (imported), then read synchronously on every pointer move.
  const seedCells = useRef(new Map<string, SeedCell>());
  const importedCells = useRef(new Map<string, ImportedCell>());
  const biomeCells = useRef(new Map<string, { id: number; name: string } | null>());
  const biomePending = useRef(new Set<string>());
  const hoverFrame = useRef(0);
  const cursorCell = useRef('');
  const size = useRef({ width: 800, height: 600 });
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const drag = useRef<{ x: number; y: number; moved: boolean; button: number } | null>(null);
  const cursorWorld = useRef({ x: camera.current.x, z: camera.current.z });
  const cursorScreen = useRef({ x: 0, y: 0 });
  const hasCursor = useRef(false);
  const tileManager = useRef<TileManager | null>(null);
  const chunkStore = useRef<ChunkBitmapStore | null>(null);
  const structures = useRef<StructureMarker[]>([]);
  const slimeChunks = useRef<Set<string>>(new Set());
  const ores = useRef<{ x: number; z: number; color: string; y: number }[]>([]);
  const crosshair = useRef<{ x: number; z: number; until: number } | null>(null);
  const dirty = useRef(true);
  const frame = useRef(0);
  const structureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slimeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oreTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cursorBlock = useRef<{ x: number; z: number }>({ x: camera.current.x, z: camera.current.z });
  const scanToken = useRef(0);
  const loadingTiles = useRef(false);
  const [markerTip, setMarkerTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  // The mount report must not re-run when the parent hands in a new callback.
  // The old effect depended on the callback, so any parent re-render could
  // send the viewport again and start an update loop.
  const onViewportRef = useRef(onViewport);
  onViewportRef.current = onViewport;

  const requestDraw = useCallback(() => {
    dirty.current = true;
  }, []);

  const setLoading = useCallback(
    (value: boolean) => {
      if (loadingTiles.current === value) return;
      loadingTiles.current = value;
      onLoadingChange(value);
    },
    [onLoadingChange],
  );

  const clampCenter = useCallback((x: number, z: number) => {
    const bounds = provider.bounds?.() ?? null;
    if (bounds) {
      return {
        x: Math.min(bounds.maxChunkX * 16 + 256, Math.max(bounds.minChunkX * 16 - 256, x)),
        z: Math.min(bounds.maxChunkZ * 16 + 256, Math.max(bounds.minChunkZ * 16 - 256, z)),
      };
    }
    return {
      x: Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, x)),
      z: Math.min(WORLD_LIMIT, Math.max(-WORLD_LIMIT, z)),
    };
  }, [provider]);

  const visibleStructures = useCallback(
    () => structures.current.filter((entry) => visibilityRef.current[entry.key] !== false),
    [],
  );

  const findVisibleStructure = useCallback(
    (match: (entry: StructureMarker) => boolean) =>
      structures.current.find((entry) => visibilityRef.current[entry.key] !== false && match(entry)),
    [],
  );

  const publishStructures = useCallback(() => {
    const visible = visibleStructures();
    onStructures(visible);
    onCounts({ structures: visible.length, ores: ores.current.length });
  }, [onCounts, onStructures, visibleStructures]);

  const emitHoverRef = useRef<() => void>(() => undefined);
  const scheduleHover = useCallback(() => {
    if (hoverFrame.current) return;
    hoverFrame.current = requestAnimationFrame(() => {
      hoverFrame.current = 0;
      emitHoverRef.current();
    });
  }, []);

  const loadSeedCell = useCallback(
    (cellX: number, cellZ: number): SeedCell => {
      const key = `${dimension}:${cellX},${cellZ}`;
      const existing = seedCells.current.get(key);
      if (existing) return existing;
      const cell: SeedCell = { loading: true, failed: false };
      seedCells.current.set(key, cell);
      // Heights and biomes both use the generator's 4-block samples. One
      // request now serves every pointer move inside the 64 block cell.
      void Promise.all([
        provider.heights(cellX >> 2, cellZ >> 2, SEED_SAMPLES, SEED_SAMPLES).catch(() => null),
        provider.biomes(cellX, cellZ, SEED_SAMPLES, SEED_SAMPLES).catch(() => null),
      ]).then(([heights, biomes]) => {
        cell.heights = heights ?? undefined;
        cell.biomes = biomes ?? undefined;
        cell.loading = false;
        cell.failed = !heights || !biomes;
        if (cell.failed) {
          // Do not retry a failed cell on every mouse move.
          window.setTimeout(() => {
            if (seedCells.current.get(key) === cell) seedCells.current.delete(key);
          }, 15000);
        }
        if (cursorCell.current === key) scheduleHover();
      });
      return cell;
    },
    [dimension, provider, scheduleHover],
  );

  const loadImportedCell = useCallback(
    (cx: number, cz: number): ImportedCell => {
      if (!provider.chunkSummary) return { summary: null, loading: false };
      const key = `${dimension}:${cx},${cz}`;
      const existing = importedCells.current.get(key);
      if (existing) return existing;
      const cell: ImportedCell = { summary: null, loading: true };
      importedCells.current.set(key, cell);
      void provider
        .chunkSummary(cx, cz)
        .then((summary) => {
          cell.summary = summary;
          cell.loading = false;
          if (cursorCell.current === key) scheduleHover();
        })
        .catch(() => {
          cell.summary = null;
          cell.loading = false;
        });
      return cell;
    },
    [dimension, provider, scheduleHover],
  );

  /** Synchronous read: cached columns only, never a generator call. */
  const resolveHover = useCallback(
    (bx: number, bz: number): Omit<HoverInfo, 'structure'> | null => {
      if (provider.kind === 'seed') {
        if (dimension !== 'overworld') {
          // The seed generator's biome call is Overworld-only, so Nether and
          // End columns are cached one 4-block sample at a time instead.
          const key = `${dimension}:${Math.floor(bx / 4)},${Math.floor(bz / 4)}`;
          if (!biomeCells.current.has(key)) {
            if (!biomePending.current.has(key)) {
              biomePending.current.add(key);
              void provider
                .biomeAt(dimension, bx, DIM_Y[dimension], bz)
                .then((biome) => biomeCells.current.set(key, biome ?? null))
                .catch(() => biomeCells.current.set(key, null))
                .finally(() => {
                  biomePending.current.delete(key);
                  scheduleHover();
                });
            }
            return null;
          }
          const biome = biomeCells.current.get(key) ?? null;
          return {
            x: bx,
            z: bz,
            y: null,
            biome: biome?.name ?? 'Unknown biome',
            biomeId: biome?.id ?? null,
            chunkX: bx >> 4,
            chunkZ: bz >> 4,
          };
        }
        const cellX = Math.floor(bx / SEED_CELL) * SEED_CELL;
        const cellZ = Math.floor(bz / SEED_CELL) * SEED_CELL;
        const cell = loadSeedCell(cellX, cellZ);
        if (!cell.heights || !cell.biomes) return null;
        const sx = Math.max(0, Math.min(SEED_SAMPLES - 1, Math.floor((bx - cellX) / 4)));
        const sz = Math.max(0, Math.min(SEED_SAMPLES - 1, Math.floor((bz - cellZ) / 4)));
        const index = sz * SEED_SAMPLES + sx;
        const height = cell.heights[index];
        const biomeId = cell.biomes[index] ?? -1;
        return {
          x: bx,
          z: bz,
          y: Number.isFinite(height) ? height : null,
          biome: provider.biomeNames[biomeId] ?? `Biome ${biomeId}`,
          biomeId,
          chunkX: bx >> 4,
          chunkZ: bz >> 4,
        };
      }
      const cx = bx >> 4;
      const cz = bz >> 4;
      const cell = loadImportedCell(cx, cz);
      if (!cell.summary) return null;
      const column = (bx & 15) * 16 + (bz & 15);
      const biomeId = cell.summary.biomes[column] ?? -1;
      return {
        x: bx,
        z: bz,
        y: cell.summary.surface[column] ?? null,
        biome: provider.biomeNames[biomeId] ?? `Biome ${biomeId}`,
        biomeId,
        chunkX: cx,
        chunkZ: cz,
      };
    },
    [dimension, loadImportedCell, loadSeedCell, provider, scheduleHover],
  );

  const emitHover = useCallback(() => {
    const bx = Math.floor(cursorBlock.current.x);
    const bz = Math.floor(cursorBlock.current.z);
    cursorWorld.current = { x: bx, z: bz };
    const structure = findVisibleStructure(
      (entry) => Math.abs(entry.x - bx) < 24 && Math.abs(entry.z - bz) < 24,
    );
    const base = resolveHover(bx, bz);
    if (base) {
      onHover({ ...base, structure: structure?.label });
      return;
    }
    // Show the cursor position at once; the biome and height fill in as soon
    // as the cell request finishes (usually the next frame).
    onHover({
      x: bx,
      z: bz,
      y: null,
      biome: 'Reading column…',
      biomeId: null,
      chunkX: bx >> 4,
      chunkZ: bz >> 4,
      structure: structure?.label,
    });
  }, [findVisibleStructure, onHover, resolveHover]);

  emitHoverRef.current = emitHover;

  const sampleHover = useCallback(
    (worldX: number, worldZ: number) => {
      cursorBlock.current = { x: worldX, z: worldZ };
      cursorWorld.current = { x: Math.floor(worldX), z: Math.floor(worldZ) };
      cursorCell.current =
        provider.kind === 'seed'
          ? `${dimension}:${Math.floor(Math.floor(worldX) / SEED_CELL) * SEED_CELL},${Math.floor(Math.floor(worldZ) / SEED_CELL) * SEED_CELL}`
          : `${dimension}:${Math.floor(worldX) >> 4},${Math.floor(worldZ) >> 4}`;
      scheduleHover();
    },
    [dimension, provider.kind, scheduleHover],
  );

  const worldToScreen = useCallback((x: number, z: number) => {
    const { x: cx, z: cz, scale } = camera.current;
    return {
      x: (x - cx) / scale + size.current.width / 2,
      y: (z - cz) / scale + size.current.height / 2,
    };
  }, []);

  const screenToWorld = useCallback((x: number, y: number) => {
    const { x: cx, z: cz, scale } = camera.current;
    return {
      x: cx + (x - size.current.width / 2) * scale,
      z: cz + (y - size.current.height / 2) * scale,
    };
  }, []);

  /** The same conversion for the goal camera, so a wheel zoom anchors on the pointer. */
  const goalScreenToWorld = useCallback((gx: number, gz: number, gscale: number, x: number, y: number) => ({
    x: gx + (x - size.current.width / 2) * gscale,
    z: gz + (y - size.current.height / 2) * gscale,
  }), []);

  useEffect(() => {
    onViewportRef.current({ centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale });
  }, []);

  // Managers ------------------------------------------------------------
  // The tile worker, decoded bitmaps and structure scan belong to a session
  // that outlives this component. Leaving the map tab only detaches callbacks;
  // it must not throw the cache away, or every visit regenerates the world.
  useEffect(() => {
    const session = mapSessionFor(provider);
    sessionRef.current = session;
    tileManager.current = session.tiles;
    session.tiles.onTile = () => requestDraw();
    session.tiles.onError = (message) => onError(message);
    chunkStore.current = session.chunks;
    if (session.chunks) {
      session.chunks.onChunk = () => requestDraw();
      session.chunks.onError = (message) => onError(message);
    }
    camera.current = cameraFor(session, dimension, provider.spawn);
    goal.current = { ...camera.current };
    animating.current = false;
    handoffReturn.current = false;
    onViewportRef.current({ centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale });
    requestDraw();
    return () => {
      // After a zoom-in hand-off, store a wide zoom so the map does not come
      // back at block detail (which was the start of the instant re-switch).
      saveCamera(
        session,
        dimension,
        handoffReturn.current ? { ...camera.current, scale: Math.max(camera.current.scale, 4) } : camera.current,
      );
      session.tiles.onTile = () => undefined;
      session.tiles.onError = () => undefined;
      if (session.chunks) {
        session.chunks.onChunk = () => undefined;
        session.chunks.onError = () => undefined;
      }
      tileManager.current = null;
      chunkStore.current = null;
      sessionRef.current = null;
    };
  }, [provider, dimension, onError, requestDraw]);

  // Resize --------------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const observer = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect();
      size.current = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      requestDraw();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [requestDraw]);

  // Restore overlays for the dimension the map is showing -----------------
  useEffect(() => {
    const session = sessionRef.current;
    structures.current = session?.structures.get(dimension)?.list ?? [];
    slimeChunks.current = session?.slime.get(dimension)?.chunks ?? new Set();
    ores.current = session?.ores.get(dimension)?.points ?? [];
    cursorCell.current = '';
    publishStructures();
    requestDraw();
  }, [dimension, publishStructures, requestDraw]);

  // Visibility toggles only filter what is drawn; the cached scan stays.
  useEffect(() => {
    publishStructures();
    requestDraw();
  }, [publishStructures, requestDraw, structureVisibility]);

  // Structure scanning ---------------------------------------------------
  const scanStructures = useCallback(
    async (force = false) => {
      const { scale } = camera.current;
      const radius = Math.max(1024, Math.min(5000, Math.min(size.current.width, size.current.height) * scale * 0.6));
      // Search further than the screen shows so ordinary panning stays inside
      // the completed scan and never starts a second search.
      const scanRadius = Math.min(5000, Math.round(radius * 1.5));
      const session = sessionRef.current;
      if (layers.structure === false) {
        scanToken.current++;
        setScanning(false);
        publishStructures();
        requestDraw();
        return;
      }
      // Reuse a completed scan whenever the viewport is still inside it.
      // Panning around the same area must not start a new generator search.
      const cached = session?.structures.get(dimension);
      if (!force && cached && structureScanCovers(cached, dimension, camera.current.x, camera.current.z, radius)) {
        structures.current = cached.list;
        publishStructures();
        requestDraw();
        return;
      }
      const token = ++scanToken.current;
      setScanning(true);
      try {
        const centerX = Math.round(camera.current.x);
        const centerZ = Math.round(camera.current.z);
        const types = STRUCTURES.filter((entry) => entry.dimension === dimension && entry.searchable).map((entry) => entry.type);
        const list = await provider.structures({
          dimension,
          types,
          centerX,
          centerZ,
          radiusBlocks: scanRadius,
          limit: 900,
        });
        if (token !== scanToken.current) return;
        structures.current = list;
        session?.structures.set(dimension, {
          dimension,
          centerX,
          centerZ,
          radius: scanRadius,
          list,
          at: Date.now(),
        });
        publishStructures();
      } catch (error) {
        if (token === scanToken.current) onError(error instanceof Error ? error.message : 'Could not search for structures.');
      } finally {
        if (token === scanToken.current) {
          setScanning(false);
          requestDraw();
        }
      }
    },
    [dimension, layers.structure, onError, publishStructures, provider, requestDraw],
  );

  useEffect(() => {
    if (structureTimer.current) clearTimeout(structureTimer.current);
    structureTimer.current = setTimeout(() => void scanStructures(), 450);
    return () => {
      if (structureTimer.current) clearTimeout(structureTimer.current);
    };
  }, [scanStructures, dimension]);

  // Slime overlay -------------------------------------------------------
  const loadSlime = useCallback(async () => {
    if (layers.slime !== true || dimension !== 'overworld') {
      slimeChunks.current = new Set();
      requestDraw();
      return;
    }
    try {
      const { scale } = camera.current;
      const halfW = Math.ceil((size.current.width / 2) * scale);
      const halfH = Math.ceil((size.current.height / 2) * scale);
      const minCX = Math.floor((camera.current.x - halfW) / 16);
      const maxCX = Math.floor((camera.current.x + halfW) / 16);
      const minCZ = Math.floor((camera.current.z - halfH) / 16);
      const maxCZ = Math.floor((camera.current.z + halfH) / 16);
      let spanX = maxCX - minCX + 1;
      let spanZ = maxCZ - minCZ + 1;
      if (spanX * spanZ > 4096) {
        spanX = Math.min(spanX, 64);
        spanZ = Math.min(spanZ, 64);
      }
      const coverW = (Math.floor(spanX / 2) + 1) * 16;
      const coverH = (Math.floor(spanZ / 2) + 1) * 16;
      const session = sessionRef.current;
      const cached = cachedSlime(session?.slime.get(dimension), camera.current.x, camera.current.z, halfW, halfH);
      if (cached) {
        slimeChunks.current = cached;
        requestDraw();
        return;
      }
      const centreCX = Math.floor(camera.current.x / 16);
      const centreCZ = Math.floor(camera.current.z / 16);
      const chunks: { cx: number; cz: number }[] = [];
      for (let dx = -Math.floor(spanX / 2); dx <= Math.floor(spanX / 2); dx++) {
        for (let dz = -Math.floor(spanZ / 2); dz <= Math.floor(spanZ / 2); dz++) {
          chunks.push({ cx: centreCX + dx, cz: centreCZ + dz });
        }
      }
      const result = await provider.slime(chunks);
      const next = new Set<string>();
      for (const [key, value] of result) if (value) next.add(key);
      slimeChunks.current = next;
      session?.slime.set(dimension, {
        centerX: camera.current.x,
        centerZ: camera.current.z,
        halfW: coverW,
        halfH: coverH,
        chunks: next,
      });
      requestDraw();
    } catch {
      slimeChunks.current = new Set();
    }
  }, [dimension, layers.slime, provider, requestDraw]);

  useEffect(() => {
    if (slimeTimer.current) clearTimeout(slimeTimer.current);
    slimeTimer.current = setTimeout(() => void loadSlime(), 350);
    return () => {
      if (slimeTimer.current) clearTimeout(slimeTimer.current);
    };
  }, [loadSlime]);

  // Ore overlay ---------------------------------------------------------
  const loadOres = useCallback(async () => {
    if (layers.ores !== true) {
      ores.current = [];
      publishStructures();
      requestDraw();
      return;
    }
    const session = sessionRef.current;
    const cached = cachedOres(session?.ores.get(dimension), camera.current.x, camera.current.z, 64);
    if (cached) {
      ores.current = cached;
      publishStructures();
      requestDraw();
      return;
    }
    try {
      const wanted =
        provider.kind === 'seed'
          ? ['ore_diamond', 'ore_diamond_large', 'ore_diamond_buried', 'ore_emerald', 'ore_debris_small', 'ore_debris_large']
          : ['diamond_ore', 'deepslate_diamond_ore', 'emerald_ore', 'ancient_debris'];
      const hits = await provider.ores({
        ores: wanted,
        dimension,
        centerX: Math.round(camera.current.x),
        centerZ: Math.round(camera.current.z),
        radiusChunks: 4,
        minY: -64,
        maxY: 320,
        minDistance: 0,
        maxDistance: 4096,
      });
      const points: OrePoint[] = hits.map((hit) => ({
        x: hit.x,
        z: hit.z,
        y: hit.y,
        color: hit.ore.includes('diamond') ? '#4de6d0' : hit.ore.includes('emerald') ? '#3fdd72' : '#e6a04d',
      }));
      ores.current = points;
      session?.ores.set(dimension, {
        centerX: camera.current.x,
        centerZ: camera.current.z,
        radius: 64,
        points,
      });
      publishStructures();
      requestDraw();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not predict ores.');
    }
  }, [dimension, layers.ores, onError, provider, publishStructures, requestDraw]);

  useEffect(() => {
    if (oreTimer.current) clearTimeout(oreTimer.current);
    oreTimer.current = setTimeout(() => void loadOres(), 250);
    return () => {
      if (oreTimer.current) clearTimeout(oreTimer.current);
    };
  }, [loadOres]);

  // Drawing -------------------------------------------------------------
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { width, height } = size.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = document.documentElement.dataset.theme !== 'light';
    ctx.fillStyle = dark ? '#0b0e12' : '#dbe2e9';
    ctx.fillRect(0, 0, width, height);

    const { x: cx, z: cz, scale } = camera.current;
    const halfW = (width / 2) * scale;
    const halfH = (height / 2) * scale;

    if (provider.kind === 'seed' && tileManager.current) {
      // 2D map drawing: 64 x 64 tiles at the view's blocks-per-pixel level,
      // crisp pixels, flat biome colours. A missing
      // tile shows its finest ready coarser ancestor cropped to the area,
      // then any finer tiles already cached from a closer zoom, coarser first.
      const manager = tileManager.current;
      const levels = mapLevels(scale, manager.maxBpp, width, height);
      const bpp = levels[levels.length - 1];
      const spanBlocks = MAP_TILE * bpp;
      const pad = 0.6;
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = mapAlpha(bpp);
      const tx0 = Math.floor((cx - halfW) / spanBlocks);
      const tx1 = Math.floor((cx + halfW) / spanBlocks);
      const tz0 = Math.floor((cz - halfH) / spanBlocks);
      const tz1 = Math.floor((cz + halfH) / spanBlocks);
      const missing = new Map<string, { covered: boolean; counts: Map<number, number> }>();
      for (let tz = tz0; tz <= tz1; tz++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const bitmap = manager.get(tx, tz, { dimension, bpp });
          const x0 = (tx * spanBlocks - cx) / scale + width / 2;
          const z0 = (tz * spanBlocks - cz) / scale + height / 2;
          const span = spanBlocks / scale;
          if (bitmap) {
            ctx.drawImage(bitmap, x0, z0, span + pad, span + pad);
            continue;
          }
          const m = { covered: false, counts: new Map<number, number>() };
          missing.set(`${tx},${tz}`, m);
          for (let pb = bpp * 4; pb <= manager.maxBpp; pb *= 4) {
            const pspan = MAP_TILE * pb;
            const ptx = Math.floor((tx * spanBlocks) / pspan);
            const ptz = Math.floor((tz * spanBlocks) / pspan);
            const parent = manager.get(ptx, ptz, { dimension, bpp: pb });
            if (!parent) continue;
            ctx.drawImage(
              parent,
              (tx * spanBlocks - ptx * pspan) / pb,
              (tz * spanBlocks - ptz * pspan) / pb,
              spanBlocks / pb,
              spanBlocks / pb,
              x0,
              z0,
              span + pad,
              span + pad,
            );
            m.covered = true;
            break;
          }
        }
      }
      if (missing.size) {
        const finer: { tb: number; tx: number; tz: number; bitmap: ImageBitmap }[] = [];
        for (const tile of manager.tilesFor(dimension)) {
          const tb = tile.bpp;
          if (tb >= bpp || tb * 16 < bpp) continue;
          const ratio = bpp / tb;
          if (!Number.isInteger(ratio)) continue;
          const m = missing.get(`${Math.floor(tile.tx / ratio)},${Math.floor(tile.tz / ratio)}`);
          if (!m) continue;
          finer.push({ tb, tx: tile.tx, tz: tile.tz, bitmap: tile.bitmap });
          const count = (m.counts.get(tb) ?? 0) + 1;
          m.counts.set(tb, count);
          if (count === ratio * ratio) m.covered = true;
        }
        finer.sort((a, b) => b.tb - a.tb);
        for (const tile of finer) {
          const ts = MAP_TILE * tile.tb;
          ctx.drawImage(
            tile.bitmap,
            (tile.tx * ts - cx) / scale + width / 2,
            (tile.tz * ts - cz) / scale + height / 2,
            ts / scale + pad,
            ts / scale + pad,
          );
        }
      }
      ctx.globalAlpha = 1;
      manager.schedule({ dimension, centerX: cx, centerZ: cz, width, height, scale });
      setLoading(missing.size > 0);
    } else if (chunkStore.current) {
      const store = chunkStore.current;
      const bounds = provider.bounds?.() ?? null;
      const cxMin = Math.max(Math.floor((cx - halfW) / 16), bounds?.minChunkX ?? -Infinity);
      const cxMax = Math.min(Math.floor((cx + halfW) / 16), bounds?.maxChunkX ?? Infinity);
      const czMin = Math.max(Math.floor((cz - halfH) / 16), bounds?.minChunkZ ?? -Infinity);
      const czMax = Math.min(Math.floor((cz + halfH) / 16), bounds?.maxChunkZ ?? Infinity);
      const visibleChunks = Math.max(0, cxMax - cxMin + 1) * Math.max(0, czMax - czMin + 1);
      let missingCount = 0;
      if (visibleChunks <= 45000) {
        for (let chunkX = cxMin; chunkX <= cxMax; chunkX++) {
          for (let chunkZ = czMin; chunkZ <= czMax; chunkZ++) {
            const bitmap = store.get(chunkX, chunkZ);
            if (!bitmap) {
              missingCount++;
              if (missingCount < 220) store.request(chunkX, chunkZ);
              continue;
            }
            const x0 = (chunkX * 16 - cx) / scale + width / 2;
            const z0 = (chunkZ * 16 - cz) / scale + height / 2;
            const span = 16 / scale;
            // Imported saves are one pixel per block: stay crisp when blocks
            // are large on screen, blend smoothly when zoomed far out.
            ctx.imageSmoothingEnabled = span <= 4;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bitmap, x0, z0, Math.max(span, 0.6), Math.max(span, 0.6));
          }
        }
      }
      setLoading(missingCount > 0);
    }

    // Slime chunks ------------------------------------------------------
    if (layers.slime === true && slimeChunks.current.size) {
      const cell = 16 / scale;
      if (cell >= 3) {
        ctx.fillStyle = 'rgba(88, 216, 140, 0.22)';
        ctx.strokeStyle = 'rgba(88, 216, 140, 0.45)';
        ctx.lineWidth = 1;
        for (const key of slimeChunks.current) {
          const [cxText, czText] = key.split(',');
          const chunkX = Number(cxText);
          const chunkZ = Number(czText);
          const x0 = (chunkX * 16 - cx) / scale + width / 2;
          const z0 = (chunkZ * 16 - cz) / scale + height / 2;
          if (x0 < -cell || z0 < -cell || x0 > width || z0 > height) continue;
          ctx.fillRect(x0, z0, cell, cell);
          ctx.strokeRect(x0 + 0.5, z0 + 0.5, cell - 1, cell - 1);
        }
      }
    }

    // Chunk grid --------------------------------------------------------
    if (layers.grid === true) {
      const cell = 16 / scale;
      if (cell >= 4) {
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.09)' : 'rgba(10,20,30,0.12)';
        ctx.lineWidth = 1;
        const startX = Math.floor((cx - halfW) / 16) * 16;
        const startZ = Math.floor((cz - halfH) / 16) * 16;
        ctx.beginPath();
        for (let x = startX; x <= cx + halfW; x += 16) {
          const sx = Math.round((x - cx) / scale + width / 2) + 0.5;
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, height);
        }
        for (let z = startZ; z <= cz + halfH; z += 16) {
          const sz = Math.round((z - cz) / scale + height / 2) + 0.5;
          ctx.moveTo(0, sz);
          ctx.lineTo(width, sz);
        }
        ctx.stroke();
      }
    }

    // Ore points --------------------------------------------------------
    if (layers.ores === true && ores.current.length) {
      for (const ore of ores.current) {
        const p = worldToScreen(ore.x + 0.5, ore.z + 0.5);
        if (p.x < -10 || p.y < -10 || p.x > width + 10 || p.y > height + 10) continue;
        ctx.fillStyle = ore.color;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // Structures --------------------------------------------------------
    const shownStructures = structures.current.filter((entry) => visibilityRef.current[entry.key] !== false);
    if (layers.structure !== false && shownStructures.length) {
      // Labels only when there is room: 900 structure dots at low zoom would
      // otherwise bury the terrain under text.
      const showLabels = scale <= 2 && shownStructures.length <= 80;
      for (const structure of shownStructures) {
        const p = worldToScreen(structure.x + 0.5, structure.z + 0.5);
        if (p.x < -30 || p.y < -20 || p.x > width + 30 || p.y > height + 20) continue;
        const color = STRUCTURE_COLORS.get(structure.type) ?? '#d0d6dd';
        const selected = selectedStructure?.id === structure.id;
        if (selected) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = color;
        ctx.strokeStyle = dark ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (showLabels || selected) {
          ctx.font = '600 10.5px -apple-system, Segoe UI, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3;
          ctx.strokeStyle = dark ? 'rgba(5,8,12,0.85)' : 'rgba(255,255,255,0.9)';
          ctx.strokeText(structure.label, p.x + 8, p.y);
          ctx.fillStyle = dark ? '#e6edf3' : '#1a222b';
          ctx.fillText(structure.label, p.x + 8, p.y);
        }
      }
    }

    // Waypoints ---------------------------------------------------------
    if (layers.waypoints !== false) {
      for (const waypoint of waypoints) {
        if (!waypoint.visible || waypoint.dimension !== dimension) continue;
        const p = worldToScreen(waypoint.x + 0.5, waypoint.z + 0.5);
        if (p.x < -30 || p.y < -30 || p.x > width + 30 || p.y > height + 30) continue;
        ctx.fillStyle = waypoint.color;
        ctx.strokeStyle = dark ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y + 3);
        ctx.lineTo(p.x - 5, p.y - 7);
        ctx.lineTo(p.x + 5, p.y - 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y - 8, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (scale <= 8) {
          ctx.font = '600 10.5px -apple-system, Segoe UI, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.lineWidth = 3;
          ctx.strokeStyle = dark ? 'rgba(5,8,12,0.85)' : 'rgba(255,255,255,0.9)';
          ctx.strokeText(waypoint.name, p.x, p.y - 13);
          ctx.fillStyle = dark ? '#e6edf3' : '#1a222b';
          ctx.fillText(waypoint.name, p.x, p.y - 13);
        }
      }
    }

    // Players -----------------------------------------------------------
    if (layers.players !== false) {
      for (const player of players) {
        if (player.dimension !== dimension) continue;
        const p = worldToScreen(player.x, player.z);
        if (p.x < -20 || p.y < -20 || p.x > width + 20 || p.y > height + 20) continue;
        const radians = ((player.yaw + 180) * Math.PI) / 180;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(radians);
        ctx.fillStyle = '#58a6ff';
        ctx.strokeStyle = dark ? '#06101a' : '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(5, 5);
        ctx.lineTo(0, 2);
        ctx.lineTo(-5, 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        ctx.font = '600 10.5px -apple-system, Segoe UI, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = dark ? 'rgba(5,8,12,0.85)' : 'rgba(255,255,255,0.9)';
        ctx.strokeText(player.name, p.x + 9, p.y);
        ctx.fillStyle = dark ? '#e6edf3' : '#1a222b';
        ctx.fillText(player.name, p.x + 9, p.y);
      }
    }

    // Spawn marker ------------------------------------------------------
    if (provider.spawn && dimension === 'overworld') {
      const p = worldToScreen(provider.spawn.x, provider.spawn.z);
      if (p.x > -20 && p.y > -20 && p.x < width + 20 && p.y < height + 20) {
        ctx.strokeStyle = '#f0c14b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x - 12, p.y);
        ctx.lineTo(p.x + 12, p.y);
        ctx.moveTo(p.x, p.y - 12);
        ctx.lineTo(p.x, p.y + 12);
        ctx.stroke();
      }
    }

    // Crosshair ---------------------------------------------------------
    if (crosshair.current && Date.now() < crosshair.current.until) {
      const p = worldToScreen(crosshair.current.x, crosshair.current.z);
      ctx.strokeStyle = 'var(--accent)';
      ctx.strokeStyle = '#3fbf8f';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(p.x - 20, p.y);
      ctx.lineTo(p.x - 6, p.y);
      ctx.moveTo(p.x + 6, p.y);
      ctx.lineTo(p.x + 20, p.y);
      ctx.moveTo(p.x, p.y - 20);
      ctx.lineTo(p.x, p.y - 6);
      ctx.moveTo(p.x, p.y + 6);
      ctx.lineTo(p.x, p.y + 20);
      ctx.stroke();
      ctx.font = '600 10.5px -apple-system, Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = dark ? '#e6edf3' : '#1a222b';
      ctx.fillText(`${crosshair.current.x}, ${crosshair.current.z}`, p.x, p.y + 32);
    }

    // Scale bar ---------------------------------------------------------
    const options = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192];
    let distance = options[0];
    for (const option of options) {
      if (option / scale <= 140) distance = option;
    }
    const barWidth = distance / scale;
    const bx = width - barWidth - 22;
    const by = height - 46;
    ctx.strokeStyle = dark ? 'rgba(230,237,243,0.8)' : 'rgba(26,34,43,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + barWidth, by);
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by + 4);
    ctx.moveTo(bx + barWidth, by - 4);
    ctx.lineTo(bx + barWidth, by + 4);
    ctx.stroke();
    ctx.font = '600 10px -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = dark ? 'rgba(230,237,243,0.85)' : 'rgba(26,34,43,0.85)';
    ctx.fillText(distance >= 1024 ? `${distance / 1024} km` : `${distance} blocks`, bx + barWidth / 2, by - 8);

    // Chunk highlight at cursor ----------------------------------------
    if (hasCursor.current && layers.grid === true && scale <= 8) {
      const wx = Math.floor(cursorWorld.current.x / 16) * 16;
      const wz = Math.floor(cursorWorld.current.z / 16) * 16;
      const p = worldToScreen(wx, wz);
      ctx.strokeStyle = 'rgba(63, 191, 143, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(p.x, p.y, 16 / scale, 16 / scale);
    }
  }, [layers, setLoading, provider, selectedStructure, dimension, waypoints, players, worldToScreen]);

  useEffect(() => {
    let running = true;
    const loop = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameTime.current) / 1000));
      lastFrameTime.current = now;
      if (animating.current) {
        const g = goal.current;
        const c = camera.current;
        const k = 1 - Math.exp(-dt * 12);
        c.scale = Math.exp(Math.log(c.scale) + (Math.log(g.scale) - Math.log(c.scale)) * k);
        c.x += (g.x - c.x) * k;
        c.z += (g.z - c.z) * k;
        const tolerance = Math.max(0.02, g.scale * 0.01);
        const done =
          Math.abs(c.x - g.x) < tolerance &&
          Math.abs(c.z - g.z) < tolerance &&
          Math.abs(c.scale - g.scale) < g.scale * 0.004;
        if (done) {
          c.x = g.x;
          c.z = g.z;
          c.scale = g.scale;
          animating.current = false;
        }
        dirty.current = true;
        // Viewport updates during the glide keep the HUD, the hand-off check
        // and the cached camera in step without a React render every frame.
        if (done || now - lastViewportEmit.current > 90) {
          lastViewportEmit.current = now;
          onViewportRef.current({ centerX: c.x, centerZ: c.z, scale: c.scale });
          const session = sessionRef.current;
          if (session && done) saveCamera(session, dimension, c);
        }
      }
      if (dirty.current) {
        dirty.current = false;
        draw();
      }
      frame.current = requestAnimationFrame(loop);
    };
    frame.current = requestAnimationFrame(loop);
    return () => {
      running = false;
      cancelAnimationFrame(frame.current);
    };
  }, [dimension, draw]);

  useEffect(() => {
    requestDraw();
  }, [layers, dimension, waypoints, players, selectedStructure, requestDraw]);

  // Interactions --------------------------------------------------------
  const commitViewport = useCallback(() => {
    tileManager.current?.clearQueue();
    const session = sessionRef.current;
    if (session) saveCamera(session, dimension, camera.current);
    onViewport({ centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale });
    onCounts({ structures: visibleStructures().length, ores: ores.current.length });
    if (structureTimer.current) clearTimeout(structureTimer.current);
    structureTimer.current = setTimeout(() => void scanStructures(), 500);
    if (slimeTimer.current) clearTimeout(slimeTimer.current);
    slimeTimer.current = setTimeout(() => void loadSlime(), 400);
    if (oreTimer.current) clearTimeout(oreTimer.current);
    oreTimer.current = setTimeout(() => void loadOres(), 500);
  }, [dimension, loadOres, loadSlime, onCounts, onViewport, scanStructures, visibleStructures]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    drag.current = { x: event.clientX, y: event.clientY, moved: false, button: event.button };
    const rect = event.currentTarget.getBoundingClientRect();
    cursorScreen.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const world = screenToWorld(cursorScreen.current.x, cursorScreen.current.y);
    cursorBlock.current = { x: world.x, z: world.z };
    cursorWorld.current = { x: Math.floor(world.x), z: Math.floor(world.z) };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    cursorScreen.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    hasCursor.current = true;
    const world = screenToWorld(cursorScreen.current.x, cursorScreen.current.y);
    cursorBlock.current = { x: world.x, z: world.z };
    cursorWorld.current = { x: Math.floor(world.x), z: Math.floor(world.z) };
    if (!drag.current) sampleHover(world.x, world.z);

    if (!drag.current) {
      const markerStructure = findVisibleStructure((entry) => {
        const p = worldToScreen(entry.x, entry.z);
        return Math.hypot(p.x - cursorScreen.current.x, p.y - cursorScreen.current.y) < 10;
      });
      const markerWaypoint = waypoints.find((entry) => {
        if (!entry.visible || entry.dimension !== dimension) return false;
        const p = worldToScreen(entry.x, entry.z);
        return Math.hypot(p.x - cursorScreen.current.x, p.y - cursorScreen.current.y) < 12;
      });
      if (markerStructure) {
        setMarkerTip({ x: cursorScreen.current.x + 14, y: cursorScreen.current.y + 12, text: `${markerStructure.label} · ${markerStructure.x}, ${markerStructure.z}` });
      } else if (markerWaypoint) {
        setMarkerTip({ x: cursorScreen.current.x + 14, y: cursorScreen.current.y + 12, text: `${markerWaypoint.name} · ${markerWaypoint.x}, ${markerWaypoint.y}, ${markerWaypoint.z}` });
      } else if (markerTip) {
        setMarkerTip(null);
      }
      requestDraw();
      return;
    }

    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.current.moved = true;
    drag.current.x = event.clientX;
    drag.current.y = event.clientY;
    const next = clampCenter(camera.current.x - dx * camera.current.scale, camera.current.z - dy * camera.current.scale);
    camera.current.x = next.x;
    camera.current.z = next.z;
    goal.current.x = next.x;
    goal.current.z = next.z;
    goal.current.scale = camera.current.scale;
    animating.current = false;
    requestDraw();
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    pointers.current.delete(event.pointerId);
    const wasDrag = drag.current;
    drag.current = null;
    if (!wasDrag) return;
    if (!wasDrag.moved && wasDrag.button === 0) {
      const clicked = findVisibleStructure((entry) => {
        const p = worldToScreen(entry.x, entry.z);
        return Math.hypot(p.x - cursorScreen.current.x, p.y - cursorScreen.current.y) < 12;
      });
      if (clicked) {
        onSelectStructure(clicked);
        onSelectWaypoint(null);
      } else {
        const wp = waypoints.find((entry) => {
          if (!entry.visible || entry.dimension !== dimension) return false;
          const p = worldToScreen(entry.x, entry.z);
          return Math.hypot(p.x - cursorScreen.current.x, p.y - cursorScreen.current.y) < 14;
        });
        if (wp) {
          onSelectWaypoint(wp);
          onSelectStructure(null);
        } else {
          onSelectStructure(null);
          onSelectWaypoint(null);
        }
      }
    }
    commitViewport();
    requestDraw();
  };

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    // Anchor the zoom on the pointer in the goal camera, then let the frame
    // loop ease toward it. Repeated wheel ticks accumulate in the goal, so a
    // fast scroll does not wait for each step to finish.
    const g = goal.current;
    const before = goalScreenToWorld(g.x, g.z, g.scale, sx, sy);
    const factor = event.deltaY < 0 ? 1 / 1.25 : 1.25;
    const nextScale = clampScale(g.scale * factor);
    const after = goalScreenToWorld(g.x, g.z, nextScale, sx, sy);
    const next = clampCenter(g.x + before.x - after.x, g.z + before.z - after.z);
    goal.current = { x: next.x, z: next.z, scale: nextScale };
    animating.current = true;
    requestDraw();
    commitViewport();
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      const step = 120 * camera.current.scale;
      switch (event.key) {
        case 'ArrowLeft':
          camera.current.x -= step;
          break;
        case 'ArrowRight':
          camera.current.x += step;
          break;
        case 'ArrowUp':
          camera.current.z -= step;
          break;
        case 'ArrowDown':
          camera.current.z += step;
          break;
        case '+':
        case '=':
          camera.current.scale = clampScale(camera.current.scale / 1.4);
          break;
        case '-':
        case '_':
          camera.current.scale = clampScale(camera.current.scale * 1.4);
          break;
        case 'b':
        case 'B':
          onRequestWaypoint(Math.floor(cursorWorld.current.x), Math.floor(cursorWorld.current.z));
          return;
        default:
          return;
      }
      event.preventDefault();
      const clamped = clampCenter(camera.current.x, camera.current.z);
      camera.current.x = clamped.x;
      camera.current.z = clamped.z;
      goal.current = { x: clamped.x, z: clamped.z, scale: camera.current.scale };
      animating.current = false;
      requestDraw();
      commitViewport();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [commitViewport, onRequestWaypoint, requestDraw]);

  useEffect(() => () => {
    if (hoverFrame.current) cancelAnimationFrame(hoverFrame.current);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      centerOn(x: number, z: number, scale?: number, instant = false) {
        const clamped = clampCenter(x, z);
        const nextScale = scale ? clampScale(scale) : goal.current.scale;
        crosshair.current = { x: Math.round(x), z: Math.round(z), until: Date.now() + 2500 };
        if (instant) {
          camera.current.x = clamped.x;
          camera.current.z = clamped.z;
          camera.current.scale = nextScale;
          goal.current = { x: clamped.x, z: clamped.z, scale: nextScale };
          animating.current = false;
          onViewportRef.current({ centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale });
        } else {
          goal.current = { x: clamped.x, z: clamped.z, scale: nextScale };
          animating.current = true;
        }
        requestDraw();
        commitViewport();
        setTimeout(requestDraw, 2600);
      },
      zoomBy(factor: number) {
        goal.current.scale = clampScale(goal.current.scale * factor);
        animating.current = true;
        requestDraw();
        commitViewport();
      },
      getViewport() {
        return { centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale };
      },
      getCursor() {
        return { x: Math.floor(cursorWorld.current.x), z: Math.floor(cursorWorld.current.z) };
      },
      rescanStructures() {
        sessionRef.current?.structures.delete(dimension);
        void scanStructures(true);
      },
      prepareHandoff() {
        handoffReturn.current = true;
      },
    }),
    [clampCenter, commitViewport, dimension, requestDraw, scanStructures],
  );

  return (
    <div className="map-canvas-wrap" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className="map-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => {
          hasCursor.current = false;
          setMarkerTip(null);
          onHover(null);
          if (hoverFrame.current) {
            cancelAnimationFrame(hoverFrame.current);
            hoverFrame.current = 0;
          }
          requestDraw();
        }}
        onWheel={onWheel}
        onContextMenu={(event) => event.preventDefault()}
        onDoubleClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const world = screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
          onRequestWaypoint(Math.floor(world.x), Math.floor(world.z));
        }}
      />
      {markerTip && (
        <div className="map-marker-tip" style={{ left: markerTip.x, top: markerTip.y }}>
          {markerTip.text}
        </div>
      )}
      {scanning && (
        <div className="map-scanning">
          <span className="spinner" /> Scanning structures…
        </div>
      )}
    </div>
  );
});
