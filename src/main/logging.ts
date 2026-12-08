import { app, dialog } from 'electron';
import { appendFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let cached: string | null = null;
let fatalShown = false;
let logReady = false;
let pendingLines: string[] = [];

function fallbackLogFile(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Logs', 'WorldLens', 'main.log');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA ?? os.homedir(), 'WorldLens', 'logs', 'main.log');
  }
  return path.join(process.env.XDG_STATE_HOME ?? path.join(os.homedir(), '.local', 'state'), 'worldlens', 'main.log');
}

/** Absolute path of the startup log. Safe to call before the app is ready. */
export function logFile(): string {
  if (cached) return cached;
  // Before the shell window exists, resolving Electron's log path and writing
  // synchronously can itself delay launch. Use the plain home path for the
  // startup page and defer the real path until markLogReady().
  if (!logReady) return fallbackLogFile();
  try {
    app.setAppLogsPath();
    cached = path.join(app.getPath('logs'), 'main.log');
  } catch {
    cached = fallbackLogFile();
  }
  return cached;
}

/** Flush buffered startup lines once the window exists. */
export function markLogReady() {
  if (logReady) return;
  logReady = true;
  const lines = pendingLines;
  pendingLines = [];
  for (const line of lines) writeLine(line);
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
    /* ignore a read-only or missing log location */
  }
}

/** Append to the startup log and the terminal. Logging must never stop the app. */
export function log(...parts: unknown[]) {
  const line = `${new Date().toISOString()} ${parts.map(format).join(' ')}\n`;
  if (!logReady) {
    pendingLines.push(line);
    console.log('[worldlens]', ...parts);
    return;
  }
  writeLine(line);
  console.log('[worldlens]', ...parts);
}

/**
 * Show a native error box with the log location. Used when startup fails before
 * (or instead of) a window, so the failure is never silent.
 */
export function reportFatal(title: string, error: unknown) {
  markLogReady();
  log('fatal', title, error);
  if (fatalShown) return;
  fatalShown = true;
  const detail = error instanceof Error ? `${error.message}\n\n${error.stack ?? ''}` : format(error);
  const body = `${detail}\n\nWorldLens wrote the full startup log to:\n${logFile()}`;
  try {
    dialog.showErrorBox(title, body);
  } catch {
    console.error(body);
  }
}
