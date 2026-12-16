import type {
  Dimension,
  HardwareProfile,
  ImportedChunkSummary,
  ImportedChunkVolume,
  LiveChunk,
  LiveStatus,
  MinecraftInstallation,
  ModInstallResult,
  UpdateStatus,
  Waypoint,
  WorldOpenResult,
  WorldRecord,
  XaeroImportResult,
} from './types';

export interface SaveFileOptions {
  title: string;
  defaultName: string;
  filters: { name: string; extensions: string[] }[];
}

export interface OpenFileOptions {
  title: string;
  filters: { name: string; extensions: string[] }[];
}

/** A vanilla block texture, base64 encoded so it can cross the IPC bridge. */
export interface BlockTexture {
  name: string;
  data: string;
  /** Raw `.png.mcmeta` text when the game files have it (animation frames and timing). */
  mcmeta?: string;
}

export interface BlockTexturePayload {
  /** Human readable source, or null when no Minecraft installation was found. */
  source: string | null;
  textures: BlockTexture[];
}

/**
 * The cheap part of the hardware profile. It needs only the CPU count and the
 * installed memory, not the GPU, so it is safe to ask for at startup. The GPU
 * query can freeze the GPU process on macOS.
 */
export interface SystemSpecs {
  cores: number;
  memoryGB: number;
  recommendedPreset: HardwareProfile['recommendedPreset'];
}

export interface WorldLensApi {
  version: string;
  platform: string;
  rendererReady(): void;
  hardware(): Promise<HardwareProfile>;
  systemSpecs(): Promise<SystemSpecs>;
  storeGet(key: string): Promise<unknown>;
  storeSet(key: string, value: unknown): Promise<void>;
  listWorlds(): Promise<WorldRecord[]>;
  saveWorld(record: WorldRecord): Promise<void>;
  removeWorld(id: string): Promise<void>;
  openWorldDialog(): Promise<WorldOpenResult | null>;
  openWorldPath(path: string): Promise<WorldOpenResult>;
  openArchiveDialog(): Promise<WorldOpenResult | null>;
  closeWorld(): Promise<void>;
  chunkSummary(cx: number, cz: number, dimension: Dimension): Promise<ImportedChunkSummary | null>;
  chunkVolume(cx: number, cz: number, dimension: Dimension): Promise<ImportedChunkVolume | null>;
  discoverMinecraft(): Promise<MinecraftInstallation[]>;
  installCompanionMod(id: string): Promise<ModInstallResult>;
  loadBlockTextures(version?: string): Promise<BlockTexturePayload>;
  chooseSaveFile(options: SaveFileOptions): Promise<string | null>;
  chooseOpenFile(options: OpenFileOptions): Promise<string | null>;
  readTextFile(path: string): Promise<string>;
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  importXaero(path?: string): Promise<XaeroImportResult | null>;
  exportXaero(waypoints: Waypoint[], path?: string): Promise<string | null>;
  checkForUpdates(): Promise<UpdateStatus>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  getUpdateStatus(): Promise<UpdateStatus>;
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
  startLive(): Promise<LiveStatus>;
  stopLive(): Promise<LiveStatus>;
  getLiveStatus(): Promise<LiveStatus>;
  onLiveState(callback: (status: LiveStatus) => void): () => void;
  pushLiveWaypoints(waypoints: Waypoint[]): Promise<void>;
  /** One verified chunk from the running game, or null when unavailable. */
  liveChunk(cx: number, cz: number, dimension: Dimension): Promise<LiveChunk | null>;
  /** Ask the companion mod for these chunks; the answer arrives as a live chunk. */
  requestLiveChunks(dimension: Dimension, chunks: { cx: number; cz: number }[]): Promise<void>;
  /** Read-only Xaero scan. Returns null when no waypoint folder is found. */
  xaeroSync(path?: string): Promise<{
    waypoints: Waypoint[];
    files: string[];
    scannedAt: number;
    skipped?: number;
  } | null>;
  onNavigate(callback: (route: string) => void): () => void;
}

declare global {
  interface Window {
    worldlens?: WorldLensApi;
  }
}
