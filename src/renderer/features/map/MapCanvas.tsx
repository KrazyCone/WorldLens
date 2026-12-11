import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import type { Dimension, LivePlayer, StructureMarker, Waypoint } from '../../../shared/types';
import { STRUCTURES } from '../../../shared/structures';
import type { WorldProvider } from '../../world/provider';
import { ChunkBitmapStore, TILE_BLOCKS, TileManager, type TileStyle } from './tiles';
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
  centerOn: (x: number, z: number, scale?: number) => void;
  zoomBy: (factor: number) => void;
  getViewport: () => MapViewport;
  getCursor: () => { x: number; z: number };
}

interface Props {
  provider: WorldProvider;
  dimension: Dimension;
  layers: Record<string, boolean>;
  mapStyle: 'minecraft' | 'terrain';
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

export const MapCanvas = forwardRef<MapCanvasHandle, Props>(function MapCanvas(props, ref) {
  const {
    provider,
    dimension,
    layers,
    mapStyle,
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
  const hovering = useRef<string>('');
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  const tileStyle = useCallback((): TileStyle => ({
    dimension,
    style: mapStyle,
    showBiomes: layers.biomes !== false,
    showHeight: layers.heightshade !== false,
  }), [dimension, mapStyle, layers.biomes, layers.heightshade]);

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

  const sampleHover = useCallback(
    (worldX: number, worldZ: number) => {
      const bx = Math.floor(worldX);
      const bz = Math.floor(worldZ);
      const key = `${bx},${bz}`;
      if (hovering.current === key) return;
      hovering.current = key;
      cursorWorld.current = { x: bx, z: bz };
      const markerStructure = structures.current.find((entry) => Math.hypot(entry.x - bx, entry.z - bz) < 24);
      void (async () => {
        try {
          const biome = await provider.biomeAt(dimension, bx, DIM_Y[dimension], bz);
          let y: number | null = null;
          if (provider.kind === 'seed') {
            if (dimension === 'overworld') {
              const heights = await provider.heights(bx >> 2, bz >> 2, 1, 1);
              y = heights[0] ?? null;
            }
          } else if (provider.chunkSummary) {
            const summary = await provider.chunkSummary(bx >> 4, bz >> 4);
            y = summary ? summary.surface[(bx & 15) * 16 + (bz & 15)] : null;
          }
          if (hovering.current !== key) return;
          onHover({
            x: bx,
            z: bz,
            y: y ?? null,
            biome: biome?.name ?? 'Unknown biome',
            biomeId: biome?.id ?? null,
            chunkX: bx >> 4,
            chunkZ: bz >> 4,
            structure: markerStructure?.label,
          });
        } catch {
          onHover({
            x: bx,
            z: bz,
            y: null,
            biome: 'Unknown biome',
            biomeId: null,
            chunkX: bx >> 4,
            chunkZ: bz >> 4,
          });
        }
      })();
    },
    [dimension, onHover, provider],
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

  useEffect(() => {
    onViewportRef.current({ centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale });
  }, []);

  // Managers ------------------------------------------------------------
  useEffect(() => {
    const manager = new TileManager(
      () => {
        requestDraw();
      },
      (message) => onError(message),
    );
    tileManager.current = manager;
    if (provider.chunkSummary) {
      chunkStore.current = new ChunkBitmapStore(
        async (cx, cz) => {
          const summary = await provider.chunkSummary!(cx, cz);
          if (!summary) return null;
          return summary;
        },
        (name) => provider.blockColor(name),
        () => {
          requestDraw();
        },
        (message) => onError(message),
      );
    }
    return () => {
      manager.dispose();
      chunkStore.current?.dispose();
      chunkStore.current = null;
      tileManager.current = null;
    };
  }, [provider, onError, setLoading, requestDraw]);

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

  // Reset overlays when the dimension changes -----------------------------
  useEffect(() => {
    structures.current = [];
    slimeChunks.current = new Set();
    ores.current = [];
    hovering.current = '';
    onStructures([]);
    onCounts({ structures: 0, ores: 0 });
    requestDraw();
  }, [dimension, onCounts, onStructures, requestDraw]);

  // Structure scanning ---------------------------------------------------
  const scanStructures = useCallback(async () => {
    if (layers.structure === false) {
      scanToken.current++;
      setScanning(false);
      structures.current = [];
      onCounts({ structures: 0, ores: ores.current.length });
      requestDraw();
      return;
    }
    const token = ++scanToken.current;
    setScanning(true);
    try {
      const { scale } = camera.current;
      const radius = Math.max(1024, Math.min(5000, Math.min(size.current.width, size.current.height) * scale * 0.6));
      const types = STRUCTURES.filter((entry) => entry.dimension === dimension && entry.searchable).map((entry) => entry.type);
      const list = await provider.structures({
        dimension,
        types,
        centerX: Math.round(camera.current.x),
        centerZ: Math.round(camera.current.z),
        radiusBlocks: radius,
        limit: 900,
      });
      if (token !== scanToken.current) return;
      structures.current = list;
      onStructures(list);
      onCounts({ structures: list.length, ores: ores.current.length });
    } catch (error) {
      if (token === scanToken.current) onError(error instanceof Error ? error.message : 'Could not search for structures.');
    } finally {
      if (token === scanToken.current) {
        setScanning(false);
        requestDraw();
      }
    }
  }, [dimension, layers.structure, onCounts, onError, onStructures, provider, requestDraw]);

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
      onCounts({ structures: structures.current.length, ores: 0 });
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
      ores.current = hits.map((hit) => ({
        x: hit.x,
        z: hit.z,
        y: hit.y,
        color: hit.ore.includes('diamond') ? '#4de6d0' : hit.ore.includes('emerald') ? '#3fdd72' : '#e6a04d',
      }));
      onCounts({ structures: structures.current.length, ores: ores.current.length });
      requestDraw();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not predict ores.');
    }
  }, [dimension, layers.ores, onCounts, onError, provider, requestDraw]);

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
      const style = tileStyle();
      const tx0 = Math.floor((cx - halfW) / TILE_BLOCKS);
      const tx1 = Math.floor((cx + halfW) / TILE_BLOCKS);
      const tz0 = Math.floor((cz - halfH) / TILE_BLOCKS);
      const tz1 = Math.floor((cz + halfH) / TILE_BLOCKS);
      const missing: { tx: number; tz: number; distance: number }[] = [];
      for (let tx = tx0; tx <= tx1; tx++) {
        for (let tz = tz0; tz <= tz1; tz++) {
          const bitmap = tileManager.current.get(tx, tz, style);
          const x0 = (tx * TILE_BLOCKS - cx) / scale + width / 2;
          const z0 = (tz * TILE_BLOCKS - cz) / scale + height / 2;
          const span = TILE_BLOCKS / scale;
          if (bitmap) {
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(bitmap, x0, z0, span + 0.5, span + 0.5);
          } else {
            missing.push({ tx, tz, distance: Math.hypot(tx * TILE_BLOCKS - cx, tz * TILE_BLOCKS - cz) });
            if (span > 8) {
              ctx.fillStyle = dark ? '#131820' : '#e7edf3';
              ctx.fillRect(x0, z0, span + 0.5, span + 0.5);
            }
          }
        }
      }
      if (missing.length) {
        missing.sort((a, b) => a.distance - b.distance);
        const budget = missing.length > 60 ? 10 : 40;
        for (let i = 0; i < Math.min(budget, missing.length); i++) {
          tileManager.current.request(missing[i].tx, missing[i].tz, style);
        }
        setLoading(true);
      } else if (missing.length === 0) {
        setLoading(false);
      }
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
            ctx.imageSmoothingEnabled = false;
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
    if (layers.structure !== false && structures.current.length) {
      // Labels only when there is room: 900 structure dots at low zoom would
      // otherwise bury the terrain under text.
      const showLabels = scale <= 2 && structures.current.length <= 80;
      for (const structure of structures.current) {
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
  }, [layers, setLoading, provider, selectedStructure, dimension, tileStyle, waypoints, players, worldToScreen]);

  useEffect(() => {
    let running = true;
    const loop = () => {
      if (!running) return;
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
  }, [draw]);

  useEffect(() => {
    requestDraw();
  }, [layers, dimension, mapStyle, waypoints, players, selectedStructure, requestDraw]);

  // Interactions --------------------------------------------------------
  const commitViewport = useCallback(() => {
    tileManager.current?.clearQueue();
    onViewport({ centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale });
    onCounts({ structures: structures.current.length, ores: ores.current.length });
    if (structureTimer.current) clearTimeout(structureTimer.current);
    structureTimer.current = setTimeout(() => void scanStructures(), 500);
    if (slimeTimer.current) clearTimeout(slimeTimer.current);
    slimeTimer.current = setTimeout(() => void loadSlime(), 400);
    if (oreTimer.current) clearTimeout(oreTimer.current);
    oreTimer.current = setTimeout(() => void loadOres(), 500);
  }, [loadOres, loadSlime, onCounts, onViewport, scanStructures]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    drag.current = { x: event.clientX, y: event.clientY, moved: false, button: event.button };
    const rect = event.currentTarget.getBoundingClientRect();
    cursorScreen.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const world = screenToWorld(cursorScreen.current.x, cursorScreen.current.y);
    cursorWorld.current = { x: Math.floor(world.x), z: Math.floor(world.z) };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    cursorScreen.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    hasCursor.current = true;
    const world = screenToWorld(cursorScreen.current.x, cursorScreen.current.y);
    cursorWorld.current = { x: Math.floor(world.x), z: Math.floor(world.z) };
    if (!drag.current) {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
      hoverTimer.current = setTimeout(() => sampleHover(world.x, world.z), 110);
    }

    if (!drag.current) {
      const markerStructure = structures.current.find((entry) => {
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
      const clicked = structures.current.find((entry) => {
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
    const before = screenToWorld(sx, sy);
    const factor = event.deltaY < 0 ? 1 / 1.25 : 1.25;
    camera.current.scale = clampScale(camera.current.scale * factor);
    const after = screenToWorld(sx, sy);
    camera.current.x += before.x - after.x;
    camera.current.z += before.z - after.z;
    const clamped = clampCenter(camera.current.x, camera.current.z);
    camera.current.x = clamped.x;
    camera.current.z = clamped.z;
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
      requestDraw();
      commitViewport();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [commitViewport, onRequestWaypoint, requestDraw]);

  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      centerOn(x: number, z: number, scale?: number) {
        const clamped = clampCenter(x, z);
        camera.current.x = clamped.x;
        camera.current.z = clamped.z;
        if (scale) camera.current.scale = clampScale(scale);
        crosshair.current = { x: Math.round(x), z: Math.round(z), until: Date.now() + 2500 };
        requestDraw();
        commitViewport();
        setTimeout(requestDraw, 2600);
      },
      zoomBy(factor: number) {
        camera.current.scale = clampScale(camera.current.scale * factor);
        requestDraw();
        commitViewport();
      },
      getViewport() {
        return { centerX: camera.current.x, centerZ: camera.current.z, scale: camera.current.scale };
      },
      getCursor() {
        return { x: Math.floor(cursorWorld.current.x), z: Math.floor(cursorWorld.current.z) };
      },
    }),
    [clampCenter, commitViewport, requestDraw],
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
          if (hoverTimer.current) clearTimeout(hoverTimer.current);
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
