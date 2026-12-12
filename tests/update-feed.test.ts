import { describe, expect, it } from 'vitest';
import { isNewerVersion, parseUpdateFeed, pickMacDmg, releaseDownloadUrl } from '../src/main/updateFeed';

const FEED = `version: 0.1.3
files:
  - url: WorldLens-0.1.3-mac-x64.zip
    sha512: abc
    size: 10
  - url: WorldLens-0.1.3-mac-arm64.dmg
    sha512: def=
    size: 20
path: WorldLens-0.1.3-mac-x64.zip
sha512: abc
`;

describe('update feed', () => {
  it('reads the version and downloadable files', () => {
    const feed = parseUpdateFeed(FEED);
    expect(feed?.version).toBe('0.1.3');
    expect(feed?.files).toHaveLength(2);
    expect(feed?.files[1]).toEqual({ url: 'WorldLens-0.1.3-mac-arm64.dmg', sha512: 'def=', size: 20 });
  });

  it('selects the disk image for the running architecture', () => {
    const feed = parseUpdateFeed(FEED)!;
    expect(pickMacDmg(feed, 'arm64')?.url).toContain('arm64.dmg');
    expect(pickMacDmg(feed, 'x64')).toBeNull();
  });

  it('compares versions without downgrading a release', () => {
    expect(isNewerVersion('0.1.3', '0.1.1')).toBe(true);
    expect(isNewerVersion('0.1.1', '0.1.1')).toBe(false);
    expect(isNewerVersion('0.1.0', '0.1.1')).toBe(false);
    expect(isNewerVersion('0.2', '0.10')).toBe(false);
    expect(isNewerVersion('1.0.0', '1.0.0-beta')).toBe(true);
  });

  it('builds an encoded release URL', () => {
    expect(releaseDownloadUrl('0.1.3', 'WorldLens 0.1.3.dmg')).toContain('/download/v0.1.3/');
    expect(releaseDownloadUrl('0.1.3', 'WorldLens 0.1.3.dmg')).toContain('WorldLens%200.1.3.dmg');
  });
});
