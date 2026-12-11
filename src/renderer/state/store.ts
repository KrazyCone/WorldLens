import { create } from 'zustand';
import type {
  AppSettings,
  Dimension,
  LabelSettings,
  LayoutState,
  PerformancePreset,
  StructureMarker,
  StructureVisibility,
  Waypoint,
  WorldOpenResult,
  WorldRecord,
} from '../../shared/types';
import { STRUCTURES } from '../../shared/structures';
import { api } from '../platform';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  accent: '#3fbf8f',
  performance: {
    preset: 'high',
    renderDistance: 7,
    chunkBudgetPerFrame: 2,
    maxPixelRatio: 1.5,
    shadows: true,
    fog: true,
    smoothLighting: true,
    animateWater: true,
    distantTerrain: true,
    farDistance: 1024,
    lodLevels: 2,
  },
  reduceMotion: false,
  mapTileSize: 512,
  mapStyle: 'minecraft',
  autoSwitchTo3D: true,
  textureStyle: 'minecraft',
  showChunkGrid: false,
  showCoordinates: true,
  cameraSpeed: 1,
  invertY: false,
  labels: {
    terrain: true,
    blocks: true,
    structures: true,
    biomes: true,
    waypoints: true,
    players: true,
  },
  structureVisibility: { map: {}, viewer: {} },
  printer: {
    name: 'Bambu Lab A1',
    bedX: 256,
    bedY: 256,
    bedZ: 256,
    nozzle: 0.4,
    scaleToFit: true,
    baseThickness: 2,
  },
  shortcuts: {
    'nav.map': 'Mod+1',
    'nav.viewer': 'Mod+2',
    'nav.xray': 'Mod+3',
    'nav.structures': 'Mod+4',
    'nav.print': 'Mod+5',
    'viewer.reset': 'KeyR',
    'viewer.orbit': 'KeyO',
    'map.spawn': 'KeyC',
    'map.waypoint': 'KeyB',
  },
  betaUpdates: false,
};

export const DEFAULT_LAYOUT: LayoutState = {
  sidebarCollapsed: false,
  rightPanelWidth: 320,
  mapLayers: {
    biomes: true,
    heightshade: true,
    structure: true,
    slime: false,
    grid: false,
    players: true,
    waypoints: true,
    ores: false,
  },
  toolbar: ['layers', 'grid', 'spawn', 'waypoints'],
};

export type WorldKind = 'none' | 'seed' | 'import';

export interface WorldSession {
  kind: WorldKind;
  record: WorldRecord | null;
  seed: string;
  version: string;
  dimension: Dimension;
  spawn: { x: number; z: number } | null;
  center: { x: number; z: number };
  imported: WorldOpenResult | null;
  loading: boolean;
  error?: string;
  mods: string[];
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'warn';
}

interface State {
  hydrated: boolean;
  settings: AppSettings;
  layout: LayoutState;
  world: WorldSession;
  worlds: WorldRecord[];
  waypoints: Waypoint[];
  selectedStructure: StructureMarker | null;
  toasts: ToastMessage[];
  live: { connected: boolean; players: number };
  hydrate: () => Promise<void>;
  patchSettings: (patch: Partial<AppSettings>) => void;
  patchLayout: (patch: Partial<LayoutState>) => void;
  setPreset: (preset: PerformancePreset) => void;
  startSeedWorld: (
    seed: string,
    version: string,
    name?: string,
    options?: { center?: { x: number; z: number }; dimension?: Dimension },
  ) => Promise<void>;
  openImportedWorld: (result: WorldOpenResult) => Promise<void>;
  importWorldDialog: (archive: boolean) => Promise<void>;
  setDimension: (dimension: Dimension) => void;
  setCenter: (x: number, z: number) => void;
  setSpawn: (spawn: { x: number; z: number }) => void;
  clearWorld: () => void;
  refreshWorlds: () => Promise<void>;
  removeWorld: (id: string) => Promise<void>;
  addWaypoint: (waypoint: Omit<Waypoint, 'id' | 'createdAt'>) => Waypoint;
  updateWaypoint: (id: string, patch: Partial<Waypoint>) => void;
  removeWaypoint: (id: string) => void;
  setWaypoints: (waypoints: Waypoint[]) => void;
  mergeXaeroWaypoints: (incoming: Waypoint[]) => void;
  toggleStructureVisibility: (view: 'map' | 'viewer', key: string, visible: boolean) => void;
  setAllStructureVisibility: (view: 'map' | 'viewer', visible: boolean) => void;
  selectStructure: (structure: StructureMarker | null) => void;
  toast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: number) => void;
}

const emptyWorld: WorldSession = {
  kind: 'none',
  record: null,
  seed: '',
  version: '',
  dimension: 'overworld',
  spawn: null,
  center: { x: 0, z: 0 },
  imported: null,
  loading: false,
  mods: [],
};

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePersist(settings: AppSettings, layout: LayoutState) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void api.storeSet('settings', settings);
    void api.storeSet('layout', layout);
  }, 250);
}

function applyTheme(settings: AppSettings) {
  const dark =
    settings.theme === 'dark' ||
    (settings.theme === 'system' && (!window.matchMedia || window.matchMedia('(prefers-color-scheme: dark)').matches));
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--accent', settings.accent);
}

export const useApp = create<State>((set, get) => ({
  hydrated: false,
  settings: DEFAULT_SETTINGS,
  layout: DEFAULT_LAYOUT,
  world: emptyWorld,
  worlds: [],
  waypoints: [],
  selectedStructure: null,
  toasts: [],
  live: { connected: false, players: 0 },

  hydrate: async () => {
    const [storedSettings, storedLayout, storedWaypoints] = await Promise.all([
      api.storeGet('settings'),
      api.storeGet('layout'),
      api.storeGet('waypoints'),
    ]);
    const settings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...(storedSettings && typeof storedSettings === 'object' ? (storedSettings as Partial<AppSettings>) : {}),
      performance: {
        ...DEFAULT_SETTINGS.performance,
        ...((storedSettings as Partial<AppSettings> | null)?.performance ?? {}),
      },
      printer: {
        ...DEFAULT_SETTINGS.printer,
        ...((storedSettings as Partial<AppSettings> | null)?.printer ?? {}),
      },
      shortcuts: {
        ...DEFAULT_SETTINGS.shortcuts,
        ...((storedSettings as Partial<AppSettings> | null)?.shortcuts ?? {}),
      },
      labels: {
        ...DEFAULT_SETTINGS.labels,
        ...((storedSettings as Partial<AppSettings> | null)?.labels ?? {}),
      } as LabelSettings,
      structureVisibility: {
        map: {
          ...DEFAULT_SETTINGS.structureVisibility.map,
          ...((storedSettings as Partial<AppSettings> | null)?.structureVisibility?.map ?? {}),
        },
        viewer: {
          ...DEFAULT_SETTINGS.structureVisibility.viewer,
          ...((storedSettings as Partial<AppSettings> | null)?.structureVisibility?.viewer ?? {}),
        },
      } as StructureVisibility,
    };
    const layout: LayoutState = {
      ...DEFAULT_LAYOUT,
      ...(storedLayout && typeof storedLayout === 'object' ? (storedLayout as Partial<LayoutState>) : {}),
      mapLayers: {
        ...DEFAULT_LAYOUT.mapLayers,
        ...((storedLayout as Partial<LayoutState> | null)?.mapLayers ?? {}),
      },
    };
    applyTheme(settings);
    set({
      settings,
      layout,
      hydrated: true,
      waypoints: Array.isArray(storedWaypoints) ? (storedWaypoints as Waypoint[]) : [],
    });
    void get().refreshWorlds();
    // Tune a fresh profile to this machine. Only the CPU count and memory are
    // needed, which are instant. Do not ask for GPU details here: on macOS
    // that query can freeze the GPU process for many seconds, and a frozen GPU
    // process cannot paint the window. Settings fetches the GPU name only when
    // it is opened.
    if (!storedSettings) {
      void api
        .systemSpecs()
        .then((specs) => {
          const scale: Record<PerformancePreset, number> = { low: 4, medium: 6, high: 8, ultra: 11 };
          set({
            settings: {
              ...get().settings,
              performance: {
                ...get().settings.performance,
                preset: specs.recommendedPreset,
                renderDistance: scale[specs.recommendedPreset],
              },
            },
          });
        })
        .catch(() => {});
    }
  },

  patchSettings: (patch) => {
    const settings = { ...get().settings, ...patch };
    applyTheme(settings);
    set({ settings });
    schedulePersist(settings, get().layout);
  },

  patchLayout: (patch) => {
    const layout = { ...get().layout, ...patch };
    set({ layout });
    schedulePersist(get().settings, layout);
  },

  setPreset: (preset) => {
    const renderDistance = { low: 4, medium: 6, high: 8, ultra: 11 }[preset];
    get().patchSettings({ performance: { ...get().settings.performance, preset, renderDistance } });
  },

  startSeedWorld: async (seed, version, name, options) => {
    const trimmed = seed.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      set({ world: { ...get().world, error: 'Seeds must be a whole number (they may be negative).' } });
      get().toast('Seeds must be a whole number, for example 262 or -4172144997902289642.', 'error');
      return;
    }
    const targetDimension = options?.dimension ?? 'overworld';
    const record: WorldRecord = {
      id: `seed-${version}-${trimmed}`,
      name: name?.trim() || `Seed ${trimmed.slice(0, 18)}`,
      edition: 'java',
      version,
      seed: trimmed,
      source: 'seed',
      dimension: targetDimension,
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
    };
    const center = options?.center;
    set({
      world: {
        ...get().world,
        kind: 'seed',
        record,
        seed: trimmed,
        version,
        dimension: targetDimension,
        ...(center ? { spawn: center, center } : {}),
        loading: true,
        error: undefined,
        imported: null,
      },
    });
    try {
      await api.saveWorld(record);
    } catch {
      /* history is best-effort */
    }
    await get().refreshWorlds();
  },

  openImportedWorld: async (result) => {
    const record = { ...result.record, lastOpenedAt: Date.now() };
    set({
      world: {
        kind: 'import',
        record,
        seed: result.record.seed || '',
        version: result.record.version,
        dimension: record.dimension,
        spawn: result.spawn ?? { x: 0, z: 0 },
        center: result.spawn ?? { x: 0, z: 0 },
        imported: result,
        loading: false,
        mods: result.mods,
      },
    });
    try {
      await api.saveWorld(record);
    } catch {
      /* history is best-effort */
    }
    await get().refreshWorlds();
  },

  importWorldDialog: async (archive) => {
    try {
      const result = archive ? await api.openArchiveDialog() : await api.openWorldDialog();
      if (result) await get().openImportedWorld(result);
    } catch (error) {
      get().toast(error instanceof Error ? error.message : 'Could not import that world.', 'error');
    }
  },

  setDimension: (dimension) => set({ world: { ...get().world, dimension } }),
  setCenter: (x, z) => {
    const world = get().world;
    if (world.center.x === x && world.center.z === z) return;
    set({ world: { ...world, center: { x, z } } });
  },
  setSpawn: (spawn) => set({ world: { ...get().world, spawn, center: spawn } }),

  clearWorld: () => {
    void api.closeWorld();
    set({ world: emptyWorld, selectedStructure: null });
  },

  refreshWorlds: async () => {
    try {
      const worlds = await api.listWorlds();
      set({ worlds });
    } catch {
      /* ignore */
    }
  },

  removeWorld: async (id) => {
    await api.removeWorld(id);
    if (get().world.record?.id === id) get().clearWorld();
    await get().refreshWorlds();
  },

  addWaypoint: (waypoint) => {
    const created: Waypoint = {
      ...waypoint,
      id: `wp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
    };
    const waypoints = [...get().waypoints, created];
    set({ waypoints });
    void api.storeSet('waypoints', waypoints);
    return created;
  },

  updateWaypoint: (id, patch) => {
    const waypoints = get().waypoints.map((w) => (w.id === id ? { ...w, ...patch } : w));
    set({ waypoints });
    void api.storeSet('waypoints', waypoints);
  },

  removeWaypoint: (id) => {
    const waypoints = get().waypoints.filter((w) => w.id !== id);
    set({ waypoints });
    void api.storeSet('waypoints', waypoints);
  },

  setWaypoints: (waypoints) => {
    set({ waypoints });
    void api.storeSet('waypoints', waypoints);
  },

  mergeXaeroWaypoints: (incoming) => {
    // Xaero sync must be idempotent: the same file is rescanned on every change.
    // Match on the stable game file key, then fall back to rounded coordinates,
    // so a renamed file does not create a second copy of the same waypoint.
    const signature = (waypoint: Waypoint) =>
      `${waypoint.dimension}:${Math.round(waypoint.x)}:${Math.round(waypoint.y)}:${Math.round(waypoint.z)}:${waypoint.name.toLowerCase()}`;
    const existing = get().waypoints;
    const bySignature = new Map(existing.map((waypoint) => [signature(waypoint), waypoint]));
    const next = [...existing];
    let added = 0;
    let updated = 0;
    for (const waypoint of incoming) {
      const key = signature(waypoint);
      const previous = bySignature.get(key);
      if (previous) {
        const index = next.findIndex((entry) => entry.id === previous.id);
        if (index >= 0) {
          next[index] = { ...previous, ...waypoint, id: previous.id, createdAt: previous.createdAt, source: 'xaero' };
          updated++;
        }
        continue;
      }
      next.push(waypoint);
      bySignature.set(key, waypoint);
      added++;
    }
    if (!added && !updated) return;
    set({ waypoints: next });
    void api.storeSet('waypoints', next);
  },

  toggleStructureVisibility: (view, key, visible) => {
    const settings = get().settings;
    get().patchSettings({
      structureVisibility: {
        ...settings.structureVisibility,
        [view]: { ...settings.structureVisibility[view], [key]: visible },
      },
    });
  },

  setAllStructureVisibility: (view, visible) => {
    const settings = get().settings;
    const map: Record<string, boolean> = {};
    // Write every known structure key, not only the ones already stored, so a
    // later "show all" really covers structures the user has not toggled yet.
    for (const structure of STRUCTURES) map[structure.key] = visible;
    get().patchSettings({ structureVisibility: { ...settings.structureVisibility, [view]: map } });
  },

  selectStructure: (selectedStructure) => set({ selectedStructure }),

  toast: (text, tone = 'info') => {
    const id = Date.now() + Math.random();
    set({ toasts: [...get().toasts, { id, text, tone }] });
    setTimeout(() => get().dismissToast(id), 6000);
  },

  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const WAYPOINT_COLORS = [
  '#3fbf8f',
  '#58a6ff',
  '#e3a64f',
  '#e05f6b',
  '#b98cf0',
  '#f08cbd',
  '#7ad4d8',
  '#c7d64d',
];

export const WAYPOINT_ICONS = ['pin', 'star', 'home', 'castle', 'gem', 'pickaxe', 'tree', 'water', 'spawn', 'skull'];
