import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dimension } from '../../../shared/types';
import { isOreBlock, normalizeBlockName } from '../../world/blocks';
import { provider } from '../../world/provider';
import { buildHit, dedupeHits, hitFromRaw } from './normalize';
import type { Hit, ScanRequest, ScanState } from './types';

const MAX_HITS = 60_000;

const initialState: ScanState = {
  status: 'idle',
  progress: 0,
  hits: [],
  truncated: false,
  elapsedMs: 0,
};

async function scanImportedVolume(
  request: ScanRequest,
  onProgress: (value: number) => void,
  isCancelled: () => boolean,
): Promise<{ hits: Hit[]; truncated: boolean }> {
  const wanted = new Set(request.blocks.map((entry) => normalizeBlockName(entry.block)));
  const centreChunkX = Math.floor(request.centerX / 16);
  const centreChunkZ = Math.floor(request.centerZ / 16);
  const radius = Math.max(1, Math.min(request.radiusChunks, 8));
  const total = (radius * 2 + 1) ** 2;
  const hits: Hit[] = [];
  let processed = 0;
  let truncated = false;

  for (let dx = -radius; dx <= radius && !isCancelled() && !truncated; dx++) {
    for (let dz = -radius; dz <= radius && !isCancelled() && !truncated; dz++) {
      const cx = centreChunkX + dx;
      const cz = centreChunkZ + dz;
      const volume = await provider().chunkVolume?.(cx, cz);
      if (volume) {
        const matches = new Map<number, string>();
        for (let index = 0; index < volume.palette.length; index++) {
          const base = normalizeBlockName(volume.palette[index]);
          if (wanted.has(base)) matches.set(index, base);
        }
        if (matches.size) {
          for (let column = 0; column < 256 && !truncated; column++) {
            const x = cx * 16 + (column >> 4);
            const z = cz * 16 + (column & 15);
            const distance = Math.hypot(x - request.centerX, z - request.centerZ);
            if (distance < request.minDistance || distance > request.maxDistance) continue;
            const offset = column * volume.height;
            for (let localY = 0; localY < volume.height; localY++) {
              const block = matches.get(volume.indices[offset + localY]);
              if (block === undefined) continue;
              const y = volume.minY + localY;
              if (y < request.minY || y > request.maxY) continue;
              hits.push(buildHit({ block, x, y, z, verified: true, distance }));
              if (hits.length >= MAX_HITS) {
                truncated = true;
                break;
              }
            }
          }
        }
      }
      processed++;
      onProgress(processed / total);
    }
  }
  return { hits, truncated };
}

export interface OreScan {
  state: ScanState;
  start: (request: ScanRequest) => Promise<void>;
  cancel: () => void;
  reset: () => void;
}

export function useOreScan(): OreScan {
  const [state, setState] = useState<ScanState>(initialState);
  const runId = useRef(0);
  const started = useRef(0);

  const start = useCallback(async (request: ScanRequest) => {
    const id = ++runId.current;
    started.current = performance.now();
    setState({ ...initialState, status: 'scanning', request });
    const isCancelled = () => runId.current !== id;
    const onProgress = (progress: number) => {
      if (isCancelled()) return;
      setState((current) => ({ ...current, progress: Math.max(0, Math.min(1, progress)) }));
    };

    try {
      let hits: Hit[] = [];
      let truncated = false;

      if (request.kind === 'seed') {
        const engineOres = [...new Set(request.blocks.flatMap((entry) => entry.engineIds))];
        if (!engineOres.length) {
          throw new Error('Those blocks have no generation rule for this Minecraft version.');
        }
        const raw = await provider().ores(
          {
            ores: engineOres,
            dimension: request.dimension,
            centerX: request.centerX,
            centerZ: request.centerZ,
            radiusChunks: request.radiusChunks,
            minY: request.minY,
            maxY: request.maxY,
            minDistance: request.minDistance,
            maxDistance: request.maxDistance,
          },
          onProgress,
        );
        hits = dedupeHits(raw.map((entry) => hitFromRaw(entry, 'seed')));
        if (hits.length > MAX_HITS) {
          hits = hits.slice(0, MAX_HITS);
          truncated = true;
        }
      } else if (request.blocks.every((entry) => isOreBlock(entry.block))) {
        const raw = await provider().ores(
          {
            ores: request.blocks.map((entry) => normalizeBlockName(entry.block)),
            dimension: request.dimension,
            centerX: request.centerX,
            centerZ: request.centerZ,
            radiusChunks: Math.min(request.radiusChunks, 12),
            minY: request.minY,
            maxY: request.maxY,
            minDistance: request.minDistance,
            maxDistance: request.maxDistance,
          },
          onProgress,
        );
        hits = dedupeHits(raw.map((entry) => hitFromRaw(entry, 'import')));
      } else {
        const result = await scanImportedVolume(request, onProgress, isCancelled);
        hits = dedupeHits(result.hits);
        truncated = result.truncated;
      }

      if (isCancelled()) return;
      hits.sort((a, b) => a.distance - b.distance);
      setState({
        status: 'done',
        progress: 1,
        hits,
        truncated,
        elapsedMs: performance.now() - started.current,
        request,
      });
    } catch (error) {
      if (isCancelled()) return;
      setState({
        status: 'error',
        progress: 0,
        hits: [],
        truncated: false,
        elapsedMs: performance.now() - started.current,
        request,
        error: error instanceof Error ? error.message : 'The scan failed.',
      });
    }
  }, []);

  const cancel = useCallback(() => {
    runId.current++;
    setState((current) => ({ ...current, status: current.hits.length ? 'done' : 'idle', progress: 0 }));
  }, []);

  const reset = useCallback(() => {
    runId.current++;
    setState(initialState);
  }, []);

  useEffect(() => () => void (runId.current++), []);

  return { state, start, cancel, reset };
}

export const Y_PRESETS: Record<Dimension, { id: string; label: string; minY: number; maxY: number }[]> = {
  overworld: [
    { id: 'diamond', label: 'Diamond band', minY: -64, maxY: 16 },
    { id: 'iron', label: 'Iron band', minY: -64, maxY: 72 },
    { id: 'deep', label: 'Deepslate', minY: -64, maxY: 0 },
    { id: 'all', label: 'Full world', minY: -64, maxY: 320 },
  ],
  nether: [
    { id: 'debris', label: 'Debris band', minY: 8, maxY: 22 },
    { id: 'low', label: 'Lower nether', minY: 0, maxY: 64 },
    { id: 'all', label: 'Full nether', minY: 0, maxY: 256 },
  ],
  end: [{ id: 'all', label: 'Full end', minY: 0, maxY: 256 }],
};

export function worldYRange(dimension: Dimension) {
  return dimension === 'overworld' ? { minY: -64, maxY: 320 } : { minY: 0, maxY: 256 };
}
