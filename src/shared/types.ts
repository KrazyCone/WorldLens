export type Edition = 'java' | 'bedrock';
export type Dimension = 'overworld' | 'nether' | 'end';
export type ThemeMode = 'dark' | 'light' | 'system';
export type PerformancePreset = 'low' | 'medium' | 'high' | 'ultra';
/** `minecraft` follows the game's own block textures and colours; `worldlens` is the original flat fallback art. */
export type TextureStyle = 'minecraft' | 'worldlens';

export const DIMENSIONS: Dimension[] = ['overworld', 'nether', 'end'];

export interface VersionOption {
  name: string;
  id: number;
}

export interface HardwareProfile {
  platform: string;
  arch: string;
  cpu: string;
  cores: number;
  memoryGB: number;
  gpu: string;
  recommendedPreset: PerformancePreset;
}

export interface WorldRecord {
  id: string;
  name: string;
  edition: Edition;
  version: string;
  seed: string;
  source: 'seed' | 'import' | 'live';
  path?: string;
  dimension: Dimension;
  createdAt: number;
  lastOpenedAt: number;
  sizeBytes?: number;
  notes?: string;
}

export interface WorldOpenResult {
  record: WorldRecord;
  dimensions: Dimension[];
  spawn?: { x: number; z: number };
  chunkCount: number;
  regions: RegionSummary[];
  warnings: string[];
  mods: string[];
  structures?: { key: string; x: number; z: number; dimension: Dimension }[];
}

export interface RegionSummary {
  rx: number;
  rz: number;
  chunkCount: number;
  dimensions: Dimension;
}

export interface ImportedChunkSummary {
  cx: number;
  cz: number;
  dimension: Dimension;
  minY: number;
  height: number;
  surface: Int32Array;
  surfaceBlock: Uint16Array;
  biomes: Uint8Array;
  palette: string[];
}

export interface ImportedChunkVolume {
  cx: number;
  cz: number;
  dimension: Dimension;
  minY: number;
  height: number;
  palette: string[];
  indices: Uint16Array;
}

export interface Waypoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  dimension: Dimension;
  color: string;
  icon: string;
  description: string;
  visible: boolean;
  createdAt: number;
  source: 'worldlens' | 'xaero' | 'structure';
}

export type StructureSource = 'generated' | 'world' | 'manual';

export interface StructureMarker {
  id: string;
  type: number;
  key: string;
  label: string;
  x: number;
  z: number;
  y?: number;
  dimension: Dimension;
  biome?: string;
  biomeId?: number;
  source: StructureSource;
  detail?: string;
}

export interface StructureFilter {
  types: string[];
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  radiusBlocks: number;
  minDistance: number;
  maxDistance: number;
  biome: string;
  query: string;
}

export interface OreHit {
  ore: string;
  label: string;
  x: number;
  y: number;
  z: number;
  verified: boolean;
  distance: number;
}

export interface OreQuery {
  ores: string[];
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  radiusChunks: number;
  minY: number;
  maxY: number;
  minDistance: number;
  maxDistance: number;
}

export interface ChunkTerrain {
  cx: number;
  cz: number;
  dimension: Dimension;
  minY: number;
  height: number;
  solid: Uint8Array;
  surface: Int32Array;
  biomes: Int32Array;
}

export interface CameraPreset {
  movementSpeed: number;
  fov: number;
  near: number;
  far: number;
}

export interface PerformanceSettings {
  preset: PerformancePreset;
  renderDistance: number;
  chunkBudgetPerFrame: number;
  maxPixelRatio: number;
  shadows: boolean;
  fog: boolean;
  smoothLighting: boolean;
  animateWater: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  accent: string;
  performance: PerformanceSettings;
  reduceMotion: boolean;
  mapTileSize: number;
  mapStyle: 'minecraft' | 'terrain';
  /** Open the 3D viewer when the map is zoomed in far enough. */
  autoSwitchTo3D: boolean;
  textureStyle: TextureStyle;
  showChunkGrid: boolean;
  showCoordinates: boolean;
  cameraSpeed: number;
  invertY: boolean;
  printer: PrinterProfile;
  shortcuts: Record<string, string>;
  betaUpdates: boolean;
}

export interface PrinterProfile {
  name: string;
  bedX: number;
  bedY: number;
  bedZ: number;
  nozzle: number;
  scaleToFit: boolean;
  baseThickness: number;
}

export interface LayoutState {
  sidebarCollapsed: boolean;
  rightPanelWidth: number;
  mapLayers: Record<string, boolean>;
  toolbar: string[];
}

export interface XaeroImportResult {
  waypoints: Waypoint[];
  skipped: number;
  format: string;
  file: string;
}

export type UpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error' | 'none';

export interface UpdateStatus {
  state: UpdateState;
  version?: string;
  percent?: number;
  message?: string;
  releaseNotes?: string;
}

export interface MinecraftInstallation {
  id: string;
  launcher: string;
  root: string;
  version: string;
  loader: 'vanilla' | 'fabric' | 'forge' | 'neoforge';
  loaderVersion?: string;
  modsDir: string;
  gameDir: string;
  hasWorldLensMod: boolean;
}

export interface LivePlayer {
  name: string;
  uuid?: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  dimension: Dimension;
  health?: number;
  host?: boolean;
}

export interface LiveWorldInfo {
  seed?: string;
  dimension: Dimension;
  version?: string;
  serverAddress?: string;
  multiplayer: boolean;
  modVersion?: string;
}

export interface LiveStatus {
  running: boolean;
  port: number;
  paired: boolean;
  players: LivePlayer[];
  world?: LiveWorldInfo;
  lastUpdate?: number;
  error?: string;
  modVersion?: string;
}

export interface ModInstallResult {
  ok: boolean;
  path?: string;
  message: string;
}

export interface ExportFormatInfo {
  id: 'stl' | 'stl-ascii' | '3mf' | 'obj' | 'glb';
  label: string;
  extension: string;
  description: string;
  supportsColor: boolean;
}

export interface PrintModelOptions {
  scale: number;
  baseThickness: number;
  hollow: boolean;
  wallThickness: number;
  mergeTerrain: boolean;
  colorMode: 'palette' | 'single' | 'material';
  singleColor: string;
  bedX: number;
  bedY: number;
  bedZ: number;
  scaleToFit: boolean;
}

export interface PrintSelection {
  dimension: Dimension;
  chunks: { cx: number; cz: number }[];
  minY: number;
  maxY: number;
}

export interface PrintStats {
  triangles: number;
  vertices: number;
  blocks: number;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  watertight: boolean;
  shells: number;
  nonManifoldEdges: number;
}

export type IpcUnsubscribe = () => void;
