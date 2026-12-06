import { app, dialog } from 'electron';
import { appendFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let cached: string | null = null;
let fatalShown = false;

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
  try {
    app.setAppLogsPath();
    cached = path.join(app.getPath('logs'), 'main.log');
  } catch {
    cached = fallbackLogFile();
  }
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

/** Append to the startup log and the terminal. Logging must never stop the app. */
export function log(...parts: unknown[]) {
  const line = `${new Date().toISOString()} ${parts.map(format).join(' ')}\n`;
  try {
    const target = logFile();
    mkdirSync(path.dirname(target), { recursive: true });
    appendFileSync(target, line, 'utf8');
  } catch {
    /* ignore a read-only or missing log location */
  }
  console.log('[worldlens]', ...parts);
}

/**
 * Show a native error box with the log location. Used when startup fails before
 * (or instead of) a window, so the failure is never silent.
 */
export function reportFatal(title: string, error: unknown) {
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
