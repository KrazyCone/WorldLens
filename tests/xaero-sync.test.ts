import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syncXaero, type XaeroSyncResult } from '../src/main/xaero';
import { XaeroWatcher } from '../src/main/xaeroWatch';

let root: string;
let emptyRoot: string;
let sequence = 0;

async function writeWaypointFile(
  dimensionFolder: string,
  name: string,
  lines: string[],
): Promise<string> {
  const dir = path.join(root, `Set${++sequence}`, dimensionFolder);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await writeFile(file, lines.join('\n') + '\n', 'utf8');
  return file;
}

function textWaypoint(name: string, x: number, y: number, z: number, color = 5, disabled = false): string {
  return `waypoint:${name}:${name.charAt(0)}:${x}:${y}:${z}:${color}:${disabled ? 'true' : 'false'}:0:gui.xaero_default:false:0:0`;
}

function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error('timed out waiting for condition'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'worldlens-xaero-sync-'));
  emptyRoot = await mkdtemp(path.join(os.tmpdir(), 'worldlens-xaero-empty-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(emptyRoot, { recursive: true, force: true });
});

describe('Xaero sync', () => {
  it('returns an empty result for a missing or empty folder instead of throwing', async () => {
    const empty = await syncXaero([emptyRoot]);
    expect(empty.waypoints).toEqual([]);
    expect(empty.files).toEqual([]);
    expect(empty.skipped).toBe(0);
    const missing = await syncXaero([path.join(root, 'does-not-exist')]);
    expect(missing.waypoints).toEqual([]);
  });

  it('gives the same waypoint the same stable id on every sync', async () => {
    await writeWaypointFile('dim%0', 'stable.txt', [textWaypoint('Stable base', 120, 71, -340)]);
    const first = await syncXaero([root]);
    const second = await syncXaero([root]);
    expect(first.waypoints.length).toBeGreaterThan(0);
    const a = first.waypoints.find((entry) => entry.name === 'Stable base')!;
    const b = second.waypoints.find((entry) => entry.name === 'Stable base')!;
    expect(a.id).toBe(b.id);
    expect(a.id).toBe('xaero:overworld:120:71:-340:stable-base');
  });

  it('deduplicates the same waypoint across two files and keeps the newest colour', async () => {
    const older = await writeWaypointFile('dim%0', 'older.txt', [textWaypoint('Shared outpost', -64, 70, 96, 4)]);
    const newer = await writeWaypointFile('dim%0', 'newer.txt', [textWaypoint('Shared outpost', -64, 70, 96, 9)]);
    const old = new Date(Date.now() - 60_000);
    const now = new Date();
    await utimes(older, old, old);
    await utimes(newer, now, now);

    const result = await syncXaero([root]);
    const matches = result.waypoints.filter((entry) => entry.name === 'Shared outpost');
    expect(matches).toHaveLength(1);
    expect(matches[0].color).toBe('#5555ff');
    expect(result.files).toContain(older);
    expect(result.files).toContain(newer);
  });

  it('keeps dimensions apart, including negative coordinates and hidden waypoints', async () => {
    await writeWaypointFile('dim%-1', 'nether.txt', [
      textWaypoint('Negative portal', -15, 32, -42, 12, true),
    ]);
    await writeWaypointFile('dim%1', 'end.txt', [textWaypoint('End city', 0, 90, 0, 8)]);
    const result = await syncXaero([root]);
    const nether = result.waypoints.find((entry) => entry.name === 'Negative portal');
    const end = result.waypoints.find((entry) => entry.name === 'End city');
    expect(nether).toMatchObject({ dimension: 'nether', x: -15, y: 32, z: -42, visible: false });
    expect(nether!.color).toBe('#ff5555');
    expect(end).toMatchObject({ dimension: 'end', visible: true, color: '#555555' });
  });

  it('reads the JSON waypoint format', async () => {
    const dir = path.join(root, `Set${++sequence}`, 'dim%0');
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'json.json'),
      JSON.stringify({
        sets: [
          {
            name: 'Home',
            waypoints: [
              { name: 'JSON base', x: 5, y: 64, z: -7, color: 2, disabled: false },
              { name: 'JSON hidden', pos: { x: -9, y: 70, z: 11 }, color: 13, disabled: true },
            ],
          },
        ],
      }),
      'utf8',
    );
    const result = await syncXaero([root]);
    const base = result.waypoints.find((entry) => entry.name === 'JSON base');
    const hidden = result.waypoints.find((entry) => entry.name === 'JSON hidden');
    expect(base).toMatchObject({ x: 5, y: 64, z: -7, dimension: 'overworld', visible: true });
    expect(hidden).toMatchObject({ x: -9, y: 70, z: 11, visible: false });
  });

  it('does not modify any Xaero file', async () => {
    const file = await writeWaypointFile('dim%0', 'readonly.txt', [textWaypoint('Never touch', 1, 2, 3)]);
    const before = await readFile(file, 'utf8');
    await syncXaero([root]);
    const after = await readFile(file, 'utf8');
    expect(after).toBe(before);
  });
});

describe('Xaero watcher', () => {
  it('emits once at start, again after a real change, and stops cleanly', async () => {
    const separate = await mkdtemp(path.join(os.tmpdir(), 'worldlens-xaero-watch-'));
    const dir = path.join(separate, 'SetA', 'dim%0');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'watch.txt');
    await writeFile(file, textWaypoint('Watched', 0, 64, 0) + '\n', 'utf8');

    const results: XaeroSyncResult[] = [];
    const watcher = new XaeroWatcher({ roots: [separate], onSync: (result) => results.push(result) });
    watcher.start();
    await waitFor(() => results.length >= 1, 4000).catch(() => {
      throw new Error(`first scan did not arrive (results=${results.length})`);
    });
    expect(results[0].waypoints.some((entry) => entry.name === 'Watched')).toBe(true);

    await watcher.checkNow();
    expect(results).toHaveLength(1);

    const later = new Date(Date.now() + 2_000);
    await writeFile(
      file,
      [textWaypoint('Watched', 0, 64, 0), textWaypoint('Watched again', 8, 65, 8)].join('\n') + '\n',
      'utf8',
    );
    await utimes(file, later, later);
    await watcher.checkNow();
    await waitFor(() => results.length >= 2, 4000).catch(() => {
      throw new Error(`change was not detected (results=${results.length})`);
    });
    expect(results[1].waypoints.some((entry) => entry.name === 'Watched again')).toBe(true);

    watcher.stop();
    await watcher.checkNow();
    expect(results).toHaveLength(2);
    await rm(separate, { recursive: true, force: true });
  });
});
