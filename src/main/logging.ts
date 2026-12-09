import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let cached: string | null = null;
let fatalShown = false;
const startedAt = Date.now();

/**
 * Where the startup log lives. This path is computed without Electron on
 * purpose: the log has to be written before `app` is ready, and even when
 * `app` never becomes ready at all. On macOS it is the same folder Electron
 * would use, `~/Library/Logs/WorldLens/main.log`.
 */
function defaultLogFile(): string {
  const name = 'WorldLens';
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Logs', name, 'main.log');
  }
  if (process.platform === 'win32') {
    const roaming = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(roaming, name, 'logs', 'main.log');
  }
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), name, 'logs', 'main.log');
}

/** Absolute path of the startup log. Safe to call before the app is ready. */
export function logFile(): string {
  if (!cached) cached = process.env.WORLDLENS_LOG_FILE?.trim() || defaultLogFile();
  return cached;
}

function format(part: unknown): string {
  if (part instanceof Error) return part.stack ?? `${part.name}: ${part.message}`;
  if (typeof part === 'string') return part;
  try {
    return JSON.stringify(part);
  } catch {
    return String(part);
  }
}

function writeLine(line: string) {
  try {
    const target = logFile();
    mkdirSync(path.dirname(target), { recursive: true });
    appendFileSync(target, line, 'utf8');
  } catch {
    /* A read-only or missing log location must never stop the app. */
  }
}

/**
 * Append one line to the startup log and the terminal, immediately. There is
 * no buffer and no flush step: if a later step hangs, the file already says
 * how far the app got. A hang before the window opens therefore still leaves
 * a log behind.
 */
export function log(...parts: unknown[]) {
  try {
    // The elapsed time makes startup phases comparable without a separate
    // stopwatch, which matters for the "it opens very slowly" reports.
    writeLine(`${new Date().toISOString()} +${Date.now() - startedAt}ms ${parts.map(format).join(' ')}\n`);
  } finally {
    try {
      console.log('[worldlens]', ...parts);
    } catch {
      /* the terminal may be closed */
    }
  }
}

/** Last lines of the log, for error pages and native error boxes. */
export function logTail(maxLines = 14): string {
  try {
    const text = readFileSync(logFile(), 'utf8').trimEnd();
    if (!text) return '(the log is empty)';
    return text.split('\n').slice(-maxLines).join('\n');
  } catch {
    return `(no log file at ${logFile()})`;
  }
}

/**
 * Show a native error box with the log location and the last startup steps.
 * `dialog.showErrorBox` also works before `ready`, so this reaches the user
 * even when Electron never finishes starting.
 */
export function reportFatal(title: string, error: unknown) {
  log('fatal', title, error);
  if (fatalShown) return;
  fatalShown = true;
  const detail = error instanceof Error ? `${error.message}\n\n${error.stack ?? ''}` : format(error);
  const body = `${detail}\n\nLast startup steps:\n${logTail()}\n\nFull log:\n${logFile()}`;
  try {
    const { dialog } = require('electron') as typeof import('electron');
    dialog.showErrorBox(title, body);
  } catch {
    console.error(body);
  }
}
