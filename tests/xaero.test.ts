import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportXaero, importXaero } from '../src/main/xaero';
import type { Waypoint } from '../src/shared/types';

const waypoints: Waypoint[] = [
  {
    id: 'a',
    name: 'Base: overworld',
    x: 120,
    y: 71,
    z: -340,
    dimension: 'overworld',
    color: '#3fbf8f',
    icon: 'pin',
    description: '',
    visible: true,
    createdAt: 0,
    source: 'worldlens',
  },
  {
    id: 'b',
    name: 'Nether hub',
    x: 15,
    y: 64,
    z: -42,
    dimension: 'nether',
    color: '#ff5555',
    icon: 'pin',
    description: '',
    visible: false,
    createdAt: 0,
    source: 'worldlens',
  },
];

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'worldlens-xaero-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('Xaero waypoints', () => {
  it('writes standard Xaero files per dimension', async () => {
    const file = await exportXaero(waypoints, dir);
    expect(file).toBeTruthy();
    const overworld = await readFile(path.join(dir, 'XaeroWaypoints', 'WorldLens', 'dim%0', 'worldlens.txt'), 'utf8');
    expect(overworld).toContain('#waypoint:name:initials:x:y:z:color:disabled:type:set');
    expect(overworld).toContain('waypoint:Base  overworld:B:120:71:-340:');
    const nether = await readFile(path.join(dir, 'XaeroWaypoints', 'WorldLens', 'dim%-1', 'worldlens.txt'), 'utf8');
    expect(nether).toContain('waypoint:Nether hub:N:15:64:-42:12:true:0:gui.xaero_default');
  });

  it('imports its own export without losing coordinates', async () => {
    const result = await importXaero(dir);
    expect(result).not.toBeNull();
    expect(result!.waypoints).toHaveLength(2);
    const overworld = result!.waypoints.find((waypoint) => waypoint.dimension === 'overworld');
    const nether = result!.waypoints.find((waypoint) => waypoint.dimension === 'nether');
    expect(overworld).toMatchObject({ x: 120, y: 71, z: -340, visible: true });
    expect(nether).toMatchObject({ x: 15, z: -42, visible: false, color: '#ff5555' });
  });

  it('skips malformed lines instead of failing the import', async () => {
    const file = await importXaero(path.join(dir, 'XaeroWaypoints', 'WorldLens', 'dim%0', 'worldlens.txt'));
    expect(file!.waypoints).toHaveLength(1);
    expect(file!.waypoints[0].name).toBe('Base  overworld');
  });
});
