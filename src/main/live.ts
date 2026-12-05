import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Dimension, LivePlayer, LiveStatus, LiveWorldInfo, MinecraftInstallation, Waypoint } from '../shared/types';
import { WebSocketServer, type WebSocket } from 'ws';

interface IncomingMessage {
  type?: string;
  modVersion?: string;
  mcVersion?: string;
  player?: Partial<LivePlayer> & { dimension?: string };
  world?: Partial<LiveWorldInfo> & { dimension?: string };
  waypoints?: Waypoint[];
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

  constructor(private config: LiveConfig) {}

  getStatus(): LiveStatus {
    return this.status;
  }

  async start(): Promise<LiveStatus> {
    if (this.server) return this.status;
    for (let attempt = 0; attempt < 12; attempt++) {
      const port = 41739 + attempt;
      const server = new WebSocketServer({ host: '127.0.0.1', port, maxPayload: 128 * 1024, path: '/worldlens' });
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
      if (data.length > 128 * 1024) return;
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
      this.status = { ...this.status, modVersion: message.modVersion };
    }
    if (message.type === 'bye') {
      this.players.clear();
      this.status = { ...this.status, paired: false, players: [] };
      this.emit(true);
      return;
    }
    if (message.world) {
      this.world = {
        seed: message.world.seed != null ? String(message.world.seed) : undefined,
        dimension: normaliseDimension(message.world.dimension),
        version: message.world.version ?? message.mcVersion,
        serverAddress: message.world.serverAddress,
        multiplayer: Boolean(message.world.multiplayer),
      };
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
