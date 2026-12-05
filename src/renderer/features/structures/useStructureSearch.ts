import { useCallback, useRef, useState } from 'react';
import type { Dimension, StructureMarker } from '../../../shared/types';
import { STRUCTURE_BY_KEY } from '../../../shared/structures';
import { provider } from '../../world/provider';

export type ScanStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

export interface ScanParams {
  dimension: Dimension;
  centerX: number;
  centerZ: number;
  radiusBlocks: number;
  types: number[];
  limit?: number;
  enrichLimit?: number;
}

interface ScanResult {
  status: ScanStatus;
  results: StructureMarker[];
  progress: number;
  error: string | null;
  elapsedMs: number;
  run: (params: ScanParams) => Promise<StructureMarker[]>;
  cancel: () => void;
  biomeFor: (marker: StructureMarker) => Promise<string | null>;
}

const BIOME_CONCURRENCY = 6;

export function useStructureSearch(): ScanResult {
  const [status, setStatus] = useState<ScanStatus>('idle');
  const [results, setResults] = useState<StructureMarker[]>([]);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const tokenRef = useRef(0);
  const biomeCache = useRef(new Map<string, string>());

  const cancel = useCallback(() => {
    tokenRef.current += 1;
    setStatus('cancelled');
    setProgress(0);
  }, []);

  const biomeFor = useCallback(async (marker: StructureMarker) => {
    const key = `${marker.dimension}:${marker.x},${marker.z}`;
    const cached = biomeCache.current.get(key);
    if (cached) return cached;
    try {
      const hint = STRUCTURE_BY_KEY.get(marker.key)?.yHint;
      const sampleY = marker.y ?? hint ?? (marker.dimension === 'overworld' ? 63 : 32);
      const biome = await provider().biomeAt(marker.dimension, marker.x, sampleY, marker.z);
      if (biome?.name) {
        biomeCache.current.set(key, biome.name);
        return biome.name;
      }
    } catch {
      /* biome lookups are optional */
    }
    return null;
  }, []);

  const enrich = useCallback(
    async (list: StructureMarker[], token: number, limit: number) => {
      const subset = list.slice(0, Math.max(0, limit));
      if (!subset.length) return;
      const found = new Map<string, string>();
      let cursor = 0;
      const workers = Array.from({ length: BIOME_CONCURRENCY }, async () => {
        while (cursor < subset.length) {
          if (token !== tokenRef.current) return;
          const marker = subset[cursor++];
          const name = await biomeFor(marker);
          if (name) found.set(marker.id, name);
        }
      });
      await Promise.all(workers);
      if (token !== tokenRef.current || found.size === 0) return;
      setResults((previous) =>
        previous.map((marker) => (found.has(marker.id) && marker.biome !== found.get(marker.id) ? { ...marker, biome: found.get(marker.id) } : marker)),
      );
    },
    [biomeFor],
  );

  const run = useCallback(
    async (params: ScanParams) => {
      const token = ++tokenRef.current;
      setStatus('running');
      setError(null);
      setProgress(0);
      setResults([]);
      setElapsedMs(0);
      const started = performance.now();
      try {
        const list = await provider().structures(
          {
            dimension: params.dimension,
            types: params.types,
            centerX: params.centerX,
            centerZ: params.centerZ,
            radiusBlocks: params.radiusBlocks,
            limit: params.limit ?? 1500,
          },
          (value) => {
            if (token === tokenRef.current) setProgress(Math.max(0, Math.min(1, value)));
          },
        );
        if (token !== tokenRef.current) return [];
        const sorted = [...list].sort(
          (a, b) =>
            Math.hypot(a.x - params.centerX, a.z - params.centerZ) -
            Math.hypot(b.x - params.centerX, b.z - params.centerZ),
        );
        setResults(sorted);
        setStatus('done');
        setProgress(1);
        setElapsedMs(performance.now() - started);
        void enrich(sorted, token, params.enrichLimit ?? 220);
        return sorted;
      } catch (caught) {
        if (token !== tokenRef.current) return [];
        setStatus('error');
        setError(caught instanceof Error ? caught.message : 'The structure search failed.');
        setProgress(0);
        return [];
      }
    },
    [enrich],
  );

  return { status, results, progress, error, elapsedMs, run, cancel, biomeFor };
}
