/// <reference lib="webworker" />
/**
 * Paints one 64 x 64 seed map tile with `paintMapTile`.
 * Biome sampling and heights happen in the engine worker; this worker only
 * turns the samples into pixels.
 */
import type { Dimension } from '../../../shared/types';
import { buildMapPalette, paintMapTile, type MapPalette } from './mapPalette';

interface InitMessage {
  type: 'init';
  biomeNames: string[];
}

interface PaintMessage {
  type: 'paint';
  id: number;
  size: number;
  dimension: Dimension;
  biomes: Int32Array;
  heights: Float32Array | null;
  heightGrid: number;
}

type Incoming = InitMessage | PaintMessage;

const scope = self as unknown as DedicatedWorkerGlobalScope;
let palette: MapPalette = { colors: [] };

scope.onmessage = async (event: MessageEvent<Incoming>) => {
  const message = event.data;
  if (message.type === 'init') {
    palette = buildMapPalette(message.biomeNames);
    return;
  }
  if (message.type !== 'paint') return;
  try {
    const pixels = paintMapTile(
      palette,
      message.biomes,
      message.heights,
      message.heightGrid,
      message.size,
      message.dimension,
    );
    const image = new ImageData(pixels, message.size, message.size);
    const bitmap = await createImageBitmap(image);
    scope.postMessage({ type: 'painted', id: message.id, bitmap }, [bitmap]);
  } catch (error) {
    scope.postMessage({
      type: 'paint-error',
      id: message.id,
      error: error instanceof Error ? error.message : 'Tile painting failed.',
    });
  }
};
