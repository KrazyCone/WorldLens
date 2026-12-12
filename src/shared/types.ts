export type Edition = 'java' | 'bedrock';
export type Dimension = 'overworld' | 'nether' | 'end';
export type ThemeMode = 'dark' | 'light' | 'system';
export type PerformancePreset = 'low' | 'medium' | 'high' | 'ultra';
/** `minecraft` uses the texture pack built into the app; `worldlens` is the original flat fallback art. */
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
  /** Draw simplified terrain past the full-detail chunks. */
  distantTerrain: boolean;
  /** How far the simplified terrain reaches, in blocks. */
  farDistance: number;
  /** Number of LOD steps between full detail and the far edge. */
  lodLevels: number;
}

/**
 * Independent switches for the labels drawn in the 3D view. Each one only
 * affects its own category; markers and terrain stay visible either way.
 */
export interface LabelSettings {
  /** Depth stakes and feature markers drawn on the terrain. */
  terrain: boolean;
  /** The block name and coordinates card under the pointer. */
  blocks: boolean;
  /** Structure name plates above villages, strongholds and other features. */
  structures: boolean;
  /** Biome name shown in the view. */
  biomes: boolean;
  /** Waypoint name plates. */
  waypoints: boolean;
  /** Player name plates from the companion mod. */
  players: boolean;
}

/** Structure types shown per view, keyed by structure key. Missing keys default to shown. */
export interface StructureVisibility {
  map: Record<string, boolean>;
  viewer: Record<string, boolean>;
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
  labels: LabelSettings;
  structureVisibility: StructureVisibility;
  printer: PrinterProfile;
  shortcuts: Record<string, string>;
  betaUpdates: boolean;
}

/**
 * One chunk of verified Minecraft blocks sent by the companion mod. `rle` is
 * base64 of byte pairs (palette index, run length), column by column from the
 * most negative Y upward. `biomes` is base64 of one biome id per column.
 */
export interface LiveChunk {
  dimension: Dimension;
  cx: number;
  cz: number;
  minY: number;
  height: number;
  palette: string[];
  rle: string;
  biomes?: string;
  receivedAt: number;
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
  /** macOS updates open a disk image instead of installing silently. */
  manual?: boolean;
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
  /** Stable key for the world, used to file verified chunks on disk. */
  worldKey?: string;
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
  /** Number of chunks with verified blocks for the open world. */
  verifiedChunks?: number;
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
