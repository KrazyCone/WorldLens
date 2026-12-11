import { collectXaeroFiles, syncXaero, xaeroRoots, type XaeroSyncResult } from './xaero';

export interface XaeroWatcherOptions {
  /** Called when the Xaero files changed, or once at start. */
  onSync: (result: XaeroSyncResult) => void;
  onError?: (error: unknown) => void;
  intervalMs?: number;
  /** Explicit folders; otherwise the Minecraft installs are scanned once. */
  roots?: string[];
}

/**
 * Polls the Xaero waypoint folders for changes. Polling is deliberate: a
 * filesystem watcher on a game folder can miss atomic rewrites and can hold
 * handles open on Windows. This only reads files, and it does no parsing when
 * the file list and timestamps are unchanged.
 */
export class XaeroWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private roots: string[] | null = null;
  private signature = '';
  private running = false;
  private stopped = true;
  private emitted = false;

  constructor(private options: XaeroWatcherOptions) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    void this.check(true);
    const interval = Math.max(5_000, this.options.intervalMs ?? 30_000);
    this.timer = setInterval(() => void this.check(false), interval);
    // Do not keep the application alive only for this timer.
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Test hook: scan now, but only report a change. */
  async checkNow() {
    await this.check(false);
  }

  private async check(force: boolean) {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      if (!this.roots) this.roots = await xaeroRoots(this.options.roots);
      const files = await collectXaeroFiles(this.roots);
      const signature = files
        .map((file) => `${file.file}|${Math.round(file.mtimeMs)}|${file.size}`)
        .join('\n');
      if (!force && signature === this.signature) return;
      this.signature = signature;
      const result = await syncXaero(this.roots);
      if (this.stopped) return;
      // The first scan reports its result even when it is empty, so the
      // interface can show that the folders were checked.
      if (force || this.emitted || result.waypoints.length) {
        this.emitted = true;
        this.options.onSync(result);
      }
    } catch (error) {
      this.options.onError?.(error);
    } finally {
      this.running = false;
    }
  }
}
