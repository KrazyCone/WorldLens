import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OpenFileOptions, SaveFileOptions, SystemSpecs } from '../shared/api';
import type { Dimension, HardwareProfile, LiveStatus, UpdateStatus, Waypoint } from '../shared/types';
import { log, logFile, logTail, reportFatal } from './logging';
import type { LocalStore } from './store';
import type { LiveBridge } from './live';
import type { UpdateService } from './updater';
import type { WorldSession } from './world';

// Write the first line before anything else can hang. This line is the proof
// that the main process started, even if Electron never becomes ready and no
// window ever opens. It needs no Electron API and writes synchronously.
log('main process started', {
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  logFile: logFile(),
});

// Escape hatch for a graphics driver that stalls startup: start the binary with
// WORLDLENS_DISABLE_GPU=1 to use software rendering.
if (process.env.WORLDLENS_DISABLE_GPU === '1') {
  log('hardware acceleration disabled by WORLDLENS_DISABLE_GPU');
  app.disableHardwareAcceleration();
}

process.on('uncaughtException', (error) => reportFatal('WorldLens hit an unexpected error', error));
process.on('unhandledRejection', (reason) => log('unhandled rejection', reason));

// If Electron never reports ready, no window and no normal error path can run.
// `dialog.showErrorBox` is allowed before ready, so this turns a silent hang
// into a message the user can read and send back.
const readyWatchdog = setTimeout(() => {
  if (app.isReady()) return;
  log('app ready did not fire within 12 seconds');
  try {
    dialog.showErrorBox(
      'WorldLens could not start',
      [
        'Electron did not finish starting, so WorldLens could not open a window.',
        '',
        'Last startup steps:',
        logTail(10),
        '',
        `Full log: ${logFile()}`,
      ].join('\n'),
    );
  } catch (error) {
    log('could not show the startup error box', error);
  }
}, 12000);
readyWatchdog.unref();

app.on('will-finish-launching', () => log('app will-finish-launching'));
app.once('ready', () => {
  clearTimeout(readyWatchdog);
  log('app ready');
});
app.on('child-process-gone', (_event, details) => log('child process gone', details));
// The preload asks for the version synchronously while the page starts.
// Answer it at module load or that renderer blocks before it can paint.
ipcMain.on('app:info', (event) => {
  event.returnValue = { version: app.getVersion(), platform: process.platform };
});
app.on('activate', () => {
  if (!app.isReady() || !singleInstanceLocked) return;
  if (!window || window.isDestroyed()) {
    createWindow();
    if (startupState === 'failed') {
      failWindow?.('WorldLens could not finish starting. See the startup log for the failing step.');
    }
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

// The Minecraft folder scanner is only needed when the interface asks for it.
// Keeping it off the launch path removes one more way for startup to stall.
let minecraftModule: Promise<typeof import('./minecraft')> | null = null;
function minecraft() {
  minecraftModule ??= import('./minecraft');
  return minecraftModule;
}

let window: BrowserWindow | null = null;
let singleInstanceLocked = false;
let store: LocalStore;
// The store file is read in the background while the interface starts. Every
// handler that reads or writes it waits on this promise first, so the first
// screen never gets defaults because the file was not ready yet.
let storeReady: Promise<void> = Promise.resolve();
let session: WorldSession | null = null;
let live: LiveBridge | null = null;
let updates: UpdateService | null = null;
let hardwareCache: HardwareProfile | null = null;

const IDLE_LIVE: LiveStatus = { running: false, port: 0, paired: false, players: [] };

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

function systemSpecs(): SystemSpecs {
  const cores = os.cpus().length;
  const memoryGB = Math.round(os.totalmem() / 1024 ** 3);
  return { cores, memoryGB, recommendedPreset: recommendedPreset(cores, memoryGB) };
}

async function hardwareProfile(): Promise<HardwareProfile> {
  if (hardwareCache) return hardwareCache;
  const specs = systemSpecs();
  const cpus = os.cpus();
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
    cores: specs.cores,
    memoryGB: specs.memoryGB,
    gpu,
    recommendedPreset: specs.recommendedPreset,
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
  const { WorldSession } = await import('./world');
  session = await WorldSession.openFolder(target);
  return session.result();
}

async function openArchive(target: string) {
  await closeSession();
  const { WorldSession } = await import('./world');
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
    await storeReady;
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
    await storeReady;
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
  ipcMain.on('renderer:ready', (event) => {
    if (window && event.sender === window.webContents) markWindowReady?.();
  });
  ipcMain.handle('app:hardware', () => hardwareProfile());
  ipcMain.handle('app:specs', () => systemSpecs());
  ipcMain.handle('store:get', async (_event, key: string) => {
    await storeReady;
    return store.get(key) ?? null;
  });
  ipcMain.handle('store:set', async (_event, key: string, value: unknown) => {
    await storeReady;
    return store.set(key, value);
  });
  ipcMain.handle('worlds:list', async () => {
    await storeReady;
    return store.listWorlds();
  });
  ipcMain.handle('worlds:save', async (_event, record: Parameters<LocalStore['saveWorld']>[0]) => {
    await storeReady;
    return store.saveWorld(record);
  });
  ipcMain.handle('worlds:remove', async (_event, id: string) => {
    await storeReady;
    return store.removeWorld(id);
  });
  ipcMain.handle('world:open-dialog', () => openWorldDialog());
  ipcMain.handle('world:open-archive', () => openArchiveDialog());
  ipcMain.handle('world:open-path', async (_event, target: string) => {
    if (!existsSync(target)) throw new Error('That world folder no longer exists.');
    const info = await stat(target);
    const opened = info.isDirectory() ? await openFolder(target) : await openArchive(target);
    await storeReady;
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
  ipcMain.handle('minecraft:discover', async () => (await minecraft()).discoverMinecraft());
  ipcMain.handle('minecraft:install-mod', async (_event, id: string) => (await minecraft()).installCompanionMod(id));
  ipcMain.handle('textures:load', async (_event, version?: string) => {
    // Load the texture reader (and its zip dependency) on demand. It must not
    // sit on the main-process startup path: a delay here means no window.
    try {
      const { loadBlockTextures } = await import('./textures');
      return await loadBlockTextures(version);
    } catch (error) {
      log('texture loading failed', error);
      throw error;
    }
  });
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
    const { importXaero } = await import('./xaero');
    return importXaero(selected);
  });
  ipcMain.handle('xaero:export', async (_event, waypoints: Waypoint[], target?: string) => {
    let selected = target;
    if (!selected) {
      if (!window) return null;
      const installs = await (await minecraft()).discoverMinecraft();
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
    const { exportXaero } = await import('./xaero');
    return exportXaero(waypoints, selected);
  });
  // The update and live services load after the first screen. Until they are
  // ready these handlers answer with an idle state instead of blocking.
  ipcMain.handle('updates:check', () => updates?.check() ?? Promise.resolve<UpdateStatus>({ state: 'idle' }));
  ipcMain.handle('updates:download', () => updates?.download() ?? Promise.resolve());
  ipcMain.handle('updates:install', () => {
    updates?.install();
  });
  ipcMain.handle('updates:status', () => updates?.getStatus() ?? ({ state: 'idle' } as UpdateStatus));
  ipcMain.handle('live:start', () => live?.start() ?? Promise.resolve(IDLE_LIVE));
  ipcMain.handle('live:stop', () => live?.stop() ?? Promise.resolve(IDLE_LIVE));
  ipcMain.handle('live:status', () => live?.getStatus() ?? IDLE_LIVE);
  ipcMain.handle('live:waypoints', async (_event, waypoints: Waypoint[]) => {
    await live?.setWaypoints(waypoints);
  });
  ipcMain.handle('live:chunk', async (_event, cx: number, cz: number, dimension: Dimension) =>
    live?.getChunk(cx, cz, dimension) ?? null,
  );
  ipcMain.handle(
    'live:request-chunks',
    async (_event, dimension: Dimension, chunks: { cx: number; cz: number }[]) => {
      live?.requestChunks(dimension, Array.isArray(chunks) ? chunks : []);
    },
  );
  ipcMain.handle('xaero:sync', async (_event, target?: string) => {
    const { syncXaero } = await import('./xaero');
    return syncXaero(target ? [target] : undefined);
  });
  ipcMain.handle('system:paths', async () => (await minecraft()).standardSearchPaths());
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

function pageDocument(title: string, body: string, width: number) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;background:#0c0f13;color:#e6edf3;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  main{max-width:${width}px;padding:32px}
  h1{margin:0 0 10px;font-size:20px}
  p{margin:8px 0;color:#9aa7b4}
  code{display:inline-block;padding:2px 5px;border-radius:4px;background:#1a212a;color:#d7e2ec;word-break:break-all}
  pre{margin:8px 0;padding:10px;border-radius:6px;background:#141b23;color:#c7d3de;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto}
  button{margin-top:18px;padding:8px 14px;border:0;border-radius:6px;background:#3b82f6;color:#fff;font:inherit;cursor:pointer}
</style></head>
<body><main>${body}</main></body></html>`;
}

/** Replace the page with a readable error instead of leaving an empty window. */
function showLoadFailure(win: BrowserWindow, summary: string) {
  const body = `
  <h1>WorldLens could not open its interface</h1>
  <p>${escapeHtml(summary)}</p>
  <p>The last startup steps were:</p>
  <pre>${escapeHtml(logTail(12))}</pre>
  <p>The full startup log is here:</p>
  <p><code>${escapeHtml(logFile())}</code></p>
  <button onclick="window.close()">Close WorldLens</button>`;
  const html = pageDocument('WorldLens could not start', body, 620);
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch((error) => log('failure page could not load', error));
  if (!win.isVisible()) win.show();
}

let failWindow: ((summary: string, detail?: unknown) => void) | null = null;
let markWindowReady: (() => void) | null = null;
let startupState: 'idle' | 'starting' | 'ready' | 'failed' = 'idle';

/**
 * Open the one window on the real interface. There is no splash page: a
 * splash is a whole extra renderer start plus a second navigation, and its
 * sync version request can stall the first paint. The interface draws its own
 * boot screen until the store answers.
 */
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

  let ready = false;
  let failed = false;
  const fail = (summary: string, detail: unknown) => {
    log('window load failure', summary, detail);
    // A renderer can crash after the interface mounted. That must still show
    // the failure page instead of leaving a dead window.
    if (failed || win.isDestroyed()) return;
    failed = true;
    clearTimeout(watchdog);
    showLoadFailure(win, summary);
  };
  const watchdog = setTimeout(() => {
    if (ready || failed || win.isDestroyed()) return;
    log('window load watchdog fired');
    failed = true;
    showLoadFailure(win, 'The interface did not finish loading. This usually points to a renderer or graphics problem.');
  }, 30000);
  failWindow = fail;
  // The page loading is not enough: a renderer exception can leave a blank
  // window after did-finish-load. The renderer sends this only after React has
  // mounted, so the watchdog covers that case too.
  markWindowReady = () => {
    if (ready || failed || win.isDestroyed()) return;
    ready = true;
    clearTimeout(watchdog);
    log('renderer ready');
  };

  win.once('ready-to-show', () => {
    log('window ready-to-show');
    win.show();
  });
  win.webContents.on('did-finish-load', () => {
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

  const openInterface = () => {
    const devUrl = process.env.WORLDLENS_DEV_URL;
    if (devUrl) void win.loadURL(devUrl).catch((error) => fail('Could not load the development server.', error));
    else void win.loadURL('app://worldlens/index.html').catch((error) => fail('Could not open the WorldLens interface.', error));
  };
  openInterface();

  win.on('closed', () => {
    clearTimeout(watchdog);
    failWindow = null;
    markWindowReady = null;
    window = null;
  });
}

async function start() {
  startupState = 'starting';
  try {
    log('startup', { userData: app.getPath('userData') });

    log('store loading');
    const { LocalStore } = await import('./store');
    store = new LocalStore(path.join(app.getPath('userData'), 'data'));
    // Read the file in the background. Every store handler awaits this, so a
    // slow disk delays the settings read, not the window.
    storeReady = store.load().catch((error) => log('store could not be loaded', error));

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
    log('creating window');
    createWindow();
    startupState = 'ready';
    log('interface loading');

    // Load the services after the interface has been asked to open. Neither
    // is needed for the first screen, and their IPC handlers answer with an
    // idle state until they exist. A failure here must not close the app.
    try {
      const [{ UpdateService }, { LiveBridge }] = await Promise.all([import('./updater'), import('./live')]);
      updates = new UpdateService((status: UpdateStatus) => send('updates:status', status));
      live = new LiveBridge({
        dataDir: path.join(app.getPath('userData'), 'data'),
        installations: async () => (await minecraft()).discoverMinecraft(),
        onStatus: (status) => send('live:state', status),
      });
      log('services ready');
      // Starting the bridge must never delay or block the window.
      void live
        .start()
        .then((status) => log('live bridge started', status))
        .catch((error) => log('live bridge could not start', error));
    } catch (error) {
      log('services could not start', error);
    }
  } catch (error) {
    startupState = 'failed';
    log('startup failed', error);
    reportFatal('WorldLens could not finish starting', error);
    if (!window) {
      try {
        createWindow();
      } catch (windowError) {
        log('window fallback failed', windowError);
      }
    }
    if (window && !window.isDestroyed()) {
      if (failWindow) failWindow('WorldLens could not finish starting. See the startup log for the failing step.');
      else showLoadFailure(window, 'WorldLens could not finish starting. See the startup log for the failing step.');
    }
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void closeSession();
  void live?.stop();
});

const lock = app.requestSingleInstanceLock();
singleInstanceLocked = lock;
log('single instance lock', lock);
if (!lock) {
  // Do not exit silently: a hung first instance otherwise looks like a launch
  // that produced no window at all. Show this at once instead of waiting for
  // `ready`, which a stuck first instance can delay.
  log('another instance is already running');
  try {
    dialog.showErrorBox(
      'WorldLens is already running',
      'A WorldLens process is already open. If you cannot see its window, quit it from Activity Monitor (or Task Manager) and open WorldLens again.',
    );
  } catch (error) {
    log('could not show the already-running dialog', error);
  }
  app.exit(0);
} else {
  app.whenReady().then(() => void start());
  app.on('second-instance', () => {
    log('second instance requested');
    if (!window || window.isDestroyed()) {
      if (app.isReady()) {
        createWindow();
        if (startupState === 'failed') {
          failWindow?.('WorldLens could not finish starting. See the startup log for the failing step.');
        }
      }
      return;
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
}
