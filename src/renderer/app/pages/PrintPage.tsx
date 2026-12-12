import { useEffect, useMemo, useRef, useState } from 'react';
import type { ImportedChunkSummary, LiveChunk, LiveStatus } from '../../../shared/types';
import { isCompleteLiveChunk, liveChunkToTerrain } from '../../world/liveChunks';

const DIM_LABEL: Record<string, string> = { overworld: 'Overworld', nether: 'Nether', end: 'The End' };

/** The live bridge method lands with the companion-mod changes; keep this page buildable while it does. */
type LiveChunkApi = {
  liveChunk?: (cx: number, cz: number, dimension: 'overworld' | 'nether' | 'end') => Promise<LiveChunk | null>;
};
import { Icon } from '../../components/Icon';
import { Badge, Button, Field, KeyValue, NumberInput, Panel, ProgressBar, Select, Slider, TextInput, Toggle } from '../../components/ui';
import type { ChunkTerrain } from '../../engine/client';
import { exportMesh } from '../../features/print/exporters';
import { meshVoxelWorld } from '../../features/print/mesher';
import { PrintPreview } from '../../features/print/PrintPreview';
import { ChunkGrid } from '../../features/print/ChunkGrid';
import type { ExportFormatId, MeshData, MeshValidation, VoxelWorld, ColumnPalette } from '../../features/print/types';
import { validateMesh } from '../../features/print/validate';
import { printWorldPlan } from '../../features/print/source';
import { buildVoxelWorld, parseHexColor, planSplit, splitWorld } from '../../features/print/voxels';
import { api, desktop } from '../../platform';
import { useApp } from '../../state/store';
import { blockColor } from '../../world/blocks';
import { grassTint, surfaceColor, surfaceKindForBiome } from '../../world/materials';
import { provider, type WorldProvider } from '../../world/provider';
import '../../features/print/print.css';
import type { PageProps } from './types';

const FORMATS: { id: ExportFormatId; label: string; extension: string; description: string; supportsColor: boolean }[] = [
  { id: '3mf', label: '3MF (multi-colour)', extension: '3mf', description: 'Bambu Studio and PrusaSlicer, keeps per-face colours', supportsColor: true },
  { id: 'stl', label: 'STL (binary)', extension: 'stl', description: 'Universal slicer format, single material', supportsColor: false },
  { id: 'stl-ascii', label: 'STL (ASCII)', extension: 'stl', description: 'Readable STL for inspection', supportsColor: false },
  { id: 'obj', label: 'OBJ + MTL', extension: 'obj', description: 'Colour-aware mesh with a material file', supportsColor: true },
  { id: 'glb', label: 'glTF binary (GLB)', extension: 'glb', description: 'Colour mesh for viewers and game engines', supportsColor: true },
];

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function autoFitScale(width: number, depth: number, height: number, bed: { x: number; y: number; z: number }) {
  const margin = 4;
  const sx = (Math.max(20, bed.x) - margin) / Math.max(1, width);
  const sy = (Math.max(20, bed.y) - margin) / Math.max(1, depth);
  const sz = (Math.max(20, bed.z) - margin) / Math.max(1, height);
  return Math.max(0.02, Math.min(8, Math.min(sx, sy, sz)));
}

function sanitizeName(value: string) {
  return value.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'worldlens';
}

function fileBase(path: string) {
  const file = path.split(/[\\/]/).pop() ?? 'worldlens';
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

function siblingPath(path: string, suffix: string) {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const directory = path.slice(0, slash + 1);
  const file = path.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  const base = dot > 0 ? file.slice(0, dot) : file;
  const extension = dot >= 0 ? file.slice(dot) : '';
  return `${directory}${base}${suffix}${extension}`;
}

function replaceExtension(path: string, extension: string) {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const directory = path.slice(0, slash + 1);
  const file = path.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  return `${directory}${dot > 0 ? file.slice(0, dot) : file}.${extension}`;
}

function defaultSelection(center: { cx: number; cz: number }, size = 2) {
  const list: { cx: number; cz: number }[] = [];
  const start = -Math.floor(size / 2);
  for (let dz = start; dz < start + size; dz++) {
    for (let dx = start; dx < start + size; dx++) {
      list.push({ cx: center.cx + dx, cz: center.cz + dz });
    }
  }
  return list;
}

const GRID_SIZES = [8, 12, 16, 20, 24];

/** Smallest drawn grid that still shows a selection of `side` chunks with a margin. */
function fitGrid(side: number) {
  return GRID_SIZES.find((value) => value >= side + 4) ?? GRID_SIZES[GRID_SIZES.length - 1];
}

/**
 * The selection size that is shown in the size list. It is derived from the
 * selected chunks, so painting one chunk by hand immediately reads "Custom".
 */
const PRESET_SIDES = [2, 4, 8, 16];

function selectionPreset(selected: Set<string>, center: { cx: number; cz: number }): string {
  // Only the sizes the list offers may be reported. A hand-painted 3 x 3 is
  // Custom, not "3" (which the select would silently show as 2 x 2).
  for (const side of PRESET_SIDES) {
    if (selected.size !== side * side) continue;
    const start = -Math.floor(side / 2);
    let matches = true;
    for (let dz = start; dz < start + side && matches; dz++) {
      for (let dx = start; dx < start + side; dx++) {
        if (!selected.has(`${center.cx + dx},${center.cz + dz}`)) {
          matches = false;
          break;
        }
      }
    }
    if (matches) return String(side);
  }
  return 'custom';
}

function biomeColumnPalette(name: string, topY: number): ColumnPalette {
  const kind = surfaceKindForBiome(name, topY);
  const surface = kind === 'grass' ? grassTint(name) : surfaceColor(kind);
  if (kind === 'sand' || kind === 'red_sand') {
    return { surface, soil: blockColor('sandstone'), stone: blockColor('stone') };
  }
  if (kind === 'nether') return { surface, soil: blockColor('netherrack'), stone: blockColor('blackstone') };
  if (kind === 'end') return { surface, soil: blockColor('end_stone'), stone: blockColor('end_stone') };
  if (kind === 'snow' || kind === 'stone' || kind === 'gravel') {
    return { surface, soil: blockColor('stone'), stone: blockColor('stone') };
  }
  return { surface, soil: blockColor('dirt'), stone: blockColor('stone') };
}

function downloadFile(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes.slice()], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function PrintPage({ navigate }: PageProps) {
  const world = useApp((state) => state.world);
  const printer = useApp((state) => state.settings.printer);
  const toast = useApp((state) => state.toast);
  const startSeedWorld = useApp((state) => state.startSeedWorld);
  const setDimension = useApp((state) => state.setDimension);
  const dimension = world.dimension;

  // The typed block coordinates are the model centre. The chunk grid, the
  // selection and the preview all derive from them.
  const [centreX, setCentreX] = useState(() => String(Math.round(world.center.x)));
  const [centreZ, setCentreZ] = useState(() => String(Math.round(world.center.z)));
  const lastCentre = useRef({ x: Math.round(world.center.x), z: Math.round(world.center.z) });
  const [gridSize, setGridSize] = useState(8);
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        defaultSelection({ cx: Math.floor(world.center.x / 16), cz: Math.floor(world.center.z / 16) }, 4).map(
          (c) => `${c.cx},${c.cz}`,
        ),
      ),
  );
  const [chunks, setChunks] = useState<ChunkTerrain[]>([]);
  const [loadedKey, setLoadedKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [yMin, setYMin] = useState(-20);
  const [yMax, setYMax] = useState(100);
  const [dataRange, setDataRange] = useState({ min: -64, max: 319, surfaceMin: 60, surfaceMax: 80 });
  const [baseMm, setBaseMm] = useState(printer.baseThickness);
  const [hollow, setHollow] = useState(true);
  const [wallMm, setWallMm] = useState(1.2);
  const [colorMode, setColorMode] = useState<'palette' | 'single'>('palette');
  const [singleColor, setSingleColor] = useState('#9ec46a');
  const [format, setFormat] = useState<ExportFormatId>('3mf');
  const [autoScale, setAutoScale] = useState(printer.scaleToFit);
  const [manualScale, setManualScale] = useState(1);
  const [mesh, setMesh] = useState<MeshData | null>(null);
  const [validation, setValidation] = useState<MeshValidation | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [verifiedCount, setVerifiedCount] = useState(0);

  const verifiedRef = useRef<Map<string, LiveChunk>>(new Map());
  const worldRef = useRef<VoxelWorld | null>(null);
  const summariesRef = useRef<Map<string, ImportedChunkSummary | null>>(new Map());
  const cancelRef = useRef(false);
  const loadIdRef = useRef(0);
  const buildIdRef = useRef(0);
  const autoLoadedRef = useRef('');

  const selectedList = useMemo(
    () =>
      [...selected]
        .map((key) => {
          const [cx, cz] = key.split(',').map(Number);
          return { cx, cz };
        })
        .sort((a, b) => a.cz - b.cz || a.cx - b.cx),
    [selected],
  );

  const liveApi = api as typeof api & LiveChunkApi;
  const liveWorld = liveStatus?.world;
  const liveConnected = Boolean(liveStatus?.paired);
  const liveSeedMatches = Boolean(
    liveConnected &&
      liveWorld?.seed &&
      world.seed &&
      String(liveWorld.seed).trim() === String(world.seed).trim(),
  );
  const liveSource = liveConnected && (liveSeedMatches || world.record?.source === 'live');
  const sourceName = world.record?.name ?? (world.kind === 'seed' ? `Seed ${world.seed}` : 'Open world');
  const sourceKind = liveSource ? 'Live Minecraft' : world.kind === 'import' ? 'Imported save' : 'Seed world';

  useEffect(() => {
    let alive = true;
    void api
      .getLiveStatus()
      .then((status) => {
        if (alive) setLiveStatus(status);
      })
      .catch(() => {});
    const off = api.onLiveState((status) => {
      if (alive) setLiveStatus(status);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  // Follow the world that is open in Minecraft. Printing invented blocks for
  // an area the player explored would be misleading, so the page reopens the
  // live seed at the player's position before it loads any chunks. Servers
  // without a seed keep the WorldLens world; there is nothing to generate.
  const liveSwitch = useRef('');
  useEffect(() => {
    const plan = printWorldPlan(world, liveStatus);
    if (!plan) return;
    const key = `${plan.seed}:${plan.version}:${plan.dimension}:${plan.center?.x ?? ''},${plan.center?.z ?? ''}`;
    if (liveSwitch.current === key) return;
    liveSwitch.current = key;
    if (plan.reopen) {
      void startSeedWorld(plan.seed, plan.version, `Live world ${plan.seed}`, {
        center: plan.center,
        dimension: plan.dimension,
      }).then(() => toast(`3D printing follows the open Minecraft world, seed ${plan.seed}.`, 'info'));
    } else {
      setDimension(plan.dimension);
      toast(`3D printing follows the Minecraft dimension: ${plan.dimension}.`, 'info');
    }
    // Only a new live world or a dimension change triggers a switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveStatus?.paired, liveStatus?.world?.seed, liveStatus?.world?.version, liveStatus?.world?.dimension, world.kind, world.seed, world.version, world.dimension]);

  /** Pull verified chunks for the given list. Returns how many arrived. */
  async function fetchLiveChunks(target: Map<string, LiveChunk>, list: { cx: number; cz: number }[]) {
    if (!liveSource || !liveApi.liveChunk || !list.length) return 0;
    let added = 0;
    const results = await Promise.all(
      list.map((chunk) =>
        liveApi
          .liveChunk!(chunk.cx, chunk.cz, dimension)
          .then((live) => (live && live.dimension === dimension ? live : null))
          .catch(() => null),
      ),
    );
    results.forEach((live, index) => {
      if (!live || !isCompleteLiveChunk(live)) return;
      target.set(`${list[index].cx},${list[index].cz}`, live);
      added++;
    });
    return added;
  }

  function convertLive(live: LiveChunk): ChunkTerrain | null {
    try {
      if (!isCompleteLiveChunk(live)) return null;
      return liveChunkToTerrain(live);
    } catch {
      return null;
    }
  }

  const selectionKey = useMemo(() => selectedList.map((c) => `${c.cx},${c.cz}`).sort().join('|'), [selectedList]);
  const selectionDirty = chunks.length > 0 && selectionKey !== loadedKey;

  // Parse the text fields without losing a half-typed minus sign or a cleared box.
  const centreValue = (raw: string, previous: number) => {
    const text = raw.trim();
    if (!text || text === '-' || text === '+') return previous;
    const value = Number(text);
    return Number.isFinite(value) ? Math.trunc(value) : previous;
  };
  const centreXValue = centreValue(centreX, lastCentre.current.x);
  const centreZValue = centreValue(centreZ, lastCentre.current.z);
  const gridCenter = useMemo(
    () => ({ cx: Math.floor(centreXValue / 16), cz: Math.floor(centreZValue / 16) }),
    [centreXValue, centreZValue],
  );
  const presetValue = useMemo(() => selectionPreset(selected, gridCenter), [selected, gridCenter]);

  const approx = useMemo(() => {
    if (!selectedList.length) return { width: 16, depth: 16, height: Math.max(1, yMax - yMin + 1) };
    const xs = selectedList.map((c) => c.cx);
    const zs = selectedList.map((c) => c.cz);
    return {
      width: (Math.max(...xs) - Math.min(...xs) + 1) * 16,
      depth: (Math.max(...zs) - Math.min(...zs) + 1) * 16,
      height: Math.max(1, yMax - yMin + 1),
    };
  }, [selectedList, yMin, yMax]);

  const bed = useMemo(() => ({ x: printer.bedX, y: printer.bedY, z: printer.bedZ }), [printer.bedX, printer.bedY, printer.bedZ]);
  const buildScale = autoScale ? autoFitScale(approx.width, approx.depth, approx.height, bed) : manualScale;
  const baseVoxels = Math.min(40, Math.max(0, Math.round(baseMm / Math.max(0.02, buildScale))));
  const wallVoxels = Math.min(10, Math.max(1, Math.round(wallMm / Math.max(0.02, buildScale))));

  const exportScale = useMemo(() => {
    if (!autoScale) return manualScale;
    if (mesh) return autoFitScale(mesh.width, mesh.depth, mesh.height, bed);
    return buildScale;
  }, [autoScale, manualScale, mesh, bed, buildScale]);

  const dimensions = useMemo(() => {
    if (!mesh) return null;
    return {
      width: mesh.width * exportScale,
      depth: mesh.depth * exportScale,
      height: mesh.height * exportScale,
    };
  }, [mesh, exportScale]);

  const plan = useMemo(() => {
    if (!mesh) return null;
    return planSplit({ width: mesh.width, depth: mesh.depth, height: mesh.height }, exportScale, bed);
  }, [mesh, exportScale, bed]);

  const columnPalette = (p: WorldProvider, wx: number, wz: number, top: number, biomeId: number): ColumnPalette => {
    if (p.kind === 'import') {
      const summary = summariesRef.current.get(`${wx >> 4},${wz >> 4}`);
      if (summary) {
        const index = summary.surfaceBlock[(wx & 15) * 16 + (wz & 15)] ?? 0;
        const block = summary.palette[index] ?? 'stone';
        const surface = p.blockColor(block);
        const sandy = block.includes('sand');
        return {
          surface,
          soil: p.blockColor(sandy ? 'sandstone' : 'dirt'),
          stone: p.blockColor(sandy ? 'sandstone' : 'stone'),
        };
      }
      return { surface: p.blockColor('grass_block'), soil: p.blockColor('dirt'), stone: p.blockColor('stone') };
    }
    const name = p.biomeNames[biomeId] ?? 'plains';
    return biomeColumnPalette(name, top);
  };

  async function loadChunks(list: { cx: number; cz: number }[]) {
    if (!list.length) {
      toast('Pick at least one chunk first.', 'warn');
      return;
    }
    if (list.length > 256) {
      toast('256 chunks is the maximum for one model. Deselect some chunks.', 'warn');
      return;
    }
    const p = provider();
    const loadId = ++loadIdRef.current;
    setLoading(true);
    setLoadProgress(0);
    setMessage(null);
    setBuildError(null);
    cancelRef.current = false;
    const collected: ChunkTerrain[] = [];
    const verified = new Map<string, LiveChunk>();
    verifiedRef.current = verified;
    setVerifiedCount(0);
    const summaries = new Map<string, ImportedChunkSummary | null>();
    try {
      const batchSize = 4;
      for (let index = 0; index < list.length; index += batchSize) {
        if (loadId !== loadIdRef.current) return;
        if (cancelRef.current) {
          setMessage('Loading cancelled.');
          setLoading(false);
          return;
        }
        const batch = list.slice(index, index + batchSize);
        const data = await p.terrain(dimension, batch);
        const dataByKey = new Map(data.map((chunk) => [`${chunk.cx},${chunk.cz}`, chunk]));
        await fetchLiveChunks(verified, batch);
        if (loadId !== loadIdRef.current) return;
        for (const position of batch) {
          const key = `${position.cx},${position.cz}`;
          const live = verified.get(key);
          // Verified blocks replace generated blocks for the same chunk. If the
          // mod sent a chunk the generator could not make, use it as well.
          const converted = live ? convertLive(live) : null;
          if (converted) {
            collected.push(converted);
            continue;
          }
          // A payload that cannot be decoded must not count as verified data.
          if (live) verified.delete(key);
          const generated = dataByKey.get(key);
          if (generated) collected.push(generated);
        }
        setVerifiedCount(verified.size);
        if (p.kind === 'import' && p.chunkSummary) {
          for (const chunk of batch) {
            summaries.set(`${chunk.cx},${chunk.cz}`, await p.chunkSummary(chunk.cx, chunk.cz));
          }
        }
        setLoadProgress(Math.min(1, (index + batch.length) / list.length));
        await tick();
        if (loadId !== loadIdRef.current) return;
      }
      if (cancelRef.current) {
        setMessage('Loading cancelled.');
        setLoading(false);
        return;
      }
      if (!collected.length) {
        throw new Error(
          p.kind === 'import'
            ? 'No chunk data at that location. Move the chunk grid over explored terrain and load again.'
            : 'The generator did not return terrain for those chunks. Try a newer Minecraft version.',
        );
      }
      summariesRef.current = summaries;
      let minY = Infinity;
      let maxY = -Infinity;
      let surfaceMin = Infinity;
      let surfaceMax = -Infinity;
      for (const chunk of collected) {
        minY = Math.min(minY, chunk.minY);
        maxY = Math.max(maxY, chunk.minY + chunk.height - 1);
        for (let column = 0; column < 256; column++) {
          const surface = chunk.surface[column];
          if (surface > chunk.minY) {
            surfaceMin = Math.min(surfaceMin, surface);
            surfaceMax = Math.max(surfaceMax, surface);
          }
        }
      }
      if (!Number.isFinite(surfaceMin)) {
        surfaceMin = minY;
        surfaceMax = minY + 20;
      }
      const range = { min: minY, max: maxY, surfaceMin, surfaceMax };
      setDataRange(range);
      // Every block of the selected area is in the model by default. The
      // surface preset is there when a smaller ornament is wanted.
      setYMin(minY);
      setYMax(maxY);
      setChunks(collected);
      setLoadedKey(list.map((c) => `${c.cx},${c.cz}`).sort().join('|'));
      const missingChunks = list.length - collected.length;
      setMessage(
        missingChunks > 0
          ? `${missingChunks} selected chunk${missingChunks === 1 ? ' has' : 's have'} no readable data and are not in this model.`
          : null,
      );
    } catch (error) {
      if (loadId !== loadIdRef.current) return;
      setMessage(error instanceof Error ? error.message : 'Could not load those chunks.');
      setChunks([]);
      setLoadedKey('');
      worldRef.current = null;
      setMesh(null);
      setValidation(null);
    } finally {
      if (loadId === loadIdRef.current) setLoading(false);
    }
  }

  async function buildFrom(data: ChunkTerrain[], from: number, to: number) {
    if (!data.length) return;
    if (to <= from) {
      setBuildError('The maximum Y must be above the minimum Y.');
      return;
    }
    const volume = approx.width * approx.depth * Math.max(1, to - from + 1);
    if (volume > 30_000_000) {
      setBuildError('That slice is too large to mesh at once. Reduce the Y range or the number of chunks.');
      return;
    }
    const id = ++buildIdRef.current;
    setBuilding(true);
    setBuildError(null);
    setExportMessage(null);
    await tick();
    try {
      const p = provider();
      const single = colorMode === 'single' ? parseHexColor(singleColor) : null;
      const world = buildVoxelWorld({
        chunks: data,
        unitsPerBlock: 1,
        yMin: from,
        yMax: to,
        baseVoxels,
        hollow,
        wallVoxels,
        singleColor: single,
        baseColor: single ?? blockColor('stone'),
        columnPalette: (wx, wz, top, biomeId) => columnPalette(p, wx, wz, top, biomeId),
        features: p.kind === 'seed' ? { seed: p.seed, biomeNames: p.biomeNames } : undefined,
      });
      if (id !== buildIdRef.current) return;
      if (!world.solidCount) {
        throw new Error('No solid blocks in this slice. Widen the Y range or select different chunks.');
      }
      const built = meshVoxelWorld(world, { singleColor: single });
      const report = validateMesh(built);
      if (id !== buildIdRef.current) return;
      worldRef.current = world;
      setMesh(built);
      setValidation(report);
    } catch (error) {
      if (id !== buildIdRef.current) return;
      worldRef.current = null;
      setMesh(null);
      setValidation(null);
      setBuildError(error instanceof Error ? error.message : 'Could not build the model.');
    } finally {
      if (id === buildIdRef.current) setBuilding(false);
    }
  }

  // A new open world must not keep the previous world's model or verified flags.
  const worldIdentity = `${world.record?.id ?? 'none'}:${world.seed}`;
  const lastWorldIdentity = useRef(worldIdentity);
  useEffect(() => {
    if (lastWorldIdentity.current === worldIdentity) return;
    lastWorldIdentity.current = worldIdentity;
    autoLoadedRef.current = '';
    verifiedRef.current.clear();
    setVerifiedCount(0);
    setChunks([]);
    setLoadedKey('');
    setMesh(null);
    setValidation(null);
    worldRef.current = null;
    const x = Math.round(world.center.x);
    const z = Math.round(world.center.z);
    setCentreX(String(x));
    setCentreZ(String(z));
    lastCentre.current = { x, z };
    const center = { cx: Math.floor(x / 16), cz: Math.floor(z / 16) };
    const list = defaultSelection(center, 4);
    setSelected(new Set(list.map((c) => `${c.cx},${c.cz}`)));
    autoLoadedRef.current = dimension;
    void loadChunks(list);
    // The world identity is the trigger; loadChunks reads the current closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldIdentity]);

  // If the bridge connects or disconnects, rebuild from the correct source.
  // Keeping verified chunks after a disconnect would claim live data that is
  // no longer flowing, and keeping generated chunks after a connect would
  // ignore the verified blocks that just became available.
  const lastLiveSource = useRef(liveSource);
  useEffect(() => {
    if (lastLiveSource.current === liveSource) return;
    lastLiveSource.current = liveSource;
    if (!chunks.length) return;
    void loadChunks(chunks.map((chunk) => ({ cx: chunk.cx, cz: chunk.cz })));
    // Only a source change reloads; chunks are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSource]);

  // New verified blocks can arrive while the page is open. Replace those
  // chunks in place, without reloading generated chunks or resetting the view.
  const liveTick = liveStatus?.lastUpdate ?? 0;
  useEffect(() => {
    if (!liveSource || !chunks.length) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        const next = new Map(verifiedRef.current);
        const added = await fetchLiveChunks(next, chunks.map((chunk) => ({ cx: chunk.cx, cz: chunk.cz })));
        if (!added) return;
        // Only count chunks whose block payload decodes. A corrupt or partial
        // message must not be reported as verified data.
        const usable = new Map<string, LiveChunk>();
        for (const [key, live] of next) if (convertLive(live)) usable.set(key, live);
        if (usable.size === verifiedRef.current.size && added === 0) return;
        verifiedRef.current = usable;
        setVerifiedCount(usable.size);
        setChunks((previous) =>
          previous.map((chunk) => {
            const live = usable.get(`${chunk.cx},${chunk.cz}`);
            return live ? convertLive(live) ?? chunk : chunk;
          }),
        );
      })();
    }, 1200);
    return () => window.clearTimeout(timer);
    // liveTick changes when the mod sends fresh data; chunks are read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveTick, liveSource, loadedKey]);

  useEffect(() => {
    if (autoLoadedRef.current === dimension) return;
    autoLoadedRef.current = dimension;
    const x = Math.round(world.center.x);
    const z = Math.round(world.center.z);
    setCentreX(String(x));
    setCentreZ(String(z));
    lastCentre.current = { x, z };
    const center = { cx: Math.floor(x / 16), cz: Math.floor(z / 16) };
    const list = defaultSelection(center, 4);
    setSelected(new Set(list.map((c) => `${c.cx},${c.cz}`)));
    void loadChunks(list);
    // Selection is reset only when the dimension changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimension]);

  useEffect(() => {
    if (!chunks.length) return;
    // No timer: the preview follows every change at once. Rapid slider moves
    // cancel each other through buildIdRef, so only the last build finishes.
    void buildFrom(chunks, yMin, yMax);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chunks, yMin, yMax, baseMm, hollow, wallMm, colorMode, singleColor, autoScale, manualScale, buildScale]);

  // Once a model is loaded, moving the selection loads the new chunks on its
  // own so the preview keeps up without pressing Load again.
  useEffect(() => {
    if (!loadedKey || selectionKey === loadedKey) return;
    const timer = window.setTimeout(() => void loadChunks(selectedList), 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey]);

  const paintChunk = (cx: number, cz: number, add: boolean) => {
    const key = `${cx},${cz}`;
    if (add && selected.size >= 256 && !selected.has(key)) {
      toast('256 chunks is the maximum for one model.', 'warn');
      return;
    }
    setSelected((previous) => {
      if (add === previous.has(key)) return previous;
      const next = new Set(previous);
      if (add) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const applySurfacePreset = () => {
    setYMin(Math.max(dataRange.min, Math.round(dataRange.surfaceMin) - 24));
    setYMax(Math.min(dataRange.max, Math.round(dataRange.surfaceMax) + 4));
  };

  const applyFullPreset = () => {
    setYMin(dataRange.min);
    setYMax(dataRange.max);
  };

  const commitCentre = (axis: 'x' | 'z', raw: string) => {
    const x = axis === 'x' ? centreValue(raw, lastCentre.current.x) : centreXValue;
    const z = axis === 'z' ? centreValue(raw, lastCentre.current.z) : centreZValue;
    if (axis === 'x') setCentreX(raw);
    else setCentreZ(raw);
    lastCentre.current = { x, z };
    const preset = selectionPreset(selected, gridCenter);
    if (preset === 'custom') return;
    const nextCenter = { cx: Math.floor(x / 16), cz: Math.floor(z / 16) };
    setSelected(new Set(defaultSelection(nextCenter, Number(preset)).map((c) => `${c.cx},${c.cz}`)));
  };

  const centreOnMap = () => {
    const x = Math.round(world.center.x);
    const z = Math.round(world.center.z);
    setCentreX(String(x));
    setCentreZ(String(z));
    lastCentre.current = { x, z };
    const preset = selectionPreset(selected, gridCenter);
    if (preset === 'custom') return;
    const nextCenter = { cx: Math.floor(x / 16), cz: Math.floor(z / 16) };
    setSelected(new Set(defaultSelection(nextCenter, Number(preset)).map((c) => `${c.cx},${c.cz}`)));
  };

  const choosePreset = (value: string) => {
    if (value === 'custom') return;
    const side = Number(value);
    if (!Number.isInteger(side) || side < 2) return;
    if (side * side > 256) {
      toast('256 chunks is the maximum for one model.', 'warn');
      return;
    }
    setSelected(new Set(defaultSelection(gridCenter, side).map((c) => `${c.cx},${c.cz}`)));
    setGridSize((current) => (current >= side + 2 ? current : fitGrid(side)));
  };

  const handleExport = async () => {
    if (!mesh || !validation?.ok || !worldRef.current) return;
    const formatInfo = FORMATS.find((entry) => entry.id === format);
    if (!formatInfo) return;
    const single = colorMode === 'single' ? parseHexColor(singleColor) : null;
    const split = planSplit({ width: mesh.width, depth: mesh.depth, height: mesh.height }, exportScale, bed);
    const pieces = split.count === 1 ? [{ name: 'model', world: worldRef.current }] : splitWorld(worldRef.current, split);
    const baseName = sanitizeName(`${world.record?.name ?? 'worldlens'}-${dimension}`);
    setExporting(true);
    setExportMessage('Preparing export…');
    try {
      const prepared: MeshData[] = [];
      let triangles = 0;
      for (let index = 0; index < pieces.length; index++) {
        setExportMessage(`Checking piece ${index + 1} of ${pieces.length}…`);
        await tick();
        const pieceMesh =
          pieces.length === 1 && mesh ? mesh : meshVoxelWorld(pieces[index].world, { singleColor: single });
        const report = validateMesh(pieceMesh);
        if (!report.ok) {
          throw new Error(`Piece ${index + 1} is not watertight: ${report.reasons.join(' ')}`);
        }
        prepared.push(pieceMesh);
        triangles += report.triangles;
      }

      let target: string | null = null;
      if (desktop) {
        const suffix = pieces.length > 1 ? `-piece-1-of-${pieces.length}` : '';
        target = await api.chooseSaveFile({
          title: 'Export printable model',
          defaultName: `${baseName}${suffix}.${formatInfo.extension}`,
          filters: [{ name: formatInfo.label, extensions: [formatInfo.extension] }],
        });
        if (!target) {
          setExportMessage(null);
          return;
        }
      }

      for (let index = 0; index < prepared.length; index++) {
        const path =
          target == null ? null : index === 0 ? target : siblingPath(target, `-piece-${index + 1}-of-${pieces.length}`);
        const exportName = path
          ? fileBase(path)
          : `${baseName}${pieces.length > 1 ? `-piece-${index + 1}-of-${pieces.length}` : ''}`;
        setExportMessage(`Writing piece ${index + 1} of ${prepared.length}…`);
        await tick();
        const output = exportMesh(format, prepared[index], exportScale, exportName, world.record?.name ?? 'WorldLens');
        if (path) {
          await api.writeFile(path, output.primary.bytes);
          for (const extra of output.extras) {
            await api.writeFile(replaceExtension(path, extra.extension), extra.bytes);
          }
        } else {
          downloadFile(output.primary.bytes, `${exportName}.${output.primary.extension}`, output.mime);
          for (const extra of output.extras) {
            downloadFile(extra.bytes, `${exportName}.${extra.extension}`, 'text/plain');
          }
        }
      }
      const summary = `${prepared.length === 1 ? '1 model' : `${prepared.length} pieces`} · ${triangles.toLocaleString()} triangles`;
      setExportMessage(`Exported ${summary}.`);
      toast(`Export finished: ${summary}.`, 'info');
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Export failed.';
      setExportMessage(text);
      toast(text, 'error');
    } finally {
      setExporting(false);
    }
  };

  const selectionBlocks = selected.size * 256;
  const extruding = hollow ? 'hollow' : 'solid';

  return (
    <div className="print-page">
      <div className="print-source-bar">
        <div className="print-source-main">
          <span className="print-source-icon">
            <Icon name={liveSource ? 'plug' : world.kind === 'import' ? 'folder' : 'compass'} size={16} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="print-source-title">{sourceName}</div>
            <div className="print-source-sub">
              {sourceKind} · Java {world.record?.version ?? 'unknown'} · {DIM_LABEL[dimension] ?? dimension}
              {' · '}seed {world.seed || 'unknown'}
            </div>
          </div>
        </div>
        <Badge tone={liveSource ? 'accent' : undefined}>{sourceKind}</Badge>
        {chunks.length > 0 && (
          <Badge tone={verifiedCount === chunks.length ? 'accent' : verifiedCount > 0 ? 'warn' : undefined}>
            {verifiedCount} of {chunks.length} chunks verified
          </Badge>
        )}
        <div className="spacer" />
        <span className="tiny faint print-source-note">
          {liveSource
            ? 'Verified blocks from the companion mod replace generated blocks in explored chunks.'
            : liveConnected
              ? 'The companion mod is connected to a different world; this model uses the open world.'
              : 'Generated/imported data. No live Minecraft blocks are claimed.'}
        </span>
      </div>

      <aside className="print-side">
        <Panel title="Chunk selection" actions={<Badge tone={selectionDirty ? 'warn' : undefined}>{selected.size} chunks</Badge>}>
          <div className="grid" style={{ gap: 10 }}>
            <div className="row" style={{ gap: 6 }}>
              <Field label="Centre X (block)" style={{ flex: 1 }}>
                <TextInput value={centreX} onChange={(value) => commitCentre('x', value)} mono />
              </Field>
              <Field label="Centre Z (block)" style={{ flex: 1 }}>
                <TextInput value={centreZ} onChange={(value) => commitCentre('z', value)} mono />
              </Field>
            </div>
            <div className="hint">
              Chunk {gridCenter.cx}, {gridCenter.cz} · blocks {gridCenter.cx * 16} to {gridCenter.cx * 16 + 15} on X and{' '}
              {gridCenter.cz * 16} to {gridCenter.cz * 16 + 15} on Z. The grid centre follows the numbers you type.
            </div>
            <Field label="Selection size">
              <Select
                value={presetValue}
                onChange={choosePreset}
                options={[
                  { value: '2', label: '2 × 2 chunks' },
                  { value: '4', label: '4 × 4 chunks' },
                  { value: '8', label: '8 × 8 chunks' },
                  { value: '16', label: '16 × 16 chunks' },
                  { value: 'custom', label: 'Custom' },
                ]}
              />
            </Field>
            <div className="row">
              <Select
                value={String(gridSize)}
                onChange={(value) => setGridSize(Number(value))}
                options={GRID_SIZES.map((value) => ({ value: String(value), label: `${value} × ${value} grid` }))}
              />
              <Button size="sm" icon="crosshair" onClick={centreOnMap}>
                Map centre
              </Button>
            </div>
            <ChunkGrid center={gridCenter} size={gridSize} selected={selected} onPaint={paintChunk} disabled={loading} />
            <div className="row wrap" style={{ gap: 6 }}>
              <Button
                size="sm"
                onClick={() => {
                  const keys: string[] = [];
                  const half = Math.floor(gridSize / 2);
                  for (let dz = -half; dz < gridSize - half; dz++) {
                    for (let dx = -half; dx < gridSize - half; dx++) {
                      keys.push(`${gridCenter.cx + dx},${gridCenter.cz + dz}`);
                    }
                  }
                  if (keys.length > 256) {
                    toast('256 chunks is the maximum for one model.', 'warn');
                    return;
                  }
                  setSelected(new Set(keys));
                }}
              >
                Select grid
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            </div>
            <div className="hint">
              {selected.size} chunks · {(selectionBlocks / 1_000_000).toFixed(2)} million blocks of footprint. Drag across the
              grid to paint a selection.
            </div>
            <div className="row">
              <Button
                variant="primary"
                icon="download"
                loading={loading}
                onClick={() => void loadChunks(selectedList)}
                disabled={!selected.size}
              >
                Load {selected.size} chunk{selected.size === 1 ? '' : 's'}
              </Button>
              {loading && (
                <Button variant="ghost" onClick={() => { cancelRef.current = true; }}>
                  Cancel
                </Button>
              )}
            </div>
            {loading && <ProgressBar value={loadProgress} label="Generating terrain" />}
            {selectionDirty && !loading && (
              <div className="hint" style={{ color: 'var(--warning)' }}>
                Updating the model for the new selection…
              </div>
            )}
            {message && <div className="hint" style={{ color: 'var(--danger)' }}>{message}</div>}
          </div>
        </Panel>

        <Panel title="Slice height">
          <div className="grid" style={{ gap: 10 }}>
            <div className="row">
              <Field label="Min Y" style={{ flex: 1 }}>
                <NumberInput
                  value={yMin}
                  min={dataRange.min}
                  max={dataRange.max}
                  onChange={(value) => setYMin(Math.max(dataRange.min, Math.min(value, yMax - 1)))}
                />
              </Field>
              <Field label="Max Y" style={{ flex: 1 }}>
                <NumberInput
                  value={yMax}
                  min={dataRange.min}
                  max={dataRange.max}
                  onChange={(value) => setYMax(Math.min(dataRange.max, Math.max(value, yMin + 1)))}
                />
              </Field>
            </div>
            <Slider label="Minimum Y" value={yMin} min={dataRange.min} max={dataRange.max} onChange={(value) => setYMin(Math.min(value, yMax - 1))} />
            <Slider label="Maximum Y" value={yMax} min={dataRange.min} max={dataRange.max} onChange={(value) => setYMax(Math.max(value, yMin + 1))} />
            <div className="row" style={{ gap: 6 }}>
              <Button size="sm" onClick={applySurfacePreset}>Surface only</Button>
              <Button size="sm" onClick={applyFullPreset}>Full column</Button>
            </div>
            <div className="hint">Loaded range {dataRange.min}…{dataRange.max}. Surface {Math.round(dataRange.surfaceMin)}…{Math.round(dataRange.surfaceMax)}.</div>
            <div className="hint">
              Every block inside the chosen Y range is included: caves, overhangs, ores, buildings, water and lava. A load
              starts at the full world height, so nothing is skipped because it is under the surface. Use Surface only to
              trim the model.
            </div>
          </div>
        </Panel>
      </aside>

      <section className="print-stage">
        <div className="print-stage-bar">
          <div className="row" style={{ gap: 6 }}>
            <Badge tone="accent">{extruding}</Badge>
            {validation && <Badge tone={validation.ok ? 'accent' : 'danger'}>{validation.ok ? 'closed mesh' : 'invalid mesh'}</Badge>}
            {plan && plan.count > 1 && <Badge tone="warn">{plan.count} pieces</Badge>}
            <Badge title="Blocks from the companion mod versus generated or imported blocks">
              {liveSource ? 'Live' : 'Offline'} · {sourceName} · {verifiedCount}/{chunks.length || selected.size} verified
            </Badge>
          </div>
          <div className="spacer" />
          <Button size="sm" variant="ghost" icon="maximize" onClick={() => setResetSignal((value) => value + 1)}>Reset view</Button>
          <Button size="sm" variant="ghost" icon="grid" onClick={() => setWireframe((value) => !value)}>
            {wireframe ? 'Shaded' : 'Wireframe'}
          </Button>
        </div>
        <div className="print-canvas">
          <PrintPreview mesh={mesh} scale={exportScale} bed={bed} wireframe={wireframe} resetSignal={resetSignal} />
          <div className={`print-source-chip mono${liveSource ? ' live' : ''}`}>
            <span className="dot" />
            {sourceName} · {sourceKind} · {verifiedCount}/{chunks.length || selected.size} verified
          </div>
          {(building || loading) && (
            <div className="print-overlay">
              <span className="spinner" />
              <div>{loading ? 'Generating terrain…' : 'Building geometry…'}</div>
            </div>
          )}
          {!mesh && !building && !loading && (
            <div className="print-overlay quiet">
              <Icon name="printer" size={26} style={{ opacity: 0.5 }} />
              <div>Load chunks to build a printable model.</div>
            </div>
          )}
          {dimensions && (
            <div className="print-readout mono">
              {dimensions.width.toFixed(1)} × {dimensions.depth.toFixed(1)} × {dimensions.height.toFixed(1)} mm
            </div>
          )}
          <div className="print-bed-label mono">bed {printer.bedX} × {printer.bedY} × {printer.bedZ} mm</div>
        </div>
        <div className="print-stage-foot">
          <span className="tiny faint">
            {mesh
              ? `${mesh.voxelCount.toLocaleString()} blocks · ${(exportScale).toFixed(3)} mm per block`
              : 'Terrain comes from the loaded world; nothing is sent anywhere.'}
          </span>
          <div className="spacer" />
          {buildError && <span className="tiny" style={{ color: 'var(--danger)' }}>{buildError}</span>}
        </div>
      </section>

      <aside className="print-side right">
        <Panel
          title="Model"
          actions={<Button size="sm" variant="ghost" icon="settings" onClick={() => navigate('settings')}>Printer</Button>}
        >
          <div className="grid" style={{ gap: 11 }}>
            <div className="seg">
              <button className={autoScale ? 'active' : ''} onClick={() => setAutoScale(true)}>Fit to bed</button>
              <button className={!autoScale ? 'active' : ''} onClick={() => setAutoScale(false)}>Manual scale</button>
            </div>
            {!autoScale && (
              <Slider
                label="Scale"
                value={manualScale}
                min={0.1}
                max={4}
                step={0.05}
                onChange={setManualScale}
                format={(value) => `${value.toFixed(2)} mm/block`}
              />
            )}
            <Slider
              label="Base thickness"
              value={baseMm}
              min={0}
              max={10}
              step={0.5}
              onChange={setBaseMm}
              format={(value) => `${value} mm`}
            />
            <Toggle checked={hollow} onChange={setHollow} label="Hollow interior" />
            {hollow && (
              <Slider
                label="Wall thickness"
                value={wallMm}
                min={0.4}
                max={4}
                step={0.2}
                onChange={setWallMm}
                format={(value) => `${value.toFixed(1)} mm`}
              />
            )}
            <Field label="Colour">
              <div className="seg">
                <button className={colorMode === 'palette' ? 'active' : ''} onClick={() => setColorMode('palette')}>Terrain palette</button>
                <button className={colorMode === 'single' ? 'active' : ''} onClick={() => setColorMode('single')}>Single colour</button>
              </div>
            </Field>
            {colorMode === 'single' && (
              <div className="row">
                <input
                  type="color"
                  value={singleColor}
                  onChange={(event) => setSingleColor(event.target.value)}
                  className="print-color"
                  aria-label="Model colour"
                />
                <span className="mono tiny">{singleColor}</span>
              </div>
            )}
            <Button
              icon="cube"
              onClick={() => void buildFrom(chunks, yMin, yMax)}
              disabled={!chunks.length || building}
              loading={building}
            >
              Rebuild model
            </Button>
            {baseVoxels > 0 && <div className="hint">Base adds {baseVoxels} voxel layer{baseVoxels === 1 ? '' : 's'} under the model.</div>}
          </div>
        </Panel>

        <Panel title="Validation" actions={<Badge tone={validation?.ok ? 'accent' : validation ? 'danger' : undefined}>{validation?.ok ? 'printable' : validation ? 'blocked' : 'pending'}</Badge>}>
          {validation ? (
            <div className="grid" style={{ gap: 0 }}>
              <KeyValue k="Triangles" v={validation.triangles.toLocaleString()} />
              <KeyValue k="Vertices" v={validation.vertices.toLocaleString()} />
              <KeyValue k="Solid blocks" v={validation.blocks.toLocaleString()} />
              <KeyValue k="Watertight" v={validation.watertight ? 'yes' : 'no'} />
              <KeyValue k="Shells" v={validation.shells} />
              <KeyValue k="Non-manifold edges" v={validation.nonManifoldEdges} />
              {dimensions && (
                <>
                  <KeyValue k="Width" v={`${dimensions.width.toFixed(1)} mm`} />
                  <KeyValue k="Depth" v={`${dimensions.depth.toFixed(1)} mm`} />
                  <KeyValue k="Height" v={`${dimensions.height.toFixed(1)} mm`} />
                </>
              )}
              {validation.watertight && validation.shells > 1 && (
                <div className="hint" style={{ marginTop: 8 }}>
                  Multiple closed shells detected (an outer surface plus hollow interior). Each shell is watertight.
                </div>
              )}
              {validation.reasons.length > 0 && (
                <div className="hint" style={{ color: validation.ok ? 'var(--text-dim)' : 'var(--danger)', marginTop: 8 }}>
                  {validation.reasons.join(' ')}
                </div>
              )}
            </div>
          ) : (
            <div className="hint">Build a model to check whether the mesh is closed and manifold.</div>
          )}
        </Panel>

        <Panel title="Export">
          <div className="grid" style={{ gap: 10 }}>
            <Field label="Format" hint={FORMATS.find((entry) => entry.id === format)?.description}>
              <Select value={format} onChange={setFormat} options={FORMATS.map((entry) => ({ value: entry.id, label: entry.label }))} />
            </Field>
            {!FORMATS.find((entry) => entry.id === format)?.supportsColor && colorMode === 'palette' && (
              <div className="hint" style={{ color: 'var(--warning)' }}>This format drops colour. 3MF keeps the terrain palette.</div>
            )}
            {plan && plan.count > 1 && (
              <div className="hint" style={{ color: 'var(--warning)' }}>
                The model is larger than the bed and will be written as {plan.count} interlocking pieces, one file per piece.
              </div>
            )}
            <Button
              variant="primary"
              icon="save"
              onClick={() => void handleExport()}
              disabled={!validation?.ok || exporting || building}
              loading={exporting}
            >
              Export {FORMATS.find((entry) => entry.id === format)?.extension.toUpperCase()}
            </Button>
            {exportMessage && <div className="hint">{exportMessage}</div>}
            {!desktop && <div className="hint">Browser build: files download directly. The desktop app writes them wherever you choose.</div>}
            <div className="hint">
              Exports are checked for closed, manifold surfaces before writing. STL carries no colour data; use 3MF for Bambu
              Studio multi-colour slicing.
            </div>
          </div>
        </Panel>
      </aside>
    </div>
  );
}
