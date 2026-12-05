import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import type { Waypoint, WorldRecord } from '../shared/types';

interface StoreShape {
  settings?: unknown;
  layout?: unknown;
  waypoints?: Waypoint[];
  worlds?: WorldRecord[];
  [key: string]: unknown;
}

/**
 * Small local document store. Writes go to a temporary file and are renamed
 * into place, so a crash or a full disk cannot leave a half-written database.
 */
export class LocalStore {
  private data: StoreShape = {};
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private dir: string) {}

  private get file() {
    return path.join(this.dir, 'worldlens.json');
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    await mkdir(this.dir, { recursive: true });
    if (!existsSync(this.file)) return;
    try {
      const raw = await readFile(this.file, 'utf8');
      this.data = JSON.parse(raw) as StoreShape;
    } catch {
      const backup = `${this.file}.corrupt-${Date.now()}`;
      await rename(this.file, backup).catch(() => {});
      this.data = {};
      await this.persist();
    }
  }

  get<T>(key: string): T | undefined {
    return this.data[key] as T | undefined;
  }

  async set(key: string, value: unknown) {
    this.data[key] = value;
    this.writeQueue = this.writeQueue.then(() => this.persist());
    await this.writeQueue;
  }

  private async persist() {
    await mkdir(this.dir, { recursive: true });
    const temp = `${this.file}.tmp`;
    await writeFile(temp, JSON.stringify(this.data, null, 2), 'utf8');
    await rename(temp, this.file);
  }

  async listWorlds(): Promise<WorldRecord[]> {
    const worlds = this.get<WorldRecord[]>('worlds') ?? [];
    return worlds.slice().sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  }

  async saveWorld(record: WorldRecord) {
    const worlds = this.get<WorldRecord[]>('worlds') ?? [];
    const next = [record, ...worlds.filter((entry) => entry.id !== record.id)].slice(0, 40);
    await this.set('worlds', next);
  }

  async removeWorld(id: string) {
    const worlds = this.get<WorldRecord[]>('worlds') ?? [];
    await this.set(
      'worlds',
      worlds.filter((entry) => entry.id !== id),
    );
  }

  async waypoints(): Promise<Waypoint[]> {
    return this.get<Waypoint[]>('waypoints') ?? [];
  }

  async backup() {
    if (!existsSync(this.file)) return null;
    const target = path.join(this.dir, `worldlens-${new Date().toISOString().slice(0, 10)}.json`);
    await copyFile(this.file, target);
    return target;
  }
}
