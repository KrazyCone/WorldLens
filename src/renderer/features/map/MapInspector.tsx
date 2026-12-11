import type { Dimension, StructureMarker, Waypoint } from '../../../shared/types';
import { Badge, Button, KeyValue, Tip, Toggle } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { STRUCTURES, STRUCTURE_BY_TYPE } from '../../../shared/structures';
import { useApp } from '../../state/store';
import type { HoverInfo, MapViewport } from './MapCanvas';

interface Props {
  providerKind: 'seed' | 'import';
  dimension: Dimension;
  layers: Record<string, boolean>;
  onToggleLayer: (key: string) => void;
  hover: HoverInfo | null;
  viewport: MapViewport;
  structuresInView: StructureMarker[];
  structureCount: number;
  oreCount: number;
  hasPlayers: boolean;
  selectedStructure: StructureMarker | null;
  selectedWaypoint: Waypoint | null;
  selectedBiome: string | null;
  onFocus: (x: number, z: number) => void;
  onCreateWaypoint: (x: number, z: number, name?: string, y?: number) => void;
  onOpenViewer: (x: number, z: number) => void;
  onUpdateWaypoint: (id: string, patch: Partial<Waypoint>) => void;
  onDeleteWaypoint: (id: string) => void;
  onClearSelection: () => void;
  onRescanStructures: () => void;
}

const LAYERS: { key: string; label: string; hint: string }[] = [
  { key: 'biomes', label: 'Biomes', hint: 'Colour each tile by its Minecraft biome.' },
  { key: 'heightshade', label: 'Height shading', hint: 'Hillshade and altitude shading from the surface height map.' },
  { key: 'structure', label: 'Structures', hint: 'Villages, temples, monuments, fortresses and more.' },
  { key: 'slime', label: 'Slime chunks', hint: 'Java Overworld slime spawn chunks, computed from the seed.' },
  { key: 'grid', label: 'Chunk grid', hint: '16 block chunk boundaries.' },
  { key: 'waypoints', label: 'Waypoints', hint: 'Your WorldLens and imported Xaero waypoints.' },
  { key: 'players', label: 'Players', hint: 'Live player positions from the companion mod.' },
  { key: 'ores', label: 'Ore overlay', hint: 'Diamond, emerald and debris candidates near the view centre.' },
];

const ORE_LEGEND = [
  { color: '#4de6d0', label: 'Diamond' },
  { color: '#3fdd72', label: 'Emerald' },
  { color: '#e6a04d', label: 'Ancient debris' },
];

function distanceLabel(dx: number, dz: number) {
  const d = Math.round(Math.hypot(dx, dz));
  return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${d} blocks`;
}

export function MapInspector(props: Props) {
  const {
    providerKind,
    dimension,
    layers,
    onToggleLayer,
    hover,
    viewport,
    structuresInView,
    structureCount,
    oreCount,
    hasPlayers,
    selectedStructure,
    selectedWaypoint,
    selectedBiome,
    onFocus,
    onCreateWaypoint,
    onOpenViewer,
    onUpdateWaypoint,
    onDeleteWaypoint,
    onClearSelection,
    onRescanStructures,
  } = props;

  const settings = useApp((state) => state.settings);
  const toggleStructureVisibility = useApp((state) => state.toggleStructureVisibility);
  const structureDefs = STRUCTURES.filter((entry) => entry.dimension === dimension);
  const structureShown = (key: string) => settings.structureVisibility.map[key] !== false;
  const shownCount = structureDefs.filter((entry) => structureShown(entry.key)).length;
  const setAllStructures = (visible: boolean) => {
    // Set every key explicitly; a missing key means visible, so writing only
    // the keys that already exist would leave untouched types on screen.
    for (const entry of structureDefs) {
      if (structureShown(entry.key) !== visible) toggleStructureVisibility('map', entry.key, visible);
    }
  };

  const seenLegend = new Set<string>();
  const legendStructures = [...structuresInView]
    .filter((entry) => {
      if (!STRUCTURE_BY_TYPE.has(entry.type) || seenLegend.has(entry.key)) return false;
      seenLegend.add(entry.key);
      return true;
    })
    .sort((a, b) => a.label.localeCompare(b.label))
    .slice(0, 8);

  return (
    <div className="insp-body">
      <div className="insp-section">
        <div className="insp-heading">
          <Icon name="layers" size={14} /> Layers
        </div>
        <div className="insp-layers">
          {LAYERS.map((layer) => {
            const disabled =
              (layer.key === 'biomes' && providerKind !== 'seed') ||
              (layer.key === 'heightshade' && (providerKind !== 'seed' || dimension !== 'overworld')) ||
              (layer.key === 'slime' && dimension !== 'overworld') ||
              (layer.key === 'players' && !hasPlayers);
            if (disabled) return null;
            return (
              <div key={layer.key} className="insp-layer">
                <Toggle
                  checked={layers[layer.key] === true}
                  onChange={() => onToggleLayer(layer.key)}
                  label={layer.label}
                />
                <Tip text={layer.hint}>
                  <Icon name="info" size={12} className="faint" />
                </Tip>
              </div>
            );
          })}
        </div>
        {providerKind === 'seed' ? (
          <div className="hint">
            Biomes and heights are predictions from the seed. Nothing here is read from a save file.
          </div>
        ) : (
          <div className="hint">
            Surface colours are read block by block from the imported save, with shading from the stored surface heights.
          </div>
        )}
      </div>

      <div className="insp-section">
        <div className="insp-heading">
          <Icon name="castle" size={14} /> Structures on this map
          <div className="spacer" />
          <span className="tiny faint">
            {shownCount}/{structureDefs.length}
          </span>
        </div>
        <div className="hint">
          These switches only affect the 2D map. The 3D viewer keeps its own structure list, so hiding a type here does
          not hide it in 3D.
        </div>
        <div className="row wrap" style={{ gap: 6, margin: '8px 0' }}>
          <Button size="sm" onClick={() => setAllStructures(true)}>
            Show all
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAllStructures(false)}>
            Hide all
          </Button>
          <div className="spacer" />
          <Button size="sm" variant="ghost" icon="refresh" onClick={onRescanStructures}>
            Rescan
          </Button>
        </div>
        <div className="insp-structures">
          {structureDefs.map((entry) => (
            <div key={entry.key} className="insp-layer">
              <span className="swatch" style={{ background: entry.color }} />
              <Toggle
                checked={structureShown(entry.key)}
                onChange={() => toggleStructureVisibility('map', entry.key, !structureShown(entry.key))}
                label={entry.label}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="insp-section">
        <div className="insp-heading">
          <Icon name="target" size={14} /> Selection
        </div>
        {selectedStructure ? (
          <div className="insp-card">
            <div className="row">
              <span
                className="swatch"
                style={{ background: STRUCTURE_BY_TYPE.get(selectedStructure.type)?.color ?? 'var(--accent)', width: 12, height: 12 }}
              />
              <strong>{selectedStructure.label}</strong>
              <div className="spacer" />
              <button className="btn ghost icon" onClick={onClearSelection} aria-label="Clear selection">
                <Icon name="close" size={13} />
              </button>
            </div>
            <Badge tone={selectedStructure.source === 'world' ? 'accent' : undefined}>
              {selectedStructure.source === 'world' ? 'From save' : 'Predicted from seed'}
            </Badge>
            <KeyValue k="Coordinates" v={`${selectedStructure.x}, ${selectedStructure.y ?? '?'}, ${selectedStructure.z}`} />
            <KeyValue k="Distance" v={distanceLabel(selectedStructure.x - viewport.centerX, selectedStructure.z - viewport.centerZ)} />
            <KeyValue k="Biome" v={selectedBiome ?? 'Reading…'} />
            <div className="row wrap" style={{ gap: 6 }}>
              <Button size="sm" icon="pin" onClick={() => onCreateWaypoint(selectedStructure.x, selectedStructure.z, selectedStructure.label, selectedStructure.y)}>
                Waypoint
              </Button>
              <Button size="sm" icon="cube" onClick={() => onOpenViewer(selectedStructure.x, selectedStructure.z)}>
                Open in 3D
              </Button>
              <Button size="sm" icon="crosshair" onClick={() => onFocus(selectedStructure.x, selectedStructure.z)}>
                Focus
              </Button>
            </div>
          </div>
        ) : selectedWaypoint ? (
          <div className="insp-card">
            <div className="row">
              <span className="swatch" style={{ background: selectedWaypoint.color, width: 12, height: 12 }} />
              <strong>{selectedWaypoint.name}</strong>
              <div className="spacer" />
              <button className="btn ghost icon" onClick={onClearSelection} aria-label="Clear selection">
                <Icon name="close" size={13} />
              </button>
            </div>
            <Badge>{selectedWaypoint.source === 'xaero' ? 'Xaero import' : 'WorldLens waypoint'}</Badge>
            <KeyValue k="Coordinates" v={`${selectedWaypoint.x}, ${selectedWaypoint.y}, ${selectedWaypoint.z}`} />
            <KeyValue k="Distance" v={distanceLabel(selectedWaypoint.x - viewport.centerX, selectedWaypoint.z - viewport.centerZ)} />
            {selectedWaypoint.description && <div className="hint">{selectedWaypoint.description}</div>}
            <div className="row wrap" style={{ gap: 6 }}>
              <Button size="sm" icon="crosshair" onClick={() => onFocus(selectedWaypoint.x, selectedWaypoint.z)}>
                Focus
              </Button>
              <Button size="sm" icon="cube" onClick={() => onOpenViewer(selectedWaypoint.x, selectedWaypoint.z)}>
                Open in 3D
              </Button>
              <Button size="sm" icon={selectedWaypoint.visible ? 'eyeOff' : 'eye'} onClick={() => onUpdateWaypoint(selectedWaypoint.id, { visible: !selectedWaypoint.visible })}>
                {selectedWaypoint.visible ? 'Hide' : 'Show'}
              </Button>
              <Button size="sm" variant="danger" icon="trash" onClick={() => onDeleteWaypoint(selectedWaypoint.id)}>
                Delete
              </Button>
            </div>
          </div>
        ) : (
          <div className="insp-empty">
            <Icon name="crosshair" size={18} />
            <div>Click a structure or waypoint on the map to inspect it.</div>
            <Button size="sm" icon="pin" onClick={() => onCreateWaypoint(Math.round(viewport.centerX), Math.round(viewport.centerZ))}>
              Waypoint at centre
            </Button>
          </div>
        )}
      </div>

      <div className="insp-section">
        <div className="insp-heading">
          <Icon name="map" size={14} /> Cursor
        </div>
        {hover ? (
          <div className="insp-card">
            <KeyValue k="Block" v={`${hover.x}, ${hover.y ?? '?'}, ${hover.z}`} />
            <KeyValue k="Chunk" v={`${hover.chunkX}, ${hover.chunkZ}`} />
            <KeyValue k="Biome" v={hover.biome} />
            <KeyValue k="Surface Y" v={hover.y ?? 'not available'} />
            {hover.structure && <KeyValue k="Near" v={hover.structure} />}
            <Button size="sm" icon="pin" onClick={() => onCreateWaypoint(hover.x, hover.z)}>
              Waypoint here
            </Button>
          </div>
        ) : (
          <div className="hint">Move the pointer over the map to inspect a block column.</div>
        )}
      </div>

      <div className="insp-section">
        <div className="insp-heading">
          <Icon name="info" size={14} /> Legend
        </div>
        <div className="legend">
          <div className="legend-item">
            <span className="swatch" style={{ background: '#2a58ba' }} /> Water / ocean
          </div>
          {layers.slime && dimension === 'overworld' && (
            <div className="legend-item">
              <span className="swatch" style={{ background: 'rgba(88,216,140,0.55)' }} /> Slime chunk
            </div>
          )}
          {layers.ores && oreCount > 0 && ORE_LEGEND.map((entry) => (
            <div className="legend-item" key={entry.label}>
              <span className="swatch" style={{ background: entry.color }} /> {entry.label}
            </div>
          ))}
          {legendStructures.map((entry) => (
            <div className="legend-item" key={`${entry.key}-${entry.id}`}>
              <span className="swatch" style={{ background: STRUCTURE_BY_TYPE.get(entry.type)?.color ?? '#999' }} />
              {entry.label}
            </div>
          ))}
        </div>
        <div className="insp-stats">
          <div>
            <strong>{structureCount.toLocaleString()}</strong>
            <span>structures in view</span>
          </div>
          <div>
            <strong>{oreCount.toLocaleString()}</strong>
            <span>ore candidates</span>
          </div>
        </div>
        {layers.ores && (
          <div className="hint">Ore overlay scans a 4 chunk radius around the view centre. Points are generation predictions, not a block scan.</div>
        )}
      </div>

      <div className="insp-section">
        <div className="insp-heading">
          <Icon name="alert" size={14} /> Limits
        </div>
        {dimension !== 'overworld' ? (
          <div className="hint">
            Surface heights are an Overworld concept. {dimension === 'nether' ? 'Nether' : 'End'} biomes are drawn without
            height shading.
          </div>
        ) : (
          <div className="hint">
            Biome samples are 4 blocks wide, so the map is exact at biome scale but not block-smooth. The 3D view samples
            the terrain volume at block resolution.
          </div>
        )}
      </div>
    </div>
  );
}
