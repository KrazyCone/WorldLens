import { contextBridge, ipcRenderer } from 'electron';
import type { OpenFileOptions, SaveFileOptions, SystemSpecs, WorldLensApi } from '../shared/api';
import type {
  Dimension,
  LiveChunk,
  LiveStatus,
  UpdateStatus,
  Waypoint,
  WorldRecord,
} from '../shared/types';

const info = ipcRenderer.sendSync('app:info') as { version: string; platform: string };

function subscribe<T>(channel: string, callback: (payload: T) => void) {
  const handler = (_event: unknown, payload: T) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: WorldLensApi = {
  version: info.version,
  platform: info.platform,
  rendererReady: () => ipcRenderer.send('renderer:ready'),
  hardware: () => ipcRenderer.invoke('app:hardware'),
  systemSpecs: () => ipcRenderer.invoke('app:specs') as Promise<SystemSpecs>,
  storeGet: (key) => ipcRenderer.invoke('store:get', key),
  storeSet: (key, value) => ipcRenderer.invoke('store:set', key, value),
  listWorlds: () => ipcRenderer.invoke('worlds:list'),
  saveWorld: (record: WorldRecord) => ipcRenderer.invoke('worlds:save', record),
  removeWorld: (id) => ipcRenderer.invoke('worlds:remove', id),
  openWorldDialog: () => ipcRenderer.invoke('world:open-dialog'),
  openWorldPath: (path) => ipcRenderer.invoke('world:open-path', path),
  openArchiveDialog: () => ipcRenderer.invoke('world:open-archive'),
  closeWorld: () => ipcRenderer.invoke('world:close'),
  chunkSummary: (cx, cz, dimension: Dimension) => ipcRenderer.invoke('world:chunk-summary', cx, cz, dimension),
  chunkVolume: (cx, cz, dimension: Dimension) => ipcRenderer.invoke('world:chunk-volume', cx, cz, dimension),
  discoverMinecraft: () => ipcRenderer.invoke('minecraft:discover'),
  installCompanionMod: (id) => ipcRenderer.invoke('minecraft:install-mod', id),
  loadBlockTextures: (version?: string) => ipcRenderer.invoke('textures:load', version),
  chooseSaveFile: (options: SaveFileOptions) => ipcRenderer.invoke('dialog:save', options),
  chooseOpenFile: (options: OpenFileOptions) => ipcRenderer.invoke('dialog:open', options),
  readTextFile: (path) => ipcRenderer.invoke('fs:read-text', path),
  writeFile: (path, data) => ipcRenderer.invoke('fs:write', path, data),
  importXaero: (path?: string) => ipcRenderer.invoke('xaero:import', path),
  exportXaero: (waypoints: Waypoint[], path?: string) => ipcRenderer.invoke('xaero:export', waypoints, path),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  downloadUpdate: () => ipcRenderer.invoke('updates:download'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  getUpdateStatus: () => ipcRenderer.invoke('updates:status'),
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => subscribe('updates:status', callback),
  startLive: () => ipcRenderer.invoke('live:start'),
  stopLive: () => ipcRenderer.invoke('live:stop'),
  getLiveStatus: () => ipcRenderer.invoke('live:status'),
  onLiveState: (callback: (status: LiveStatus) => void) => subscribe('live:state', callback),
  pushLiveWaypoints: (waypoints) => ipcRenderer.invoke('live:waypoints', waypoints),
  liveChunk: (cx: number, cz: number, dimension: Dimension) =>
    ipcRenderer.invoke('live:chunk', cx, cz, dimension) as Promise<LiveChunk | null>,
  requestLiveChunks: (dimension: Dimension, chunks: { cx: number; cz: number }[]) =>
    ipcRenderer.invoke('live:request-chunks', dimension, chunks),
  xaeroSync: (path?: string) => ipcRenderer.invoke('xaero:sync', path),
  onNavigate: (callback: (route: string) => void) => subscribe('navigate', callback),
};

contextBridge.exposeInMainWorld('worldlens', api);
