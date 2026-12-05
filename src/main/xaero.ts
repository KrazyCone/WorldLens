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
  return {
    id: `xaero-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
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
    source: 'xaero',
  };
}

async function collectFiles(root: string): Promise<{ file: string; dimension: Dimension }[]> {
  const out: { file: string; dimension: Dimension }[] = [];
  const walk = async (dir: string, depth: number) => {
    if (depth > 5) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile() && /\.(txt|json)$/i.test(entry.name)) {
        const parent = path.basename(path.dirname(full));
        const dimension = dimensionFromFolder(parent) ?? dimensionFromFolder(path.basename(dir)) ?? dimensionFromFolder(entry.name.replace(/\.(txt|json)$/i, ''));
        if (dimension) out.push({ file: full, dimension });
      }
    }
  };
  await walk(root, 0);
  return out;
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

export async function importXaero(selected?: string): Promise<XaeroImportResult | null> {
  let roots: string[] = [];
  let format = 'Xaero waypoints.txt';
  if (selected) {
    const info = await stat(selected).catch(() => null);
    if (!info) throw new Error('That Xaero path does not exist.');
    if (info.isDirectory()) {
      roots = [selected];
    } else {
      const parent = path.dirname(selected);
      const dimension = dimensionFromFolder(path.basename(parent));
      if (!dimension) throw new Error('Could not tell which dimension this Xaero waypoint file belongs to. Pick the XaeroWaypoints folder instead.');
      const waypoints: Waypoint[] = [];
      const lines = (await readFile(selected, 'utf8')).split(/\r?\n/);
      for (const line of lines) {
        const waypoint = parseWaypointLine(line, dimension);
        if (waypoint) waypoints.push(waypoint);
      }
      return { waypoints, skipped: 0, format, file: selected };
    }
  } else {
    roots = await defaultXaeroRoots();
    if (!roots.length) {
      throw new Error('No XaeroWaypoints folder was found. Pick the folder manually from your Minecraft directory.');
    }
  }

  const waypoints: Waypoint[] = [];
  let skipped = 0;
  let file = roots[0];
  for (const root of roots) {
    const files = await collectFiles(root);
    for (const candidate of files) {
      file = candidate.file;
      if (candidate.file.endsWith('.json')) {
        try {
          const parsed = JSON.parse(await readFile(candidate.file, 'utf8')) as {
            waypoints?: { name?: string; x?: number; y?: number; z?: number; color?: number; disabled?: boolean; description?: string }[];
          };
          if (Array.isArray(parsed.waypoints)) {
            format = 'Xaero waypoints.json';
            for (const entry of parsed.waypoints) {
              if (typeof entry.x !== 'number' || typeof entry.z !== 'number') {
                skipped++;
                continue;
              }
              waypoints.push({
                id: `xaero-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                name: entry.name || 'Waypoint',
                x: Math.round(entry.x),
                y: Math.round(entry.y ?? 64),
                z: Math.round(entry.z),
                dimension: candidate.dimension,
                color: COLORS[((entry.color ?? 0) % 16 + 16) % 16],
                icon: 'pin',
                description: entry.description || 'Imported from Xaero',
                visible: !entry.disabled,
                createdAt: Date.now(),
                source: 'xaero',
              });
            }
            continue;
          }
        } catch {
          skipped++;
        }
      }
      const lines = (await readFile(candidate.file, 'utf8')).split(/\r?\n/);
      for (const line of lines) {
        const waypoint = parseWaypointLine(line, candidate.dimension);
        if (waypoint) waypoints.push(waypoint);
        else if (line.trim() && !line.trim().startsWith('#')) skipped++;
      }
    }
    if (waypoints.length) break;
  }
  return { waypoints, skipped, format, file };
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
