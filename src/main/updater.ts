import { app, net, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { createHash } from 'node:crypto';
import { open, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { UpdateStatus } from '../shared/types';
import { isNewerVersion, parseUpdateFeed, pickMacDmg, releaseDownloadUrl, type UpdateFile } from './updateFeed';

type Emit = (status: UpdateStatus) => void;

interface Updater {
  init(): void;
  getStatus(): UpdateStatus;
  check(): Promise<UpdateStatus>;
  download(): Promise<void>;
  install(): void;
  autoCheck(): void;
}

/**
 * The Windows and Linux build uses electron-updater. Its downloads are
 * signature-checked by the platform and the app is signed for those targets.
 */
class ElectronUpdater implements Updater {
  private status: UpdateStatus = { state: 'idle' };
  private started = false;

  constructor(private emit: Emit) {}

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

/**
 * macOS builds are ad-hoc signed, so Squirrel.Mac cannot validate an update
 * bundle and refuses to install it. This updater downloads the normal disk
 * image, checks its published SHA-512, and opens the installer. The player
 * drags WorldLens into Applications, which is the supported path for an app
 * without an Apple Developer ID.
 */
class MacUpdater implements Updater {
  private status: UpdateStatus = { state: 'idle' };
  private started = false;
  private feedVersion: string | null = null;
  private asset: UpdateFile | null = null;
  private installer: string | null = null;
  private downloading = false;

  constructor(private emit: Emit) {}

  init() {
    this.started = true;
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
    if (this.downloading) return this.status;
    this.set({ state: 'checking' });
    try {
      const response = await this.fetchWithTimeout(
        `https://github.com/KrazyCone/WorldLens/releases/latest/download/latest-mac.yml?t=${Date.now()}`,
      );
      if (!response.ok) throw new Error(`The update server answered ${response.status}.`);
      const feed = parseUpdateFeed(await response.text());
      if (!feed) throw new Error('The update metadata could not be read.');
      if (!isNewerVersion(feed.version, app.getVersion())) {
        this.set({ state: 'none', message: 'You are on the latest build.' });
        return this.status;
      }
      const asset = pickMacDmg(feed, process.arch);
      if (!asset) throw new Error('The new release has no macOS disk image.');
      this.feedVersion = feed.version;
      this.asset = asset;
      this.set({
        state: 'available',
        version: feed.version,
        manual: true,
        message: 'Download the new disk image, then drag WorldLens into Applications.',
      });
    } catch (error) {
      this.set({
        state: 'error',
        message: error instanceof Error ? error.message : 'Could not reach the update server.',
      });
    }
    return this.status;
  }

  async download(): Promise<void> {
    if (!app.isPackaged || !this.asset || !this.feedVersion) return;
    if (this.downloading) return;
    this.downloading = true;
    const target = path.join(app.getPath('temp'), `WorldLens-${this.feedVersion}-${process.arch}.dmg`);
    this.installer = target;
    try {
      this.set({ state: 'downloading', version: this.feedVersion, percent: 0, manual: true });
      const response = await this.fetchWithTimeout(releaseDownloadUrl(this.feedVersion, this.asset.url));
      if (!response.ok || !response.body) throw new Error(`The update download failed (${response.status}).`);
      const total = Number(response.headers.get('content-length')) || this.asset.size || 0;
      const file = await open(target, 'w');
      const hash = createHash('sha512');
      let received = 0;
      let lastPercent = -1;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          received += value.byteLength;
          hash.update(value);
          // Write every byte. A FileHandle write may be short, and an open
          // stream could hang on a full disk instead of reaching the error
          // handler below.
          let offset = 0;
          while (offset < value.byteLength) {
            const { bytesWritten } = await file.write(value, offset, value.byteLength - offset);
            if (!bytesWritten) throw new Error('The update download could not be written to disk.');
            offset += bytesWritten;
          }
          const percent = total > 0 ? Math.min(0.99, received / total) : 0;
          if (percent - lastPercent >= 0.01) {
            lastPercent = percent;
            this.set({ state: 'downloading', version: this.feedVersion!, percent, manual: true });
          }
        }
      } finally {
        await file.close();
      }
      const info = await stat(target);
      if (this.asset.size && info.size !== this.asset.size) {
        throw new Error('The downloaded update was incomplete. Try again.');
      }
      if (this.asset.sha512) {
        const digest = hash.digest('base64');
        if (digest !== this.asset.sha512) {
          throw new Error('The update checksum did not match. Download it from the release page.');
        }
      }
      this.set({
        state: 'ready',
        version: this.feedVersion,
        percent: 1,
        manual: true,
        message: 'The installer is ready. Open it, then drag WorldLens into Applications.',
      });
    } catch (error) {
      await rm(target, { force: true }).catch(() => undefined);
      this.installer = null;
      this.set({
        state: 'error',
        message: error instanceof Error ? error.message : 'The update download failed.',
      });
    } finally {
      this.downloading = false;
    }
  }

  install(): void {
    if (!this.installer) return;
    void shell.openPath(this.installer).then((failure) => {
      if (failure) {
        this.set({ state: 'error', message: failure, manual: true });
      } else {
        this.set({
          state: 'ready',
          version: this.feedVersion ?? undefined,
          percent: 1,
          manual: true,
          message: 'Installer opened. Drag WorldLens into Applications to replace the old copy.',
        });
      }
    });
  }

  autoCheck() {
    void this.check().catch(() => {});
  }

  private async fetchWithTimeout(url: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      return await net.fetch(url, { redirect: 'follow', signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Platform-selecting facade used by the main process. */
export class UpdateService implements Updater {
  private impl: Updater;

  constructor(emit: Emit) {
    this.impl = process.platform === 'darwin' ? new MacUpdater(emit) : new ElectronUpdater(emit);
  }

  init() {
    this.impl.init();
  }

  getStatus() {
    return this.impl.getStatus();
  }

  check() {
    return this.impl.check();
  }

  download() {
    return this.impl.download();
  }

  install() {
    this.impl.install();
  }

  autoCheck() {
    this.impl.autoCheck();
  }
}
