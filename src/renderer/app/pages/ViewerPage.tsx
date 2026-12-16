import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension, LabelSettings } from '../../../shared/types';
import { STRUCTURES, STRUCTURE_BY_KEY } from '../../../shared/structures';
import { Icon } from '../../components/Icon';
import { Badge, Button, ColorPicker, Field, Modal, Segmented, TextInput, Toggle, Tip } from '../../components/ui';
import type { ViewerStats } from '../../features/viewer/types';
import { GlViewer } from '../../features/viewer/gl/GlViewer';
import { shouldReturnTo2D } from '../../features/viewer/autoReturn';
import { requestMapFocus, suppressHandOff } from '../../features/map/handoff';
import type { CameraMode } from '../../features/viewer/types';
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
  verifiedChunks: 0,
  lodTiles: 0,
  lodTriangles: 0,
};


const LABEL_ROWS: { key: keyof LabelSettings; label: string; hint: string }[] = [
  { key: 'structures', label: 'Structure labels', hint: 'Village, stronghold and feature name plates.' },
  { key: 'waypoints', label: 'Waypoint labels', hint: 'Names above your waypoints.' },
  { key: 'players', label: 'Player labels', hint: 'Names of live players from the companion mod.' },
  { key: 'biomes', label: 'Biome label', hint: 'The biome under the camera, in the corner.' },
  { key: 'blocks', label: 'Block labels', hint: 'The block coordinates card under the pointer.' },
  { key: 'terrain', label: 'Terrain labels', hint: 'Depth stakes and the hovered chunk outline.' },
];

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
  const settings = useApp((state) => state.settings);
  const patchSettings = useApp((state) => state.patchSettings);
  const toggleStructureVisibility = useApp((state) => state.toggleStructureVisibility);
  const setAllStructureVisibility = useApp((state) => state.setAllStructureVisibility);
  const performancePreset = settings.performance.preset;

  const [stats, setStats] = useState<ViewerStats>(EMPTY_STATS);
  const latestStats = useRef(stats);
  latestStats.current = stats;
  const [mode, setMode] = useState<CameraMode>('fly');
  const [caves, setCaves] = useState(true);
  const [trees, setTrees] = useState(true);
  const [textureInfo, setTextureInfo] = useState<{ label: string; source: string | null } | null>(null);
  const [biomeName, setBiomeName] = useState<string | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelsTab, setLabelsTab] = useState<'labels' | 'structures'>('labels');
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

  // High in the sky the 3D view has little detail to add, so it hands the
  // camera spot to the 2D map at a wide zoom. The hand-off guard stops the
  // map from diving straight back into 3D at that zoom.
  const highUp = shouldReturnTo2D(stats.y, settings.autoSwitchTo2D);
  useEffect(() => {
    if (!highUp) return;
    const timer = window.setTimeout(() => {
      const latest = latestStats.current;
      suppressHandOff();
      requestMapFocus(Math.round(latest.x), Math.round(latest.z), 4);
      setCenter(Math.round(latest.x), Math.round(latest.z));
      navigate('map');
      toast('High above the world — back on the 2D map. Settings → Map turns this off.', 'info');
    }, 700);
    return () => window.clearTimeout(timer);
  }, [highUp, navigate, setCenter, toast]);

  // One biome lookup every 2.5 s for the corner label, never per frame. The
  // camera position is read through a ref so the 2 Hz stats update does not
  // restart the timer and turn it into a 2 Hz generator call.
  const statsRef = useRef(stats);
  statsRef.current = stats;
  useEffect(() => {
    if (!settings.labels.biomes) return;
    let alive = true;
    const read = () => {
      if (!alive) return;
      const x = Math.round(statsRef.current.x);
      const z = Math.round(statsRef.current.z);
      void provider()
        .biomeAt(world.dimension, x, 64, z)
        .then((biome) => alive && setBiomeName(biome?.name ?? null))
        .catch(() => alive && setBiomeName(null));
    };
    read();
    const timer = window.setInterval(read, 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [settings.labels.biomes, world.dimension]);

  const dimensionStructures = useMemo(
    () => STRUCTURES.filter((entry) => entry.dimension === world.dimension),
    [world.dimension],
  );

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
      <GlViewer
        worldKey={worldKey}
        dimension={world.dimension}
        initialFocus={initialFocus}
        initialCenter={world.center}
        caves={caves}
        trees={trees}
        mode={mode}
        teleport={teleport}
        onCreateWaypoint={(point) => openWaypointDraft(point)}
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
            {stats.lodTiles > 0 && (
              <Badge title={`${stats.lodTiles} LOD nodes, ${formatTriangles(stats.lodTriangles)} triangles`}>
                LOD nodes {stats.lodTiles}
              </Badge>
            )}
            {stats.verifiedChunks > 0 && (
              <Badge tone="accent" title="Chunks whose blocks come from the running game">
                {stats.verifiedChunks} verified
              </Badge>
            )}
            <Badge tone={stats.fps >= 45 ? 'accent' : undefined}>{Math.round(stats.fps)} fps</Badge>
            <Badge title="Performance preset">{performancePreset}</Badge>
            <Badge
              title={
                textureInfo?.source
                  ? `Block textures: ${textureInfo.source}. Read from your own Minecraft installation.`
                  : 'No Minecraft installation found. These tiles are drawn from code as a preview.'
              }
            >
              {textureInfo ? textureInfo.label : 'Textures…'}
            </Badge>
            {stats.pending > 0 && <span className="spinner" title={`${stats.pending} chunks or LOD nodes queued`} />}
          </div>
          <div className="viewer-row">
            <Toggle checked={caves} onChange={setCaves} label="Cave surfaces" />
            <Toggle checked={trees} onChange={setTrees} label="Trees" />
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

      {settings.labels.biomes && biomeName && (
        <div className="viewer-biome-label">
          <Icon name="tree" size={12} />
          <span>{biomeName.replace(/_/g, ' ')}</span>
        </div>
      )}

      <div className="viewer-hud bottom-left">
        <div className="viewer-card tight">
          <div className="viewer-title">Controls</div>
          <div className="viewer-legend">
            <div className="viewer-legend-row"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move</div>
            <div className="viewer-legend-row"><kbd>Space</kbd> up · <kbd>Ctrl</kbd> down</div>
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

      {labelsOpen && (
        <Modal title="3D view labels and structures" onClose={() => setLabelsOpen(false)}>
          <div className="grid" style={{ gap: 12 }}>
            <Segmented
              value={labelsTab}
              onChange={setLabelsTab}
              options={[
                { value: 'labels', label: 'Labels' },
                { value: 'structures', label: 'Structures' },
              ]}
            />
            {labelsTab === 'labels' ? (
              <>
                <div className="hint">
                  Each switch controls only its own label. The terrain, markers and waypoints stay visible when a label is
                  off. These settings are saved.
                </div>
                <div className="grid" style={{ gap: 8 }}>
                  {LABEL_ROWS.map((row) => (
                    <div className="row" key={row.key} style={{ gap: 10, alignItems: 'flex-start' }}>
                      <Toggle
                        checked={settings.labels[row.key]}
                        onChange={(value) => patchSettings({ labels: { ...settings.labels, [row.key]: value } })}
                        label={row.label}
                      />
                      <div className="spacer" />
                      <span className="hint" style={{ maxWidth: 280, textAlign: 'right' }}>{row.hint}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="row">
                  <div className="hint">
                    These switches are for the 3D view only. The World Map keeps its own structure list in Map details.
                  </div>
                  <div className="spacer" />
                  <Button size="sm" onClick={() => setAllStructureVisibility('viewer', true)}>Show all</Button>
                  <Button size="sm" onClick={() => setAllStructureVisibility('viewer', false)}>Hide all</Button>
                </div>
                <div className="viewer-structure-settings">
                  {dimensionStructures.map((structure) => (
                    <div className="viewer-structure-setting" key={structure.key}>
                      <span className="swatch" style={{ background: structure.color, width: 10, height: 10 }} />
                      <Toggle
                        checked={settings.structureVisibility.viewer[structure.key] !== false}
                        onChange={(value) => toggleStructureVisibility('viewer', structure.key, value)}
                        label={structure.label}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </Modal>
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
