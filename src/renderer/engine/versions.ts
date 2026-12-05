import { useEffect, useState } from 'react';
import { engine, type VersionInfo } from './client';

let cache: VersionInfo[] | null = null;
let pending: Promise<VersionInfo[]> | null = null;
let failed: string | null = null;

export const FALLBACK_VERSIONS: VersionInfo[] = [
  { name: '1.21.9', id: 31, hasTerrain: true },
  { name: '1.21.6', id: 30, hasTerrain: true },
  { name: '1.21.5', id: 29, hasTerrain: true },
  { name: '1.21.4', id: 28, hasTerrain: true },
  { name: '1.21.1', id: 26, hasTerrain: true },
  { name: '1.20.6', id: 25, hasTerrain: true },
  { name: '1.19.4', id: 24, hasTerrain: true },
  { name: '1.18.2', id: 22, hasTerrain: true },
  { name: '1.17.1', id: 21, hasTerrain: false },
  { name: '1.16.5', id: 20, hasTerrain: false },
];

export function loadVersions(): Promise<VersionInfo[]> {
  if (cache) return Promise.resolve(cache);
  if (pending) return pending;
  pending = engine()
    .versions()
    .then((versions) => {
      cache = versions;
      return versions;
    })
    .catch((error: unknown) => {
      failed = error instanceof Error ? error.message : 'Could not load Minecraft versions.';
      throw new Error(failed);
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function useVersions() {
  const [versions, setVersions] = useState<VersionInfo[]>(cache ?? []);
  const [error, setError] = useState<string | null>(failed);
  useEffect(() => {
    if (cache) return;
    let alive = true;
    loadVersions()
      .then((list) => alive && setVersions(list))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);
  return { versions, error };
}
