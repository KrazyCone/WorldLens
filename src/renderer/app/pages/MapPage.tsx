import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dimension, LivePlayer, LiveStatus, StructureMarker, Waypoint } from '../../../shared/types';
import { Badge, Button, Segmented, TextInput, Tip } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { api, desktop } from '../../platform';
import { useApp } from '../../state/store';
import { activeProvider } from '../../world/provider';
import { MapCanvas, type HoverInfo, type MapCanvasHandle, type MapViewport } from '../../features/map/MapCanvas';
import { shouldHandOff, takeMapFocus } from '../../features/map/handoff';
import { MapInspector } from '../../features/map/MapInspector';
import { WaypointDialog } from '../../features/map/WaypointDialog';
import '../../features/map/map.css';
import type { PageProps } from './types';

const DIM_LABEL: Record<Dimension, string> = { overworld: 'Overworld', nether: 'Nether', end: 'The End' };

export function MapPage({ navigate }: PageProps) {
  const provider = activeProvider();
  const world = useApp((state) => state.world);
  const layout = useApp((state) => state.layout);
  const waypoints = useApp((state) => state.waypoints);
  const selectedStructure = useApp((state) => state.selectedStructure);
  const selectStructure = useApp((state) => state.selectStructure);
  const setDimension = useApp((state) => state.setDimension);
  const setCenter = useApp((state) => state.setCenter);
  const patchLayout = useApp((state) => state.patchLayout);
  const updateWaypoint = useApp((state) => state.updateWaypoint);
  const removeWaypoint = useApp((state) => state.removeWaypoint);
  const toast = useApp((state) => state.toast);

  const canvasRef = useRef<MapCanvasHandle>(null);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [viewport, setViewport] = useState<MapViewport>({
    centerX: world.center.x,
    centerZ: world.center.z,
    scale: 4,
  });
  const [selectedWaypoint, setSelectedWaypoint] = useState<Waypoint | null>(null);
  const [structuresInView, setStructuresInView] = useState<StructureMarker[]>([]);
  const [counts, setCounts] = useState({ structures: 0, ores: 0 });
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState<{ x: number; z: number; y: number; name?: string } | null>(null);
  const [selectedBiome, setSelectedBiome] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [players, setPlayers] = useState<LivePlayer[]>([]);
  const [jumpX, setJumpX] = useState('');
  const [jumpZ, setJumpZ] = useState('');
  const [panelWidth, setPanelWidth] = useState(layout.rightPanelWidth);
  const widthRef = useRef(layout.rightPanelWidth);
  const [entering3D, setEntering3D] = useState(false);
  const transitionTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
    },
    [],
  );

  // The 3D view sent the user back because the camera went high: open the map
  // at that spot and at a wide zoom, not at the block zoom that opened 3D.
  useEffect(() => {
    const focus = takeMapFocus();
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      canvasRef.current?.centerOn(focus.x, focus.z, focus.scale, true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    setPanelWidth(layout.rightPanelWidth);
    widthRef.current = layout.rightPanelWidth;
  }, [layout.rightPanelWidth]);

  useEffect(() => {
    let alive = true;
    const apply = (status: LiveStatus) => {
      if (alive) setPlayers(status.players ?? []);
    };
    void api.getLiveStatus().then(apply).catch(() => {});
    const off = api.onLiveState(apply);
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    if (!selectedStructure) {
      setSelectedBiome(null);
      return;
    }
    let alive = true;
    if (provider?.kind === 'seed' && selectedStructure.dimension !== world.dimension) {
      setDimension(selectedStructure.dimension);
    }
    canvasRef.current?.centerOn(selectedStructure.x, selectedStructure.z);
    const y = selectedStructure.y ?? (selectedStructure.dimension === 'overworld' ? 63 : 32);
    provider
      ?.biomeAt(selectedStructure.dimension, selectedStructure.x, y, selectedStructure.z)
      .then((biome) => alive && setSelectedBiome(biome?.name ?? null))
      .catch(() => alive && setSelectedBiome(null));
    return () => {
      alive = false;
    };
  }, [selectedStructure, provider, setDimension, world.dimension]);

  useEffect(() => {
    setSelectedWaypoint((current) => {
      if (!current) return null;
      return waypoints.find((entry) => entry.id === current.id) ?? null;
    });
  }, [waypoints]);

  const onViewport = useCallback(
    (view: MapViewport) => {
      setViewport(view);
      setCenter(Math.round(view.centerX), Math.round(view.centerZ));

      // Map hand-off: zooming into block detail opens the 3D view
      // at the same coordinates. The guard lives outside React so returning
      // from the 3D view cannot fire the dive again at the restored zoom.
      const { settings: currentSettings, toast } = useApp.getState();
      if (!shouldHandOff(view.scale, currentSettings.autoSwitchTo3D)) return;
      canvasRef.current?.prepareHandoff();
      if (currentSettings.reduceMotion) {
        navigate('viewer');
        toast('Zoomed in — opening the 3D view. You can turn this off in Settings.', 'info');
        return;
      }
      // Zoom the map into the world under the pointer, then hand the same
      // centre to the viewer. The short animation makes the tab change read
      // as one continuous dive instead of a cut.
      setEntering3D(true);
      if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
      transitionTimer.current = window.setTimeout(() => {
        transitionTimer.current = null;
        navigate('viewer');
        toast('Zoomed in — opening the 3D view. You can turn this off in Settings.', 'info');
      }, 720);
    },
    [navigate, setCenter],
  );

  useEffect(() => {
    if (!entering3D) return;
    const timer = window.setTimeout(() => setEntering3D(false), 900);
    return () => window.clearTimeout(timer);
  }, [entering3D]);

  const onHover = useCallback((info: HoverInfo | null) => setHover(info), []);
  const onSelectStructure = useCallback(
    (structure: StructureMarker | null) => {
      selectStructure(structure);
      if (structure) setSelectedWaypoint(null);
    },
    [selectStructure],
  );
  const onSelectWaypoint = useCallback((waypoint: Waypoint | null) => {
    setSelectedWaypoint(waypoint);
    if (waypoint) useApp.getState().selectStructure(null);
  }, []);

  const createWaypoint = useCallback((x: number, z: number, name?: string, yHint?: number) => {
    let y = yHint ?? 64;
    if (yHint == null && hover && Math.abs(hover.x - x) < 2 && Math.abs(hover.z - z) < 2 && hover.y != null) y = hover.y;
    setDraft({ x: Math.round(x), z: Math.round(z), y, name });
  }, [hover]);

  const openViewer = useCallback(
    (x: number, z: number) => {
      setCenter(Math.round(x), Math.round(z));
      navigate('viewer');
    },
    [navigate, setCenter],
  );

  const toggleLayer = useCallback(
    (key: string) => {
      patchLayout({
        mapLayers: { ...layout.mapLayers, [key]: !layout.mapLayers[key] },
      });
    },
    [layout.mapLayers, patchLayout],
  );

  const goTo = () => {
    const x = Number(jumpX);
    const z = Number(jumpZ);
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      toast('Enter both an X and a Z coordinate.', 'warn');
      return;
    }
    canvasRef.current?.centerOn(x, z, Math.min(4, viewport.scale));
    setJumpX('');
    setJumpZ('');
  };

  const goToSpawn = () => {
    const spawn = provider?.spawn ?? world.spawn;
    if (!spawn) {
      toast('This world has no recorded spawn point.', 'warn');
      return;
    }
    canvasRef.current?.centerOn(spawn.x, spawn.z, 2);
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widthRef.current;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(560, Math.max(280, startWidth - (moveEvent.clientX - startX)));
      widthRef.current = next;
      setPanelWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      patchLayout({ rightPanelWidth: widthRef.current });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (!provider) {
    return (
      <div className="page">
        <div className="panel">
          <div className="panel-body">No world is open.</div>
        </div>
      </div>
    );
  }

  const layers = layout.mapLayers;
  const dimension = world.dimension;
  const hasPlayers = players.length > 0;
  const sourceLabel = provider.kind === 'seed' ? 'Seed prediction' : 'Imported save';
  const dimensionLocked = provider.kind === 'import';

  const dimensionControl = dimensionLocked ? (
    <Tip text="WorldLens reads the dimension stored in the save. Switching dimensions for imported worlds is not available yet.">
      <Badge tone="accent">{DIM_LABEL[dimension]} (from save)</Badge>
    </Tip>
  ) : (
    <Segmented
      value={dimension}
      onChange={(next) => {
        setDimension(next);
        useApp.getState().selectStructure(null);
        setSelectedWaypoint(null);
      }}
      options={[
        { value: 'overworld', label: 'Overworld' },
        { value: 'nether', label: 'Nether' },
        { value: 'end', label: 'End' },
      ]}
    />
  );

  return (
    <div className="map-page" style={{ gridTemplateColumns: `minmax(0, 1fr) ${panelWidth}px` }}>
      <div className={`map-workspace${entering3D ? ' entering-3d' : ''}`}>
        {entering3D && (
          <div className="map-entering" aria-live="polite">
            <span className="map-entering-label">Entering the world…</span>
          </div>
        )}
        <MapCanvas
          key={`${world.record?.id ?? 'none'}`}
          ref={canvasRef}
          provider={provider}
          dimension={dimension}
          layers={layers}
          waypoints={waypoints}
          players={players}
          selectedStructure={selectedStructure}
          onHover={onHover}
          onViewport={onViewport}
          onSelectStructure={onSelectStructure}
          onSelectWaypoint={onSelectWaypoint}
          onRequestWaypoint={createWaypoint}
          onError={setError}
          onLoadingChange={setLoading}
          onCounts={setCounts}
          onStructures={setStructuresInView}
        />

        <div className="map-topbar">
          <div className="map-card map-search">
            <Icon name="search" size={14} />
            <label className="map-search-field">
              <span>X</span>
              <TextInput value={jumpX} onChange={setJumpX} placeholder="0" mono onEnter={goTo} />
            </label>
            <label className="map-search-field">
              <span>Z</span>
              <TextInput value={jumpZ} onChange={setJumpZ} placeholder="0" mono onEnter={goTo} />
            </label>
            <Button size="sm" icon="arrowRight" onClick={goTo}>
              Go
            </Button>
            <Button size="sm" variant="ghost" icon="crosshair" onClick={goToSpawn} title="Jump to world spawn">
              Spawn
            </Button>
          </div>

          <div className="map-card map-controls">
            {dimensionControl}
            {provider.kind === 'seed' ? (
              <Badge>Biome colours</Badge>
            ) : (
              <Badge>Exact block colours</Badge>
            )}
            <div className="map-zoom">
              <Tip text="Zoom out (-)">
                <Button size="sm" variant="ghost" icon="minus" onClick={() => canvasRef.current?.zoomBy(1.5)} aria-label="Zoom out" />
              </Tip>
              <span className="mono tiny faint">{viewport.scale < 2 ? viewport.scale.toFixed(1) : Math.round(viewport.scale)}×</span>
              <Tip text="Zoom in (+)">
                <Button size="sm" variant="ghost" icon="plus" onClick={() => canvasRef.current?.zoomBy(1 / 1.5)} aria-label="Zoom in" />
              </Tip>
            </div>
            <Tip text="Toggle chunk grid">
              <Button
                size="sm"
                variant={layers.grid ? 'primary' : 'ghost'}
                icon="grid"
                onClick={() => toggleLayer('grid')}
                aria-label="Toggle chunk grid"
              />
            </Tip>
            <Tip text="New waypoint at the cursor (B)">
              <Button
                size="sm"
                icon="pin"
                onClick={() => {
                  const cursor = canvasRef.current?.getCursor();
                  createWaypoint(cursor?.x ?? Math.round(viewport.centerX), cursor?.z ?? Math.round(viewport.centerZ));
                }}
              >
                Waypoint
              </Button>
            </Tip>
          </div>
        </div>

        <div className="map-status">
          <div className="map-status-left">
            {hover ? (
              <>
                <span className="mono">X {hover.x}</span>
                <span className="mono">Y {hover.y ?? '—'}</span>
                <span className="mono">Z {hover.z}</span>
                <span className="map-status-sep" />
                <span>{hover.biome}</span>
                <span className="map-status-sep" />
                <span className="mono faint">
                  chunk {hover.chunkX}, {hover.chunkZ}
                </span>
                {hover.structure && <Badge tone="accent">{hover.structure}</Badge>}
              </>
            ) : (
              <span className="faint">Drag to pan · wheel to zoom · click a marker for details</span>
            )}
          </div>
          <div className="map-status-right">
            {loading && (
              <span className="map-status-loading">
                <span className="spinner" /> loading
              </span>
            )}
            <span className="faint">{counts.structures.toLocaleString()} structures</span>
            <span className="map-status-sep" />
            <span className="faint">
              {viewport.scale >= 8 ? 'wide view · progressive tiles' : `${viewport.scale.toFixed(1)} blocks/px`}
            </span>
            <span className="map-status-sep" />
            <Badge tone={provider.kind === 'seed' ? undefined : 'accent'}>{sourceLabel}</Badge>
          </div>
        </div>

        {error && (
          <div className="map-error">
            <Icon name="alert" size={14} />
            <span>{error}</span>
            <button className="btn ghost icon" onClick={() => setError(null)} aria-label="Dismiss error">
              <Icon name="close" size={13} />
            </button>
          </div>
        )}

        {!desktop && (
          <div className="map-notice">Browser preview: imported worlds need the desktop app.</div>
        )}
      </div>

      <aside className="map-inspector">
        <div className="insp-resize" onPointerDown={startResize} role="separator" aria-orientation="vertical" />
        <div className="insp-title">
          <div>
            <div className="insp-title-main">Map details</div>
            <div className="insp-title-sub">
              {DIM_LABEL[dimension]} · {provider.version} · seed {provider.seed}
            </div>
          </div>
          <div className="spacer" />
          <Badge tone={provider.kind === 'seed' ? undefined : 'accent'}>{sourceLabel}</Badge>
        </div>
        <MapInspector
          providerKind={provider.kind}
          dimension={dimension}
          layers={layers}
          onToggleLayer={toggleLayer}
          hover={hover}
          viewport={viewport}
          structuresInView={structuresInView}
          structureCount={counts.structures}
          oreCount={counts.ores}
          hasPlayers={hasPlayers}
          selectedStructure={selectedStructure}
          selectedWaypoint={selectedWaypoint}
          selectedBiome={selectedBiome}
          onFocus={(x, z) => canvasRef.current?.centerOn(x, z, Math.min(4, viewport.scale))}
          onCreateWaypoint={createWaypoint}
          onOpenViewer={openViewer}
          onUpdateWaypoint={updateWaypoint}
          onDeleteWaypoint={(id) => {
            removeWaypoint(id);
            setSelectedWaypoint(null);
          }}
          onClearSelection={() => {
            selectStructure(null);
            setSelectedWaypoint(null);
          }}
          onRescanStructures={() => canvasRef.current?.rescanStructures()}
        />
      </aside>

      <WaypointDialog draft={draft} dimension={dimension} onClose={() => setDraft(null)} />
    </div>
  );
}
