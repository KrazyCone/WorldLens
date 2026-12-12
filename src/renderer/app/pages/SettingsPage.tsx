import { useEffect, useState } from 'react';
import type { HardwareProfile, UpdateStatus } from '../../../shared/types';
import { Icon } from '../../components/Icon';
import { Badge, Button, ColorPicker, Field, KeyValue, NumberInput, Panel, Segmented, Select, Slider, Toggle } from '../../components/ui';
import { api, desktop } from '../../platform';
import { DEFAULT_SETTINGS, useApp } from '../../state/store';
import type { PageProps } from './types';

const ACCENTS = ['#3fbf8f', '#58a6ff', '#b98cf0', '#e3a64f', '#e05f6b', '#7ad4d8'];

export function SettingsPage(_props: PageProps) {
  const settings = useApp((state) => state.settings);
  const patch = useApp((state) => state.patchSettings);
  const setPreset = useApp((state) => state.setPreset);
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' });
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    void api.hardware().then(setHardware);
    void api.getUpdateStatus().then(setUpdate);
    return api.onUpdateStatus(setUpdate);
  }, []);

  const checkUpdates = async () => {
    if (!desktop) {
      setUpdate({ state: 'none', message: 'Update checks are available in the desktop app.' });
      return;
    }
    setChecking(true);
    try {
      setUpdate(await api.checkForUpdates());
    } catch (error) {
      setUpdate({ state: 'error', message: error instanceof Error ? error.message : 'Update check failed.' });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-desc">Appearance, rendering budget, map defaults and printer profile. Changes apply immediately and are stored locally.</p>
        </div>
        <div className="spacer" />
        <Button icon="refresh" onClick={() => patch(DEFAULT_SETTINGS)}>Reset to defaults</Button>
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="grid" style={{ gap: 12 }}>
          <Panel title="Appearance">
            <div className="grid" style={{ gap: 12 }}>
              <Field label="Theme">
                <Segmented
                  value={settings.theme}
                  onChange={(theme) => patch({ theme })}
                  options={[
                    { value: 'dark', label: 'Dark' },
                    { value: 'light', label: 'Light' },
                    { value: 'system', label: 'System' },
                  ]}
                />
              </Field>
              <Field label="Accent colour">
                <ColorPicker colors={ACCENTS} value={settings.accent} onChange={(accent) => patch({ accent })} />
              </Field>
              <Toggle checked={settings.reduceMotion} onChange={(reduceMotion) => patch({ reduceMotion })} label="Reduce motion" />
            </div>
          </Panel>

          <Panel
            title="Performance"
            actions={<Badge tone="accent">{settings.performance.preset}</Badge>}
          >
            <div className="grid" style={{ gap: 12 }}>
              <Field
                label="Preset"
                hint={hardware ? `Detected: ${hardware.cores} cores · ${hardware.memoryGB} GB RAM · ${hardware.gpu}` : undefined}
              >
                <Select
                  value={settings.performance.preset}
                  onChange={(preset) => setPreset(preset)}
                  options={[
                    { value: 'low', label: 'Low — integrated graphics' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                    { value: 'ultra', label: 'Ultra' },
                  ]}
                />
              </Field>
              <Slider
                label="3D render distance"
                value={settings.performance.renderDistance}
                min={2}
                max={16}
                onChange={(renderDistance) => patch({ performance: { ...settings.performance, renderDistance } })}
                format={(value) => `${value} chunks`}
              />
              <Slider
                label="Chunks built per frame"
                value={settings.performance.chunkBudgetPerFrame}
                min={1}
                max={8}
                onChange={(chunkBudgetPerFrame) => patch({ performance: { ...settings.performance, chunkBudgetPerFrame } })}
              />
              <Slider
                label="Max pixel ratio"
                value={settings.performance.maxPixelRatio}
                min={0.5}
                max={2}
                step={0.25}
                onChange={(maxPixelRatio) => patch({ performance: { ...settings.performance, maxPixelRatio } })}
                format={(value) => `${value.toFixed(2)}x`}
              />
              <div className="grid" style={{ gap: 6 }}>
                <Toggle
                  checked={settings.performance.distantTerrain}
                  onChange={(distantTerrain) => patch({ performance: { ...settings.performance, distantTerrain } })}
                  label="Distant terrain (LOD)"
                />
                <div className="hint">
                  Simplified terrain continues past the full-detail chunks, out to the distance below. Caves exist only
                  near the camera. Seed worlds only; imported saves stop at the explored chunks.
                </div>
              </div>
              {settings.performance.distantTerrain && (
                <>
                  <Slider
                    label="Distant terrain reach"
                    value={settings.performance.farDistance}
                    min={512}
                    max={2048}
                    step={256}
                    onChange={(farDistance) => patch({ performance: { ...settings.performance, farDistance } })}
                    format={(value) => `${value} blocks`}
                  />
                  <Field label="LOD steps">
                    <Segmented
                      value={String(settings.performance.lodLevels)}
                      onChange={(value) => patch({ performance: { ...settings.performance, lodLevels: Number(value) } })}
                      options={[
                        { value: '1', label: 'One step' },
                        { value: '2', label: 'Two steps' },
                      ]}
                    />
                  </Field>
                </>
              )}
              <div className="row wrap" style={{ gap: 16 }}>
                <Toggle checked={settings.performance.shadows} onChange={(shadows) => patch({ performance: { ...settings.performance, shadows } })} label="Shadows" />
                <Toggle checked={settings.performance.fog} onChange={(fog) => patch({ performance: { ...settings.performance, fog } })} label="Distance fog" />
                <Toggle checked={settings.performance.smoothLighting} onChange={(smoothLighting) => patch({ performance: { ...settings.performance, smoothLighting } })} label="Smooth height shading" />
              </div>
            </div>
          </Panel>

          <Panel title="Map">
            <div className="grid" style={{ gap: 12 }}>
              <Field label="Map style">
                <Segmented
                  value={settings.mapStyle}
                  onChange={(mapStyle) => patch({ mapStyle })}
                  options={[
                    { value: 'minecraft', label: 'Minecraft' },
                    { value: 'terrain', label: 'Shaded terrain' },
                  ]}
                />
              </Field>
              <Slider
                label="Tile size"
                value={settings.mapTileSize}
                min={256}
                max={1024}
                step={128}
                onChange={(mapTileSize) => patch({ mapTileSize })}
                format={(value) => `${value} blocks`}
              />
              <div className="row wrap" style={{ gap: 16 }}>
                <Toggle checked={settings.showChunkGrid} onChange={(showChunkGrid) => patch({ showChunkGrid })} label="Show chunk grid by default" />
                <Toggle checked={settings.showCoordinates} onChange={(showCoordinates) => patch({ showCoordinates })} label="Show coordinate readout" />
              </div>
              <div className="grid" style={{ gap: 6 }}>
                <Toggle
                  checked={settings.autoSwitchTo3D}
                  onChange={(autoSwitchTo3D) => patch({ autoSwitchTo3D })}
                  label="Zoom into the 3D view"
                />
                <div className="hint">
                  When you zoom the world map in to block detail, WorldLens opens the 3D viewer at the same spot, like
                  walking into the world. Turn this off to stay on the 2D map at every zoom level.
                </div>
              </div>
            </div>
          </Panel>

          <Panel title="Block textures" actions={<Badge tone="accent">{settings.textureStyle === 'minecraft' ? 'Minecraft-like' : 'WorldLens'}</Badge>}>
            <div className="grid" style={{ gap: 10 }}>
              <Segmented
                value={settings.textureStyle}
                onChange={(textureStyle) => patch({ textureStyle })}
                options={[
                  { value: 'minecraft', label: 'Minecraft-like' },
                  { value: 'worldlens', label: 'WorldLens original' },
                ]}
              />
              <div className="hint">
                Minecraft-like uses a pixel-art texture pack that ships inside WorldLens, so it works without a
                Minecraft installation. It is Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by
                XSSheep (CC BY 4.0). WorldLens original is the first flat texture set.
              </div>
            </div>
          </Panel>
        </div>

        <div className="grid" style={{ gap: 12 }}>
          <Panel
            title="3D labels"
            actions={<Badge tone="accent">independent</Badge>}
          >
            <div className="grid" style={{ gap: 8 }}>
              <div className="hint">
                Each switch controls only its own label. Markers and terrain stay visible when a label is off.
              </div>
              <Toggle
                checked={settings.labels.structures}
                onChange={(structures) => patch({ labels: { ...settings.labels, structures } })}
                label="Structure labels"
              />
              <Toggle
                checked={settings.labels.waypoints}
                onChange={(waypoints) => patch({ labels: { ...settings.labels, waypoints } })}
                label="Waypoint labels"
              />
              <Toggle
                checked={settings.labels.players}
                onChange={(players) => patch({ labels: { ...settings.labels, players } })}
                label="Player labels"
              />
              <Toggle
                checked={settings.labels.biomes}
                onChange={(biomes) => patch({ labels: { ...settings.labels, biomes } })}
                label="Biome label"
              />
              <Toggle
                checked={settings.labels.blocks}
                onChange={(blocks) => patch({ labels: { ...settings.labels, blocks } })}
                label="Block labels"
              />
              <Toggle
                checked={settings.labels.terrain}
                onChange={(terrain) => patch({ labels: { ...settings.labels, terrain } })}
                label="Terrain labels"
              />
            </div>
          </Panel>

          <Panel title="3D camera">
            <div className="grid" style={{ gap: 12 }}>
              <Slider
                label="Movement speed"
                value={settings.cameraSpeed}
                min={0.25}
                max={4}
                step={0.25}
                onChange={(cameraSpeed) => patch({ cameraSpeed })}
                format={(value) => `${value.toFixed(2)}x`}
              />
              <Toggle checked={settings.invertY} onChange={(invertY) => patch({ invertY })} label="Invert mouse Y" />
              <div className="hint">
                WASD to move, right mouse to look, middle mouse to pan, wheel to change speed. Space rises, Left Control
                descends.
              </div>
            </div>
          </Panel>

          <Panel title="Printer profile">
            <div className="grid" style={{ gap: 12 }}>
              <Field label="Profile name">
                <input
                  className="input"
                  value={settings.printer.name}
                  onChange={(event) => patch({ printer: { ...settings.printer, name: event.target.value } })}
                />
              </Field>
              <div className="grid cols-3">
                <Field label="Bed X (mm)">
                  <NumberInput value={settings.printer.bedX} min={40} max={1000} onChange={(bedX) => patch({ printer: { ...settings.printer, bedX } })} />
                </Field>
                <Field label="Bed Y (mm)">
                  <NumberInput value={settings.printer.bedY} min={40} max={1000} onChange={(bedY) => patch({ printer: { ...settings.printer, bedY } })} />
                </Field>
                <Field label="Bed Z (mm)">
                  <NumberInput value={settings.printer.bedZ} min={40} max={1000} onChange={(bedZ) => patch({ printer: { ...settings.printer, bedZ } })} />
                </Field>
              </div>
              <Field label="Nozzle diameter (mm)">
                <NumberInput value={settings.printer.nozzle} min={0.2} max={1} step={0.05} onChange={(nozzle) => patch({ printer: { ...settings.printer, nozzle } })} />
              </Field>
              <Slider
                label="Default base thickness"
                value={settings.printer.baseThickness}
                min={0}
                max={12}
                step={0.5}
                onChange={(baseThickness) => patch({ printer: { ...settings.printer, baseThickness } })}
                format={(value) => `${value} mm`}
              />
              <Toggle checked={settings.printer.scaleToFit} onChange={(scaleToFit) => patch({ printer: { ...settings.printer, scaleToFit } })} label="Scale models to fit the bed" />
            </div>
          </Panel>

          <Panel
            title="Updates"
            actions={<Badge tone={update.state === 'error' ? 'danger' : update.state === 'ready' ? 'accent' : undefined}>{update.state}</Badge>}
          >
            <div className="grid" style={{ gap: 10 }}>
              <div className="hint">{update.message ?? 'WorldLens builds are published on GitHub Releases. The app checks once at launch.'}</div>
              {update.state === 'available' && (
                <Button variant="primary" icon="download" onClick={() => void api.downloadUpdate()}>Download {update.version}</Button>
              )}
              {update.state === 'downloading' && <div className="progress"><div style={{ width: `${(update.percent ?? 0) * 100}%` }} /></div>}
              {update.state === 'ready' && <Button variant="primary" icon="check" onClick={() => void api.installUpdate()}>{update.manual ? 'Open installer' : 'Restart and install'}</Button>}
              <Button icon="refresh" onClick={() => void checkUpdates()} loading={checking}>Check for updates</Button>
            </div>
          </Panel>

          <Panel title="About WorldLens">
            <div className="grid" style={{ gap: 0 }}>
              <KeyValue k="Version" v={api.version} />
              <KeyValue k="Platform" v={`${api.platform}${hardware ? ` · ${hardware.arch}` : ''}`} />
              <KeyValue k="3D backend" v="three.js / WebGL2" />
              <KeyValue k="Generator" v="cubiomes (MIT)" />
              <KeyValue k="Licence" v="MIT" />
            </div>
            <div className="hint" style={{ marginTop: 10 }}>
              Worlds, waypoints and settings stay on this computer. WorldLens only uses the network for update checks,
              the optional live connection to the companion mod on localhost, and links you open yourself.
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <Icon name="info" size={14} />
              <span className="tiny faint">Bedrock world generation is not implemented. Bedrock saves are detected and reported at import.</span>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
