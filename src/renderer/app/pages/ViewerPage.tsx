import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension } from '../../../shared/types';
import { STRUCTURE_BY_KEY } from '../../../shared/structures';
import { Icon } from '../../components/Icon';
import { Badge, Button, ColorPicker, Field, Modal, Segmented, TextInput, Toggle, Tip } from '../../components/ui';
import { ViewerCanvas, type ViewerStats } from '../../features/viewer/ViewerCanvas';
import type { CameraMode } from '../../features/viewer/controls';
import { WAYPOINT_COLORS, useApp } from '../../state/store';
import { provider } from '../../world/provider';
import type { PageProps } from './types';
import '../../features/viewer/viewer.css';

const EMPTY_STATS: ViewerStats = {
  chunks: 0,
  triangles: 0,
  fps: 0,
  pending: 0,
  x: 0,
  y: 70,
  z: 0,
  speed: 26,
  mode: 'fly',
};

interface Draft {
  x: number;
  y: number;
  z: number;
  name: string;
  description: string;
  color: string;
}

export function ViewerPage({ navigate }: PageProps) {
  const world = useApp((state) => state.world);
  const setDimension = useApp((state) => state.setDimension);
  const setCenter = useApp((state) => state.setCenter);
  const waypoints = useApp((state) => state.waypoints);
  const addWaypoint = useApp((state) => state.addWaypoint);
  const selectedStructure = useApp((state) => state.selectedStructure);
  const selectStructure = useApp((state) => state.selectStructure);
  const toast = useApp((state) => state.toast);
  const performancePreset = useApp((state) => state.settings.performance.preset);

  const [stats, setStats] = useState<ViewerStats>(EMPTY_STATS);
  const [mode, setMode] = useState<CameraMode>('fly');
  const [caves, setCaves] = useState(true);
  const [trees, setTrees] = useState(true);
  const [rebuildNonce, setRebuildNonce] = useState(0);
  const [textureInfo, setTextureInfo] = useState<{ label: string; source: string | null } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [teleport, setTeleport] = useState<{ x: number; y: number; z: number; nonce: number; near?: boolean } | null>(null);

  const availableDimensions = useMemo<Dimension[]>(() => {
    const dims = world.imported?.dimensions ?? [];
    return dims.length ? dims : ['overworld', 'nether', 'end'];
  }, [world.imported?.dimensions]);

  const dimensionWaypoints = useMemo(
    () =>
      waypoints
        .filter((waypoint) => waypoint.dimension === world.dimension && waypoint.visible)
        .sort(
          (a, b) =>
            Math.hypot(a.x - stats.x, a.z - stats.z) - Math.hypot(b.x - stats.x, b.z - stats.z),
        ),
    [waypoints, world.dimension, stats.x, stats.z],
  );

  const worldKey = `${world.kind}:${world.record?.id ?? 'none'}:${world.version}:${world.imported?.chunkCount ?? 0}`;
  // A structure opened from the map or the Structures page should survive the
  // first render and put the camera at the feature instead of the spawn.
  const initialFocus = useRef(
    selectedStructure
      ? { x: selectedStructure.x, y: selectedStructure.y ?? 70, z: selectedStructure.z }
      : null,
  ).current;
  const lastDimension = useRef(world.dimension);

  useEffect(() => {
    if (lastDimension.current === world.dimension) return;
    lastDimension.current = world.dimension;
    selectStructure(null);
  }, [world.dimension, selectStructure]);

  const goTo = (x: number, y: number, z: number) => {
    setTeleport({ x, y, z, nonce: Date.now() });
  };

  const openWaypointDraft = (point: { x: number; y: number; z: number; name?: string }) => {
    setDraft({
      x: point.x,
      y: point.y,
      z: point.z,
      name: point.name ?? `Waypoint ${waypoints.length + 1}`,
      description: '',
      color: WAYPOINT_COLORS[waypoints.length % WAYPOINT_COLORS.length],
    });
  };

  const saveWaypoint = () => {
    if (!draft) return;
    addWaypoint({
      name: draft.name.trim() || 'Waypoint',
      description: draft.description.trim(),
      x: draft.x,
      y: draft.y,
      z: draft.z,
      dimension: world.dimension,
      color: draft.color,
      icon: 'pin',
      visible: true,
      source: 'worldlens',
    });
    toast(`Waypoint "${draft.name.trim() || 'Waypoint'}" saved.`, 'info');
    setDraft(null);
  };

  const structureDistance = selectedStructure
    ? Math.hypot(selectedStructure.x - stats.x, selectedStructure.z - stats.z)
    : 0;
  const structureNote = selectedStructure ? STRUCTURE_BY_KEY.get(selectedStructure.key)?.note : undefined;

  const addWaypointHere = async () => {
    const x = Math.round(stats.x);
    const z = Math.round(stats.z);
    let y = Math.max(-63, Math.round(stats.y) - 10);
    try {
      const heights = await provider().heights(Math.floor(x / 4), Math.floor(z / 4), 1, 1);
      if (Number.isFinite(heights[0])) y = Math.round(heights[0]);
    } catch {
      /* the camera height is a reasonable fallback */
    }
    openWaypointDraft({ x, y, z });
  };

  return (
    <div className="viewer-page">
      <ViewerCanvas
        worldKey={worldKey}
        dimension={world.dimension}
        initialFocus={initialFocus}
        initialCenter={world.center}
        caves={caves}
        trees={trees}
        mode={mode}
        rebuildNonce={rebuildNonce}
        teleport={teleport}
        onCreateWaypoint={(point) => openWaypointDraft(point)}
        onSelectStructure={(structure) => selectStructure(structure)}
        onStats={setStats}
        onModeChange={setMode}
        onTextureInfo={setTextureInfo}
      />

      <div className="viewer-hud top-left">
        <div className="viewer-card tight">
          <div className="viewer-row">
            <Segmented
              value={world.dimension}
              onChange={(value) => setDimension(value)}
              options={availableDimensions.map((dimension) => ({
                value: dimension,
                label: dimension === 'overworld' ? 'Overworld' : dimension === 'nether' ? 'Nether' : 'The End',
              }))}
            />
          </div>
          <div className="viewer-row" style={{ flexWrap: 'wrap' }}>
            <Badge>{stats.chunks} chunks</Badge>
            <Badge>{formatTriangles(stats.triangles)} tris</Badge>
            <Badge tone={stats.fps >= 45 ? 'accent' : undefined}>{Math.round(stats.fps)} fps</Badge>
            <Badge title="Performance preset">{performancePreset}</Badge>
            <Badge
              title={
                textureInfo?.source
                  ? `Block textures loaded from ${textureInfo.source}. WorldLens reads them from your own Minecraft files and does not redistribute them.`
                  : 'Using built-in approximate textures. Install Minecraft Java Edition to load the real block textures.'
              }
            >
              {textureInfo ? textureInfo.label : 'Textures…'}
            </Badge>
            {stats.pending > 0 && <span className="spinner" title={`${stats.pending} chunks queued`} />}
          </div>
          <div className="viewer-row">
            <Toggle checked={caves} onChange={setCaves} label="Cave surfaces" />
            <Toggle checked={trees} onChange={setTrees} label="Trees" />
            <div className="spacer" />
            <Tip text="Rebuild the loaded terrain">
              <button className="btn ghost icon" aria-label="Rebuild terrain" onClick={() => setRebuildNonce((value) => value + 1)}>
                <Icon name="refresh" size={13} />
              </button>
            </Tip>
          </div>
        </div>
      </div>

      <div className="viewer-hud top-right">
        <div className="viewer-card">
          <div className="viewer-row">
            <span className="viewer-title">Waypoints</span>
            <div className="spacer" />
            <Badge>{dimensionWaypoints.length}</Badge>
          </div>
          {dimensionWaypoints.length === 0 ? (
            <div className="hint">Click any terrain face to drop a waypoint. Waypoints from the Waypoints page appear here too.</div>
          ) : (
            <div className="viewer-wp-list">
              {dimensionWaypoints.map((waypoint) => (
                <button
                  key={waypoint.id}
                  className="viewer-wp"
                  onClick={() => goTo(waypoint.x, waypoint.y + 6, waypoint.z)}
                  title={`Fly to ${waypoint.name}`}
                >
                  <span className="dot" style={{ background: waypoint.color }} />
                  <span className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {waypoint.name}
                  </span>
                  <span className="coords">
                    {waypoint.x} {waypoint.y} {waypoint.z}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="viewer-row">
            <Tip text="Fly back to the world spawn">
              <Button size="sm" variant="ghost" icon="compass" onClick={() => goTo(world.spawn?.x ?? 0, 80, world.spawn?.z ?? 0)}>
                Spawn
              </Button>
            </Tip>
            <div className="spacer" />
            <Button size="sm" variant="ghost" icon="pin" onClick={() => void addWaypointHere()}>
              Add here
            </Button>
          </div>
        </div>
      </div>

      <div className="viewer-hud bottom-left">
        <div className="viewer-card tight">
          <div className="viewer-title">Controls</div>
          <div className="viewer-legend">
            <div className="viewer-legend-row"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move</div>
            <div className="viewer-legend-row"><kbd>Space</kbd><kbd>Shift</kbd> up / down</div>
            <div className="viewer-legend-row"><kbd>Click</kbd> or <kbd>RMB</kbd> to look · <kbd>Esc</kbd> release</div>
            <div className="viewer-legend-row"><kbd>LMB</kbd> waypoint · <kbd>MMB</kbd> pan · wheel speed</div>
            <div className="viewer-legend-row"><kbd>F</kbd> focus · <kbd>R</kbd> spawn · <kbd>O</kbd> orbit</div>
          </div>
        </div>
      </div>

      <div className="viewer-hud bottom-center">
        <div className="viewer-card tight">
          <div className="viewer-row">
            <span className="viewer-metric">
              X <strong>{Math.round(stats.x)}</strong> · Y <strong>{Math.round(stats.y)}</strong> · Z{' '}
              <strong>{Math.round(stats.z)}</strong>
            </span>
            <div className="spacer" />
            <span className="viewer-metric">{Math.round(stats.speed)} b/s</span>
          </div>
          <div className="viewer-row">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'fly', label: 'Fly' },
                { value: 'orbit', label: 'Orbit' },
              ]}
            />
            <div className="spacer" />
            <Button size="sm" variant="ghost" icon="rotate" onClick={() => goTo(world.spawn?.x ?? 0, 80, world.spawn?.z ?? 0)}>
              Reset
            </Button>
          </div>
        </div>
      </div>

      {selectedStructure && (
        <div className="viewer-hud bottom-right">
          <div className="viewer-card viewer-structure-card">
            <div className="head">
              <div className="marker">
                <Icon name="castle" size={14} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 620, fontSize: 12.5 }}>{selectedStructure.label}</div>
                <div className="tiny faint">
                  {selectedStructure.source === 'world' ? 'Read from save' : 'Generated from seed'} ·{' '}
                  {selectedStructure.dimension}
                </div>
              </div>
              <div className="spacer" />
              <button className="btn ghost icon" aria-label="Close structure" onClick={() => selectStructure(null)}>
                <Icon name="close" size={13} />
              </button>
            </div>
            <div className="viewer-row">
              <span className="viewer-metric">
                X <strong>{selectedStructure.x}</strong>{' '}
                {selectedStructure.y != null && <>Y <strong>{selectedStructure.y}</strong> </>}
                Z <strong>{selectedStructure.z}</strong>
              </span>
              <div className="spacer" />
              <span className="viewer-metric">{Math.round(structureDistance)} blocks</span>
            </div>
            {selectedStructure.detail && <div className="hint">{selectedStructure.detail}</div>}
            {structureNote && <div className="hint">{structureNote}</div>}
            <div className="viewer-row">
              <Button
                size="sm"
                variant="primary"
                icon="move"
                onClick={() => setTeleport({ x: selectedStructure.x, y: selectedStructure.y ?? 70, z: selectedStructure.z, nonce: Date.now(), near: true })}
              >
                Fly there
              </Button>
              <Button
                size="sm"
                icon="pin"
                onClick={() =>
                  openWaypointDraft({
                    x: selectedStructure.x,
                    y: selectedStructure.y ?? 70,
                    z: selectedStructure.z,
                    name: selectedStructure.label,
                  })
                }
              >
                Waypoint
              </Button>
              <div className="spacer" />
              <Button
                size="sm"
                variant="ghost"
                icon="map"
                onClick={() => {
                  setCenter(selectedStructure.x, selectedStructure.z);
                  navigate('map');
                }}
              >
                Map
              </Button>
            </div>
          </div>
        </div>
      )}

      {draft && (
        <Modal
          title="New waypoint"
          onClose={() => setDraft(null)}
          footer={
            <>
              <Button onClick={() => setDraft(null)}>Cancel</Button>
              <Button variant="primary" icon="check" onClick={saveWaypoint}>
                Create waypoint
              </Button>
            </>
          }
        >
          <div className="row" style={{ gap: 10 }}>
            <Field label="X">
              <input className="input mono" value={draft.x} readOnly />
            </Field>
            <Field label="Y">
              <input className="input mono" value={draft.y} readOnly />
            </Field>
            <Field label="Z">
              <input className="input mono" value={draft.z} readOnly />
            </Field>
            <Field label="Dimension">
              <input className="input" value={world.dimension} readOnly />
            </Field>
          </div>
          <Field label="Name">
            <TextInput value={draft.name} onChange={(name) => setDraft({ ...draft, name })} />
          </Field>
          <Field label="Description">
            <textarea
              className="textarea"
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              placeholder="What is here?"
            />
          </Field>
          <Field label="Colour">
            <ColorPicker colors={WAYPOINT_COLORS} value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
          </Field>
        </Modal>
      )}
    </div>
  );
}

function formatTriangles(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1000) return `${Math.round(value / 1000)}k`;
  return String(value);
}
