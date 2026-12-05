/// <reference lib="webworker" />
/**
 * Paints one 256x256 sample tile of the seed map. The samples are at the
 * generator's native 1:4 scale, so a tile covers 1024x1024 blocks. This worker
 * only turns numbers into pixels; generation happens in the engine worker.
 */

interface PaintMessage {
  type: 'paint';
  id: number;
  width: number;
  height: number;
  biomes: Int32Array;
  heights: Float32Array | null;
  colors: Uint8Array;
  style: 'minecraft' | 'terrain';
  showBiomes: boolean;
  showHeight: boolean;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

const SEA_LEVEL = 62;
const WATER: [number, number, number] = [42, 88, 186];

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

async function paint(message: PaintMessage) {
  const { width, height, biomes, heights, colors, style, showBiomes, showHeight } = message;
  const image = new ImageData(width, height);
  const data = image.data;
  const terrain = style === 'terrain';
  const relief = terrain ? 0.07 : 0.035;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const biome = biomes[index];
      let r = 26;
      let g = 30;
      let b = 36;

      if (showBiomes && biome >= 0) {
        const p = biome * 3;
        r = colors[p] || 74;
        g = colors[p + 1] || 82;
        b = colors[p + 2] || 64;
      } else if (!showBiomes) {
        r = 58;
        g = 64;
        b = 72;
      }

      const h = heights ? heights[index] : null;
      const underwater = h !== null && h < SEA_LEVEL;

      if (underwater) {
        const depth = clamp((SEA_LEVEL - (h as number)) / 40, 0, 1);
        const t = terrain ? 0.55 + depth * 0.25 : 0.5;
        r = mix(r, WATER[0], t);
        g = mix(g, WATER[1], t);
        b = mix(b, WATER[2], t);
      }

      if (showHeight && heights) {
        const left = heights[index - (x > 0 ? 1 : 0)];
        const right = heights[index + (x < width - 1 ? 1 : 0)];
        const up = heights[index - (y > 0 ? width : 0)];
        const down = heights[index + (y < height - 1 ? width : 0)];
        let shade = 1 + (left - right) * relief + (up - down) * relief;
        const altitude = (((h as number) - 63) / 180) * (terrain ? 0.9 : 0.45);
        shade = clamp(shade + altitude, 0.5, 1.42);
        if (underwater) shade = Math.min(shade, 1.04);
        r = clamp(r * shade, 0, 255);
        g = clamp(g * shade, 0, 255);
        b = clamp(b * shade, 0, 255);
      }

      if (!showBiomes && showHeight && heights) {
        const shade = clamp(0.35 + ((h as number) + 64) / 384, 0.2, 1);
        r = 150 * shade;
        g = 158 * shade;
        b = 168 * shade;
      }

      const p = index * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }

  return createImageBitmap(image);
}

scope.onmessage = async (event: MessageEvent<PaintMessage>) => {
  const message = event.data;
  if (message.type !== 'paint') return;
  try {
    const bitmap = await paint(message);
    scope.postMessage({ type: 'painted', id: message.id, bitmap }, [bitmap]);
  } catch (error) {
    scope.postMessage({
      type: 'paint-error',
      id: message.id,
      error: error instanceof Error ? error.message : 'Tile painting failed.',
    });
  }
};
