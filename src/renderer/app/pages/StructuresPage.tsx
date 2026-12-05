import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension, StructureMarker } from '../../../shared/types';
import { DIMENSIONS } from '../../../shared/types';
import { STRUCTURES, STRUCTURE_BY_KEY } from '../../../shared/structures';
import { Icon } from '../../components/Icon';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  KeyValue,
  NumberInput,
  Panel,
  ProgressBar,
  Segmented,
  TextInput,
  Tip,
} from '../../components/ui';
import { useApp } from '../../state/store';
import type { PageProps } from '../../app/pages/types';
import { StructureMiniMap } from '../../features/structures/StructureMiniMap';
import {
  DEFAULT_TYPES,
  RADIUS_PRESETS,
  SOURCE_LABEL,
  formatBlocks,
  formatDistance,
  structureIcon,
} from '../../features/structures/structureMeta';
import { useStructureSearch } from '../../features/structures/useStructureSearch';
import '../../features/structures/structures.css';

const DIMENSION_LABEL: Record<Dimension, string> = {
  overworld: 'Overworld',
  nether: 'Nether',
  end: 'The End',
};

const UNSELECTED = null;

export function StructuresPage({ navigate, onError }: PageProps) {
  const world = useApp((state) => state.world);
  const waypoints = useApp((state) => state.waypoints);
  const addWaypoint = useApp((state) => state.addWaypoint);
  const setCenter = useApp((state) => state.setCenter);
  const setWorldDimension = useApp((state) => state.setDimension);
  const selectStructure = useApp((state) => state.selectStructure);
  const toast = useApp((state) => state.toast);

  const scan = useStructureSearch();
  const [dimension, setDimension] = useState<Dimension>(world.dimension);
  const [centerX, setCenterX] = useState(world.center.x);
  const [centerZ, setCenterZ] = useState(world.center.z);
  const [radius, setRadius] = useState(4000);
  const [minDistance, setMinDistance] = useState(0);
  const [maxDistance, setMaxDistance] = useState(4000);
  const [types, setTypes] = useState<Set<number>>(() => new Set(DEFAULT_TYPES[world.dimension]));
  const [query, setQuery] = useState('');
  const [biomeFilter, setBiomeFilter] = useState('');
  const [sort, setSort] = useState<'distance' | 'type'>('distance');
  const [selected, setSelected] = useState<StructureMarker | null>(UNSELECTED);
  const [note, setNote] = useState<string | null>(null);
  const autoRan = useRef(false);
  const attemptedBiomes = useRef(new Set<string>());

  useEffect(() => {
    setCenterX(world.center.x);
    setCenterZ(world.center.z);
  }, [world.center.x, world.center.z]);

  useEffect(() => {
    if (scan.error) onError?.(scan.error);
  }, [scan.error, onError]);

  useEffect(() => {
    if (!selected) return;
    const updated = scan.results.find((marker) => marker.id === selected.id);
    if (updated?.biome && updated.biome !== selected.biome) {
      setSelected(updated);
    }
  }, [scan.results, selected]);

  useEffect(() => {
    if (!selected || selected.biome) return;
    if (attemptedBiomes.current.has(selected.id)) return;
    attemptedBiomes.current.add(selected.id);
    const id = selected.id;
    let alive = true;
    void scan.biomeFor(selected).then((biome) => {
      if (alive && biome) setSelected((current) => (current && current.id === id ? { ...current, biome } : current));
    });
    return () => {
      alive = false;
    };
  }, [selected, scan.biomeFor]);

  const distanceOf = (marker: StructureMarker) => Math.hypot(marker.x - centerX, marker.z - centerZ);

  const filtered = useMemo(() => {
    let list = scan.results;
    const needle = query.trim().toLowerCase();
    if (needle) {
      list = list.filter(
        (marker) => marker.label.toLowerCase().includes(needle) || marker.key.replace(/_/g, ' ').includes(needle),
      );
    }
    if (minDistance > 0) list = list.filter((marker) => distanceOf(marker) >= minDistance);
    if (maxDistance > 0) list = list.filter((marker) => distanceOf(marker) <= maxDistance);
    if (biomeFilter.trim()) {
      const biomeNeedle = biomeFilter.trim().toLowerCase();
      list = list.filter((marker) => marker.biome?.toLowerCase().includes(biomeNeedle));
    }
    const sorted = [...list];
    if (sort === 'distance') {
      sorted.sort((a, b) => distanceOf(a) - distanceOf(b));
    } else {
      sorted.sort((a, b) => a.label.localeCompare(b.label) || distanceOf(a) - distanceOf(b));
    }
    return sorted;
  }, [scan.results, query, minDistance, maxDistance, biomeFilter, sort, centerX, centerZ]);

  const uncheckedBiomes = useMemo(
    () => (biomeFilter.trim() ? scan.results.filter((marker) => !marker.biome).length : 0),
    [biomeFilter, scan.results],
  );

  const params = (overrides: Partial<{ dimension: Dimension; centerX: number; centerZ: number; radiusBlocks: number; types: number[] }> = {}) => ({
    dimension: overrides.dimension ?? dimension,
    centerX: overrides.centerX ?? centerX,
    centerZ: overrides.centerZ ?? centerZ,
    radiusBlocks: overrides.radiusBlocks ?? radius,
    types: overrides.types ?? [...types],
    limit: 1500,
    enrichLimit: biomeFilter.trim() ? 600 : 220,
  });

  const search = async (overrides: Partial<{ dimension: Dimension; centerX: number; centerZ: number; radiusBlocks: number; types: number[] }> = {}) => {
    if (!types.size && !overrides.types?.length) {
      toast('Pick at least one structure type.', 'warn');
      return [];
    }
    if (overrides.dimension) setDimension(overrides.dimension);
    if (overrides.types) setTypes(new Set(overrides.types));
    if (overrides.radiusBlocks != null) {
      const nextRadius = overrides.radiusBlocks;
      if (maxDistance === radius) setMaxDistance(nextRadius);
      setRadius(nextRadius);
    }
    if (overrides.centerX != null) setCenterX(overrides.centerX);
    if (overrides.centerZ != null) setCenterZ(overrides.centerZ);
    setSelected(null);
    setNote(null);
    return scan.run(params(overrides));
  };

  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    void search();
    // The initial search uses the defaults captured on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeDimension = (next: Dimension) => {
    setDimension(next);
    const allowed = new Set(STRUCTURES.filter((definition) => definition.dimension === next).map((definition) => definition.type));
    const kept = [...types].filter((type) => allowed.has(type));
    setTypes(new Set(kept.length ? kept : DEFAULT_TYPES[next]));
  };

  const changeRadius = (next: number) => {
    const clamped = Math.max(100, Math.min(50000, Math.round(next)));
    if (maxDistance === radius) setMaxDistance(clamped);
    setRadius(clamped);
  };

  const toggleType = (type: number) => {
    setTypes((previous) => {
      const next = new Set(previous);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  const selectMarker = (marker: StructureMarker) => {
    setSelected(marker);
    setNote(null);
  };

  const searchNearest = async () => {
    const chosen = types.size
      ? [...types]
      : STRUCTURES.filter((definition) => definition.dimension === dimension && definition.searchable).map((definition) => definition.type);
    const list = await search({ types: chosen, radiusBlocks: 2000 });
    if (!list.length) {
      setNote('Nothing matched within 2,000 blocks. Widen the radius or add structure types.');
      return;
    }
    const nearest = list[0];
    selectMarker(nearest);
    setNote(`Nearest ${nearest.label} is ${formatDistance(distanceOf(nearest))} from the search centre.`);
  };

  const searchStrongholds = async () => {
    changeDimension('overworld');
    setTypes(new Set([27]));
    const list = await search({ dimension: 'overworld', types: [27], radiusBlocks: 6000 });
    setNote(
      list.length
        ? `Found ${list.length} stronghold${list.length === 1 ? '' : 's'} within 6,000 blocks. A world normally places three in the first ring, roughly 1,300–2,800 blocks out.`
        : 'No stronghold found within 6,000 blocks. Increase the radius; the first ring can sit further out on some seeds.',
    );
    if (list[0]) selectMarker(list[0]);
  };

  const selectedDefinition = selected ? STRUCTURE_BY_KEY.get(selected.key) : null;
  const selectedDistance = selected ? distanceOf(selected) : 0;
  const alreadySaved = selected
    ? waypoints.some(
        (waypoint) =>
          waypoint.dimension === selected.dimension &&
          Math.abs(waypoint.x - selected.x) < 2 &&
          Math.abs(waypoint.z - selected.z) < 2,
      )
    : false;

  const createWaypoint = () => {
    if (!selected || !selectedDefinition) return;
    if (alreadySaved) {
      toast('That structure already has a waypoint.', 'warn');
      return;
    }
    addWaypoint({
      name: `${selected.label} (${selected.x}, ${selected.z})`,
      x: selected.x,
      y: selected.y ?? selectedDefinition.yHint,
      z: selected.z,
      dimension: selected.dimension,
      color: selectedDefinition.color,
      icon: structureIcon(selected.key),
      description: `${selectedDefinition.label}${selected.biome ? ` in ${selected.biome}` : ''}. Found with the seed structure search in WorldLens.`,
      visible: true,
      source: 'structure',
    });
    toast(`Waypoint saved for ${selected.label}.`, 'info');
  };

  const showOnMap = () => {
    if (!selected) return;
    setCenter(selected.x, selected.z);
    setWorldDimension(selected.dimension);
    selectStructure(selected);
    navigate('map');
  };

  const flyThere = () => {
    if (!selected) return;
    setCenter(selected.x, selected.z);
    setWorldDimension(selected.dimension);
    selectStructure(selected);
    navigate('viewer');
  };

  const copyCoordinates = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(`${selected.x} ${selected.y ?? selectedDefinition?.yHint ?? 64} ${selected.z}`);
      toast('Coordinates copied.', 'info');
    } catch {
      toast('The clipboard is not available.', 'warn');
    }
  };

  const typeGroups = DIMENSIONS.map((groupDimension) => ({
    dimension: groupDimension,
    definitions: STRUCTURES.filter((definition) => definition.searchable && definition.dimension === groupDimension),
  }));

  const running = scan.status === 'running';

  return (
    <div className="page st-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Structures</h1>
          <p className="page-desc">
            Search for villages, strongholds, monuments and the rest of the generated structures in the open world. Results
            come from the same Java Edition generation routines the game uses.
          </p>
        </div>
        <div className="spacer" />
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <Badge>{world.kind === 'import' ? 'Imported save' : `Seed ${world.seed}`}</Badge>
          <Badge tone="accent">{world.record?.version ?? '—'}</Badge>
        </div>
      </div>

      <div className={`st-layout ${selected ? 'has-detail' : ''}`}>
        <div className="st-filters">
          <Panel title="Search area">
            <div className="grid" style={{ gap: 10 }}>
              <Field label="Dimension">
                <Segmented
                  value={dimension}
                  onChange={(next) => changeDimension(next)}
                  options={[
                    { value: 'overworld', label: 'Overworld' },
                    { value: 'nether', label: 'Nether' },
                    { value: 'end', label: 'The End' },
                  ]}
                />
              </Field>
              <div className="grid cols-2">
                <Field label="Centre X">
                  <NumberInput value={centerX} onChange={setCenterX} step={64} />
                </Field>
                <Field label="Centre Z">
                  <NumberInput value={centerZ} onChange={setCenterZ} step={64} />
                </Field>
              </div>
              <div className="row wrap">
                <Button
                  size="sm"
                  variant="ghost"
                  icon="crosshair"
                  onClick={() => {
                    setCenterX(world.center.x);
                    setCenterZ(world.center.z);
                  }}
                >
                  World centre
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="compass"
                  disabled={!world.spawn}
                  onClick={() => {
                    if (!world.spawn) return;
                    setCenterX(world.spawn.x);
                    setCenterZ(world.spawn.z);
                  }}
                >
                  Spawn
                </Button>
              </div>
              <Field label="Search radius">
                <div className="row wrap" style={{ gap: 4 }}>
                  {RADIUS_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`st-preset ${radius === preset ? 'active' : ''}`}
                      onClick={() => changeRadius(preset)}
                    >
                      {formatBlocks(preset)}
                    </button>
                  ))}
                </div>
                <NumberInput value={radius} onChange={changeRadius} min={100} max={50000} step={500} />
              </Field>
              <div className="grid cols-2">
                <Field label="Min distance">
                  <NumberInput value={minDistance} onChange={(value) => setMinDistance(Math.max(0, value))} step={100} />
                </Field>
                <Field label="Max distance">
                  <NumberInput value={maxDistance} onChange={(value) => setMaxDistance(Math.max(0, value))} step={100} />
                </Field>
              </div>
            </div>
          </Panel>

          <Panel
            title="Structure types"
            actions={<span className="tiny faint">{types.size} selected</span>}
          >
            <div className="st-type-list">
              {typeGroups.map((group) => {
                const enabled = group.dimension === dimension;
                return (
                  <div key={group.dimension} className={`st-type-group ${enabled ? '' : 'disabled'}`}>
                    <div className="st-type-head">
                      <span>{DIMENSION_LABEL[group.dimension]}</span>
                      {enabled && (
                        <span className="row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="st-mini"
                            onClick={() => setTypes(new Set(group.definitions.map((definition) => definition.type)))}
                          >
                            All
                          </button>
                          <button type="button" className="st-mini" onClick={() => setTypes(new Set())}>
                            None
                          </button>
                        </span>
                      )}
                    </div>
                    {group.definitions.map((definition) => {
                      const checked = types.has(definition.type);
                      return (
                        <label
                          key={definition.type}
                          className={`st-type-row ${!enabled ? 'disabled' : ''} ${checked ? 'checked' : ''}`}
                          title={enabled ? definition.label : `Switch to ${DIMENSION_LABEL[group.dimension]} to use this structure`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!enabled}
                            onChange={() => toggleType(definition.type)}
                          />
                          <span className="st-swatch" style={{ background: definition.color }} />
                          <span className="st-type-label">{definition.label}</span>
                        </label>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel title="Filters">
            <div className="grid" style={{ gap: 10 }}>
              <Field label="Name">
                <TextInput value={query} onChange={setQuery} placeholder="e.g. mansion" onEnter={() => void search()} />
              </Field>
              <Field label="Biome contains" hint="Applies to the nearest results that have been biome-checked.">
                <TextInput value={biomeFilter} onChange={setBiomeFilter} placeholder="e.g. cherry grove" onEnter={() => void search()} />
              </Field>
              <div className="row">
                <Button variant="primary" icon="search" onClick={() => void search()} loading={running}>
                  Search
                </Button>
                {running ? (
                  <Button icon="close" onClick={scan.cancel}>
                    Cancel
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    icon="refresh"
                    onClick={() => {
                      setQuery('');
                      setBiomeFilter('');
                      setMinDistance(0);
                      setMaxDistance(radius);
                    }}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
              {running && <ProgressBar value={scan.progress} label="Scanning generated structure regions" />}
            </div>
          </Panel>

          <div className="st-accuracy">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <Icon name="info" size={14} style={{ marginTop: 2, flex: '0 0 auto' }} />
              <div>
                <strong>What this list is</strong>
                <p>
                  Positions are produced by Minecraft's own structure placement code for the world seed and version.
                  Structures that depend on the surface height (woodland mansions, desert pyramids, jungle temples on
                  1.18+) can still be skipped by checks the library cannot fully simulate.
                </p>
                <p>
                  Underground structures show an approximate Y. Imported worlds only contain structures that were
                  saved in their region files, and those are marked <em>from save</em>.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="st-main">
          <Panel
            title="Map of results"
            actions={
              <div className="row" style={{ gap: 6 }}>
                <Tip text="Scan 2,000 blocks and pick the closest matching structure">
                  <Button size="sm" variant="ghost" icon="target" onClick={() => void searchNearest()} disabled={running}>
                    Nearest
                  </Button>
                </Tip>
                <Tip text="Search for strongholds up to 6,000 blocks out">
                  <Button size="sm" variant="ghost" icon="castle" onClick={() => void searchStrongholds()} disabled={running}>
                    Strongholds
                  </Button>
                </Tip>
              </div>
            }
          >
            <StructureMiniMap
              results={filtered}
              center={{ x: centerX, z: centerZ }}
              radius={radius}
              selectedId={selected?.id ?? null}
              onSelect={selectMarker}
            />
            <div className="st-status">
              {running && (
                <>
                  <span className="spinner" />
                  <span>Scanning {DIMENSION_LABEL[dimension]} structures… {Math.round(scan.progress * 100)}%</span>
                  <div className="spacer" />
                  <Button size="sm" variant="ghost" icon="close" onClick={scan.cancel}>
                    Cancel
                  </Button>
                </>
              )}
              {!running && scan.status === 'done' && (
                <span>
                  {filtered.length.toLocaleString()} match{filtered.length === 1 ? '' : 'es'} of {scan.results.length.toLocaleString()}{' '}
                  found · {Math.max(1, Math.round(scan.elapsedMs))} ms
                  {uncheckedBiomes > 0 ? ` · ${uncheckedBiomes.toLocaleString()} not biome-checked` : ''}
                </span>
              )}
              {!running && scan.status === 'cancelled' && (
                <span style={{ color: 'var(--warning)' }}>Scan cancelled. The partial results were discarded.</span>
              )}
              {!running && scan.status === 'error' && <span style={{ color: 'var(--danger)' }}>{scan.error}</span>}
              {!running && scan.status === 'idle' && <span className="faint">Run a search to plot structures.</span>}
              {note && (
                <>
                  <div className="spacer" />
                  <span className="st-note">{note}</span>
                </>
              )}
            </div>
          </Panel>

          <Panel
            title="Results"
            actions={
              <Segmented
                value={sort}
                onChange={setSort}
                options={[
                  { value: 'distance', label: 'Distance' },
                  { value: 'type', label: 'Type' },
                ]}
              />
            }
          >
            {scan.status === 'running' && scan.results.length === 0 ? (
              <EmptyState icon="search" title="Scanning the world…">
                Region checks run in a web worker. You can cancel; the world view stays responsive.
              </EmptyState>
            ) : filtered.length === 0 ? (
              <EmptyState icon="castle" title={scan.results.length ? 'No results match the filters' : 'No structures found'}>
                {scan.results.length
                  ? 'Fewer filters or a wider distance range will bring results back.'
                  : scan.status === 'cancelled'
                    ? 'The scan was cancelled before it finished.'
                    : 'Try a larger radius, more structure types, or a different dimension. Structures added in later Minecraft versions only exist when the world version supports them.'}
              </EmptyState>
            ) : (
              <div className="st-results">
                {filtered.slice(0, 500).map((marker) => {
                  const definition = STRUCTURE_BY_KEY.get(marker.key);
                  return (
                    <button
                      key={marker.id}
                      type="button"
                      className={`st-result ${selected?.id === marker.id ? 'active' : ''}`}
                      onClick={() => selectMarker(marker)}
                    >
                      <span className="st-result-icon" style={{ color: definition?.color ?? 'var(--text-dim)', borderColor: `${definition?.color ?? '#888'}55` }}>
                        <Icon name={structureIcon(marker.key)} size={15} />
                      </span>
                      <span className="st-result-main">
                        <span className="st-result-title">
                          {marker.label}
                          {marker.source === 'world' && <Badge>from save</Badge>}
                        </span>
                        <span className="st-result-sub mono">
                          {marker.x}, {marker.z}
                          {marker.biome ? ` · ${marker.biome}` : ''}
                        </span>
                      </span>
                      <span className="st-result-side">
                        <span className="mono">{formatDistance(distanceOf(marker))}</span>
                        <span className="faint tiny">Y {marker.y ?? definition?.yHint ?? '—'}</span>
                      </span>
                    </button>
                  );
                })}
                {filtered.length > 500 && (
                  <div className="hint" style={{ padding: '8px 2px' }}>
                    Showing the first 500 of {filtered.length.toLocaleString()} matches. Narrow the radius or filters to see
                    the rest.
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>

        <aside className="st-detail">
          <Panel
            title="Selected structure"
            actions={selected ? <Badge tone={selected.source === 'world' ? undefined : 'accent'}>{SOURCE_LABEL[selected.source]}</Badge> : undefined}
          >
            {!selected ? (
              <EmptyState icon="target" title="Nothing selected">
                Pick a row or a dot on the map to see coordinates, biome and actions.
              </EmptyState>
            ) : (
              <div className="grid" style={{ gap: 10 }}>
                <div className="row" style={{ alignItems: 'center', gap: 9 }}>
                  <span
                    className="st-detail-icon"
                    style={{ color: selectedDefinition?.color, borderColor: `${selectedDefinition?.color ?? '#888'}66` }}
                  >
                    <Icon name={structureIcon(selected.key)} size={18} />
                  </span>
                  <div>
                    <div style={{ fontWeight: 650 }}>{selected.label}</div>
                    <div className="tiny faint">{selectedDefinition?.label ?? selected.key}</div>
                  </div>
                </div>
                <div>
                  <KeyValue k="Dimension" v={DIMENSION_LABEL[selected.dimension]} />
                  <KeyValue k="X" v={selected.x.toLocaleString()} />
                  <KeyValue k="Z" v={selected.z.toLocaleString()} />
                  <KeyValue k="Y" v={selected.y != null ? `${selected.y}` : `~${selectedDefinition?.yHint ?? '—'}`} />
                  <KeyValue k="Distance" v={formatDistance(selectedDistance)} />
                  <KeyValue k="Biome" v={selected.biome ?? 'checking…'} />
                  <KeyValue k="Source" v={selected.source === 'world' ? 'Read from the save' : 'Generated for this seed'} />
                </div>

                {selectedDefinition?.lootTables?.length ? (
                  <div>
                    <div className="st-subhead">Expected loot tables</div>
                    <div className="st-loot">
                      {selectedDefinition.lootTables.map((table) => (
                        <code key={table}>{table}</code>
                      ))}
                    </div>
                    <div className="hint">The loot table a chest uses, not a guarantee that a chest generated or what it holds.</div>
                  </div>
                ) : null}

                {selectedDefinition?.note && (
                  <div className="st-warning">
                    <Icon name="alert" size={13} />
                    <span>{selectedDefinition.note}</span>
                  </div>
                )}

                <div className="grid" style={{ gap: 6 }}>
                  <Button variant="primary" icon="pin" onClick={createWaypoint} disabled={alreadySaved}>
                    {alreadySaved ? 'Waypoint already saved' : 'Create waypoint'}
                  </Button>
                  <div className="row" style={{ gap: 6 }}>
                    <Button icon="map" onClick={showOnMap} style={{ flex: 1 }}>
                      Show on map
                    </Button>
                    <Button icon="cube" onClick={flyThere} style={{ flex: 1 }}>
                      Fly there
                    </Button>
                  </div>
                  <Button variant="ghost" icon="copy" size="sm" onClick={() => void copyCoordinates()}>
                    Copy coordinates
                  </Button>
                </div>
              </div>
            )}
          </Panel>

          {selected && (
            <div className="st-detail-note">
              <Icon name="info" size={13} />
              <span>
                {selected.source === 'world'
                  ? 'This structure was found in the imported region files, so its position comes from the save itself.'
                  : 'Generated positions are predictions from the world seed. Terrain-dependent checks can still prevent a structure from placing.'}
              </span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
