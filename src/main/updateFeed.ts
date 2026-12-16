export interface UpdateFile {
  url: string;
  sha512?: string;
  size?: number;
}

export interface UpdateFeed {
  version: string;
  files: UpdateFile[];
}

/** Parse the small `latest-mac.yml` file electron-builder publishes. */
export function parseUpdateFeed(text: string): UpdateFeed | null {
  const lines = text.split(/\r?\n/);
  let version = '';
  const files: UpdateFile[] = [];
  let current: UpdateFile | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('version:')) version = unquote(line.slice(8).trim());
    else if (line.startsWith('- url:')) {
      if (current) files.push(current);
      current = { url: unquote(line.slice(6).trim()) };
    } else if (line.startsWith('path:') || line.startsWith('releaseDate:')) {
      if (current) files.push(current);
      current = null;
    }
    else if (current && line.startsWith('sha512:')) current.sha512 = unquote(line.slice(7).trim());
    else if (current && line.startsWith('size:')) current.size = Number(line.slice(5).trim()) || undefined;
  }
  if (current) files.push(current);
  if (!version || !files.length) return null;
  return { version, files };
}

function unquote(value: string): string {
  return value.replace(/^['"]|['"]$/g, '');
}

/** Numeric version comparison. A pre-release is older than its release. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const clean = (value: string) => value.trim().replace(/^v/i, '');
  const a = clean(candidate);
  const b = clean(current);
  if (a === b) return false;
  const aPre = a.includes('-');
  const bPre = b.includes('-');
  const aParts = a.split('-')[0].split('.').map((part) => Number.parseInt(part, 10) || 0);
  const bParts = b.split('-')[0].split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const left = aParts[i] ?? 0;
    const right = bParts[i] ?? 0;
    if (left !== right) return left > right;
  }
  return bPre && !aPre;
}

export function pickMacDmg(feed: UpdateFeed, arch: string): UpdateFile | null {
  const wanted = arch === 'arm64' ? 'arm64' : 'x64';
  const dmgs = feed.files.filter((file) => /\.dmg$/i.test(file.url));
  return dmgs.find((file) => file.url.toLowerCase().includes(`-${wanted}.`)) ?? null;
}

export function releaseDownloadUrl(version: string, file: string): string {
  return `https://github.com/KrazyCone/WorldLens/releases/download/v${encodeURIComponent(version)}/${encodeURIComponent(file)}`;
}
