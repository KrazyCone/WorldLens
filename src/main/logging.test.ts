import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(path.join(os.tmpdir(), 'worldlens-log-'));
process.env.WORLDLENS_LOG_FILE = path.join(dir, 'nested', 'main.log');

describe('startup log', () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes the first line straight to disk, with no app and no flush step', async () => {
    const { log, logFile } = await import('./logging');
    log('phase one', { ok: true });
    expect(logFile()).toBe(process.env.WORLDLENS_LOG_FILE);
    const text = readFileSync(logFile(), 'utf8');
    expect(text).toContain('phase one');
    expect(text).toContain('"ok":true');
  });

  it('reports the last lines for error boxes', async () => {
    const { log, logTail } = await import('./logging');
    log('phase two');
    expect(logTail(2)).toContain('phase two');
    expect(logTail(2)).toContain('phase one');
  });
});
