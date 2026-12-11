import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Dimension, Waypoint, XaeroImportResult } from '../shared/types';
import { discoverMinecraft } from './minecraft';

const DIMENSION_FOLDERS: Record<Dimension, string> = {
  overworld: 'dim%0',
  nether: 'dim%-1',
  end: 'dim%1',
};

const COLORS = [
  '#000000',
  '#0000aa',
  '#00aa00',
  '#00aaaa',
  '#aa0000',
  '#aa00aa',
  '#ffaa00',
  '#aaaaaa',
  '#555555',
  '#5555ff',
  '#55ff55',
  '#55ffff',
  '#ff5555',
  '#ff55ff',
  '#ffff55',
  '#ffffff',
];

function dimensionFromFolder(folder: string): Dimension | null {
  if (folder === 'dim%0') return 'overworld';
  if (folder === 'dim%-1') return 'nether';
  if (folder === 'dim%1') return 'end';
  return null;
}

/** The dimension is stored in the folder name, not in the file. */
function dimensionFromPath(file: string): Dimension | null {
  let current = path.dirname(file);
  for (let depth = 0; depth < 8; depth++) {
    const fromFolder = dimensionFromFolder(path.basename(current));
    if (fromFolder) return fromFolder;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dimensionFromFolder(path.basename(file).replace(/\.(txt|json)$/i, ''));
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'wp';
}

/** Small deterministic hash for an ID suffix, so repeat syncs keep the same ID. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36).padStart(5, '0').slice(0, 6);
}

/**
 * Stable ID for a Xaero waypoint: the same file entry always produces the
 * same ID, so a sync updates it instead of adding a duplicate. If two
 * different waypoints share a slug and coordinates (for example the same name
 * in two sets), a short hash of the full name keeps them apart.
 */
function stableXaeroId(
  dimension: Dimension,
  x: number,
  y: number,
  z: number,
  name: string,
  fullName: string,
  used: Set<string>,
): string {
  const base = `xaero:${dimension}:${Math.round(x)}:${Math.round(y)}:${Math.round(z)}:${slugify(name)}`;
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  const hashed = `${base}-${shortHash(`${fullName}|${name}`)}`;
  if (!used.has(hashed)) {
    used.add(hashed);
    return hashed;
  }
  let index = 2;
  while (used.has(`${hashed}-${index}`)) index++;
  const unique = `${hashed}-${index}`;
  used.add(unique);
  return unique;
}

const PARSED_IDS = new Map<string, string>();

function idForWaypoint(waypoint: Omit<Waypoint, 'id'>): string {
  const signature = `${waypoint.dimension}|${Math.round(waypoint.x)}|${Math.round(waypoint.y)}|${Math.round(waypoint.z)}|${waypoint.name}`;
  const cached = PARSED_IDS.get(signature);
  if (cached) return cached;
  const id = `xaero:${waypoint.dimension}:${Math.round(waypoint.x)}:${Math.round(waypoint.y)}:${Math.round(waypoint.z)}:${slugify(waypoint.name)}`;
  PARSED_IDS.set(signature, id);
  return id;
}

function parseWaypointLine(line: string, dimension: Dimension): Waypoint | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (!trimmed.startsWith('waypoint:')) return null;
  const parts = trimmed.split(':');
  if (parts.length < 9) return null;
  parts.shift();
  const name = parts.shift() ?? 'Waypoint';
  const initials = parts.shift() ?? '';
  void initials;
  const x = Number(parts.shift());
  const y = Number(parts.shift());
  const z = Number(parts.shift());
  const color = Number(parts.shift());
  const disabled = /^(true|1)$/i.test(parts.shift() ?? 'false');
  const type = Number(parts.shift() ?? '0');
  const set = parts.shift() ?? 'gui.xaero_default';
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const base = {
    name: name || 'Waypoint',
    x,
    y,
    z,
    dimension,
    color: COLORS[((color % 16) + 16) % 16],
    icon: type === 1 ? 'skull' : 'pin',
    description: set && set !== 'gui.xaero_default' ? `Imported from Xaero (set: ${set})` : 'Imported from Xaero',
    visible: !disabled,
    createdAt: Date.now(),
    source: 'xaero' as const,
  };
  return { ...base, id: idForWaypoint(base) };
}

interface RawWaypoint {
  name: string;
  x: number;
  y: number;
  z: number;
  color?: number;
  disabled?: boolean;
  description?: string;
  icon?: string;
}

function numberAt(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

/** Accepts the several JSON shapes Xaero has used, including nested sets. */
function collectJsonWaypoints(value: unknown, out: RawWaypoint[], depth = 0) {
  if (depth > 8 || value == null) return;
  if (Array.isArray(value)) {
    for (const entry of value) collectJsonWaypoints(entry, out, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  const pos = record.pos && typeof record.pos === 'object' ? (record.pos as Record<string, unknown>) : null;
  const x = numberAt(record, ['x', 'blockX']) ?? (pos ? numberAt(pos, ['x', 'X']) : null);
  const y = numberAt(record, ['y', 'blockY']) ?? (pos ? numberAt(pos, ['y', 'Y']) : null);
  const z = numberAt(record, ['z', 'blockZ']) ?? (pos ? numberAt(pos, ['z', 'Z']) : null);
  if (x != null && y != null && z != null) {
    const name = typeof record.name === 'string' && record.name ? record.name : 'Waypoint';
    const color = numberAt(record, ['color']);
    const disabled = record.disabled === true || record.enabled === false;
    out.push({
      name,
      x,
      y,
      z,
      color: color ?? undefined,
      disabled,
      description: typeof record.description === 'string' ? record.description : undefined,
      icon: typeof record.type === 'string' && /death/i.test(record.type) ? 'skull' : undefined,
    });
    return;
  }
  for (const entry of Object.values(record)) collectJsonWaypoints(entry, out, depth + 1);
}

export interface XaeroFile {
  file: string;
  dimension: Dimension;
  mtimeMs: number;
  size: number;
}

export interface XaeroSyncResult {
  waypoints: Waypoint[];
  files: string[];
  scannedAt: number;
  skipped: number;
}

async function walkXaero(root: string, out: { file: string; dimension: Dimension }[], depth = 0) {
  if (depth > 5) return;
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await walkXaero(full, out, depth + 1);
    } else if (entry.isFile() && /\.(txt|json)$/i.test(entry.name)) {
      const dimension = dimensionFromPath(full);
      if (dimension) out.push({ file: full, dimension });
    }
  }
}

/** Resolve the folders to scan. A missing path is skipped, never fatal. */
export async function xaeroRoots(paths?: string[]): Promise<string[]> {
  if (paths?.length) {
    const existing: string[] = [];
    for (const candidate of paths) {
      if (existsSync(candidate)) existing.push(candidate);
    }
    return existing;
  }
  return defaultXaeroRoots();
}

async function defaultXaeroRoots(): Promise<string[]> {
  const roots: string[] = [];
  const installs = await discoverMinecraft();
  for (const install of installs) {
    const root = path.join(install.gameDir, 'XaeroWaypoints');
    if (existsSync(root)) roots.push(root);
  }
  return roots;
}

/** Every readable waypoint file with its dimension and file metadata. */
export async function collectXaeroFiles(paths?: string[]): Promise<XaeroFile[]> {
  const roots = await xaeroRoots(paths);
  const found: { file: string; dimension: Dimension }[] = [];
  for (const root of roots) {
    const info = await stat(root).catch(() => null);
    if (!info) continue;
    if (info.isDirectory()) {
      await walkXaero(root, found);
    } else if (/\.[a-z0-9]+$/i.test(root) && /\.(txt|json)$/i.test(root)) {
      const dimension = dimensionFromPath(root);
      if (dimension) found.push({ file: root, dimension });
    }
  }
  const seen = new Set<string>();
  const result: XaeroFile[] = [];
  for (const entry of found) {
    if (seen.has(entry.file)) continue;
    seen.add(entry.file);
    const meta = await stat(entry.file).catch(() => null);
    if (!meta?.isFile()) continue;
    result.push({ file: entry.file, dimension: entry.dimension, mtimeMs: meta.mtimeMs, size: meta.size });
  }
  result.sort((a, b) => a.file.localeCompare(b.file));
  return result;
}

async function readWaypointFile(
  entry: XaeroFile,
): Promise<{ waypoints: Waypoint[]; skipped: number; format: string }> {
  const waypoints: Waypoint[] = [];
  let skipped = 0;
  let format = 'Xaero waypoints.txt';
  const text = await readFile(entry.file, 'utf8').catch(() => null);
  if (text == null) return { waypoints, skipped, format };

  if (entry.file.toLowerCase().endsWith('.json')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      const raw: RawWaypoint[] = [];
      collectJsonWaypoints(parsed, raw);
      format = 'Xaero waypoints.json';
      for (const item of raw) {
        const base = {
          name: item.name || 'Waypoint',
          x: Math.round(item.x),
          y: Math.round(item.y),
          z: Math.round(item.z),
          dimension: entry.dimension,
          color: COLORS[(((item.color ?? 0) % 16) + 16) % 16],
          icon: item.icon ?? 'pin',
          description: item.description || 'Imported from Xaero',
          visible: !item.disabled,
          createdAt: Date.now(),
          source: 'xaero' as const,
        };
        waypoints.push({ ...base, id: idForWaypoint(base) });
      }
      if (!raw.length) skipped++;
      return { waypoints, skipped, format };
    } catch {
      skipped++;
    }
  }

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const waypoint = parseWaypointLine(line, entry.dimension);
    if (waypoint) waypoints.push(waypoint);
    else if (line.trim() && !line.trim().startsWith('#')) skipped++;
  }
  return { waypoints, skipped, format };
}

function signature(waypoint: Waypoint): string {
  return `${waypoint.dimension}|${Math.round(waypoint.x)}|${Math.round(waypoint.y)}|${Math.round(waypoint.z)}|${waypoint.name.toLowerCase()}`;
}

/**
 * Read every Xaero waypoint and return one deduplicated list. This only reads
 * files: it never writes, renames or deletes anything in the Xaero folders.
 * When the same waypoint is in more than one file, the newest file wins.
 */
export async function syncXaero(paths?: string[]): Promise<XaeroSyncResult> {
  const entries = await collectXaeroFiles(paths);
  if (!entries.length) {
    return { waypoints: [], files: [], scannedAt: Date.now(), skipped: 0 };
  }
  // Oldest first, so a newer file overwrites its older copy in the map.
  entries.sort((a, b) => a.mtimeMs - b.mtimeMs || a.file.localeCompare(b.file));
  const bySignature = new Map<string, Waypoint>();
  let skipped = 0;
  for (const entry of entries) {
    const parsed = await readWaypointFile(entry);
    skipped += parsed.skipped;
    for (const waypoint of parsed.waypoints) {
      bySignature.set(signature(waypoint), waypoint);
    }
  }

  const used = new Set<string>();
  const waypoints: Waypoint[] = [];
  for (const waypoint of bySignature.values()) {
    const id = stableXaeroId(
      waypoint.dimension,
      waypoint.x,
      waypoint.y,
      waypoint.z,
      waypoint.name,
      `${waypoint.name}|${waypoint.dimension}|${waypoint.x}|${waypoint.y}|${waypoint.z}`,
      used,
    );
    waypoints.push({ ...waypoint, id });
  }
  waypoints.sort(
    (a, b) =>
      a.dimension.localeCompare(b.dimension) || a.name.localeCompare(b.name) || a.x - b.x || a.z - b.z,
  );

  return {
    waypoints,
    files: entries.map((entry) => entry.file),
    scannedAt: Date.now(),
    skipped,
  };
}

export async function importXaero(selected?: string): Promise<XaeroImportResult | null> {
  let files: XaeroFile[] = [];
  let format = 'Xaero waypoints.txt';
  let rootFile = selected ?? '';

  if (selected) {
    const info = await stat(selected).catch(() => null);
    if (!info) throw new Error('That Xaero path does not exist.');
    if (info.isDirectory()) {
      files = await collectXaeroFiles([selected]);
    } else {
      const dimension = dimensionFromPath(selected);
      if (!dimension) throw new Error('Could not tell which dimension this Xaero waypoint file belongs to. Pick the XaeroWaypoints folder instead.');
      const meta = await stat(selected).catch(() => null);
      files = meta ? [{ file: selected, dimension, mtimeMs: meta.mtimeMs, size: meta.size }] : [];
    }
  } else {
    files = await collectXaeroFiles();
    if (!files.length) {
      throw new Error('No XaeroWaypoints folder was found. Pick the folder manually from your Minecraft directory.');
    }
  }

  const bySignature = new Map<string, Waypoint>();
  let skipped = 0;
  for (const entry of files.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    const parsed = await readWaypointFile(entry);
    if (parsed.format) format = parsed.format;
    skipped += parsed.skipped;
    for (const waypoint of parsed.waypoints) bySignature.set(signature(waypoint), waypoint);
  }

  if (!rootFile) rootFile = files[0]?.file ?? '';
  return { waypoints: [...bySignature.values()], skipped, format, file: rootFile };
}

export async function exportXaero(waypoints: Waypoint[], targetDir?: string): Promise<string | null> {
  let root = targetDir;
  if (!root) {
    const roots = await defaultXaeroRoots();
    root = roots[0];
  }
  if (!root) throw new Error('No XaeroWaypoints folder found. Choose one to export into.');
  const base = path.basename(root).toLowerCase() === 'xaerowaypoints' ? root : path.join(root, 'XaeroWaypoints');
  const written: string[] = [];
  for (const dimension of ['overworld', 'nether', 'end'] as Dimension[]) {
    const list = waypoints.filter((waypoint) => waypoint.dimension === dimension);
    if (!list.length) continue;
    const dir = path.join(base, 'WorldLens', DIMENSION_FOLDERS[dimension]);
    await mkdir(dir, { recursive: true });
    const lines = [
      '#',
      '#waypoint:name:initials:x:y:z:color:disabled:type:set:rotate_on_tp:tp_yaw:visibility_type:destination',
      '#',
    ];
    for (const waypoint of list) {
      const colorIndex = Math.max(0, COLORS.indexOf(waypoint.color.toLowerCase()));
      const initials = waypoint.name.trim().charAt(0).toUpperCase() || 'W';
      const safeName = waypoint.name.replace(/:/g, ' ');
      lines.push(
        `waypoint:${safeName}:${initials}:${Math.round(waypoint.x)}:${Math.round(waypoint.y)}:${Math.round(
          waypoint.z,
        )}:${colorIndex === -1 ? 0 : colorIndex}:${waypoint.visible ? 'false' : 'true'}:0:gui.xaero_default:false:0:0`,
      );
    }
    const file = path.join(dir, 'worldlens.txt');
    await writeFile(file, lines.join('\n') + '\n', 'utf8');
    written.push(file);
  }
  if (!written.length) throw new Error('There are no waypoints to export.');
  return written[0];
}
