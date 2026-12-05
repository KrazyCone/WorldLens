import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/types';

export class UpdateService {
  private status: UpdateStatus = { state: 'idle' };
  private started = false;

  constructor(private emit: (status: UpdateStatus) => void) {}

  init() {
    if (this.started) return;
    this.started = true;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }));
    autoUpdater.on('update-available', (info) =>
      this.set({ state: 'available', version: info.version, releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined }),
    );
    autoUpdater.on('update-not-available', () => this.set({ state: 'none', message: 'You are on the latest build.' }));
    autoUpdater.on('download-progress', (progress) =>
      this.set({ ...this.status, state: 'downloading', percent: progress.percent / 100 }),
    );
    autoUpdater.on('update-downloaded', (info) => this.set({ state: 'ready', version: info.version, percent: 1 }));
    autoUpdater.on('error', (error) =>
      this.set({ state: 'error', message: error?.message ?? 'The update service reported an error.' }),
    );
  }

  getStatus(): UpdateStatus {
    return this.status;
  }

  private set(status: UpdateStatus) {
    this.status = status;
    this.emit(status);
  }

  async check(): Promise<UpdateStatus> {
    if (!app.isPackaged) {
      this.set({ state: 'none', message: 'Update checks run in packaged builds. This is a development build.' });
      return this.status;
    }
    this.init();
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      this.set({
        state: 'error',
        message: error instanceof Error ? error.message : 'Could not reach the update server.',
      });
    }
    return this.status;
  }

  async download(): Promise<void> {
    if (!app.isPackaged) return;
    this.init();
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      this.set({ state: 'error', message: error instanceof Error ? error.message : 'The update download failed.' });
    }
  }

  install(): void {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(false, true);
  }

  autoCheck() {
    if (!app.isPackaged) return;
    this.init();
    void autoUpdater.checkForUpdates().catch(() => {});
  }
}
