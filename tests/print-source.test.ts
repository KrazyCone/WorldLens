import { describe, expect, it } from 'vitest';
import { printWorldPlan } from '../src/renderer/features/print/source';
import type { LiveStatus } from '../src/shared/types';

const world = { kind: 'seed', seed: '262', version: '1.21.9', dimension: 'overworld' as const };

function live(patch: Partial<LiveStatus> = {}): LiveStatus {
  return {
    running: true,
    port: 8765,
    paired: true,
    players: [{ name: 'Alex', x: 120.7, y: 64, z: -88.2, yaw: 0, pitch: 0, dimension: 'overworld' }],
    world: { seed: '262', dimension: 'overworld', version: '1.21.9', multiplayer: false },
    ...patch,
  };
}

describe('print world source', () => {
  it('keeps the open world when it is the live world', () => {
    expect(printWorldPlan(world, live())).toBeNull();
  });

  it('switches to a different live seed at the player position', () => {
    const plan = printWorldPlan(world, live({ world: { seed: '999', dimension: 'overworld', version: '1.21.9', multiplayer: false } }));
    expect(plan).toEqual({
      seed: '999',
      version: '1.21.9',
      dimension: 'overworld',
      center: { x: 120, z: -89 },
      reopen: true,
    });
  });

  it('keeps negative seeds exact', () => {
    const plan = printWorldPlan(world, live({ world: { seed: '-4172144997902289642', dimension: 'overworld', multiplayer: false } }));
    expect(plan?.seed).toBe('-4172144997902289642');
    expect(plan?.version).toBe('1.21.9');
  });

  it('changes dimension without reopening the same seed', () => {
    const plan = printWorldPlan(world, live({ world: { seed: '262', dimension: 'nether', version: '1.21.9', multiplayer: false } }));
    expect(plan).toEqual({
      seed: '262',
      version: '1.21.9',
      dimension: 'nether',
      center: undefined,
      reopen: false,
    });
  });

  it('uses a player from the right dimension first', () => {
    const plan = printWorldPlan(
      world,
      live({
        world: { seed: '999', dimension: 'nether', version: '1.21.9', multiplayer: false },
        players: [
          { name: 'Overworld', x: 0, y: 64, z: 0, yaw: 0, pitch: 0, dimension: 'overworld' },
          { name: 'Nether', x: -15.4, y: 40, z: 32.9, yaw: 0, pitch: 0, dimension: 'nether' },
        ],
      }),
    );
    expect(plan?.center).toEqual({ x: -16, z: 32 });
  });

  it('does not switch for servers without a seed', () => {
    expect(printWorldPlan(world, live({ world: { dimension: 'overworld', multiplayer: true } }))).toBeNull();
    expect(printWorldPlan(world, live({ paired: false }))).toBeNull();
  });

  it('reopens an imported world when the live world is a seed world', () => {
    const plan = printWorldPlan({ ...world, kind: 'import' }, live());
    expect(plan?.reopen).toBe(true);
    expect(plan?.seed).toBe('262');
  });
});
