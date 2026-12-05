import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { OpenFileOptions, SaveFileOptions } from '../shared/api';
import type { Dimension, HardwareProfile, UpdateStatus, Waypoint } from '../shared/types';
import { LiveBridge } from './live';
import { discoverMinecraft, installCompanionMod, standardSearchPaths } from './minecraft';
import { LocalStore } from './store';
import { UpdateService } from './updater';
import { WorldSession } from './world';
import { exportXaero, importXaero } from './xaero';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const rendererDir = path.join(__dirname, '..', 'renderer');
let window: BrowserWindow | null = null;
let store: LocalStore;
let session: WorldSession | null = null;
let live: LiveBridge;
let updates: UpdateService;
let hardwareCache: HardwareProfile | null = null;

const send = (channel: string, payload: unknown) => {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
};

function navigate(route: string) {
  send('navigate', route);
  window?.show();
}

function recommendedPreset(cores: number, memoryGB: number): HardwareProfile['recommendedPreset'] {
  const score = cores * 2 + memoryGB;
  return score >= 40 ? 'ultra' : score >= 24 ? 'high' : score >= 12 ? 'medium' : 'low';
}

async function hardwareProfile(): Promise<HardwareProfile> {
  if (hardwareCache) return hardwareCache;
  const cpus = os.cpus();
  const memoryGB = Math.round(os.totalmem() / 1024 ** 3);
  let gpu = 'Unknown';
  try {
    const info = (await app.getGPUInfo('basic')) as {
      gpuDevice?: { deviceString?: string; vendorString?: string }[];
    };
    const device = info.gpuDevice?.[0];
    gpu = device?.deviceString || device?.vendorString || 'Unknown';
  } catch {
    gpu = 'Unavailable';
  }
  hardwareCache = {
    platform: process.platform,
    arch: process.arch,
    cpu: cpus[0]?.model?.trim() ?? 'Unknown CPU',
    cores: cpus.length,
    memoryGB,
    gpu,
    recommendedPreset: recommendedPreset(cpus.length, memoryGB),
  };
  return hardwareCache;
}

async function closeSession() {
  if (session) {
    await session.close().catch(() => {});
    session = null;
  }
}

async function openFolder(target: string) {
  await closeSession();
  session = await WorldSession.openFolder(target);
  return session.result();
}

async function openArchive(target: string) {
  await closeSession();
  session = await WorldSession.openArchive(target);
  return session.result();
}

function buildMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        { label: 'Open World Folder…', accelerator: 'CmdOrCtrl+O', click: () => void openWorldDialog() },
        { label: 'Import World Archive…', accelerator: 'CmdOrCtrl+Shift+O', click: () => void openArchiveDialog() },
        { type: 'separator' },
        { label: 'Close World', click: () => void closeSession() },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Dashboard', accelerator: 'CmdOrCtrl+H', click: () => navigate('dashboard') },
        { label: 'World Map', accelerator: 'CmdOrCtrl+1', click: () => navigate('map') },
        { label: '3D Viewer', accelerator: 'CmdOrCtrl+2', click: () => navigate('viewer') },
        { label: 'X-ray & Ores', accelerator: 'CmdOrCtrl+3', click: () => navigate('xray') },
        { label: 'Structures', accelerator: 'CmdOrCtrl+4', click: () => navigate('structures') },
        { label: '3D Printing', accelerator: 'CmdOrCtrl+5', click: () => navigate('print') },
        { label: 'Waypoints', accelerator: 'CmdOrCtrl+6', click: () => navigate('waypoints') },
        { label: 'Live Minecraft', accelerator: 'CmdOrCtrl+7', click: () => navigate('live') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'WorldLens on GitHub', click: () => void shell.openExternal('https://github.com/KrazyCone/WorldLens') },
        {
          label: 'About WorldLens',
          click: () =>
            dialog.showMessageBox({
              type: 'info',
              title: 'WorldLens',
              message: `WorldLens ${app.getVersion()}`,
              detail:
                'Minecraft world explorer with seed maps, 3D terrain, structure and ore search, waypoints and 3D printing exports.\n\nWorld generation uses the MIT-licensed cubiomes library. WorldLens is an independent project, not affiliated with Mojang or Microsoft.',
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function openWorldDialog() {
  if (!window) return null;
  const result = await dialog.showOpenDialog(window, {
    title: 'Open a Minecraft world',
    properties: ['openDirectory'],
    buttonLabel: 'Open world',
  });
  if (result.canceled || !result.filePaths[0]) return null;
  try {
    const opened = await openFolder(result.filePaths[0]);
    await store.saveWorld(opened.record);
    return opened;
  } catch (error) {
    await dialog.showMessageBox(window, {
      type: 'error',
      title: 'Could not open world',
      message: error instanceof Error ? error.message : 'The world could not be opened.',
    });
    return null;
  }
}

async function openArchiveDialog() {
  if (!window) return null;
  const result = await dialog.showOpenDialog(window, {
    title: 'Import a world archive',
    properties: ['openFile'],
    filters: [{ name: 'World archive', extensions: ['zip'] }],
    buttonLabel: 'Import',
  });
  if (result.canceled || !result.filePaths[0]) return null;
  try {
    const opened = await openArchive(result.filePaths[0]);
    await store.saveWorld(opened.record);
    return opened;
  } catch (error) {
    await dialog.showMessageBox(window, {
      type: 'error',
      title: 'Could not import archive',
      message: error instanceof Error ? error.message : 'The archive could not be imported.',
    });
    return null;
  }
}

function registerIpc() {
  ipcMain.on('app:info', (event) => {
    event.returnValue = { version: app.getVersion(), platform: process.platform };
  });
  ipcMain.handle('app:hardware', () => hardwareProfile());
  ipcMain.handle('store:get', (_event, key: string) => store.get(key) ?? null);
  ipcMain.handle('store:set', (_event, key: string, value: unknown) => store.set(key, value));
  ipcMain.handle('worlds:list', () => store.listWorlds());
  ipcMain.handle('worlds:save', (_event, record: Parameters<LocalStore['saveWorld']>[0]) => store.saveWorld(record));
  ipcMain.handle('worlds:remove', (_event, id: string) => store.removeWorld(id));
  ipcMain.handle('world:open-dialog', () => openWorldDialog());
  ipcMain.handle('world:open-archive', () => openArchiveDialog());
  ipcMain.handle('world:open-path', async (_event, target: string) => {
    if (!existsSync(target)) throw new Error('That world folder no longer exists.');
    const info = await stat(target);
    const opened = info.isDirectory() ? await openFolder(target) : await openArchive(target);
    await store.saveWorld(opened.record);
    return opened;
  });
  ipcMain.handle('world:close', async () => {
    await closeSession();
  });
  ipcMain.handle('world:chunk-summary', async (_event, cx: number, cz: number, dimension: Dimension) => {
    if (!session) return null;
    return session.summary(cx, cz, dimension);
  });
  ipcMain.handle('world:chunk-volume', async (_event, cx: number, cz: number, dimension: Dimension) => {
    if (!session) return null;
    return session.volume(cx, cz, dimension);
  });
  ipcMain.handle('minecraft:discover', () => discoverMinecraft());
  ipcMain.handle('minecraft:install-mod', (_event, id: string) => installCompanionMod(id));
  ipcMain.handle('dialog:save', async (_event, options: SaveFileOptions) => {
    if (!window) return null;
    const result = await dialog.showSaveDialog(window, {
      title: options.title,
      defaultPath: options.defaultName,
      filters: options.filters,
    });
    return result.canceled ? null : result.filePath ?? null;
  });
  ipcMain.handle('dialog:open', async (_event, options: OpenFileOptions) => {
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: options.title,
      filters: options.filters,
      properties: ['openFile'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle('fs:read-text', (_event, target: string) => readFile(target, 'utf8'));
  ipcMain.handle('fs:write', async (_event, target: string, data: Uint8Array | string) => {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, typeof data === 'string' ? data : Buffer.from(data));
  });
  ipcMain.handle('xaero:import', async (_event, target?: string) => {
    let selected = target;
    if (!selected) {
      if (!window) return null;
      const result = await dialog.showOpenDialog(window, {
        title: 'Select your XaeroWaypoints folder',
        properties: ['openDirectory'],
        buttonLabel: 'Import waypoints',
      });
      if (result.canceled || !result.filePaths[0]) return null;
      selected = result.filePaths[0];
    }
    return importXaero(selected);
  });
  ipcMain.handle('xaero:export', async (_event, waypoints: Waypoint[], target?: string) => {
    let selected = target;
    if (!selected) {
      if (!window) return null;
      const installs = await discoverMinecraft();
      const suggested = installs[0] ? path.join(installs[0].gameDir, 'XaeroWaypoints') : os.homedir();
      const result = await dialog.showOpenDialog(window, {
        title: 'Choose where to write Xaero waypoints',
        defaultPath: suggested,
        properties: ['openDirectory', 'createDirectory'],
        buttonLabel: 'Export here',
      });
      if (result.canceled || !result.filePaths[0]) return null;
      selected = result.filePaths[0];
    }
    return exportXaero(waypoints, selected);
  });
  ipcMain.handle('updates:check', () => updates.check());
  ipcMain.handle('updates:download', () => updates.download());
  ipcMain.handle('updates:install', () => updates.install());
  ipcMain.handle('updates:status', () => updates.getStatus());
  ipcMain.handle('live:start', () => live.start());
  ipcMain.handle('live:stop', () => live.stop());
  ipcMain.handle('live:status', () => live.getStatus());
  ipcMain.handle('live:waypoints', async (_event, waypoints: Waypoint[]) => {
    await live.setWaypoints(waypoints);
  });
  ipcMain.handle('system:paths', () => standardSearchPaths());
}

function createWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0c0f13',
    show: false,
    title: 'WorldLens',
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webgl: true,
    },
  });
  window.once('ready-to-show', () => window?.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const devUrl = process.env.WORLDLENS_DEV_URL;
  if (devUrl) void window.loadURL(devUrl);
  else void window.loadURL('app://worldlens/index.html');
  window.on('closed', () => {
    window = null;
  });
}

app.whenReady().then(async () => {
  store = new LocalStore(path.join(app.getPath('userData'), 'data'));
  await store.load();

  updates = new UpdateService((status: UpdateStatus) => send('updates:status', status));
  live = new LiveBridge({
    dataDir: path.join(app.getPath('userData'), 'data'),
    installations: () => discoverMinecraft(),
    onStatus: (status) => send('live:state', status),
  });

  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== 'worldlens') return new Response('Not found', { status: 404 });
    const requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const resolved = path.normalize(path.join(rendererDir, requested));
    if (!resolved.startsWith(rendererDir + path.sep) && resolved !== path.join(rendererDir, 'index.html')) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      return await net.fetch(pathToFileURL(resolved).toString());
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  registerIpc();
  buildMenu();
  createWindow();
  await live.start().catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void closeSession();
  void live?.stop();
});

const lock = app.requestSingleInstanceLock();
if (!lock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
}
