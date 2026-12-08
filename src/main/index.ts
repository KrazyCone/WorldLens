import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OpenFileOptions, SaveFileOptions } from '../shared/api';
import type { Dimension, HardwareProfile, UpdateStatus, Waypoint } from '../shared/types';
import { LiveBridge } from './live';
import { log, logFile, reportFatal } from './logging';
import { discoverMinecraft, installCompanionMod, standardSearchPaths } from './minecraft';
import { loadBlockTextures } from './textures';
import { LocalStore } from './store';
import { UpdateService } from './updater';
import { WorldSession } from './world';
import { exportXaero, importXaero } from './xaero';

log('main starting', {
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  packaged: app.isPackaged,
  resources: process.resourcesPath,
  logFile: logFile(),
});

process.on('uncaughtException', (error) => reportFatal('WorldLens hit an unexpected error', error));
process.on('unhandledRejection', (reason) => log('unhandled rejection', reason));
app.on('will-finish-launching', () => log('app will-finish-launching'));
app.once('ready', () => log('app ready'));
app.on('child-process-gone', (_event, details) => log('child process gone', details));
app.on('activate', () => {
  if (!app.isReady()) return;
  if (!window || window.isDestroyed()) {
    createWindow();
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
});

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
  ipcMain.handle('textures:load', (_event, version?: string) => loadBlockTextures(version));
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

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function escapeHtml(value: string) {
  return value.replace(/[&<>\"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character] ?? character);
}

/** Replace the page with a readable error instead of leaving an empty window. */
function showLoadFailure(win: BrowserWindow, summary: string) {
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>WorldLens could not start</title>
<style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;background:#0c0f13;color:#e6edf3;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  main{max-width:620px;padding:32px}
  h1{margin:0 0 10px;font-size:20px}
  p{margin:8px 0;color:#9aa7b4}
  code{display:inline-block;padding:2px 5px;border-radius:4px;background:#1a212a;color:#d7e2ec;word-break:break-all}
  button{margin-top:18px;padding:8px 14px;border:0;border-radius:6px;background:#3b82f6;color:#fff;font:inherit;cursor:pointer}
</style></head>
<body><main>
  <h1>WorldLens could not open its interface</h1>
  <p>${escapeHtml(summary)}</p>
  <p>The startup log has the details:</p>
  <p><code>${escapeHtml(logFile())}</code></p>
  <button onclick="window.close()">Close WorldLens</button>
</main></body></html>`;
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch((error) => log('failure page could not load', error));
  if (!win.isVisible()) win.show();
}

function createWindow() {
  if (window && !window.isDestroyed()) {
    window.show();
    window.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0c0f13',
    // Show immediately. Waiting for ready-to-show means any renderer problem
    // leaves a running app with no window at all.
    show: true,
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
  window = win;

  let settled = false;
  const fail = (summary: string, detail: unknown) => {
    log('window load failure', summary, detail);
    if (settled || win.isDestroyed()) return;
    settled = true;
    clearTimeout(watchdog);
    showLoadFailure(win, summary);
  };
  const watchdog = setTimeout(() => {
    if (settled || win.isDestroyed()) return;
    log('window load watchdog fired');
    settled = true;
    showLoadFailure(win, 'The interface did not finish loading. This usually points to a renderer or graphics problem.');
  }, 20000);

  win.once('ready-to-show', () => {
    log('window ready-to-show');
    win.show();
  });
  win.webContents.on('did-finish-load', () => {
    settled = true;
    clearTimeout(watchdog);
    log('window did-finish-load', win.webContents.getURL().slice(0, 120));
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    fail(`The interface failed to load (${errorDescription}).`, { errorCode, validatedURL });
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log('renderer process gone', details);
    fail(`The interface process stopped (${details.reason}).`, details);
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => log('preload error', preloadPath, error));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Pointer lock gives the 3D view Minecraft-style mouse look. Everything else
  // (camera, microphone, notifications) stays denied.
  const allowedPermissions = new Set(['pointerLock', 'fullscreen']);
  win.webContents.session.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(allowedPermissions.has(permission)),
  );
  win.webContents.session.setPermissionCheckHandler((_contents, permission) =>
    allowedPermissions.has(permission),
  );

  const devUrl = process.env.WORLDLENS_DEV_URL;
  if (devUrl) void win.loadURL(devUrl).catch((error) => fail('Could not load the development server.', error));
  else void win.loadURL('app://worldlens/index.html').catch((error) => fail('Could not open the WorldLens interface.', error));

  win.on('closed', () => {
    clearTimeout(watchdog);
    window = null;
  });
}

async function start() {
  try {
    log('startup', { userData: app.getPath('userData') });
    store = new LocalStore(path.join(app.getPath('userData'), 'data'));
    await store.load().catch((error) => log('store could not be loaded', error));

    updates = new UpdateService((status: UpdateStatus) => send('updates:status', status));
    live = new LiveBridge({
      dataDir: path.join(app.getPath('userData'), 'data'),
      installations: () => discoverMinecraft(),
      onStatus: (status) => send('live:state', status),
    });

    protocol.handle('app', async (request) => {
      try {
        const url = new URL(request.url);
        if (url.hostname !== 'worldlens') return new Response('Not found', { status: 404 });
        const requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
        const resolved = path.normalize(path.join(rendererDir, requested));
        if (resolved !== rendererDir && !resolved.startsWith(rendererDir + path.sep)) {
          return new Response('Forbidden', { status: 403 });
        }
        const body = await readFile(resolved);
        return new Response(new Uint8Array(body), {
          headers: { 'content-type': MIME_TYPES[path.extname(resolved).toLowerCase()] ?? 'application/octet-stream' },
        });
      } catch (error) {
        log('renderer request failed', request.url, error);
        return new Response('Not found', { status: 404 });
      }
    });

    registerIpc();
    buildMenu();
    createWindow();
    log('window created');

    // Starting the bridge must never delay or block the window.
    void live
      .start()
      .then((status) => log('live bridge started', status))
      .catch((error) => log('live bridge could not start', error));
  } catch (error) {
    reportFatal('WorldLens could not finish starting', error);
    if (!window) {
      try {
        createWindow();
      } catch (windowError) {
        log('window fallback failed', windowError);
      }
    }
  }
}

app.whenReady().then(() => void start());

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void closeSession();
  void live?.stop();
});

const lock = app.requestSingleInstanceLock();
log('single instance lock', lock);
if (!lock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    log('second instance requested');
    if (!window || window.isDestroyed()) {
      if (app.isReady()) createWindow();
      return;
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
}
