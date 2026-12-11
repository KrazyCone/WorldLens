import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PortalPage } from '../src/renderer/features/portal/PortalPage';
import {
  copySummary,
  formatExact,
  netherToOverworld,
  outsideWorldBorder,
  overworldToNether,
  parseCoordinate,
  PORTAL_SEARCH_SIZE,
  searchBox,
  solvePortal,
  toBlock,
} from '../src/renderer/features/portal/portalMath';

describe('Nether portal coordinate conversion', () => {
  it('divides Overworld X and Z by eight', () => {
    const result = overworldToNether(137, -340);
    expect(result.exact).toEqual({ x: 17.125, z: -42.5 });
    expect(result.block).toEqual({ x: 17, z: -43 });
  });

  it('multiplies Nether X and Z by eight', () => {
    const result = netherToOverworld(15, -42);
    expect(result.exact).toEqual({ x: 120, z: -336 });
    expect(result.block).toEqual({ x: 120, z: -336 });
  });

  it('handles zero and negative coordinates', () => {
    expect(overworldToNether(0, 0)).toEqual({ exact: { x: 0, z: 0 }, block: { x: 0, z: 0 } });
    expect(Object.is(overworldToNether(0, 0).block.x, 0)).toBe(true);
    expect(overworldToNether(-7, -8)).toEqual({ exact: { x: -0.875, z: -1 }, block: { x: -1, z: -1 } });
  });

  it('floors negative fractions towards the lower block', () => {
    expect(toBlock(-0.875)).toBe(-1);
    expect(toBlock(-7 / 8)).toBe(-1);
    expect(toBlock(-8)).toBe(-8);
    expect(toBlock(-8.0001)).toBe(-9);
    expect(toBlock(17.999)).toBe(17);
  });

  it('keeps exact values while rounding block positions', () => {
    expect(overworldToNether(1, 3).exact).toEqual({ x: 0.125, z: 0.375 });
    expect(netherToOverworld(0.125, 0.375).exact).toEqual({ x: 1, z: 3 });
    expect(overworldToNether(1000, -1000).exact).toEqual({ x: 125, z: -125 });
  });

  it('round-trips a Nether block back to the same Nether block', () => {
    const overworld = netherToOverworld(17, -43).block;
    expect(overworld).toEqual({ x: 136, z: -344 });
    expect(overworldToNether(overworld.x, overworld.z).block).toEqual({ x: 17, z: -43 });
  });

  it('keeps the original Overworld point within eight blocks after a round trip', () => {
    const source = { x: 1234, z: -5678 };
    const nether = overworldToNether(source.x, source.z).block;
    const back = netherToOverworld(nether.x, nether.z).block;
    expect(Math.abs(back.x - source.x)).toBeLessThan(8);
    expect(Math.abs(back.z - source.z)).toBeLessThan(8);
  });
});

describe('portal search area', () => {
  it('is an inclusive 257-block cube around the destination block', () => {
    const box = searchBox({ x: 17, z: -43 });
    expect(box).toEqual({ minX: -111, maxX: 145, minZ: -171, maxZ: 85, size: PORTAL_SEARCH_SIZE });
    expect(box.maxX - box.minX + 1).toBe(257);
    expect(box.maxZ - box.minZ + 1).toBe(257);
  });

  it('supports a custom radius including zero', () => {
    expect(searchBox({ x: 0, z: 0 }, 0)).toEqual({ minX: 0, maxX: 0, minZ: 0, maxZ: 0, size: 1 });
    expect(searchBox({ x: -5, z: 5 }, 2)).toEqual({ minX: -7, maxX: -3, minZ: 3, maxZ: 7, size: 5 });
  });

  it('centres the search on the correct destination dimension', () => {
    const toNether = solvePortal('overworld', 137, -340);
    expect(toNether?.search).toEqual(searchBox({ x: 17, z: -43 }));
    const toOverworld = solvePortal('nether', 17, -43);
    expect(toOverworld?.search).toEqual(searchBox({ x: 136, z: -344 }));
  });
});

describe('full portal solution', () => {
  it('links an Overworld point to its Nether block', () => {
    const solution = solvePortal('overworld', 137, -340);
    expect(solution).not.toBeNull();
    expect(solution!.source).toEqual({ x: 137, z: -340 });
    expect(solution!.overworld).toEqual({ x: 137, z: -340 });
    expect(solution!.nether).toEqual({ x: 17, z: -43 });
    expect(solution!.exactDestination).toEqual({ x: 17.125, z: -42.5 });
  });

  it('links a Nether point to its Overworld block', () => {
    const solution = solvePortal('nether', 17, -43);
    expect(solution).not.toBeNull();
    expect(solution!.source).toEqual({ x: 17, z: -43 });
    expect(solution!.nether).toEqual({ x: 17, z: -43 });
    expect(solution!.overworld).toEqual({ x: 136, z: -344 });
    expect(solution!.exactDestination).toEqual({ x: 136, z: -344 });
  });

  it('rejects non-finite input instead of producing NaN portals', () => {
    expect(solvePortal('overworld', Number.NaN, 0)).toBeNull();
    expect(solvePortal('nether', 0, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('summarises both portal positions for the clipboard', () => {
    const solution = solvePortal('overworld', 137, -340)!;
    expect(copySummary(solution)).toBe(
      'WorldLens portal link — Overworld X 137, Z -340 · Nether X 17, Z -43',
    );
  });
});

describe('coordinate input', () => {
  it('accepts whole, decimal, positive and negative numbers', () => {
    expect(parseCoordinate('137')).toBe(137);
    expect(parseCoordinate('-42')).toBe(-42);
    expect(parseCoordinate('+7')).toBe(7);
    expect(parseCoordinate(' 0 ')).toBe(0);
    expect(parseCoordinate('12.5')).toBe(12.5);
    expect(parseCoordinate('-.5')).toBe(-0.5);
  });

  it('rejects blank, text, exponent and infinite input', () => {
    expect(parseCoordinate('')).toBeNull();
    expect(parseCoordinate('   ')).toBeNull();
    expect(parseCoordinate('abc')).toBeNull();
    expect(parseCoordinate('1e3')).toBeNull();
    expect(parseCoordinate('Infinity')).toBeNull();
    expect(parseCoordinate('.')).toBeNull();
    expect(parseCoordinate('+')).toBeNull();
    expect(parseCoordinate('1,000')).toBeNull();
  });

  it('formats exact values without padding', () => {
    expect(formatExact(17.125)).toBe('17.125');
    expect(formatExact(17.5)).toBe('17.5');
    expect(formatExact(-42.5)).toBe('-42.5');
    expect(formatExact(0)).toBe('0');
    expect(formatExact(-0)).toBe('0');
  });

  it('renders the calculator with both coordinate cards and the result panel', () => {
    const html = renderToStaticMarkup(createElement(PortalPage, { navigate: () => {} }));
    expect(html).toContain('Nether Portal Calculator');
    expect(html).toContain('Recommended portal');
    expect(html).toContain('How linking works');
    expect(html).toContain('Copy coordinates');
    expect(html).toContain('X 0 · Z 0');
    expect(html).toContain('Nether portal');
    expect(html).toContain('Overworld portal');
  });

  it('detects positions past the buildable world border', () => {
    expect(outsideWorldBorder('overworld', { x: 29_999_984, z: -29_999_984 })).toBe(false);
    expect(outsideWorldBorder('overworld', { x: 29_999_985, z: 0 })).toBe(true);
    expect(outsideWorldBorder('nether', { x: 3_749_998, z: -3_749_998 })).toBe(false);
    expect(outsideWorldBorder('nether', { x: 0, z: 3_749_999 })).toBe(true);
  });
});
