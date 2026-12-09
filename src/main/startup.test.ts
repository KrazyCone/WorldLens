import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
  appReady: true,
  dialogs: [] as string[],
  readyResolve: null as null | (() => void),
  storeResolve: null as null | (() => void),
  storeLoads: 0,
  textureLoads: 0,
  textureModuleLoads: 0,
  failLive: false,
  windows: [] as Array<{ options: Record<string, unknown>; loadUrls: string[] }>,
  loadUrls: [] as string[],
  events: [] as string[],
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  onHandlers: new Map<string, (...args: unknown[]) => unknown>(),
};

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const app = new EventEmitter() as EventEmitter & Record<string, unknown>;
  Object.assign(app, {
    getVersion: () => '0.1.3',
    getPath: (name: string) => (name === 'logs' ? '/tmp/worldlens-test-logs' : '/tmp/worldlens-test-user'),
    setAppLogsPath: vi.fn(),
    isPackaged: false,
    isReady: () => state.appReady,
    getGPUInfo: vi.fn(async () => ({ gpuDevice: [] })),
    requestSingleInstanceLock: () => true,
    quit: vi.fn(),
    exit: vi.fn(),
    whenReady: () => new Promise<void>((resolve) => { state.readyResolve = resolve; }),
  });

  class FakeWindow extends EventEmitter {
    options: Record<string, unknown>;
    loadUrls: string[] = [];
    currentUrl = 'about:blank';
    webContents: any;
    session = {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
    };

    constructor(options: Record<string, unknown>) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        send: vi.fn(),
        getURL: () => this.currentUrl,
        setWindowOpenHandler: vi.fn(),
        session: this.session,
      });
      state.windows.push(this);
      state.events.push('window-created');
    }

    loadURL = vi.fn((url: string) => {
      this.currentUrl = url;
      this.loadUrls.push(url);
      state.loadUrls.push(url);
      state.events.push(url.startsWith('data:') ? 'load:splash' : 'load:interface');
      setImmediate(() => {
        this.webContents.emit('did-finish-load');
        this.emit('ready-to-show');
      });
      return Promise.resolve();
    });

    show = vi.fn();
    focus = vi.fn();
    restore = vi.fn();
    isMinimized = vi.fn(() => false);
    isVisible = vi.fn(() => true);
    isDestroyed = vi.fn(() => false);
  }

  return {
    app,
    BrowserWindow: FakeWindow,
    dialog: {
      showErrorBox: vi.fn((title: string) => state.dialogs.push(title)),
      showOpenDialog: vi.fn(),
      showSaveDialog: vi.fn(),
      showMessageBox: vi.fn(),
    },
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => state.handlers.set(channel, handler),
      on: (channel: string, handler: (...args: unknown[]) => unknown) => state.onHandlers.set(channel, handler),
    },
    Menu: { buildFromTemplate: vi.fn(() => ({})), setApplicationMenu: vi.fn() },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    shell: { openExternal: vi.fn() },
  };
});

vi.mock('./logging', () => ({
  log: vi.fn(),
  logFile: () => '/tmp/worldlens-test-logs/main.log',
  logTail: () => 'test tail',
  reportFatal: vi.fn(),
}));

vi.mock('./store', () => ({
  LocalStore: class {
    load() {
      state.storeLoads++;
      state.events.push('store-load');
      return new Promise<void>((resolve) => { state.storeResolve = resolve; });
    }
    get() { return undefined; }
    set = vi.fn();
    listWorlds = vi.fn(async () => []);
    saveWorld = vi.fn();
    removeWorld = vi.fn();
  },
}));

vi.mock('./minecraft', () => ({
  discoverMinecraft: vi.fn(async () => []),
  installCompanionMod: vi.fn(async () => ({ ok: false, message: 'not used' })),
  standardSearchPaths: vi.fn(() => []),
}));

vi.mock('./textures', () => {
  state.textureModuleLoads++;
  return {
    loadBlockTextures: vi.fn(async () => {
      state.textureLoads++;
      return { source: 'Test textures', textures: [] };
    }),
  };
});

vi.mock('./world', () => ({
  WorldSession: {
    openFolder: vi.fn(),
    openArchive: vi.fn(),
  },
}));

vi.mock('./xaero', () => ({
  importXaero: vi.fn(),
  exportXaero: vi.fn(),
}));

vi.mock('./live', () => ({
  LiveBridge: class {
    constructor(..._args: unknown[]) {
      if (state.failLive) throw new Error('Live bridge failed to initialise');
    }
    start = vi.fn(async () => ({ running: false }));
    stop = vi.fn();
    setWaypoints = vi.fn();
    getStatus = vi.fn(() => ({ running: false }));
  },
}));

vi.mock('./updater', () => ({
  UpdateService: class {
    check = vi.fn();
    download = vi.fn();
    install = vi.fn();
    getStatus = vi.fn(() => ({ state: 'idle' }));
    autoCheck = vi.fn();
  },
}));

describe('desktop startup', () => {
  afterEach(() => {
    for (const window of state.windows) {
      (window as unknown as EventEmitter).emit('closed');
    }
    state.windows.length = 0;
  });

  beforeEach(async () => {
    vi.resetModules();
    state.appReady = true;
    state.dialogs.length = 0;
    state.readyResolve = null;
    state.storeResolve = null;
    state.storeLoads = 0;
    state.textureLoads = 0;
    state.textureModuleLoads = 0;
    state.failLive = false;
    state.windows.length = 0;
    state.loadUrls.length = 0;
    state.events.length = 0;
    state.handlers.clear();
    state.onHandlers.clear();
    await import('./index');
    (state.readyResolve as unknown as (() => void) | null)?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
  });

  it('shows a window before the settings store finishes loading', () => {
    expect(state.windows).toHaveLength(1);
    expect(state.windows[0].options.show).toBe(true);
    expect(state.storeLoads).toBe(1);
    expect(state.onHandlers.get('app:info')).toBeTypeOf('function');
    expect(state.loadUrls).toHaveLength(1);
    expect(state.loadUrls[0]).toMatch(/^data:text\/html/);
    expect(state.events.indexOf('window-created')).toBeLessThan(state.events.indexOf('store-load'));
    expect(state.events.indexOf('load:splash')).toBeLessThan(state.events.indexOf('store-load'));
  });

  it('loads the interface once, only after the store is ready', async () => {
    expect(state.storeResolve).toBeTypeOf('function');
    (state.storeResolve as unknown as (() => void) | null)?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(state.loadUrls.filter((url) => url.startsWith('app:'))).toEqual(['app://worldlens/index.html']);
    expect(state.events.indexOf('store-load')).toBeLessThan(state.events.indexOf('load:interface'));
  });

  it('does not evaluate the texture module until the renderer asks for textures', async () => {
    expect(state.textureModuleLoads).toBe(0);
    expect(state.textureLoads).toBe(0);
    (state.storeResolve as unknown as (() => void) | null)?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(state.textureModuleLoads).toBe(0);
    const handler = state.handlers.get('textures:load');
    expect(handler).toBeTypeOf('function');
    await handler?.({}, '1.21');
    expect(state.textureModuleLoads).toBe(1);
    expect(state.textureLoads).toBe(1);
  });

  it('shows the error page if the renderer crashes after it reports ready', async () => {
    (state.storeResolve as unknown as (() => void) | null)?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    const ready = state.onHandlers.get('renderer:ready');
    const win = state.windows[0] as unknown as { webContents: EventEmitter };
    expect(ready).toBeTypeOf('function');
    ready?.({ sender: win.webContents });
    await new Promise<void>((resolve) => setImmediate(resolve));
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(state.loadUrls.at(-1)).toMatch(/^data:text\/html/);
  });

  it('shows the startup error page instead of loading a broken interface', async () => {
    state.failLive = true;
    (state.storeResolve as unknown as (() => void) | null)?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(state.loadUrls.filter((url) => url.startsWith('app:'))).toHaveLength(0);
    expect(state.loadUrls.at(-1)).toMatch(/^data:text\/html/);
  });
});

describe('startup before Electron is ready', () => {
  afterEach(() => {
    vi.useRealTimers();
    state.appReady = true;
  });

  it('shows a native error box when Electron never becomes ready', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    state.appReady = false;
    state.dialogs.length = 0;
    state.windows.length = 0;
    state.readyResolve = null;
    await import('./index');
    expect(state.dialogs).toHaveLength(0);
    vi.advanceTimersByTime(12_500);
    expect(state.dialogs).toEqual(['WorldLens could not start']);
  });
});
