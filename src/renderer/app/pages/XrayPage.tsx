import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dimension } from '../../../shared/types';
import { Icon } from '../../components/Icon';
import { Badge, Button, Field, KeyValue, ProgressBar, Segmented, Select, Slider, Tip, Toggle } from '../../components/ui';
import { engine } from '../../engine/client';
import {
  VANILLA_ORES,
  blockColor,
  isAirBlock,
  isOreBlock,
  normalizeBlockName,
  oreHighlightColor,
  prettyBlockName,
} from '../../world/blocks';
import { engineOreToBlock } from '../../features/xray/engineOres';
import { provider } from '../../world/provider';
import { BlockPicker } from '../../features/xray/BlockPicker';
import { OreCloud, type OreCloudHandle } from '../../features/xray/OreCloud';
import { OreTable } from '../../features/xray/OreTable';
import { SectionView } from '../../features/xray/SectionView';
import { csvForHits, rgbHex } from '../../features/xray/normalize';
import type { BlockOption, Hit } from '../../features/xray/types';
import { Y_PRESETS, useOreScan, worldYRange } from '../../features/xray/useOreScan';
import { api, desktop } from '../../platform';
import { useApp } from '../../state/store';
import type { PageProps } from './types';
import '../../features/xray/xray.css';

const FALLBACK_ENGINE_ORES = [
  'ore_coal',
  'ore_coal_lower',
  'ore_coal_upper',
  'ore_iron',
  'ore_iron_small',
  'ore_iron_middle',
  'ore_iron_upper',
  'ore_copper',
  'ore_copper_large',
  'ore_gold',
  'ore_gold_lower',
  'ore_gold_extra',
  'ore_gold_nether',
  'ore_redstone',
  'ore_redstone_lower',
  'ore_lapis',
  'ore_lapis_buried',
  'ore_diamond',
  'ore_diamond_large',
  'ore_diamond_medium',
  'ore_diamond_buried',
  'ore_emerald',
  'ore_quartz',
  'ore_debris_small',
  'ore_debris_large',
];

const NETHER_BLOCKS = new Set(['nether_gold_ore', 'nether_quartz_ore', 'ancient_debris']);

export function XrayPage({ navigate }: PageProps) {
  const world = useApp((state) => state.world);
  const addWaypoint = useApp((state) => state.addWaypoint);
  const setCenter = useApp((state) => state.setCenter);
  const setDimension = useApp((state) => state.setDimension);
  const toast = useApp((state) => state.toast);

  const workspace = useMemo(() => provider(), []);
  const kind = world.kind === 'import' ? 'import' : 'seed';
  const dimension: Dimension = kind === 'import' ? (world.imported?.record.dimension ?? world.dimension) : world.dimension;

  const [engineOres, setEngineOres] = useState<string[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(kind === 'seed');
  const [palette, setPalette] = useState<string[]>([]);
  const [probing, setProbing] = useState(kind === 'import');
  const [customBlocks, setCustomBlocks] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [radiusChunks, setRadiusChunks] = useState(8);
  const initialRange = worldYRange(dimension);
  const [minY, setMinY] = useState(initialRange.minY);
  const [maxY, setMaxY] = useState(initialRange.maxY);
  const [minDistance, setMinDistance] = useState(0);
  const [maxDistance, setMaxDistance] = useState(128);
  const [sliceMax, setSliceMax] = useState(initialRange.maxY);
  const [view, setView] = useState<'cloud' | 'section'>('cloud');
  const [selectedHit, setSelectedHit] = useState<Hit | null>(null);
  const [resultsOpen, setResultsOpen] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const cloudRef = useRef<OreCloudHandle>(null);
  const lastProbed = useRef('');
  const scan = useOreScan();

  const { reset } = scan;

  useEffect(() => {
    const range = worldYRange(dimension);
    setMinY(range.minY);
    setMaxY(range.maxY);
    setSliceMax(range.maxY);
    setRadiusChunks(8);
    setMaxDistance(128);
    setMinDistance(0);
    setSelected([]);
    setTouched(false);
    setSelectedHit(null);
    reset();
  }, [dimension, reset]);

  useEffect(() => {
    if (kind !== 'seed') {
      setEngineOres([]);
      setCatalogLoading(false);
      return;
    }
    let alive = true;
    setCatalogLoading(true);
    engine()
      .names(workspace.version)
      .then((result) => {
        if (alive) setEngineOres(result.oreNames.length ? result.oreNames : FALLBACK_ENGINE_ORES);
      })
      .catch(() => {
        if (alive) setEngineOres(FALLBACK_ENGINE_ORES);
      })
      .finally(() => {
        if (alive) setCatalogLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [kind, workspace.version]);

  const probe = useCallback(async () => {
    if (kind !== 'import') return;
    setProbing(true);
    try {
      const names = new Set<string>();
      const cx = Math.floor(world.center.x / 16);
      const cz = Math.floor(world.center.z / 16);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const volume = await workspace.chunkVolume?.(cx + dx, cz + dz);
          volume?.palette.forEach((name) => {
            const base = normalizeBlockName(name);
            if (base && !isAirBlock(base)) names.add(base);
          });
        }
      }
      setPalette([...names].sort());
    } catch {
      // A failed probe only limits the block list; scanning still works for known names.
    } finally {
      setProbing(false);
    }
  }, [kind, workspace, world.center.x, world.center.z]);

  useEffect(() => {
    const key = `${kind}:${Math.floor(world.center.x / 16)}:${Math.floor(world.center.z / 16)}`;
    if (key === lastProbed.current) return;
    lastProbed.current = key;
    void probe();
  }, [probe, kind, world.center.x, world.center.z]);

  const seedOptions = useMemo<BlockOption[]>(() => {
    const groups = new Map<string, BlockOption>();
    for (const ore of engineOres) {
      const block = normalizeBlockName(engineOreToBlock(ore));
      if (!VANILLA_ORES.includes(block)) continue;
      const existing = groups.get(block);
      if (existing) existing.engineIds.push(ore);
      else groups.set(block, { block, label: prettyBlockName(block), color: oreHighlightColor(block), engineIds: [ore] });
    }
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [engineOres]);

  const options = useMemo<BlockOption[]>(() => {
    if (kind === 'seed') {
      if (dimension === 'end') return [];
      return seedOptions.filter((option) =>
        dimension === 'nether' ? NETHER_BLOCKS.has(option.block) : !NETHER_BLOCKS.has(option.block),
      );
    }
    const names = new Set<string>([...palette, ...VANILLA_ORES, ...customBlocks]);
    return [...names]
      .map<BlockOption>((block) => ({
        block,
        label: prettyBlockName(block),
        color: isOreBlock(block) ? oreHighlightColor(block) : blockColor(block),
        engineIds: [],
      }))
      .sort(
        (a, b) => Number(isOreBlock(b.block)) - Number(isOreBlock(a.block)) || a.label.localeCompare(b.label),
      );
  }, [kind, dimension, seedOptions, palette, customBlocks]);

  useEffect(() => {
    if (touched || selected.length || !options.length) return;
    const preferred =
      options.find((option) => option.block === 'diamond_ore') ??
      options.find((option) => isOreBlock(option.block)) ??
      options[0];
    if (preferred) setSelected([preferred.block]);
  }, [options, touched, selected.length]);

  useEffect(() => {
    setSliceMax((current) => Math.max(minY, Math.min(current, maxY)));
  }, [minY, maxY]);

  const toggleBlock = (block: string) => {
    setTouched(true);
    setSelected((current) => (current.includes(block) ? current.filter((entry) => entry !== block) : [...current, block]));
  };

  const changeRadius = (value: number) => {
    setRadiusChunks(value);
    const limit = value * 16;
    setMaxDistance((current) => Math.min(current, limit));
    setMinDistance((current) => Math.min(current, Math.max(0, limit - 1)));
  };

  const hits = scan.state.hits;

  useEffect(() => {
    setSelectedHit(null);
  }, [hits]);

  const stats = useMemo(() => {
    const byBlock = new Map<string, { label: string; color: [number, number, number]; count: number }>();
    let verified = 0;
    for (const hit of hits) {
      if (hit.verified) verified++;
      const entry = byBlock.get(hit.block);
      if (entry) entry.count++;
      else byBlock.set(hit.block, { label: hit.label, color: hit.color, count: 1 });
    }
    return {
      byBlock,
      verified,
      top: [...byBlock.values()].sort((a, b) => b.count - a.count).slice(0, 4),
      closest: hits[0] ?? null,
    };
  }, [hits]);

  const runScan = async () => {
    if (!selected.length) {
      toast('Select at least one block to scan for.', 'warn');
      return;
    }
    const byBlock = new Map(options.map((option) => [option.block, option.engineIds]));
    const blocks = selected.map((block) => ({ block, engineIds: byBlock.get(block) ?? [] }));
    if (kind === 'seed' && blocks.every((entry) => entry.engineIds.length === 0)) {
      toast('These blocks have no generation rule in this dimension.', 'warn');
      return;
    }
    setSliceMax(maxY);
    setSelectedHit(null);
    await scan.start({
      kind,
      dimension,
      centerX: Math.round(world.center.x),
      centerZ: Math.round(world.center.z),
      radiusChunks,
      minY,
      maxY,
      minDistance,
      maxDistance,
      blocks,
    });
  };

  const exportCsv = async () => {
    if (!hits.length) return;
    if (!desktop) {
      toast('CSV export is available in the desktop app.', 'warn');
      return;
    }
    try {
      const path = await api.chooseSaveFile({
        title: 'Export ore results',
        defaultName: `worldlens-${dimension}-ores.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (!path) return;
      await api.writeFile(path, csvForHits(hits, dimension));
      toast(`Exported ${hits.length.toLocaleString()} hits to CSV.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not write the CSV file.', 'error');
    }
  };

  const makeWaypoint = (hit: Hit) => {
    addWaypoint({
      name: `${hit.label} ${hit.y}`,
      x: hit.x,
      y: hit.y,
      z: hit.z,
      dimension,
      color: rgbHex(hit.color),
      icon: 'gem',
      description: `${hit.verified ? 'Verified block in the imported save' : 'Predicted ore candidate from world generation'} · ${hit.label}`,
      visible: true,
      source: 'worldlens',
    });
    toast('Waypoint created.');
  };

  const copyCoords = async (hit: Hit) => {
    try {
      await navigator.clipboard.writeText(`${hit.x} ${hit.y} ${hit.z}`);
      toast('Coordinates copied.');
    } catch {
      toast('The clipboard is not available here.', 'warn');
    }
  };

  const goToMap = (hit: Hit) => {
    setCenter(hit.x, hit.z);
    navigate('map');
  };

  const scanning = scan.state.status === 'scanning';
  const range = worldYRange(dimension);
  const importedBounds = kind === 'import' ? (workspace.bounds?.() ?? null) : null;
  const centreChunkX = Math.floor(world.center.x / 16);
  const centreChunkZ = Math.floor(world.center.z / 16);
  const outsideBounds =
    !!importedBounds &&
    (centreChunkX < importedBounds.minChunkX ||
      centreChunkX > importedBounds.maxChunkX ||
      centreChunkZ < importedBounds.minChunkZ ||
      centreChunkZ > importedBounds.maxChunkZ);
  const radiusLimit = kind === 'import' ? 8 : 24;
  const areaChunks = (radiusChunks * 2 + 1) ** 2;

  return (
    <div className="page flush xray-page">
      <aside className="xray-side">
        <div className="xray-verify-strip">
          <Icon name={kind === 'seed' ? 'sparkles' : 'check'} size={15} />
          <div>
            <div className="xray-verify-title">
              {kind === 'seed' ? 'Predicted from the seed' : 'Verified against the save'}
            </div>
            <div className="hint">
              {kind === 'seed'
                ? 'Positions come from Minecraft generation rules. They are candidates, not block reads.'
                : 'Blocks are read from the imported region files, block by block.'}
            </div>
          </div>
        </div>

        <Field label="Area">
          <div className="xray-area">
            <div className="xray-area-cell">
              <span className="tiny faint">X</span>
              <input
                className="input mono"
                type="number"
                value={Math.round(world.center.x)}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value)) setCenter(value, world.center.z);
                }}
              />
            </div>
            <div className="xray-area-cell">
              <span className="tiny faint">Z</span>
              <input
                className="input mono"
                type="number"
                value={Math.round(world.center.z)}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value)) setCenter(world.center.x, value);
                }}
              />
            </div>
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            <button
              className="btn sm"
              onClick={() => {
                const spawn = workspace.spawn ?? world.spawn;
                if (spawn) setCenter(spawn.x, spawn.z);
              }}
              disabled={!workspace.spawn && !world.spawn}
            >
              <Icon name="compass" size={12} /> Spawn
            </button>
            <button className="btn sm" onClick={() => setCenter(0, 0)}>
              0, 0
            </button>
            <div className="spacer" />
            <span className="tiny faint">{areaChunks} chunks</span>
          </div>
          {outsideBounds && (
            <div className="hint" style={{ color: 'var(--warning)' }}>
              This centre is outside the imported save's regions, so a scan will only find blocks where chunk data exists.
            </div>
          )}
        </Field>

        <Field label="Dimension">
          <Select<Dimension>
            value={dimension}
            onChange={(value) => setDimension(value)}
            disabled={kind === 'import'}
            options={[
              { value: 'overworld', label: 'Overworld' },
              { value: 'nether', label: 'Nether' },
              { value: 'end', label: 'The End' },
            ]}
          />
          {kind === 'import' && (
            <div className="hint">An imported save is read in the dimension selected when it was opened.</div>
          )}
        </Field>

        <Slider
          label="Search radius"
          value={radiusChunks}
          min={1}
          max={radiusLimit}
          onChange={changeRadius}
          format={(value) => `${value} chunks · ${value * 16} blocks`}
        />

        <Field label="Y range">
          <div className="row wrap" style={{ marginBottom: 6 }}>
            {Y_PRESETS[dimension].map((preset) => (
              <button
                key={preset.id}
                className={`xray-chip small ${minY === preset.minY && maxY === preset.maxY ? 'active' : ''}`}
                onClick={() => {
                  setMinY(preset.minY);
                  setMaxY(preset.maxY);
                  setSliceMax(preset.maxY);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <Slider
            label="Min Y"
            value={minY}
            min={range.minY}
            max={range.maxY}
            onChange={(value) => setMinY(Math.min(value, maxY - 1))}
          />
          <Slider
            label="Max Y"
            value={maxY}
            min={range.minY}
            max={range.maxY}
            onChange={(value) => setMaxY(Math.max(value, minY + 1))}
          />
        </Field>

        <Field label="Distance from centre">
          <Slider
            label="Min distance"
            value={minDistance}
            min={0}
            max={radiusChunks * 16}
            step={8}
            onChange={(value) => setMinDistance(Math.min(value, maxDistance - 1))}
            format={(value) => `${value} blocks`}
          />
          <Slider
            label="Max distance"
            value={maxDistance}
            min={8}
            max={radiusChunks * 16}
            step={8}
            onChange={(value) => setMaxDistance(Math.max(value, minDistance + 1))}
            format={(value) => `${value} blocks`}
          />
        </Field>

        <Field
          label={kind === 'seed' ? 'Ores to find' : 'Blocks to find'}
          hint={
            kind === 'seed'
              ? 'Ore families from the generator. Multiple selection is combined in one scan.'
              : 'Ores from the save plus any block in the nearby chunks. Add a registry name for modded blocks.'
          }
        >
          {catalogLoading || probing ? (
            <div className="row tiny faint">
              <span className="spinner" /> {catalogLoading ? 'Reading generation rules…' : 'Reading block palette…'}
            </div>
          ) : (
            <BlockPicker
              options={options}
              selected={selected}
              onToggle={toggleBlock}
              searchable={kind === 'import'}
              allowCustom={kind === 'import'}
              onAddCustom={(value) => {
                const block = normalizeBlockName(value);
                if (!block) return;
                setCustomBlocks((current) => (current.includes(block) ? current : [...current, block]));
                setSelected((current) => (current.includes(block) ? current : [...current, block]));
                setTouched(true);
              }}
              note={
                kind === 'seed' && dimension === 'end'
                  ? 'Vanilla Minecraft does not generate ores in the End. End Cities are on the Structures page.'
                  : undefined
              }
            />
          )}
        </Field>

        <Field label="Visuals">
          <Toggle checked={showGrid} onChange={setShowGrid} label="Chunk wireframe" />
        </Field>

        <div className="xray-actions">
          {scanning ? (
            <>
              <Button variant="danger" icon="pause" onClick={() => { scan.cancel(); toast('Scan cancelled.', 'warn'); }}>
                Stop
              </Button>
              <div style={{ flex: 1 }}>
                <ProgressBar value={scan.state.progress} label="Scanning" />
              </div>
            </>
          ) : (
            <Button variant="primary" icon="gem" onClick={() => void runScan()} disabled={!selected.length || !options.length}>
              Scan for blocks
            </Button>
          )}
        </div>
        {scan.state.status === 'error' && scan.state.error && (
          <div className="xray-error">
            <Icon name="alert" size={14} />
            <span>{scan.state.error}</span>
          </div>
        )}
        <div className="hint">
          {kind === 'seed'
            ? 'Predicted hits are generation candidates. Blocks replaced by caves or other structures may differ in game.'
            : 'Every hit is read from the save and marked verified.'}
        </div>
      </aside>

      <section className="xray-main">
        <div className="xray-toolbar">
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: 'cloud', label: '3D cloud' },
              { value: 'section', label: 'Cross-section' },
            ]}
          />
          <div className="xray-stat">
            <span className="k">Hits</span>
            <span className="v">{hits.length.toLocaleString()}</span>
          </div>
          <div className="xray-stat">
            <span className="k">Closest</span>
            <span className="v">{stats.closest ? `${Math.round(stats.closest.distance)} b` : '—'}</span>
          </div>
          <div className="xray-stat">
            <span className="k">Source</span>
            <Badge tone={kind === 'import' ? 'accent' : 'warn'}>
              {kind === 'import' ? `${stats.verified.toLocaleString()} verified` : 'predicted'}
            </Badge>
          </div>
          <div className="xray-stat">
            <span className="k">Area</span>
            <span className="v">{areaChunks} chunks</span>
          </div>
          {scan.state.status === 'done' && (
            <div className="xray-stat">
              <span className="k">Took</span>
              <span className="v">{(scan.state.elapsedMs / 1000).toFixed(1)}s</span>
            </div>
          )}
          <div className="spacer" />
          {view === 'cloud' && (
            <div className="xray-slice">
              <span className="tiny faint">Show Y ≤</span>
              <input
                className="slider"
                type="range"
                min={minY}
                max={maxY}
                value={sliceMax}
                onChange={(event) => setSliceMax(Number(event.target.value))}
                aria-label="Y slice"
              />
              <span className="mono tiny">{sliceMax}</span>
            </div>
          )}
          <Tip text={desktop ? 'Export the full result list' : 'CSV export needs the desktop app'}>
            <span>
              <Button size="sm" icon="download" onClick={() => void exportCsv()} disabled={!hits.length || !desktop}>
                CSV
              </Button>
            </span>
          </Tip>
        </div>

        <div className="xray-stage">
          {view === 'cloud' ? (
            <OreCloud
              ref={cloudRef}
              hits={hits}
              selected={selectedHit}
              onSelect={setSelectedHit}
              centerX={world.center.x}
              centerZ={world.center.z}
              radiusChunks={radiusChunks}
              minY={minY}
              maxY={maxY}
              sliceMax={sliceMax}
              showGrid={showGrid}
            />
          ) : (
            <SectionView
              hits={hits}
              selected={selectedHit}
              onSelect={setSelectedHit}
              centerX={world.center.x}
              centerZ={world.center.z}
              radiusBlocks={radiusChunks * 16}
              minY={minY}
              maxY={maxY}
            />
          )}

          {scan.state.status === 'idle' && (
            <div className="xray-overlay">
              <Icon name="gem" size={26} style={{ opacity: 0.6 }} />
              <div className="xray-overlay-title">Nothing scanned yet</div>
              <div className="hint" style={{ maxWidth: 360 }}>
                Pick the ores or blocks on the left, choose a radius and Y band, then run a scan. Results land in the 3D
                cloud, the cross-section and the table below.
              </div>
            </div>
          )}

          {scan.state.status === 'done' && hits.length === 0 && (
            <div className="xray-overlay">
              <Icon name="search" size={24} style={{ opacity: 0.6 }} />
              <div className="xray-overlay-title">No blocks matched</div>
              <div className="hint" style={{ maxWidth: 360 }}>
                Nothing in this area passed the filters. Widen the radius, Y range or distance, or pick more blocks.
              </div>
            </div>
          )}

          {scanning && (
            <div className="xray-overlay soft">
              <div className="xray-scan-card">
                <div className="row">
                  <span className="spinner" />
                  <strong>Scanning {areaChunks} chunks…</strong>
                </div>
                <ProgressBar value={scan.state.progress} />
                <div className="hint">
                  {kind === 'seed'
                    ? 'Evaluating the version-specific generation rules for every selected block.'
                    : 'Reading block data from the save. Larger radii take longer.'}
                </div>
                <Button variant="ghost" size="sm" onClick={() => { scan.cancel(); toast('Scan cancelled.', 'warn'); }}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {selectedHit && (
            <div className="xray-info floating">
              <div className="row">
                <span className="xray-dot" style={{ background: `rgb(${selectedHit.color.join(',')})` }} />
                <strong>{selectedHit.label}</strong>
                <div className="spacer" />
                <button className="btn ghost icon" aria-label="Close details" onClick={() => setSelectedHit(null)}>
                  <Icon name="close" size={13} />
                </button>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Badge tone={selectedHit.verified ? 'accent' : 'warn'}>
                  {selectedHit.verified ? 'verified in save' : 'predicted'}
                </Badge>
                <span className="tiny faint">
                  {Math.round(selectedHit.distance)} blocks from centre
                </span>
              </div>
              <div className="grid" style={{ gap: 0 }}>
                <KeyValue k="X" v={selectedHit.x} />
                <KeyValue k="Y" v={selectedHit.y} />
                <KeyValue k="Z" v={selectedHit.z} />
                <KeyValue k="Block" v={<span className="mono tiny">{selectedHit.block}</span>} />
                {selectedHit.engineOre && <KeyValue k="Rule" v={<span className="mono tiny">{selectedHit.engineOre}</span>} />}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <Button size="sm" icon="target" onClick={() => { setView('cloud'); cloudRef.current?.focus(selectedHit); }}>
                  Focus
                </Button>
                <Button size="sm" icon="pin" onClick={() => makeWaypoint(selectedHit)}>
                  Waypoint
                </Button>
                <Button size="sm" icon="map" onClick={() => goToMap(selectedHit)}>
                  Map
                </Button>
                <Button size="sm" icon="copy" onClick={() => void copyCoords(selectedHit)}>
                  Copy
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className={`xray-results ${resultsOpen ? '' : 'collapsed'}`}>
          <button className="xray-results-head" onClick={() => setResultsOpen(!resultsOpen)}>
            <Icon name={resultsOpen ? 'chevronDown' : 'chevronRight'} size={13} />
            <span>Results</span>
            <Badge>{hits.length.toLocaleString()}</Badge>
            {scan.state.truncated && <Badge tone="warn">capped</Badge>}
            <div className="spacer" />
            {stats.top.map((entry) => (
              <span key={entry.label} className="xray-legend">
                <span className="xray-dot" style={{ background: `rgb(${entry.color.join(',')})` }} />
                {entry.label}
                <span className="mono faint">{entry.count}</span>
              </span>
            ))}
          </button>
          {resultsOpen &&
            (hits.length ? (
              <OreTable
                hits={hits}
                selected={selectedHit}
                onSelect={setSelectedHit}
                onFocus={(hit) => {
                  setSelectedHit(hit);
                  setView('cloud');
                  cloudRef.current?.focus(hit);
                }}
              />
            ) : (
              <div className="xray-table-empty" style={{ padding: 18 }}>
                <span className="tiny faint">
                  {scan.state.status === 'done'
                    ? 'No blocks matched those filters. Widen the radius, Y range or distance, or pick more blocks.'
                    : 'Run a scan to fill this table.'}
                </span>
              </div>
            ))}
        </div>
      </section>
    </div>
  );
}
