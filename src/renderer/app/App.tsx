import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { UpdateStatus } from '../../shared/types';
import { Icon } from '../components/Icon';
import { Tip, ToastHost, TooltipProvider } from '../components/ui';
import { api, desktop } from '../platform';
import { useApp } from '../state/store';
import { activateImportedWorld, activateSeedWorld, disposeProvider } from '../world/provider';
import { DashboardPage } from './pages/DashboardPage';
import { LivePage } from './pages/LivePage';

// Every view except the dashboard is split into its own chunk. The 3D code
// (three.js) is the largest part of the bundle and most launches never open
// it, so loading it up front made the first screen wait for nothing.
const MapPage = lazy(() => import('./pages/MapPage').then((module) => ({ default: module.MapPage })));
const ViewerPage = lazy(() => import('./pages/ViewerPage').then((module) => ({ default: module.ViewerPage })));
const XrayPage = lazy(() => import('./pages/XrayPage').then((module) => ({ default: module.XrayPage })));
const StructuresPage = lazy(() => import('./pages/StructuresPage').then((module) => ({ default: module.StructuresPage })));
const PrintPage = lazy(() => import('./pages/PrintPage').then((module) => ({ default: module.PrintPage })));
const WaypointsPage = lazy(() => import('./pages/WaypointsPage').then((module) => ({ default: module.WaypointsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const PortalPage = lazy(() => import('../features/portal/PortalPage').then((module) => ({ default: module.PortalPage })));

export type Route =
  | 'dashboard'
  | 'map'
  | 'viewer'
  | 'xray'
  | 'structures'
  | 'print'
  | 'portal'
  | 'waypoints'
  | 'live'
  | 'settings';

const ROUTES: { id: Route; label: string; icon: string; section: string; requiresWorld?: boolean }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', section: 'Overview' },
  { id: 'map', label: 'World Map', icon: 'map', section: 'Explore', requiresWorld: true },
  { id: 'viewer', label: '3D Viewer', icon: 'cube', section: 'Explore', requiresWorld: true },
  { id: 'xray', label: 'X-ray & Ores', icon: 'gem', section: 'Analyze', requiresWorld: true },
  { id: 'structures', label: 'Structures', icon: 'castle', section: 'Analyze', requiresWorld: true },
  { id: 'print', label: '3D Printing', icon: 'printer', section: 'Create', requiresWorld: true },
  { id: 'portal', label: 'Portal Calculator', icon: 'portal', section: 'Create' },
  { id: 'waypoints', label: 'Waypoints', icon: 'pin', section: 'Organize', requiresWorld: true },
  { id: 'live', label: 'Live Minecraft', icon: 'plug', section: 'Connect' },
  { id: 'settings', label: 'Settings', icon: 'settings', section: 'System' },
];

const TITLES: Record<Route, string> = {
  dashboard: 'Dashboard',
  map: 'World Map',
  viewer: '3D Viewer',
  xray: 'X-ray & Ore Finder',
  structures: 'Structures',
  print: '3D Printing',
  portal: 'Nether Portal Calculator',
  waypoints: 'Waypoints',
  live: 'Live Minecraft',
  settings: 'Settings',
};

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (ROUTES.find((route) => route.id === raw)?.id ?? 'dashboard') as Route;
}

export function App() {
  const hydrated = useApp((state) => state.hydrated);
  const hydrate = useApp((state) => state.hydrate);
  const world = useApp((state) => state.world);
  const settings = useApp((state) => state.settings);
  const layout = useApp((state) => state.layout);
  const toasts = useApp((state) => state.toasts);
  const waypoints = useApp((state) => state.waypoints);
  const dismissToast = useApp((state) => state.dismissToast);
  const patchLayout = useApp((state) => state.patchLayout);
  const patchSettings = useApp((state) => state.patchSettings);

  const [route, setRoute] = useState<Route>(parseHash);
  const [providerReady, setProviderReady] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' });
  const [liveDot, setLiveDot] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // Tell the main process the interface actually mounted. The startup
  // watchdog stops on this, not merely when the HTML finishes loading.
  useEffect(() => {
    const frame = requestAnimationFrame(() => api.rendererReady());
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!desktop) return;
    void api.pushLiveWaypoints(waypoints).catch(() => {});
  }, [waypoints]);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Keep this stable. Pages pass it into effects and memoised callbacks; a new
  // function on every render made the map emit its viewport again, which set
  // the centre, which rendered App again: an endless update loop that ended
  // with a blank window.
  const navigate = useCallback((next: Route) => {
    window.location.hash = `/${next}`;
    setRoute(next);
  }, []);

  useEffect(() => api.onNavigate((target) => {
    if (ROUTES.some((entry) => entry.id === target)) navigate(target as Route);
  }), [navigate]);

  useEffect(() => {
    if (!desktop) return;
    void api.getUpdateStatus().then(setUpdate);
    return api.onUpdateStatus((status) => {
      setUpdate(status);
      if (status.state === 'available' && status.version) {
        useApp.getState().toast(`WorldLens ${status.version} is available to download.`, 'info');
      }
    });
  }, []);

  useEffect(() => {
    let alive = true;
    void api.getLiveStatus().then((status) => alive && setLiveDot(status.paired));
    const off = api.onLiveState((status) => alive && setLiveDot(status.paired));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const activationKey =
    world.kind === 'seed'
      ? `seed:${world.seed}:${world.version}`
      : world.kind === 'import'
        ? `import:${world.imported?.record.id}:${world.imported?.chunkCount}:${world.dimension}`
        : '';

  useEffect(() => {
    let alive = true;
    if (!activationKey || !world.record) {
      disposeProvider();
      setProviderReady(false);
      return;
    }
    setProviderReady(false);
    setProviderError(null);
    const activate = async () => {
      try {
        if (world.kind === 'seed') {
          await activateSeedWorld(world.version, world.seed, true);
        } else if (world.imported) {
          await activateImportedWorld(world.imported, world.dimension);
        }
        if (!alive) return;
        setProviderReady(true);
        useApp.getState().setCenter(world.spawn?.x ?? 0, world.spawn?.z ?? 0);
      } catch (error) {
        if (!alive) return;
        setProviderError(error instanceof Error ? error.message : 'Could not prepare this world.');
        useApp.getState().toast(error instanceof Error ? error.message : 'Could not prepare this world.', 'error');
      }
    };
    void activate();
    return () => {
      alive = false;
    };
    // The activation key captures the seed/version or imported world identity.
  }, [activationKey]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (event.key === 'F5' || event.key === 'F12') return;
      // The 3D viewer uses Space and Control for flight. While its canvas has
      // focus, do not let those keys trigger a page shortcut or a focused
      // button behind the scene.
      if (target?.closest('.viewer-stage') || document.activeElement?.closest('.viewer-stage')) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod) {
        const map: Record<string, Route> = {
          '1': 'map',
          '2': 'viewer',
          '3': 'xray',
          '4': 'structures',
          '5': 'print',
          '6': 'waypoints',
          '7': 'live',
          ',': 'settings',
        };
        const next = map[event.key];
        if (next) {
          event.preventDefault();
          navigate(next);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [navigate]);

  useEffect(() => {
    const collapsed = layout.sidebarCollapsed;
    document.documentElement.style.setProperty('--sidebar', collapsed ? '66px' : '236px');
  }, [layout.sidebarCollapsed]);

  const sections = useMemo(() => {
    const map = new Map<string, typeof ROUTES>();
    for (const entry of ROUTES) {
      const list = map.get(entry.section) ?? [];
      list.push(entry);
      map.set(entry.section, list);
    }
    return [...map.entries()];
  }, []);

  const worldLabel = world.record?.name ?? 'No world open';
  const worldSub = world.kind === 'seed' ? `Seed ${world.seed}` : world.imported ? `${world.imported.chunkCount.toLocaleString()} chunks` : 'Pick a seed or import a world';

  if (!hydrated) {
    return (
      <div className="boot">
        <div className="brand-mark">
          <Icon name="cube" size={18} />
        </div>
        <div>Loading WorldLens…</div>
      </div>
    );
  }

  const needsWorld = ROUTES.find((entry) => entry.id === route)?.requiresWorld && world.kind === 'none';

  return (
    <TooltipProvider>
      <div className={`app ${layout.sidebarCollapsed ? 'collapsed' : ''}`}>
        <aside className="sidebar no-select">
          <div className="brand">
            <div className="brand-mark">
              <Icon name="cube" size={18} />
            </div>
            <div className="brand-name">WorldLens</div>
            <div className="spacer" />
            <Tip text={layout.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
              <button
                className="btn ghost icon"
                onClick={() => patchLayout({ sidebarCollapsed: !layout.sidebarCollapsed })}
                aria-label="Toggle sidebar"
              >
                <Icon name={layout.sidebarCollapsed ? 'chevronRight' : 'chevronLeft'} size={14} />
              </button>
            </Tip>
          </div>
          <nav className="nav">
            {sections.map(([section, entries]) => (
              <div key={section}>
                <div className="nav-section">{section}</div>
                {entries.map((entry) => (
                  <button
                    key={entry.id}
                    className={`nav-item ${route === entry.id ? 'active' : ''}`}
                    onClick={() => navigate(entry.id)}
                    title={entry.label}
                  >
                    <Icon name={entry.icon} size={16} />
                    <span className="label">{entry.label}</span>
                    {entry.id === 'live' && liveDot && <span className="nav-badge" style={{ background: 'var(--success)', color: '#06170f' }}>live</span>}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-foot">
            <button className="world-chip" onClick={() => navigate('dashboard')} title={worldLabel}>
              <Icon name={world.kind === 'import' ? 'folder' : 'compass'} size={16} />
              <span className="meta">
                <span className="title">{worldLabel}</span>
                <span className="sub">{worldSub}</span>
              </span>
            </button>
          </div>
        </aside>

        <header className="topbar">
          <div>
            <div className="topbar-title">{TITLES[route]}</div>
            <div className="topbar-sub">
              {world.kind === 'none'
                ? 'Explore any Minecraft Java world'
                : `${world.record?.edition === 'java' ? 'Java Edition' : 'Bedrock Edition'} ${world.record?.version} · seed ${
                    world.seed.length > 20 ? `${world.seed.slice(0, 20)}…` : world.seed
                  }`}
            </div>
          </div>
          <div className="spacer" />
          {world.kind !== 'none' && (
            <div className="coord-readout" title="Map centre">
              X {Math.round(world.center.x)} · Y {world.dimension === 'overworld' ? 64 : 0} · Z {Math.round(world.center.z)}
            </div>
          )}
          <Tip text={settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            <button
              className="btn ghost icon"
              aria-label="Toggle theme"
              onClick={() => patchSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
            >
              <Icon name={settings.theme === 'dark' ? 'sun' : 'moon'} size={15} />
            </button>
          </Tip>
          <Tip text="Settings">
            <button className="btn ghost icon" aria-label="Settings" onClick={() => navigate('settings')}>
              <Icon name="settings" size={15} />
            </button>
          </Tip>
        </header>

        <main className="main">
          <Suspense
            fallback={
              <div className="boot" style={{ height: '100%' }}>
                <span className="spinner" />
                <div>Opening view…</div>
              </div>
            }
          >
          {update.state === 'available' || update.state === 'downloading' || update.state === 'ready' ? (
            <div className="update-bar">
              <Icon name="download" size={14} />
              {update.state === 'available' && <span>WorldLens {update.version} is available.</span>}
              {update.state === 'downloading' && <span>Downloading update… {Math.round((update.percent ?? 0) * 100)}%</span>}
              {update.state === 'ready' && <span>{update.manual ? `WorldLens ${update.version} installer is ready.` : `Update ${update.version} is ready to install.`}</span>}
              <div className="spacer" />
              {update.state === 'available' && (
                <button className="btn sm primary" onClick={() => void api.downloadUpdate()}>
                  Download
                </button>
              )}
              {update.state === 'ready' && (
                <button className="btn sm primary" onClick={() => void api.installUpdate()}>
                  {update.manual ? 'Open installer' : 'Restart & install'}
                </button>
              )}
            </div>
          ) : null}

          {route === 'dashboard' && <DashboardPage navigate={navigate} />}
          {route === 'settings' && <SettingsPage navigate={navigate} />}
          {route === 'live' && <LivePage navigate={navigate} />}
          {route === 'portal' && <PortalPage navigate={navigate} />}
          {route !== 'dashboard' && route !== 'settings' && route !== 'live' && route !== 'portal' && (
            needsWorld ? (
              <div className="page">
                <div className="page-header">
                  <div>
                    <h1 className="page-title">{TITLES[route]}</h1>
                    <p className="page-desc">Open a seed world or import a save first. Every view in this section reads from the active world.</p>
                  </div>
                </div>
                <div className="panel">
                  <div className="panel-body">
                    <button className="btn primary" onClick={() => navigate('dashboard')}>
                      <Icon name="compass" size={14} /> Choose a world
                    </button>
                  </div>
                </div>
              </div>
            ) : providerError ? (
              <div className="page">
                <div className="panel" style={{ borderColor: 'var(--danger)' }}>
                  <div className="panel-body">
                    <div className="row">
                      <Icon name="alert" size={16} />
                      <strong>The world generator could not start.</strong>
                    </div>
                    <p className="hint">{providerError}</p>
                    <button className="btn" onClick={() => navigate('dashboard')}>Back to dashboard</button>
                  </div>
                </div>
              </div>
            ) : !providerReady ? (
              <div className="boot" style={{ height: '100%' }}>
                <span className="spinner" />
                <div>Preparing world…</div>
              </div>
            ) : (
              <>
                {route === 'map' && <MapPage navigate={navigate} />}
                {route === 'viewer' && <ViewerPage navigate={navigate} />}
                {route === 'xray' && <XrayPage navigate={navigate} />}
                {route === 'structures' && <StructuresPage navigate={navigate} onError={setPanelError} />}
                {route === 'print' && <PrintPage navigate={navigate} />}
                {route === 'waypoints' && <WaypointsPage navigate={navigate} />}
              </>
            )
          )}
          {panelError && (
            <div className="floating" style={{ right: 18, bottom: 18, padding: '10px 12px', maxWidth: 420 }}>
              <div className="row">
                <Icon name="alert" size={14} />
                <span className="tiny">{panelError}</span>
                <div className="spacer" />
                <button className="btn ghost icon" onClick={() => setPanelError(null)} aria-label="Dismiss">
                  <Icon name="close" size={13} />
                </button>
              </div>
            </div>
          )}
          </Suspense>
        </main>
        <ToastHost toasts={toasts} onDismiss={dismissToast} />
      </div>
    </TooltipProvider>
  );
}
