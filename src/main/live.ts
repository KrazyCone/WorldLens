import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Dimension, LiveChunk, LivePlayer, LiveStatus, LiveWorldInfo, MinecraftInstallation, Waypoint } from '../shared/types';
import { WebSocketServer, type WebSocket } from 'ws';

interface IncomingChunk {
  dimension?: string;
  cx?: number;
  cz?: number;
  minY?: number;
  height?: number;
  palette?: string[];
  rle?: string;
  biomes?: string;
}

interface IncomingMessage {
  type?: string;
  modVersion?: string;
  mcVersion?: string;
  player?: Partial<LivePlayer> & { dimension?: string };
  world?: Partial<LiveWorldInfo> & { dimension?: string };
  waypoints?: Waypoint[];
  chunk?: IncomingChunk;
}

function normaliseDimension(value: string | undefined): Dimension {
  if (!value) return 'overworld';
  if (/nether/i.test(value)) return 'nether';
  if (/end/i.test(value)) return 'end';
  return 'overworld';
}

function clampNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export interface LiveConfig {
  onStatus: (status: LiveStatus) => void;
  installations: () => Promise<MinecraftInstallation[]>;
  dataDir: string;
}

/**
 * Local-only WebSocket bridge for the companion mod. The mod connects from
 * the same machine, authenticates with a per-session token written to a
 * pairing file, and pushes player/world state. Nothing is exposed to the LAN.
 */
export class LiveBridge {
  private server: WebSocketServer | null = null;
  private sockets = new Set<WebSocket>();
  private token = randomBytes(24).toString('hex');
  private port = 41739;
  private status: LiveStatus = { running: false, port: 41739, paired: false, players: [] };
  private world: LiveWorldInfo | undefined;
  private players = new Map<string, LivePlayer>();
  private lastEmit = 0;
  private waypoints: Waypoint[] = [];
  /** Verified chunks for the current world, keyed by dimension:cx,cz. */
  private chunks = new Map<string, LiveChunk>();
  private worldKey: string | null = null;
  private chunkEmitAt = 0;

  constructor(private config: LiveConfig) {}

  getStatus(): LiveStatus {
    return this.status;
  }

  async start(): Promise<LiveStatus> {
    if (this.server) return this.status;
    for (let attempt = 0; attempt < 12; attempt++) {
      const port = 41739 + attempt;
      // A verified chunk is a few hundred KB of run-length data, so the
      // payload cap must be well above the small state messages.
      const server = new WebSocketServer({ host: '127.0.0.1', port, maxPayload: 4 * 1024 * 1024, path: '/worldlens' });
      const started = await new Promise<boolean>((resolve) => {
        server.once('listening', () => resolve(true));
        server.once('error', () => resolve(false));
      });
      if (!started) {
        server.close();
        continue;
      }
      this.server = server;
      this.port = port;
      server.on('connection', (socket, request) => this.handleConnection(socket, request.url ?? ''));
      server.on('error', (error) => {
        this.status = { ...this.status, error: error.message };
        this.emit(true);
      });
      break;
    }
    if (!this.server) {
      this.status = { ...this.status, running: false, error: 'Could not open a local port for the companion mod.' };
      this.emit(true);
      return this.status;
    }
    await this.writePairingFile();
    this.status = { running: true, port: this.port, paired: false, players: [] };
    this.emit(true);
    return this.status;
  }

  async stop(): Promise<LiveStatus> {
    for (const socket of this.sockets) socket.close(1001, 'WorldLens stopped the bridge');
    this.sockets.clear();
    this.players.clear();
    this.world = undefined;
    if (this.server) {
      await new Promise<void>((resolve) => this.server?.close(() => resolve()));
      this.server = null;
    }
    this.status = { running: false, port: this.port, paired: false, players: [] };
    this.emit(true);
    return this.status;
  }

  async setWaypoints(waypoints: Waypoint[]) {
    this.waypoints = waypoints;
    this.broadcast({ type: 'waypoints', waypoints });
  }

  /** Ask the mod for these chunks. It answers with verified block data. */
  requestChunks(dimension: Dimension, chunks: { cx: number; cz: number }[]) {
    if (!chunks.length) return;
    this.broadcast({
      type: 'chunk_request',
      dimension: `minecraft:${dimension}`,
      chunks: chunks.slice(0, 64).map((chunk) => ({ cx: Math.floor(chunk.cx), cz: Math.floor(chunk.cz) })),
    });
  }

  /** Reading a verified chunk never blocks the interface on the network. */
  async getChunk(cx: number, cz: number, dimension: Dimension): Promise<LiveChunk | null> {
    const key = this.chunkKey(dimension, cx, cz);
    const cached = this.chunks.get(key);
    if (cached) return cached;
    const file = this.chunkFile(dimension, cx, cz);
    if (!file) return null;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as LiveChunk;
      if (!parsed?.palette?.length || !parsed.rle) return null;
      const chunk: LiveChunk = { ...parsed, dimension, cx, cz };
      this.chunks.set(key, chunk);
      this.status = { ...this.status, verifiedChunks: this.chunks.size };
      return chunk;
    } catch {
      return null;
    }
  }

  private chunkKey(dimension: Dimension, cx: number, cz: number) {
    return `${dimension}:${cx},${cz}`;
  }

  private worldDir(): string | null {
    if (!this.worldKey) return null;
    const safe = createHash('sha1').update(this.worldKey).digest('hex').slice(0, 16);
    return path.join(this.config.dataDir, 'verified', safe);
  }

  private chunkFile(dimension: Dimension, cx: number, cz: number): string | null {
    const dir = this.worldDir();
    if (!dir) return null;
    return path.join(dir, dimension, `${cx}_${cz}.json`);
  }

  private async saveChunk(chunk: LiveChunk) {
    const file = this.chunkFile(chunk.dimension, chunk.cx, chunk.cz);
    if (!file) return;
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(chunk), 'utf8');
    } catch {
      /* a read-only data folder must not break the live view */
    }
  }

  private async countSavedChunks(): Promise<number> {
    const dir = this.worldDir();
    if (!dir) return 0;
    let total = 0;
    for (const dimension of ['overworld', 'nether', 'end'] as Dimension[]) {
      try {
        const names = await readdir(path.join(dir, dimension));
        total += names.filter((name) => name.endsWith('.json')).length;
      } catch {
        /* no chunks saved for this dimension */
      }
    }
    return total;
  }

  private acceptChunk(raw: IncomingChunk) {
    const cx = Number(raw.cx);
    const cz = Number(raw.cz);
    const minY = Number(raw.minY);
    const height = Number(raw.height);
    if (!Number.isInteger(cx) || !Number.isInteger(cz)) return;
    if (!Number.isFinite(minY) || minY < -2048 || minY > 2048) return;
    if (!Number.isFinite(height) || height < 1 || height > 1024) return;
    if (!Array.isArray(raw.palette) || !raw.palette.length || raw.palette.length > 512) return;
    if (typeof raw.rle !== 'string' || !raw.rle || raw.rle.length > 1_600_000) return;
    // Reject a truncated run-length payload before it reaches the disk cache.
    // Each pair is (palette index, run length); the runs must cover every
    // block of all 256 columns.
    let blocks = 0;
    try {
      const bytes = Buffer.from(raw.rle, 'base64');
      for (let i = 0; i + 1 < bytes.length; i += 2) blocks += bytes[i + 1] || 1;
    } catch {
      return;
    }
    if (blocks < 256 * Math.floor(height)) return;
    const dimension = this.world?.dimension ?? 'overworld';
    const chunk: LiveChunk = {
      dimension,
      cx,
      cz,
      minY: Math.floor(minY),
      height: Math.floor(height),
      palette: raw.palette.slice(0, 512).map((name) => String(name).slice(0, 128)),
      rle: raw.rle,
      biomes: typeof raw.biomes === 'string' ? raw.biomes : undefined,
      receivedAt: Date.now(),
    };
    // Verified data always wins over anything already stored for that chunk.
    this.chunks.set(this.chunkKey(dimension, cx, cz), chunk);
    void this.saveChunk(chunk);
    this.status = { ...this.status, verifiedChunks: this.chunks.size };
    const now = Date.now();
    if (now - this.chunkEmitAt > 400) {
      this.chunkEmitAt = now;
      this.emit(false);
    }
  }

  private async writePairingFile() {
    const payload = JSON.stringify({ host: '127.0.0.1', port: this.port, token: this.token, version: 1 }, null, 2);
    const targets = [path.join(this.config.dataDir, 'pairing.json')];
    try {
      const installs = await this.config.installations();
      for (const install of installs.slice(0, 30)) {
        targets.push(path.join(install.gameDir, 'config', 'worldlens-bridge.json'));
      }
    } catch {
      /* discovery is optional */
    }
    for (const target of targets) {
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, payload, 'utf8');
      } catch {
        /* a read-only install should not stop pairing with the others */
      }
    }
  }

  private handleConnection(socket: WebSocket, url: string) {
    const remote = (socket as unknown as { _socket?: { remoteAddress?: string } })._socket?.remoteAddress ?? '';
    if (remote && !/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(remote)) {
      socket.close(1008, 'Local connections only');
      return;
    }
    const parsed = new URL(url, `ws://127.0.0.1:${this.port}`);
    const token = parsed.searchParams.get('token');
    if (token !== this.token) {
      socket.close(1008, 'Invalid pairing token');
      return;
    }
    this.sockets.add(socket);
    this.status = { ...this.status, paired: true };
    this.emit(true);
    this.send(socket, { type: 'hello', version: 1, waypoints: this.waypoints });

    socket.on('message', (raw) => {
      const data = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw as ArrayBuffer);
      // Chunk payloads are much larger than state messages; the socket
      // already caps a message at 4 MB, so use the same limit here.
      if (data.length > 4 * 1024 * 1024) return;
      let message: IncomingMessage;
      try {
        message = JSON.parse(data.toString('utf8')) as IncomingMessage;
      } catch {
        return;
      }
      this.consume(message);
    });
    socket.on('close', () => {
      this.sockets.delete(socket);
      if (!this.sockets.size) {
        this.players.clear();
        this.world = undefined;
        this.status = { ...this.status, paired: false, players: [], world: undefined };
        this.emit(true);
      }
    });
    socket.on('error', () => {});
  }

  private consume(message: IncomingMessage) {
    if (message.type === 'hello') {
      this.status = { ...this.status, modVersion: message.modVersion ?? this.status.modVersion };
    }
    if (message.type === 'bye') {
      this.players.clear();
      this.status = { ...this.status, paired: false, players: [] };
      this.emit(true);
      return;
    }
    if (message.world) {
      const nextWorld: LiveWorldInfo = {
        seed: message.world.seed != null ? String(message.world.seed) : undefined,
        dimension: normaliseDimension(message.world.dimension),
        version: message.world.version ?? message.mcVersion,
        serverAddress: message.world.serverAddress,
        multiplayer: Boolean(message.world.multiplayer),
      };
      const identity = nextWorld.seed
        ? `seed:${nextWorld.seed}:${nextWorld.version ?? ''}`
        : nextWorld.serverAddress
          ? `server:${nextWorld.serverAddress}:${nextWorld.version ?? ''}`
          : null;
      nextWorld.worldKey = identity ?? undefined;
      if (identity !== this.worldKey) {
        // A different world: keep the disk cache, but show only the verified
        // chunks that belong to the new world.
        this.worldKey = identity;
        this.chunks.clear();
        this.status = { ...this.status, verifiedChunks: 0 };
        if (identity) {
          void this.countSavedChunks().then((count) => {
            if (this.worldKey === identity) {
              this.status = { ...this.status, verifiedChunks: Math.max(this.status.verifiedChunks ?? 0, count) };
              this.emit(false);
            }
          });
        }
      }
      this.world = nextWorld;
    }
    if (message.chunk) {
      this.acceptChunk(message.chunk);
      return;
    }
    if (message.player) {
      const player = message.player;
      const name = typeof player.name === 'string' && player.name ? player.name : 'Player';
      const entry: LivePlayer = {
        name,
        uuid: typeof player.uuid === 'string' ? player.uuid : undefined,
        x: clampNumber(player.x),
        y: clampNumber(player.y),
        z: clampNumber(player.z),
        yaw: clampNumber(player.yaw),
        pitch: clampNumber(player.pitch),
        dimension: normaliseDimension(player.dimension ?? this.world?.dimension),
        health: typeof player.health === 'number' ? player.health : undefined,
        host: true,
      };
      this.players.set(name, entry);
    }
    this.status = {
      ...this.status,
      paired: true,
      players: [...this.players.values()],
      world: this.world,
      lastUpdate: Date.now(),
    };
    this.emit(false);
  }

  private send(socket: WebSocket, message: unknown) {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  }

  private broadcast(message: unknown) {
    for (const socket of this.sockets) this.send(socket, message);
  }

  private emit(force: boolean) {
    const now = Date.now();
    if (!force && now - this.lastEmit < 200) return;
    this.lastEmit = now;
    this.config.onStatus(this.status);
  }
}
