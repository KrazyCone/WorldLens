import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension, Waypoint, XaeroImportResult } from '../../../shared/types';
import { DIMENSIONS } from '../../../shared/types';
import { Icon } from '../../components/Icon';
import {
  Badge,
  Button,
  ColorPicker,
  Field,
  IconButton,
  Modal,
  NumberInput,
  Panel,
  Select,
  TextInput,
  Toggle,
} from '../../components/ui';
import { WaypointPlot } from '../../features/waypoints/WaypointPlot';
import {
  DIMENSION_LABELS,
  WAYPOINT_ICON_OPTIONS,
  describeSource,
  formatCoords,
  formatDistance,
  planarDistance,
  safeWaypointIcon,
  waypointId,
  waypointKey,
} from '../../features/waypoints/waypointUtils';
import '../../features/waypoints/waypoints.css';
import { api, desktop } from '../../platform';
import { WAYPOINT_COLORS, useApp } from '../../state/store';
import type { PageProps } from './types';

type SortKey = 'distance' | 'name' | 'created';
type DimensionFilter = 'all' | Dimension;

/** Shape returned by the desktop sync handler. Older builds do not have it. */
interface XaeroSyncPayload {
  waypoints: Waypoint[];
  files: string[];
  scannedAt: number;
  skipped?: number;
}

const AUTO_SYNC_KEY = 'worldlens.xaeroSync';

function readAutoSync(): boolean {
  try {
    return localStorage.getItem(AUTO_SYNC_KEY) === '1';
  } catch {
    return false;
  }
}

interface Draft {
  id?: string;
  name: string;
  x: number;
  y: number;
  z: number;
  dimension: Dimension;
  color: string;
  icon: string;
  description: string;
  visible: boolean;
  source: Waypoint['source'];
}

function toDraft(waypoint: Waypoint): Draft {
  return {
    id: waypoint.id,
    name: waypoint.name,
    x: waypoint.x,
    y: waypoint.y,
    z: waypoint.z,
    dimension: waypoint.dimension,
    color: waypoint.color,
    icon: waypoint.icon,
    description: waypoint.description,
    visible: waypoint.visible,
    source: waypoint.source,
  };
}

export function WaypointsPage({ navigate }: PageProps) {
  const world = useApp((state) => state.world);
  const waypoints = useApp((state) => state.waypoints);
  const addWaypoint = useApp((state) => state.addWaypoint);
  const updateWaypoint = useApp((state) => state.updateWaypoint);
  const removeWaypoint = useApp((state) => state.removeWaypoint);
  const setWaypoints = useApp((state) => state.setWaypoints);
  const mergeXaeroWaypoints = useApp((state) => state.mergeXaeroWaypoints);
  const toast = useApp((state) => state.toast);
  const setCenter = useApp((state) => state.setCenter);
  const setDimension = useApp((state) => state.setDimension);

  const [search, setSearch] = useState('');
  const [dimensionFilter, setDimensionFilter] = useState<DimensionFilter>(world.dimension);
  const [sort, setSort] = useState<SortKey>('distance');
  const [ascending, setAscending] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Waypoint | null>(null);
  const [importResult, setImportResult] = useState<XaeroImportResult | null>(null);
  const [importCandidates, setImportCandidates] = useState<Waypoint[]>([]);
  const [importPicks, setImportPicks] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'import' | 'export' | null>(null);
  const [autoSync, setAutoSync] = useState(readAutoSync);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncRunning = useRef(false);

  useEffect(() => {
    setDimensionFilter(world.dimension);
  }, [world.dimension]);

  const center = world.center;
  const xaeroCount = useMemo(
    () => waypoints.filter((waypoint) => waypoint.source === 'xaero').length,
    [waypoints],
  );

  const syncFromXaero = useCallback(
    async (announce: boolean) => {
      if (syncRunning.current) return;
      const method = (api as unknown as { xaeroSync?: () => Promise<XaeroSyncPayload | null> }).xaeroSync;
      if (!method) {
        if (announce) {
          setSyncError('Xaero sync needs the WorldLens desktop app.');
          toast('Xaero sync needs the WorldLens desktop app.', 'warn');
        }
        return;
      }
      syncRunning.current = true;
      setSyncing(true);
      try {
        const result = await method();
        if (!result) {
          if (announce) toast('Xaero sync is not ready yet. Try again in a moment.', 'warn');
          return;
        }
        mergeXaeroWaypoints(result.waypoints);
        setLastSync(result.scannedAt);
        setSyncError(null);
        if (announce) {
          toast(
            result.waypoints.length
              ? `Synced ${result.waypoints.length} Xaero waypoint${result.waypoints.length === 1 ? '' : 's'} from ${result.files.length} file${result.files.length === 1 ? '' : 's'}.`
              : 'No Xaero waypoint files were found. Import a folder once, or check your Minecraft folder.',
            result.waypoints.length ? 'info' : 'warn',
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not sync Xaero waypoints.';
        setSyncError(message);
        if (announce) toast(message, 'error');
      } finally {
        syncRunning.current = false;
        setSyncing(false);
      }
    },
    [mergeXaeroWaypoints, toast],
  );

  useEffect(() => {
    try {
      localStorage.setItem(AUTO_SYNC_KEY, autoSync ? '1' : '0');
    } catch {
      /* private mode */
    }
    if (!autoSync) return;
    void syncFromXaero(false);
    const timer = window.setInterval(() => void syncFromXaero(false), 30_000);
    return () => window.clearInterval(timer);
  }, [autoSync, syncFromXaero]);

  const list = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = waypoints.filter((waypoint) => {
      if (dimensionFilter !== 'all' && waypoint.dimension !== dimensionFilter) return false;
      if (!query) return true;
      return (
        waypoint.name.toLowerCase().includes(query) ||
        waypoint.description.toLowerCase().includes(query) ||
        `${waypoint.x} ${waypoint.y} ${waypoint.z} ${waypoint.dimension}`.includes(query)
      );
    });
    const sorted = [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'created') return a.createdAt - b.createdAt;
      return planarDistance(a, center) - planarDistance(b, center);
    });
    return ascending ? sorted : sorted.reverse();
  }, [waypoints, dimensionFilter, search, sort, ascending, center]);

  const plotDimension: Dimension = dimensionFilter === 'all' ? world.dimension : dimensionFilter;
  const plotWaypoints = useMemo(
    () => waypoints.filter((waypoint) => waypoint.dimension === plotDimension),
    [waypoints, plotDimension],
  );

  const selectWaypoint = useCallback(
    (id: string) => {
      const waypoint = waypoints.find((entry) => entry.id === id);
      if (!waypoint) return;
      setSelectedId(waypoint.id);
      setDraft(toDraft(waypoint));
    },
    [waypoints],
  );

  const startNew = () => {
    setSelectedId(null);
    setDraft({
      name: '',
      x: Math.round(center.x),
      y: world.dimension === 'nether' ? 32 : 64,
      z: Math.round(center.z),
      dimension: world.dimension,
      color: WAYPOINT_COLORS[waypoints.length % WAYPOINT_COLORS.length],
      icon: 'pin',
      description: '',
      visible: true,
      source: 'worldlens',
    });
  };

  const saveDraft = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      toast('Give the waypoint a name before saving.', 'warn');
      return;
    }
    if (![draft.x, draft.y, draft.z].every((value) => Number.isFinite(value))) {
      toast('Coordinates must be numbers.', 'warn');
      return;
    }
    const payload = {
      name,
      x: Math.round(draft.x),
      y: Math.round(draft.y),
      z: Math.round(draft.z),
      dimension: draft.dimension,
      color: draft.color,
      icon: draft.icon,
      description: draft.description.trim(),
      visible: draft.visible,
    };
    if (draft.id) {
      updateWaypoint(draft.id, payload);
      setDraft({ ...draft, ...payload });
      toast('Waypoint updated.', 'info');
      return;
    }
    const created = addWaypoint({ ...payload, source: 'worldlens' });
    setSelectedId(created.id);
    setDraft(toDraft(created));
    toast('Waypoint created.', 'info');
  };

  const duplicate = (waypoint: Waypoint) => {
    const created = addWaypoint({
      name: `${waypoint.name} copy`,
      x: waypoint.x,
      y: waypoint.y,
      z: waypoint.z,
      dimension: waypoint.dimension,
      color: waypoint.color,
      icon: waypoint.icon,
      description: waypoint.description,
      visible: waypoint.visible,
      source: 'worldlens',
    });
    setSelectedId(created.id);
    setDraft(toDraft(created));
    toast('Waypoint duplicated.', 'info');
  };

  const removeSelected = () => {
    if (!deleteTarget) return;
    removeWaypoint(deleteTarget.id);
    if (selectedId === deleteTarget.id) {
      setSelectedId(null);
      setDraft(null);
    }
    setDeleteTarget(null);
    toast('Waypoint deleted.', 'info');
  };

  const goTo = (waypoint: Waypoint, destination: 'map' | 'viewer') => {
    setDimension(waypoint.dimension);
    setCenter(waypoint.x, waypoint.z);
    navigate(destination);
  };

  const importFromXaero = async () => {
    setBusy('import');
    try {
      const result = await api.importXaero();
      if (!result) {
        toast('Import cancelled.', 'info');
        return;
      }
      const existing = new Set(waypoints.map(waypointKey));
      const seen = new Set<string>();
      const candidates: Waypoint[] = [];
      for (const waypoint of result.waypoints) {
        const key = waypointKey(waypoint);
        if (existing.has(key) || seen.has(key)) continue;
        seen.add(key);
        candidates.push(waypoint);
      }
      setImportResult(result);
      setImportCandidates(candidates);
      setImportPicks(new Set(candidates.map((waypoint) => waypoint.id)));
      if (!candidates.length) {
        toast(`No new waypoints in ${result.file}: ${result.skipped} skipped, the rest already exist.`, 'warn');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not import Xaero waypoints.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmImport = () => {
    const chosen = importCandidates.filter((waypoint) => importPicks.has(waypoint.id));
    if (!chosen.length) {
      setImportResult(null);
      return;
    }
    setWaypoints([
      ...waypoints,
      ...chosen.map((waypoint) => ({
        ...waypoint,
        id: waypointId(),
        createdAt: Date.now(),
        source: 'xaero' as const,
      })),
    ]);
    toast(`Imported ${chosen.length} waypoint${chosen.length === 1 ? '' : 's'}.`, 'info');
    setImportResult(null);
    setImportCandidates([]);
  };

  const exportToXaero = async () => {
    if (!waypoints.length) {
      toast('Create or import a waypoint before exporting.', 'warn');
      return;
    }
    setBusy('export');
    try {
      const path = await api.exportXaero(waypoints);
      if (path) toast(`Exported ${waypoints.length} waypoints to ${path}.`, 'info');
      else toast('Export cancelled.', 'info');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not export Xaero waypoints.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const savedDraft = draft?.id ? waypoints.find((waypoint) => waypoint.id === draft.id) : undefined;
  const dirty =
    !!draft &&
    (!savedDraft ||
      savedDraft.name !== draft.name ||
      savedDraft.x !== Math.round(draft.x) ||
      savedDraft.y !== Math.round(draft.y) ||
      savedDraft.z !== Math.round(draft.z) ||
      savedDraft.dimension !== draft.dimension ||
      savedDraft.color !== draft.color ||
      savedDraft.icon !== draft.icon ||
      savedDraft.description !== draft.description.trim() ||
      savedDraft.visible !== draft.visible);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Waypoints</h1>
          <p className="page-desc">
            Points of interest for the active world. Waypoints are saved on this computer and shown in the 2D map and
            3D viewer.
          </p>
        </div>
        <div className="spacer" />
        <div className="row wrap">
          <Button variant="primary" icon="plus" onClick={startNew}>
            New waypoint
          </Button>
          <Button icon="upload" loading={busy === 'import'} onClick={() => void importFromXaero()}>
            Import Xaero
          </Button>
          <Button icon="download" loading={busy === 'export'} onClick={() => void exportToXaero()}>
            Export Xaero
          </Button>
        </div>
      </div>

      <div className="wp-layout">
        <div className="wp-main">
          <Panel
            title={
              <span className="row">
                Waypoints <Badge>{list.length}</Badge>
                {waypoints.length !== list.length ? <Badge>{waypoints.length} total</Badge> : null}
              </span>
            }
            actions={
              <div className="row">
                <Select
                  value={sort}
                  onChange={(value) => setSort(value)}
                  options={[
                    { value: 'distance', label: 'Distance' },
                    { value: 'name', label: 'Name' },
                    { value: 'created', label: 'Created' },
                  ]}
                />
                <IconButton
                  icon={ascending ? 'chevronDown' : 'chevronRight'}
                  label={ascending ? 'Ascending' : 'Descending'}
                  onClick={() => setAscending((value) => !value)}
                />
              </div>
            }
          >
            <div className="wp-filters">
              <TextInput value={search} onChange={setSearch} placeholder="Search name, description or coordinates" />
              <Select
                value={dimensionFilter}
                onChange={(value) => setDimensionFilter(value)}
                options={[
                  { value: 'all', label: 'All dimensions' },
                  ...DIMENSIONS.map((dimension) => ({
                    value: dimension,
                    label: DIMENSION_LABELS[dimension],
                  })),
                ]}
              />
              <Badge title="Distance is measured from the active world's centre on the XZ plane.">
                Centre {Math.round(center.x)}, {Math.round(center.z)}
              </Badge>
              <span className="tiny faint nowrap">{desktop ? 'Stored locally' : 'Browser storage'}</span>
            </div>

            {list.length === 0 ? (
              <div className="wp-empty-note">
                <Icon name="pin" size={26} style={{ opacity: 0.5 }} />
                <div style={{ color: 'var(--text)' }}>
                  {waypoints.length ? 'No waypoints match these filters.' : 'No waypoints yet.'}
                </div>
                <div className="hint">
                  Create one here, add a structure from the Structures page, or import a Xaero export.
                </div>
                <div className="row" style={{ justifyContent: 'center' }}>
                  <Button icon="plus" onClick={startNew}>
                    New waypoint
                  </Button>
                  <Button icon="upload" onClick={() => void importFromXaero()}>
                    Import Xaero
                  </Button>
                </div>
              </div>
            ) : (
              <div className="wp-list">
                <div className="wp-head">
                  <span />
                  <span />
                  <span>Name</span>
                  <span>Dimension</span>
                  <span>X, Y, Z</span>
                  <span>Distance</span>
                  <span>Created</span>
                  <span>Visible</span>
                  <span />
                </div>
                {list.map((waypoint) => (
                  <div
                    key={waypoint.id}
                    className={`wp-row ${selectedId === waypoint.id ? 'active' : ''} ${waypoint.visible ? '' : 'hidden-waypoint'}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => selectWaypoint(waypoint.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectWaypoint(waypoint.id);
                      }
                    }}
                  >
                    <span className="wp-dot" style={{ background: waypoint.color }} />
                    <Icon name={safeWaypointIcon(waypoint.icon)} size={15} style={{ color: waypoint.color }} />
                    <div className="wp-name">
                      <div>{waypoint.name}</div>
                      <div className="tiny faint">
                        {waypoint.description || describeSource(waypoint)}
                      </div>
                    </div>
                    <span className="tiny muted nowrap">{DIMENSION_LABELS[waypoint.dimension]}</span>
                    <span className="wp-coords">{formatCoords(waypoint)}</span>
                    <span className="mono tiny faint">{formatDistance(planarDistance(waypoint, center))} b</span>
                    <span className="tiny faint nowrap">{new Date(waypoint.createdAt).toLocaleDateString()}</span>
                    <IconButton
                      icon={waypoint.visible ? 'eye' : 'eyeOff'}
                      label={waypoint.visible ? 'Hide waypoint' : 'Show waypoint'}
                      onClick={(event) => {
                        event.stopPropagation();
                        updateWaypoint(waypoint.id, { visible: !waypoint.visible });
                      }}
                    />
                    <div className="wp-actions">
                      <IconButton
                        icon="copy"
                        label="Duplicate waypoint"
                        onClick={(event) => {
                          event.stopPropagation();
                          duplicate(waypoint);
                        }}
                      />
                      <IconButton
                        icon="trash"
                        label="Delete waypoint"
                        onClick={(event) => {
                          event.stopPropagation();
                          setDeleteTarget(waypoint);
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <aside className="wp-side">
          <Panel
            title="Xaero sync"
            actions={
              <Badge tone={autoSync ? 'accent' : undefined}>{autoSync ? 'On' : 'Off'}</Badge>
            }
          >
            <div className="grid" style={{ gap: 10 }}>
              <Toggle
                checked={autoSync}
                onChange={(enabled) => {
                  setAutoSync(enabled);
                  if (enabled) void syncFromXaero(true);
                }}
                label="Read Xaero waypoints automatically"
              />
              <div className="hint">
                Watches the Xaero waypoint folders every 30 seconds. Overworld, Nether and End points keep their
                names, coordinates and colours. WorldLens only reads these files and never changes them.
              </div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Button size="sm" icon="refresh" loading={syncing} onClick={() => void syncFromXaero(true)}>
                  Sync now
                </Button>
                <span className="tiny faint">
                  {xaeroCount} Xaero point{xaeroCount === 1 ? '' : 's'} in the list
                </span>
              </div>
              <div className="tiny faint">
                {lastSync
                  ? `Last check ${new Date(lastSync).toLocaleTimeString()}`
                  : autoSync
                    ? 'Checking the Xaero folders…'
                    : 'Turn this on to import and keep Xaero points up to date.'}
              </div>
              {syncError && (
                <div className="tiny" style={{ color: 'var(--danger)' }}>
                  {syncError}
                </div>
              )}
            </div>
          </Panel>

          <Panel
            title="Position plot"
            actions={<Badge tone="accent">{DIMENSION_LABELS[plotDimension]}</Badge>}
          >
            <WaypointPlot
              waypoints={plotWaypoints}
              selectedId={selectedId}
              center={center}
              dimension={plotDimension}
              onSelect={selectWaypoint}
            />
            <div className="hint" style={{ marginTop: 8 }}>
              A schematic plot of waypoint positions, not a terrain map. Click a point to edit it.
            </div>
          </Panel>

          {draft ? (
            <Panel
              title={draft.id ? 'Edit waypoint' : 'New waypoint'}
              actions={dirty ? <Badge tone="warn">Unsaved</Badge> : draft.id ? <Badge>Saved</Badge> : null}
            >
              <div className="wp-editor">
                <Field label="Name">
                  <TextInput
                    value={draft.name}
                    onChange={(name) => setDraft({ ...draft, name })}
                    placeholder="Base, portal, stronghold…"
                  />
                </Field>
                <div className="grid cols-2" style={{ gap: 8 }}>
                  <Field label="X">
                    <NumberInput value={draft.x} onChange={(x) => setDraft({ ...draft, x })} />
                  </Field>
                  <Field label="Z">
                    <NumberInput value={draft.z} onChange={(z) => setDraft({ ...draft, z })} />
                  </Field>
                </div>
                <div className="grid cols-2" style={{ gap: 8 }}>
                  <Field label="Y">
                    <NumberInput value={draft.y} onChange={(y) => setDraft({ ...draft, y })} min={-256} max={512} />
                  </Field>
                  <Field label="Dimension">
                    <Select
                      value={draft.dimension}
                      onChange={(dimension) => setDraft({ ...draft, dimension })}
                      options={DIMENSIONS.map((dimension) => ({
                        value: dimension,
                        label: DIMENSION_LABELS[dimension],
                      }))}
                    />
                  </Field>
                </div>
                <Field label="Colour">
                  <ColorPicker
                    colors={WAYPOINT_COLORS}
                    value={draft.color}
                    onChange={(color) => setDraft({ ...draft, color })}
                  />
                </Field>
                <Field label="Icon">
                  <div className="wp-icon-grid">
                    {WAYPOINT_ICON_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        title={option.label}
                        className={`wp-icon-choice ${draft.icon === option.value ? 'active' : ''}`}
                        onClick={() => setDraft({ ...draft, icon: option.value })}
                      >
                        <Icon name={option.value} size={14} />
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Description">
                  <textarea
                    className="textarea"
                    value={draft.description}
                    placeholder="What is here, why it matters, route notes…"
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  />
                </Field>
                <Toggle
                  checked={draft.visible}
                  onChange={(visible) => setDraft({ ...draft, visible })}
                  label="Show in the map and 3D view"
                />
                {savedDraft && (
                  <div className="tiny faint">
                    Created {new Date(savedDraft.createdAt).toLocaleString()} · {describeSource(savedDraft)}
                  </div>
                )}
                <div className="row wrap">
                  <Button variant="primary" icon="save" onClick={saveDraft}>
                    {draft.id ? 'Save changes' : 'Create waypoint'}
                  </Button>
                  <Button
                    icon="close"
                    onClick={() => {
                      if (savedDraft) setDraft(toDraft(savedDraft));
                      else {
                        setDraft(null);
                        setSelectedId(null);
                      }
                    }}
                  >
                    {savedDraft ? 'Discard' : 'Cancel'}
                  </Button>
                </div>
                {draft.id && (
                  <div className="wp-editor-foot">
                    <Button size="sm" icon="map" onClick={() => {
                      const waypoint = waypoints.find((entry) => entry.id === draft.id);
                      if (waypoint) goTo(waypoint, 'map');
                    }}>
                      Show on map
                    </Button>
                    <Button size="sm" icon="cube" onClick={() => {
                      const waypoint = waypoints.find((entry) => entry.id === draft.id);
                      if (waypoint) goTo(waypoint, 'viewer');
                    }}>
                      Fly there
                    </Button>
                    <Button size="sm" variant="ghost" icon="copy" onClick={() => {
                      if (savedDraft) duplicate(savedDraft);
                    }}>
                      Duplicate
                    </Button>
                  </div>
                )}
              </div>
            </Panel>
          ) : (
            <Panel title="Xaero compatibility">
              <div className="wp-xaero-note">
                <div>
                  <strong style={{ color: 'var(--text-dim)' }}>Import and export</strong> use Xaero's own saved files
                  (its JSON exports and legacy text lists). Imported points become normal WorldLens waypoints.
                </div>
                <div>
                  <strong style={{ color: 'var(--text-dim)' }}>Sync is read-only.</strong> Xaero has no unrestricted live
                  API, so WorldLens reads the supported files on disk instead of attaching to the game. It never edits
                  or deletes a Xaero file. The companion mod reports world and player state, not Xaero data.
                </div>
                <div>
                  Waypoints are shared across worlds. Filter by dimension to keep the list relevant to the world you are
                  exploring.
                </div>
              </div>
            </Panel>
          )}
        </aside>
      </div>

      {deleteTarget && (
        <Modal
          title="Delete waypoint"
          onClose={() => setDeleteTarget(null)}
          footer={
            <>
              <Button onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" icon="trash" onClick={removeSelected}>
                Delete
              </Button>
            </>
          }
        >
          <div>
            Delete <strong>{deleteTarget.name}</strong> at {formatCoords(deleteTarget)}? This cannot be undone.
          </div>
          <div className="hint">Other waypoints and imports are unaffected.</div>
        </Modal>
      )}

      {importResult && (
        <Modal
          title="Import Xaero waypoints"
          onClose={() => setImportResult(null)}
          width={640}
          footer={
            <>
              <Button onClick={() => setImportResult(null)}>Cancel</Button>
              <Button variant="primary" icon="check" onClick={confirmImport} disabled={!importPicks.size}>
                Import {importPicks.size}
              </Button>
            </>
          }
        >
          <div className="row wrap">
            <Badge tone="accent">{importResult.format}</Badge>
            <span className="tiny faint mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {importResult.file}
            </span>
            <div className="spacer" />
            <span className="tiny faint">
              {importResult.waypoints.length} read · {importResult.skipped} skipped · {importCandidates.length} new
            </span>
          </div>
          {importCandidates.length === 0 ? (
            <div className="hint">
              Every waypoint in this file already exists with the same name, coordinates and dimension. There is nothing
              new to import.
            </div>
          ) : (
            <>
              <div className="row">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="check"
                  onClick={() =>
                    setImportPicks(
                      importPicks.size === importCandidates.length
                        ? new Set()
                        : new Set(importCandidates.map((waypoint) => waypoint.id)),
                    )
                  }
                >
                  {importPicks.size === importCandidates.length ? 'Clear all' : 'Select all'}
                </Button>
                <div className="spacer" />
                <span className="tiny faint">Duplicates are skipped automatically.</span>
              </div>
              <div className="wp-import-list">
                {importCandidates.map((waypoint) => (
                  <label key={waypoint.id} className="wp-import-row">
                    <input
                      type="checkbox"
                      checked={importPicks.has(waypoint.id)}
                      onChange={(event) => {
                        const next = new Set(importPicks);
                        if (event.target.checked) next.add(waypoint.id);
                        else next.delete(waypoint.id);
                        setImportPicks(next);
                      }}
                    />
                    <span className="wp-dot" style={{ background: waypoint.color }} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 560, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {waypoint.name}
                      </span>
                      <span className="tiny faint mono">{formatCoords(waypoint)}</span>
                    </span>
                    <span className="tiny muted">{DIMENSION_LABELS[waypoint.dimension]}</span>
                  </label>
                ))}
              </div>
              <div className="hint">
                Imported waypoints keep their coordinates and colours. Their source is marked as a Xaero import.
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
