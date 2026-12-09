import { useEffect, useState } from 'react';
import type { Dimension, LiveStatus, MinecraftInstallation } from '../../../shared/types';
import { DIMENSIONS } from '../../../shared/types';
import { Icon } from '../../components/Icon';
import {
  Badge,
  Button,
  EmptyState,
  KeyValue,
  Panel,
  Segmented,
  Tip,
} from '../../components/ui';
import { PlayerPlot } from '../../features/live/PlayerPlot';
import '../../features/live/live.css';
import { api, desktop } from '../../platform';
import { useApp } from '../../state/store';
import type { PageProps } from './types';

const DIM_LABEL: Record<Dimension, string> = {
  overworld: 'Overworld',
  nether: 'Nether',
  end: 'The End',
};

const EMPTY_STATUS: LiveStatus = {
  running: false,
  port: 0,
  paired: false,
  players: [],
};

/**
 * The live view is on hold until the companion mod ships. The bridge, the
 * discovery code and the full page below are kept so the work is not lost.
 */
export function LivePage(_props: PageProps) {
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Live Minecraft</h1>
          <p className="page-desc">Connect a running Minecraft game to WorldLens.</p>
        </div>
      </div>
      <div className="panel">
        <div className="panel-body" style={{ padding: '36px 24px', textAlign: 'center' }}>
          <Icon name="plug" size={28} style={{ opacity: 0.5 }} />
          <h2 style={{ margin: '12px 0 6px', fontSize: 18 }}>Coming soon</h2>
          <p className="hint" style={{ maxWidth: 460, margin: '0 auto' }}>
            The live connection is not ready to use yet. Nothing on this page is needed for the rest of the app, so map,
            viewer and printing work as usual.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Full live view, kept for when the companion mod is published. */
export function LivePageFull(_props: PageProps) {
  const world = useApp((state) => state.world);
  const toast = useApp((state) => state.toast);

  const [status, setStatus] = useState<LiveStatus>(EMPTY_STATUS);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [plotDimension, setPlotDimension] = useState<Dimension>(world.dimension);
  const [installations, setInstallations] = useState<MinecraftInstallation[] | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [installMessages, setInstallMessages] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const next = await api.getLiveStatus();
        if (!alive) return;
        setStatus(next);
        setStatusError(next.error ?? null);
      } catch (error) {
        if (!alive) return;
        setStatusError(error instanceof Error ? error.message : 'Could not read the live bridge status.');
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    const off = api.onLiveState((next) => {
      if (alive) setStatus(next);
    });
    return () => {
      alive = false;
      window.clearInterval(timer);
      off();
    };
  }, []);

  useEffect(() => {
    setPlotDimension(world.dimension);
  }, [world.dimension]);

  const discover = async () => {
    setDiscovering(true);
    try {
      const list = await api.discoverMinecraft();
      setInstallations(list);
    } catch (error) {
      setInstallations([]);
      toast(error instanceof Error ? error.message : 'Could not scan for Minecraft installations.', 'error');
    } finally {
      setDiscovering(false);
    }
  };

  useEffect(() => {
    void discover();
    // Scan once on mount; the refresh button calls the same function.
  }, []);

  const toggleBridge = async () => {
    setBusy(true);
    setStatusError(null);
    try {
      const next = status.running ? await api.stopLive() : await api.startLive();
      setStatus(next);
      toast(
        next.running
          ? `Live bridge listening on 127.0.0.1:${next.port}. Launch Minecraft with the companion mod.`
          : 'Live bridge stopped.',
        'info',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not change the live bridge state.';
      setStatusError(message);
      toast(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const installMod = async (installation: MinecraftInstallation) => {
    setInstalling(installation.id);
    try {
      const result = await api.installCompanionMod(installation.id);
      setInstallMessages((current) => ({ ...current, [installation.id]: result.message }));
      toast(result.message, result.ok ? 'info' : 'error');
      if (result.ok) await discover();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not install the companion mod.';
      setInstallMessages((current) => ({ ...current, [installation.id]: message }));
      toast(message, 'error');
    } finally {
      setInstalling(null);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to the clipboard.', 'info');
    } catch {
      toast('The clipboard is not available here.', 'warn');
    }
  };

  const address = status.port ? `ws://127.0.0.1:${status.port}` : 'not listening';
  const players = status.players ?? [];
  const plotPlayers = players.filter((player) => player.dimension === plotDimension);
  const otherDimensionPlayers = players.length - plotPlayers.length;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Live Minecraft</h1>
          <p className="page-desc">
            Connect a Minecraft Java client through the WorldLens companion mod. The bridge only listens on this
            computer and never connects to game servers.
          </p>
        </div>
        <div className="spacer" />
        <div className="row">
          <Badge tone={status.running ? (status.paired ? 'accent' : 'warn') : undefined}>
            {status.running ? (status.paired ? 'Mod connected' : 'Waiting for mod') : 'Bridge stopped'}
          </Badge>
          <Button
            variant={status.running ? 'danger' : 'primary'}
            icon={status.running ? 'pause' : 'play'}
            loading={busy}
            disabled={!desktop}
            onClick={() => void toggleBridge()}
          >
            {status.running ? 'Stop bridge' : 'Start bridge'}
          </Button>
        </div>
      </div>

      {!desktop && (
        <div className="live-banner" style={{ marginBottom: 12, borderColor: 'var(--line-strong)' }}>
          <Icon name="info" size={16} />
          <div>
            The live bridge runs inside the WorldLens desktop app. This browser build cannot open the local socket, so
            connection controls and Minecraft detection are unavailable here.
          </div>
        </div>
      )}

      <div className="live-banner" style={{ marginBottom: 12 }}>
        <span className={`live-status-dot ${status.paired ? 'paired' : status.running ? 'on' : ''}`} />
        <div>
          <div style={{ fontWeight: 600 }}>
            {status.running
              ? status.paired
                ? 'Companion mod paired'
                : 'Listening for the companion mod'
              : 'No live connection'}
          </div>
          <div className="tiny faint">
            {status.running
              ? `${address} · ${players.length} player${players.length === 1 ? '' : 's'} · updated ${
                  status.lastUpdate ? new Date(status.lastUpdate).toLocaleTimeString() : 'never'
                }`
              : 'Start the bridge, then launch Minecraft with the mod installed. Everything stays on localhost.'}
          </div>
        </div>
        <div className="spacer" />
        {statusError && <span className="tiny" style={{ color: 'var(--danger)' }}>{statusError}</span>}
        <Tip text="Copy the local bridge address">
          <Button size="sm" variant="ghost" icon="copy" disabled={!status.running} onClick={() => void copy(address)}>
            Copy address
          </Button>
        </Tip>
      </div>

      <div className="live-grid">
        <div className="grid" style={{ gap: 12 }}>
          <Panel
            title={
              <span className="row">
                Players <Badge>{players.length}</Badge>
                {otherDimensionPlayers > 0 && <Badge>{otherDimensionPlayers} elsewhere</Badge>}
              </span>
            }
            actions={
              <Segmented
                value={plotDimension}
                onChange={setPlotDimension}
                options={DIMENSIONS.map((dimension) => ({ value: dimension, label: DIM_LABEL[dimension] }))}
              />
            }
          >
            {players.length === 0 ? (
              <EmptyState icon="plug" title="No player data yet">
                Nothing is invented here. Positions appear once Minecraft with the WorldLens companion mod connects and
                reports them. Multiplayer players appear only if your client knows about them.
              </EmptyState>
            ) : (
              <div className="grid" style={{ gap: 10 }}>
                {world.kind !== 'none' ? (
                  <PlayerPlot players={players} center={world.center} dimension={plotDimension} />
                ) : (
                  <div className="hint">
                    Open a seed world or import a save to plot player positions against that world's coordinates. The
                    table below still shows what the mod reported.
                  </div>
                )}
                <div style={{ overflowX: 'auto' }}>
                  <table className="live-table">
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>Dimension</th>
                        <th>X</th>
                        <th>Y</th>
                        <th>Z</th>
                        <th>Yaw</th>
                        <th>Health</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plotPlayers.length === 0 && (
                        <tr>
                          <td colSpan={7} className="muted tiny">
                            No players reported in {DIM_LABEL[plotDimension]}.
                            {otherDimensionPlayers > 0 ? ' Switch dimension to see the others.' : ''}
                          </td>
                        </tr>
                      )}
                      {plotPlayers.map((player) => (
                        <tr key={player.uuid ?? player.name}>
                          <td>
                            <span className="row" style={{ gap: 6 }}>
                              <Icon name="pin" size={12} style={{ color: 'var(--accent)' }} />
                              {player.name}
                              {player.host && <Badge tone="accent">host</Badge>}
                            </span>
                          </td>
                          <td className="muted">{DIM_LABEL[player.dimension]}</td>
                          <td className="mono">{Math.round(player.x)}</td>
                          <td className="mono">{Math.round(player.y)}</td>
                          <td className="mono">{Math.round(player.z)}</td>
                          <td className="mono">{Math.round(player.yaw)}°</td>
                          <td className="mono">{player.health != null ? player.health.toFixed(1) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Panel>

          <Panel
            title={
              <span className="row">
                Minecraft installations
                {installations && <Badge>{installations.length}</Badge>}
              </span>
            }
            actions={
              <Button size="sm" icon="refresh" loading={discovering} onClick={() => void discover()} disabled={!desktop}>
                Rescan
              </Button>
            }
          >
            {installations === null ? (
              <div className="row tiny muted">
                <span className="spinner" /> Scanning launcher folders…
              </div>
            ) : installations.length === 0 ? (
              <div className="grid" style={{ gap: 10 }}>
                <div className="tiny muted">
                  No installations were found. WorldLens checks the standard launcher folders and any CurseForge or
                  Modrinth instance folders it can read:
                </div>
                <div className="live-code">
                  <span>
                    Windows %APPDATA%\.minecraft · macOS ~/Library/Application Support/minecraft · Linux
                    ~/.minecraft
                  </span>
                </div>
                <div className="hint">
                  {desktop
                    ? 'If you use a launcher with a custom game folder, install the companion mod into that instance\'s mods folder by hand.'
                    : 'Detection requires the desktop app.'}
                </div>
              </div>
            ) : (
              <div className="grid" style={{ gap: 8 }}>
                {installations.map((installation) => {
                  const moddable = installation.loader !== 'vanilla';
                  return (
                    <div key={installation.id} className="live-install-row">
                      <Icon name={moddable ? 'box' : 'folder'} size={18} />
                      <div style={{ minWidth: 0 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <span style={{ fontWeight: 600 }}>{installation.version}</span>
                          <Badge>{installation.loader}</Badge>
                          <span className="tiny faint">{installation.launcher}</span>
                          {moddable && installation.hasWorldLensMod ? (
                            <Badge tone="accent">Mod installed</Badge>
                          ) : moddable ? (
                            <Badge tone="warn">Mod missing</Badge>
                          ) : (
                            <Badge>Vanilla</Badge>
                          )}
                        </div>
                        <div className="path" title={`${installation.gameDir}\n${installation.modsDir}`}>
                          {installation.modsDir}
                        </div>
                        {!moddable && (
                          <div className="hint" style={{ marginTop: 3 }}>
                            This is a vanilla installation. Install Fabric, Forge or NeoForge for it first; a mod jar in a
                            vanilla mods folder is not loaded.
                          </div>
                        )}
                        {installMessages[installation.id] && (
                          <div className="hint" style={{ marginTop: 3 }}>{installMessages[installation.id]}</div>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant={installation.hasWorldLensMod ? 'ghost' : 'primary'}
                        icon="download"
                        loading={installing === installation.id}
                        onClick={() => void installMod(installation)}
                        disabled={!desktop || !moddable || (installing !== null && installing !== installation.id)}
                        title={!moddable ? 'Install a mod loader for this version first' : undefined}
                      >
                        {installation.hasWorldLensMod ? 'Reinstall' : 'Install mod'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>

        <div className="grid" style={{ gap: 12 }}>
          <Panel title="Bridge">
            <div className="grid" style={{ gap: 0 }}>
              <KeyValue k="State" v={status.running ? 'listening' : 'stopped'} />
              <KeyValue k="Mod paired" v={status.paired ? 'yes' : 'no'} />
              <KeyValue k="Address" v={address} />
              <KeyValue k="Players" v={players.length} />
              <KeyValue k="Last update" v={status.lastUpdate ? new Date(status.lastUpdate).toLocaleTimeString() : 'never'} />
              <KeyValue k="Mod version" v={status.world?.modVersion ?? '—'} />
            </div>
            {status.running && (
              <div className="live-code" style={{ marginTop: 10 }}>
                <span>{address}</span>
                <div className="spacer" />
                <Button size="sm" variant="ghost" icon="copy" onClick={() => void copy(address)}>
                  Copy
                </Button>
              </div>
            )}
          </Panel>

          <Panel title="World reported by the mod">
            {status.world ? (
              <div className="grid" style={{ gap: 0 }}>
                <KeyValue k="Seed" v={status.world.seed ?? 'not exposed'} />
                <KeyValue k="Version" v={status.world.version ?? 'unknown'} />
                <KeyValue k="Dimension" v={DIM_LABEL[status.world.dimension]} />
                <KeyValue k="Multiplayer" v={status.world.multiplayer ? 'yes' : 'no'} />
                {status.world.serverAddress && <KeyValue k="Server" v={status.world.serverAddress} />}
              </div>
            ) : (
              <div className="hint">
                Waiting for the companion mod to report a loaded world. Multiplayer servers often hide the seed; the mod
                reports it only when the client knows it.
              </div>
            )}
          </Panel>

          <Panel title="Set up the companion mod">
            <ol className="live-steps">
              <li>Find your Minecraft installation above and press Install mod.</li>
              <li>Start Minecraft with that version (Fabric, Forge or NeoForge).</li>
              <li>Start the bridge here if it is stopped; the mod reconnects on its own.</li>
              <li>Load a singleplayer world or join a server. Positions update about once a second.</li>
            </ol>
            <div className="hint" style={{ marginTop: 8 }}>
              The mod runs on your client only. Server owners do not install anything, and WorldLens never contacts the
              server. Some servers restrict client mods; follow their rules.
            </div>
          </Panel>

          <Panel title="What live integration can and cannot see">
            <ul className="live-limit-list">
              <li>It only knows what your Minecraft client exposes: your position, dimension, rotation and health.</li>
              <li>Other players' positions appear only if your client already receives them; their inventories and stats are never available.</li>
              <li>Server-side data such as the full entity list, chest contents or a hidden seed is not accessible.</li>
              <li>Bedrock Edition has no live integration. The Java mod does not run there.</li>
              <li>The bridge binds to 127.0.0.1 and rejects connections that do not complete the WorldLens handshake.</li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
