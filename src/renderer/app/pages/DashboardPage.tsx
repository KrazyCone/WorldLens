import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Badge, Button, Field, Panel, Select, Stat, TextInput, Tip } from '../../components/ui';
import { loadVersions } from '../../engine/versions';
import { api, desktop } from '../../platform';
import { useApp } from '../../state/store';
import type { WorldRecord } from '../../../shared/types';
import type { PageProps } from './types';

export function DashboardPage({ navigate }: PageProps) {
  const world = useApp((state) => state.world);
  const worlds = useApp((state) => state.worlds);
  const waypoints = useApp((state) => state.waypoints);
  const startSeedWorld = useApp((state) => state.startSeedWorld);
  const importWorldDialog = useApp((state) => state.importWorldDialog);
  const openImportedWorld = useApp((state) => state.openImportedWorld);
  const removeWorld = useApp((state) => state.removeWorld);
  const toast = useApp((state) => state.toast);

  const [seed, setSeed] = useState('');
  const [version, setVersion] = useState('');
  const [versions, setVersions] = useState<{ name: string; hasTerrain: boolean }[]>([]);
  const [versionError, setVersionError] = useState<string | null>(null);
  const [edition, setEdition] = useState<'java' | 'bedrock'>('java');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    loadVersions()
      .then((list) => {
        if (!alive) return;
        setVersions(list);
        const preferred =
          list.find((entry) => entry.name === '1.21.9') ??
          list.find((entry) => entry.hasTerrain) ??
          list[list.length - 1];
        setVersion((current) => current || preferred?.name || '');
      })
      .catch((error: Error) => alive && setVersionError(error.message));
    return () => {
      alive = false;
    };
  }, []);

  const latestWithTerrain = useMemo(() => versions.filter((entry) => entry.hasTerrain), [versions]);

  const launch = async () => {
    if (!seed.trim()) {
      toast('Enter a world seed first, or paste one from your world.', 'warn');
      return;
    }
    if (edition === 'bedrock') {
      toast('Bedrock seed generation is not implemented yet. Java Edition seeds work now.', 'warn');
      return;
    }
    setBusy(true);
    await startSeedWorld(seed, version || '1.21.9');
    setBusy(false);
    navigate('map');
  };

  const openWorld = async (record: WorldRecord) => {
    if (record.source === 'import' && record.path) {
      setBusy(true);
      try {
        const result = await api.openWorldPath(record.path);
        await openImportedWorld(result);
        navigate('map');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Could not reopen that world.', 'error');
      } finally {
        setBusy(false);
      }
      return;
    }
    setSeed(record.seed);
    setVersion(record.version);
    void startSeedWorld(record.seed, record.version, record.name).then(() => navigate('map'));
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Look inside any world</h1>
          <p className="page-desc">
            Drop in a seed or open a save to map biomes and structures, fly through the terrain in 3D, hunt ores, and
            turn builds into printable models.
          </p>
        </div>
        <div className="spacer" />
        <div className="row">
          <Badge tone={world.kind === 'none' ? undefined : 'accent'}>
            {world.kind === 'none' ? 'No world open' : world.record?.name}
          </Badge>
        </div>
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <Panel title="Start from a seed" actions={<Badge tone="accent">Java Edition</Badge>}>
          <div className="grid" style={{ gap: 12 }}>
            <div className="seg" style={{ justifySelf: 'start' }}>
              <button className={edition === 'java' ? 'active' : ''} onClick={() => setEdition('java')}>
                Java
              </button>
              <button className={edition === 'bedrock' ? 'active' : ''} onClick={() => setEdition('bedrock')}>
                Bedrock
              </button>
            </div>
            {edition === 'bedrock' && (
              <div className="hint" style={{ color: 'var(--warning)' }}>
                Bedrock world generation is not implemented yet. WorldLens currently generates Java Edition terrain,
                biomes and structures. Bedrock world folders can be read once support lands.
              </div>
            )}
            <Field label="World seed" hint="Any whole number, including negatives. Bedrock seeds are not converted.">
              <TextInput
                value={seed}
                onChange={setSeed}
                placeholder="262"
                mono
                onEnter={() => void launch()}
              />
            </Field>
            <Field
              label="Minecraft version"
              hint={
                versionError
                  ? versionError
                  : !latestWithTerrain.length
                    ? 'Loading versions from the generator…'
                    : 'Biomes and structures are version specific. Terrain shading needs 1.14 or newer.'
              }
            >
              <Select
                value={version}
                onChange={setVersion}
                options={versions.map((entry) => ({
                  value: entry.name,
                  label: `${entry.name}${entry.hasTerrain ? '' : ' · map only'}`,
                }))}
              />
            </Field>
            <div className="row">
              <Button variant="primary" icon="sparkles" onClick={() => void launch()} loading={busy} disabled={edition === 'bedrock'}>
                Generate world
              </Button>
              <Button icon="folder" onClick={() => void importWorldDialog(false)} disabled={!desktop}>
                Import save folder
              </Button>
              <Button icon="archive" onClick={() => void importWorldDialog(true)} disabled={!desktop}>
                Import ZIP
              </Button>
            </div>
            {!desktop && (
              <div className="hint">
                You are viewing the browser build. Seed maps and the 3D view work here; importing saves and exporting
                models require the desktop app.
              </div>
            )}
          </div>
        </Panel>

        <div className="grid" style={{ gap: 12 }}>
          <div className="grid cols-3">
            <Stat value={worlds.length} label="Recent worlds" />
            <Stat value={waypoints.length} label="Waypoints" />
            <Stat value={versions.length || '—'} label="Minecraft versions" />
          </div>
          <Panel title="What the generator does">
            <div className="grid" style={{ gap: 10 }}>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <Icon name="check" size={15} style={{ color: 'var(--accent)', marginTop: 2 }} />
                <div className="tiny muted">
                  Biomes, spawn, slime chunks and structure positions come from Minecraft Java Edition's own generation
                  routines (cubiomes). Terrain in the 3D view is sampled from the game's density functions at block
                  resolution.
                </div>
              </div>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <Icon name="alert" size={15} style={{ color: 'var(--warning)', marginTop: 2 }} />
                <div className="tiny muted">
                  Ore positions are predictions from the same generation code. They are not read from a save, so treat
                  them as candidates. Imported worlds are scanned block by block and are marked verified.
                </div>
              </div>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <Icon name="info" size={15} style={{ color: 'var(--info)', marginTop: 2 }} />
                <div className="tiny muted">
                  Surface height on the 2D map is an approximation at 1:4 scale. The 3D view uses the full density
                  volume for the chunks you load.
                </div>
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <Panel
        title="Recent worlds"
        actions={
          <Tip text="Refresh the list">
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => void useApp.getState().refreshWorlds()} />
          </Tip>
        }
      >
        {worlds.length === 0 ? (
          <div className="empty" style={{ padding: 28 }}>
            <Icon name="compass" size={24} style={{ opacity: 0.5 }} />
            <div>Worlds you generate or import show up here.</div>
          </div>
        ) : (
          <div className="card-grid">
            {worlds.slice(0, 8).map((record) => (
              <div key={record.id} className="world-card" onClick={() => void openWorld(record)} role="button" tabIndex={0}
                onKeyDown={(event) => event.key === 'Enter' && void openWorld(record)}>
                <div className="row">
                  <Icon name={record.source === 'import' ? 'folder' : 'compass'} size={16} />
                  <div className="name" style={{ flex: 1 }}>{record.name}</div>
                  <button
                    className="btn ghost icon"
                    aria-label={`Remove ${record.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void removeWorld(record.id);
                    }}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
                <div className="sub">
                  {record.edition} {record.version} · seed {record.seed}
                </div>
                <div className="row">
                  <Badge>{record.source === 'import' ? 'Imported save' : 'Seed world'}</Badge>
                  <div className="spacer" />
                  <span className="tiny faint">{new Date(record.lastOpenedAt).toLocaleDateString()}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
