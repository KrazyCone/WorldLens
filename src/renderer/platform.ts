import type { SystemSpecs, WorldLensApi } from '../shared/api';
import type { HardwareProfile, LiveStatus, UpdateStatus } from '../shared/types';

const isDesktop = typeof window !== 'undefined' && !!window.worldlens;

function localStore() {
  return {
    async get(key: string) {
      try {
        const raw = localStorage.getItem(`worldlens.${key}`);
        return raw ? (JSON.parse(raw) as unknown) : null;
      } catch {
        return null;
      }
    },
    async set(key: string, value: unknown) {
      localStorage.setItem(`worldlens.${key}`, JSON.stringify(value));
    },
  };
}

function detectHardware(): HardwareProfile {
  const cores = navigator.hardwareConcurrency || 4;
  const memoryGB = Math.round(((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8) * 10) / 10;
  const gpu = (() => {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      if (!gl) return 'No WebGL';
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) return String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
      return String(gl.getParameter(gl.RENDERER));
    } catch {
      return 'Unknown';
    }
  })();
  const score = cores * 2 + memoryGB;
  const recommendedPreset = score >= 40 ? 'ultra' : score >= 24 ? 'high' : score >= 12 ? 'medium' : 'low';
  return {
    platform: navigator.platform || 'web',
    arch: 'unknown',
    cpu: navigator.userAgent,
    cores,
    memoryGB,
    gpu,
    recommendedPreset,
  };
}

function browserSpecs(): SystemSpecs {
  const cores = navigator.hardwareConcurrency || 4;
  const memoryGB = Math.round((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8);
  const score = cores * 2 + memoryGB;
  return {
    cores,
    memoryGB,
    recommendedPreset: score >= 40 ? 'ultra' : score >= 24 ? 'high' : score >= 12 ? 'medium' : 'low',
  };
}

const idleUpdate: UpdateStatus = { state: 'idle' };
const idleLive: LiveStatus = { running: false, port: 0, paired: false, players: [] };

const browserApi: WorldLensApi = {
  version: '0.1.3',
  platform: 'web',
  rendererReady: () => {},
  hardware: async () => detectHardware(),
  systemSpecs: async () => browserSpecs(),
  storeGet: (key) => localStore().get(key),
  storeSet: (key, value) => localStore().set(key, value),
  listWorlds: async () => {
    const worlds = await localStore().get('worlds');
    return Array.isArray(worlds) ? (worlds as never[]) : [];
  },
  saveWorld: async (record) => {
    const worlds = (await localStore().get('worlds')) as never[] | null;
    const list = Array.isArray(worlds) ? worlds : [];
    const next = [record, ...list.filter((w) => (w as { id: string }).id !== record.id)];
    await localStore().set('worlds', next.slice(0, 24));
  },
  removeWorld: async (id) => {
    const worlds = (await localStore().get('worlds')) as { id: string }[] | null;
    if (Array.isArray(worlds)) await localStore().set('worlds', worlds.filter((w) => w.id !== id));
  },
  openWorldDialog: async () => {
    throw new Error('Importing world folders requires the WorldLens desktop app.');
  },
  openWorldPath: async () => {
    throw new Error('Importing world folders requires the WorldLens desktop app.');
  },
  openArchiveDialog: async () => {
    throw new Error('Importing world archives requires the WorldLens desktop app.');
  },
  closeWorld: async () => {},
  chunkSummary: async () => null,
  chunkVolume: async () => null,
  discoverMinecraft: async () => [],
  installCompanionMod: async () => ({
    ok: false,
    message: 'Installing the companion mod requires the WorldLens desktop app.',
  }),
  loadBlockTextures: async () => ({ source: null, textures: [] }),
  chooseSaveFile: async () => {
    throw new Error('Saving files requires the WorldLens desktop app.');
  },
  chooseOpenFile: async () => null,
  readTextFile: async () => {
    throw new Error('Reading files requires the WorldLens desktop app.');
  },
  writeFile: async () => {
    throw new Error('Writing files requires the WorldLens desktop app.');
  },
  importXaero: async () => {
    throw new Error('Xaero imports require the WorldLens desktop app. Use the .json export from Xaero and import it there.');
  },
  exportXaero: async () => {
    throw new Error('Xaero exports require the WorldLens desktop app.');
  },
  checkForUpdates: async () => idleUpdate,
  downloadUpdate: async () => {},
  installUpdate: async () => {},
  getUpdateStatus: async () => idleUpdate,
  onUpdateStatus: () => () => {},
  startLive: async () => idleLive,
  stopLive: async () => idleLive,
  getLiveStatus: async () => idleLive,
  onLiveState: () => () => {},
  pushLiveWaypoints: async () => {},
  liveChunk: async () => null,
  requestLiveChunks: async () => {},
  xaeroSync: async () => null,
  onNavigate: () => () => {},
};

export const api: WorldLensApi = isDesktop ? window.worldlens! : browserApi;
export const desktop = isDesktop;
