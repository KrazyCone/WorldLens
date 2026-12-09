/**
 * Procedural block textures. These are drawn from code, never copied from the
 * game: the app only reads Mojang's files from the user's own installation at
 * runtime. `minecraft` aims at the vanilla look, `worldlens` is the original
 * flat texture set.
 */
export const TILE = 16;

export type FallbackStyle = 'minecraft' | 'worldlens';

type Rgb = [number, number, number];

/** Small pixel canvas with the helpers the tile painters need. */
class Tile {
  readonly data: ImageData;

  constructor(width: number, height: number) {
    this.data = new ImageData(width, height);
  }

  set(x: number, y: number, color: Rgb, alpha = 255) {
    if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
    const index = (y * TILE + x) * 4;
    this.data.data[index] = color[0];
    this.data.data[index + 1] = color[1];
    this.data.data[index + 2] = color[2];
    this.data.data[index + 3] = alpha;
  }

  get(x: number, y: number): Rgb {
    const index = ((y + TILE) % TILE) * TILE * 4 + ((x + TILE) % TILE) * 4;
    return [this.data.data[index], this.data.data[index + 1], this.data.data[index + 2]];
  }

  alphaAt(x: number, y: number): number {
    return this.data.data[y * TILE * 4 + x * 4 + 3];
  }

  fill(color: Rgb, alpha = 255) {
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) this.set(x, y, color, alpha);
  }

  clear() {
    this.data.data.fill(0);
  }

  /** Convert to a bright greyscale image so a biome tint can colour it. */
  toTintGrey() {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const index = (y * TILE + x) * 4;
        if (this.data.data[index + 3] === 0) continue;
        const [r, g, b] = this.get(x, y);
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const value = Math.round(196 + (Math.max(0, Math.min(255, luma)) / 255) * 59);
        this.data.data[index] = value;
        this.data.data[index + 1] = value;
        this.data.data[index + 2] = value;
      }
    }
  }
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function rng(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shade(color: Rgb, factor: number): Rgb {
  return [
    Math.max(0, Math.min(255, Math.round(color[0] * factor))),
    Math.max(0, Math.min(255, Math.round(color[1] * factor))),
    Math.max(0, Math.min(255, Math.round(color[2] * factor))),
  ];
}

/** Fine pixel noise, the base of nearly every Minecraft block. */
function grain(tile: Tile, rand: () => number, base: Rgb, amount = 0.14) {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      tile.set(x, y, shade(base, 1 - amount + rand() * amount * 2));
    }
  }
}

function specks(tile: Tile, rand: () => number, color: Rgb, count: number, alpha = 255) {
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * TILE);
    const y = Math.floor(rand() * TILE);
    tile.set(x, y, color, alpha);
  }
}

function blobs(tile: Tile, rand: () => number, color: Rgb, count: number, size = 2) {
  for (let i = 0; i < count; i++) {
    const cx = Math.floor(rand() * TILE);
    const cy = Math.floor(rand() * TILE);
    const radius = 1 + Math.floor(rand() * size);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius + 0.5) continue;
        if (rand() < 0.18) continue;
        tile.set((cx + dx + TILE) % TILE, (cy + dy + TILE) % TILE, shade(color, 0.86 + rand() * 0.28));
      }
    }
  }
}

const WOOD_TONES: Record<string, { bark: Rgb; dark: Rgb; ring: Rgb; plank: Rgb }> = {
  oak: { bark: [118, 94, 57], dark: [86, 66, 39], ring: [176, 146, 96], plank: [162, 130, 78] },
  spruce: { bark: [77, 55, 30], dark: [55, 38, 20], ring: [116, 88, 52], plank: [114, 84, 48] },
  birch: { bark: [216, 215, 210], dark: [166, 164, 155], ring: [198, 190, 160], plank: [192, 175, 121] },
  jungle: { bark: [104, 79, 44], dark: [74, 54, 29], ring: [158, 126, 79], plank: [160, 115, 80] },
  acacia: { bark: [110, 88, 66], dark: [78, 61, 44], ring: [166, 126, 82], plank: [168, 90, 50] },
  dark_oak: { bark: [60, 44, 26], dark: [41, 30, 17], ring: [108, 82, 48], plank: [66, 43, 20] },
  mangrove: { bark: [104, 58, 46], dark: [75, 41, 32], ring: [150, 92, 72], plank: [117, 54, 48] },
  cherry: { bark: [54, 33, 39], dark: [38, 22, 27], ring: [104, 66, 72], plank: [226, 178, 172] },
};

const WOOL_TONES: Record<string, Rgb> = {
  white: [233, 236, 236],
  orange: [240, 118, 19],
  magenta: [189, 68, 179],
  light_blue: [58, 175, 217],
  yellow: [248, 198, 39],
  lime: [112, 185, 25],
  pink: [237, 141, 172],
  gray: [62, 68, 71],
  light_gray: [142, 142, 134],
  cyan: [21, 137, 145],
  purple: [121, 42, 172],
  blue: [53, 57, 157],
  brown: [114, 71, 40],
  green: [84, 109, 27],
  red: [161, 39, 34],
  black: [20, 21, 25],
};

const ORE_TONES: Record<string, Rgb> = {
  coal: [38, 38, 38],
  iron: [196, 160, 132],
  copper: [196, 106, 74],
  gold: [248, 208, 66],
  redstone: [190, 34, 30],
  lapis: [38, 82, 190],
  diamond: [96, 228, 224],
  emerald: [36, 196, 90],
};

function drawStoneLike(tile: Tile, rand: () => number, base: Rgb, dark: Rgb, light: Rgb) {
  grain(tile, rand, base, 0.12);
  specks(tile, rand, dark, 16);
  specks(tile, rand, light, 9);
}

function drawLeaves(tile: Tile, rand: () => number, base: Rgb) {
  tile.clear();
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const cluster = Math.sin(x * 1.7 + y * 0.6) + Math.cos(y * 1.9 - x * 0.4);
      if (cluster < -0.75 && rand() < 0.75) continue;
      if (rand() < 0.1) continue;
      tile.set(x, y, shade(base, 0.78 + rand() * 0.44));
    }
  }
  // A few visible gaps, like the vanilla leaf texture.
  for (let i = 0; i < 9; i++) {
    const x = Math.floor(rand() * TILE);
    const y = Math.floor(rand() * TILE);
    tile.set(x, y, [0, 0, 0], 0);
    if (rand() < 0.4) tile.set((x + 1) % TILE, y, [0, 0, 0], 0);
  }
}

function drawLogSide(tile: Tile, rand: () => number, tone: { bark: Rgb; dark: Rgb }) {
  grain(tile, rand, tone.bark, 0.1);
  for (let x = 0; x < TILE; x++) {
    if (x % 4 !== 0 && rand() > 0.3) continue;
    for (let y = 0; y < TILE; y++) {
      if (rand() < 0.15) continue;
      tile.set(x, y, shade(tone.dark, 0.9 + rand() * 0.3));
    }
  }
  specks(tile, rand, shade(tone.bark, 1.22), 12);
}

function drawLogTop(tile: Tile, rand: () => number, tone: { ring: Rgb; dark: Rgb; bark: Rgb }) {
  const center = 7.5;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const distance = Math.hypot(x - center, y - center);
      const ring = Math.sin(distance * 2.1) > 0 ? tone.ring : tone.dark;
      tile.set(x, y, shade(ring, 0.94 + rand() * 0.16));
    }
  }
  for (let i = 0; i < TILE; i++) {
    tile.set(i, 0, shade(tone.bark, 1.05));
    tile.set(i, 15, shade(tone.bark, 0.94));
    tile.set(0, i, shade(tone.bark, 0.98));
    tile.set(15, i, shade(tone.bark, 1.02));
  }
}

function drawPlanks(tile: Tile, rand: () => number, base: Rgb) {
  const seam = shade(base, 0.62);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let color = shade(base, 0.94 + rand() * 0.12);
      if (y % 4 === 3) color = seam;
      else if (rand() < 0.08) color = shade(base, 0.86);
      tile.set(x, y, color);
    }
  }
  // Straight grain streaks.
  for (let board = 0; board < 4; board++) {
    const top = board * 4;
    for (let i = 0; i < 3; i++) {
      const y = top + 1 + Math.floor(rand() * 2);
      const start = Math.floor(rand() * TILE);
      const length = 2 + Math.floor(rand() * 6);
      for (let x = 0; x < length; x++) {
        tile.set((start + x) % TILE, y, shade(base, 0.88 + rand() * 0.18));
      }
    }
    // Board end joint.
    const joint = Math.floor(rand() * TILE);
    for (let y = top; y < top + 3; y++) tile.set(joint, y, seam);
  }
}

function drawBricks(tile: Tile, rand: () => number, brick: Rgb, mortar: Rgb) {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const row = Math.floor(y / 4);
      const offset = row % 2 === 0 ? 0 : 4;
      const inMortar = y % 4 === 3 || (x + offset) % 8 === 0;
      tile.set(x, y, inMortar ? mortar : shade(brick, 0.9 + rand() * 0.2));
    }
  }
}

function drawOre(tile: Tile, rand: () => number, deep: boolean, ore: string) {
  const base: Rgb = deep ? [82, 82, 86] : [128, 128, 128];
  drawStoneLike(tile, rand, base, shade(base, 0.82), shade(base, 1.16));
  const tone = ORE_TONES[ore] ?? [220, 220, 220];
  blobs(tile, rand, tone, 3, 2);
  specks(tile, rand, shade(tone, 1.25), 5);
}

function drawMinecraftTile(tile: Tile, key: string, rand: () => number) {
  // Ores first: they are stone or deepslate with a mineral cluster on top.
  const oreMatch = key.match(/^(?:deepslate_)?([a-z]+)_ore$/);
  if (oreMatch && ORE_TONES[oreMatch[1]]) {
    drawOre(tile, rand, key.startsWith('deepslate'), oreMatch[1]);
    return;
  }

  if (/_wool$/.test(key)) {
    const tone = WOOL_TONES[key.replace(/_wool$/, '')] ?? [220, 220, 220];
    grain(tile, rand, tone, 0.07);
    specks(tile, rand, shade(tone, 0.94), 24);
    return;
  }

  if (/_leaves$/.test(key)) {
    const wood = key.replace(/_leaves$/, '');
    const tone = WOOD_TONES[wood] ?? WOOD_TONES.oak;
    drawLeaves(tile, rand, wood === 'birch' ? [120, 152, 88] : shade(tone.ring, 0.5));
    return;
  }

  if (/_planks$/.test(key)) {
    const wood = key.replace(/_planks$/, '');
    drawPlanks(tile, rand, (WOOD_TONES[wood] ?? WOOD_TONES.oak).plank);
    return;
  }

  const logTop = key.match(/^([a-z_]+)_(?:log|stem)_top$/);
  if (logTop) {
    drawLogTop(tile, rand, WOOD_TONES[logTop[1]] ?? WOOD_TONES.oak);
    return;
  }
  const logSide = key.match(/^([a-z_]+)_(?:log|stem)$/);
  if (logSide) {
    const tone = WOOD_TONES[logSide[1]] ?? WOOD_TONES.oak;
    drawLogSide(tile, rand, tone);
    return;
  }

  switch (key) {
    case 'grass_block_top':
      grain(tile, rand, [104, 164, 72], 0.16);
      specks(tile, rand, [128, 184, 92], 22);
      specks(tile, rand, [82, 132, 56], 18);
      return;
    case 'grass_block_side':
    case 'grass_side':
      grain(tile, rand, [134, 96, 67], 0.13);
      specks(tile, rand, [112, 78, 52], 14);
      for (let x = 0; x < TILE; x++) {
        const depth = 3 + Math.floor(rand() * 2);
        for (let y = 0; y < depth; y++) tile.set(x, y, shade([104, 164, 72], 0.86 + rand() * 0.3));
      }
      return;
    case 'grass_block_side_overlay':
    case 'grass_side_overlay':
      tile.clear();
      for (let x = 0; x < TILE; x++) {
        const depth = 2 + Math.floor(rand() * 2);
        for (let y = 0; y < depth; y++) tile.set(x, y, shade([110, 172, 76], 0.9 + rand() * 0.2));
      }
      return;
    case 'dirt':
      grain(tile, rand, [134, 96, 67], 0.15);
      specks(tile, rand, [106, 74, 50], 20);
      specks(tile, rand, [156, 116, 82], 10);
      return;
    case 'stone':
      drawStoneLike(tile, rand, [128, 128, 128], [108, 108, 108], [148, 148, 148]);
      return;
    case 'cobblestone':
    case 'mossy_cobblestone': {
      const mossy = key === 'mossy_cobblestone';
      grain(tile, rand, [116, 116, 116], 0.1);
      for (let i = 0; i < 9; i++) {
        const cx = Math.floor(rand() * TILE);
        const cy = Math.floor(rand() * TILE);
        const w = 2 + Math.floor(rand() * 3);
        const h = 2 + Math.floor(rand() * 2);
        const tone = shade([132, 132, 132], 0.82 + rand() * 0.36);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) tile.set((cx + x) % TILE, (cy + y) % TILE, tone);
      }
      specks(tile, rand, [86, 86, 86], 22);
      if (mossy) specks(tile, rand, [92, 116, 58], 34);
      return;
    }
    case 'stone_bricks':
    case 'end_stone_bricks':
      drawBricks(tile, rand, key === 'end_stone_bricks' ? [218, 224, 162] : [122, 122, 122], [86, 86, 86]);
      return;
    case 'nether_bricks':
      drawBricks(tile, rand, [52, 28, 33], [30, 16, 19]);
      return;
    case 'deepslate':
      grain(tile, rand, [80, 80, 85], 0.1);
      for (let x = 0; x < TILE; x += 3) {
        for (let y = 0; y < TILE; y++) if (rand() < 0.7) tile.set(x, y, [66, 66, 70]);
      }
      return;
    case 'deepslate_top':
    case 'cobbled_deepslate':
      drawStoneLike(tile, rand, [76, 76, 80], [58, 58, 62], [96, 96, 100]);
      return;
    case 'tuff':
      drawStoneLike(tile, rand, [108, 109, 102], [88, 89, 84], [128, 129, 120]);
      return;
    case 'sand':
      grain(tile, rand, [219, 207, 163], 0.08);
      specks(tile, rand, [203, 190, 146], 26);
      specks(tile, rand, [233, 222, 182], 12);
      return;
    case 'red_sand':
      grain(tile, rand, [190, 102, 33], 0.1);
      specks(tile, rand, [170, 88, 28], 22);
      return;
    case 'sandstone':
    case 'sandstone_top':
    case 'sandstone_bottom':
      grain(tile, rand, [216, 203, 155], 0.06);
      for (let y = 0; y < TILE; y++) {
        if (y % 5 === 4) for (let x = 0; x < TILE; x++) tile.set(x, y, [198, 184, 138]);
      }
      return;
    case 'red_sandstone':
    case 'red_sandstone_top':
    case 'red_sandstone_bottom':
      grain(tile, rand, [181, 97, 31], 0.07);
      for (let y = 0; y < TILE; y++) {
        if (y % 5 === 4) for (let x = 0; x < TILE; x++) tile.set(x, y, [158, 82, 26]);
      }
      return;
    case 'gravel':
      grain(tile, rand, [128, 124, 121], 0.14);
      blobs(tile, rand, [104, 100, 98], 6, 2);
      blobs(tile, rand, [150, 144, 140], 5, 1);
      return;
    case 'clay':
      grain(tile, rand, [160, 166, 179], 0.06);
      specks(tile, rand, [146, 152, 165], 18);
      return;
    case 'mud':
      grain(tile, rand, [60, 57, 60], 0.12);
      specks(tile, rand, [74, 70, 72], 16);
      return;
    case 'snow':
    case 'snow_block':
      grain(tile, rand, [243, 250, 252], 0.03);
      specks(tile, rand, [226, 238, 244], 18);
      return;
    case 'ice':
      grain(tile, rand, [145, 183, 253], 0.06);
      for (let i = 0; i < 4; i++) {
        const x = Math.floor(rand() * TILE);
        const y = Math.floor(rand() * TILE);
        for (let d = 0; d < 6; d++) tile.set((x + d) % TILE, (y + d) % TILE, [174, 208, 255]);
      }
      return;
    case 'packed_ice':
      grain(tile, rand, [141, 180, 250], 0.07);
      specks(tile, rand, [164, 198, 255], 20);
      return;
    case 'water_still':
      grain(tile, rand, [63, 118, 228], 0.08);
      for (let i = 0; i < 7; i++) {
        const y = Math.floor(rand() * TILE);
        const x = Math.floor(rand() * TILE);
        for (let d = 0; d < 4; d++) tile.set((x + d) % TILE, y, [86, 140, 243]);
      }
      return;
    case 'lava_still':
      grain(tile, rand, [207, 91, 19], 0.16);
      blobs(tile, rand, [248, 200, 40], 4, 2);
      blobs(tile, rand, [160, 52, 12], 3, 1);
      return;
    case 'bedrock':
      grain(tile, rand, [58, 58, 58], 0.25);
      blobs(tile, rand, [26, 26, 26], 6, 2);
      blobs(tile, rand, [96, 96, 96], 4, 1);
      return;
    case 'obsidian':
      grain(tile, rand, [24, 20, 34], 0.14);
      specks(tile, rand, [52, 38, 78], 18);
      return;
    case 'netherrack':
      grain(tile, rand, [104, 44, 42], 0.17);
      specks(tile, rand, [74, 28, 28], 22);
      specks(tile, rand, [132, 60, 54], 12);
      return;
    case 'soul_sand':
      grain(tile, rand, [84, 64, 52], 0.1);
      blobs(tile, rand, [62, 46, 38], 4, 1);
      return;
    case 'basalt_side':
      for (let x = 0; x < TILE; x++) {
        const column = shade([74, 73, 78], 0.86 + rand() * 0.2);
        for (let y = 0; y < TILE; y++) tile.set(x, y, shade(column, 0.94 + rand() * 0.12));
      }
      return;
    case 'basalt_top':
    case 'smooth_basalt':
      drawStoneLike(tile, rand, [78, 77, 82], [60, 59, 64], [98, 97, 102]);
      return;
    case 'blackstone':
      grain(tile, rand, [42, 35, 40], 0.12);
      specks(tile, rand, [64, 52, 58], 16);
      return;
    case 'blackstone_top':
      drawStoneLike(tile, rand, [46, 39, 44], [32, 26, 30], [70, 60, 66]);
      return;
    case 'end_stone':
      grain(tile, rand, [219, 222, 158], 0.08);
      specks(tile, rand, [204, 208, 140], 20);
      return;
    case 'purpur_block':
      grain(tile, rand, [169, 125, 169], 0.08);
      for (let i = 0; i < TILE; i += 4) {
        for (let j = 0; j < TILE; j++) tile.set(i, j, [146, 104, 146]);
      }
      return;
    case 'amethyst_block':
    case 'budding_amethyst':
      grain(tile, rand, [133, 97, 191], 0.12);
      blobs(tile, rand, [166, 132, 220], 5, 2);
      specks(tile, rand, [104, 72, 158], 14);
      return;
    case 'calcite':
      grain(tile, rand, [223, 224, 220], 0.05);
      specks(tile, rand, [204, 206, 200], 18);
      return;
    case 'moss_block':
      grain(tile, rand, [89, 109, 45], 0.16);
      specks(tile, rand, [110, 134, 58], 26);
      specks(tile, rand, [70, 88, 36], 16);
      return;
    case 'terracotta':
      grain(tile, rand, [152, 94, 67], 0.08);
      specks(tile, rand, [134, 80, 56], 20);
      return;
    case 'glowstone':
      grain(tile, rand, [201, 156, 92], 0.16);
      blobs(tile, rand, [248, 222, 140], 6, 2);
      return;
    case 'magma':
      grain(tile, rand, [110, 40, 20], 0.14);
      blobs(tile, rand, [248, 150, 40], 4, 2);
      return;
    case 'crimson_nylium':
      grain(tile, rand, [112, 30, 36], 0.14);
      specks(tile, rand, [156, 48, 56], 22);
      return;
    case 'warped_nylium':
      grain(tile, rand, [36, 96, 88], 0.14);
      specks(tile, rand, [64, 140, 128], 22);
      return;
    case 'crimson_nylium_side':
      grain(tile, rand, [97, 38, 38], 0.14);
      for (let x = 0; x < TILE; x++) {
        for (let y = 0; y < 4; y++) tile.set(x, y, shade([122, 34, 44], 0.9 + rand() * 0.2));
      }
      return;
    case 'warped_nylium_side':
      grain(tile, rand, [97, 38, 38], 0.14);
      for (let x = 0; x < TILE; x++) {
        for (let y = 0; y < 4; y++) tile.set(x, y, shade([42, 108, 100], 0.9 + rand() * 0.2));
      }
      return;
    case 'crimson_stem':
    case 'crimson_stem_top':
      drawLogSide(tile, rand, { bark: [108, 42, 62], dark: [78, 28, 44] });
      return;
    case 'warped_stem':
    case 'warped_stem_top':
      drawLogSide(tile, rand, { bark: [44, 104, 100], dark: [28, 74, 72] });
      return;
    case 'nether_wart_block':
      grain(tile, rand, [128, 24, 26], 0.14);
      specks(tile, rand, [158, 40, 40], 24);
      return;
    case 'warped_wart_block':
      grain(tile, rand, [22, 104, 108], 0.14);
      specks(tile, rand, [40, 136, 140], 24);
      return;
    case 'shroomlight':
      grain(tile, rand, [204, 130, 62], 0.16);
      blobs(tile, rand, [246, 190, 96], 6, 2);
      return;
    case 'cactus_side':
      grain(tile, rand, [88, 130, 44], 0.1);
      for (let y = 0; y < TILE; y++) {
        tile.set(0, y, [62, 100, 34]);
        tile.set(15, y, [62, 100, 34]);
        tile.set(7, y, [74, 112, 38]);
      }
      specks(tile, rand, [208, 220, 180], 10);
      return;
    case 'cactus_top':
      grain(tile, rand, [98, 142, 48], 0.1);
      for (let i = 0; i < TILE; i++) {
        tile.set(i, 0, [62, 100, 34]);
        tile.set(0, i, [62, 100, 34]);
        tile.set(i, 15, [62, 100, 34]);
        tile.set(15, i, [62, 100, 34]);
      }
      return;
    case 'cactus_bottom':
      grain(tile, rand, [88, 130, 44], 0.1);
      return;
    case 'glass':
      tile.clear();
      for (let i = 0; i < TILE; i++) {
        tile.set(i, 0, [226, 243, 250], 160);
        tile.set(i, 15, [206, 226, 236], 160);
        tile.set(0, i, [226, 243, 250], 160);
        tile.set(15, i, [206, 226, 236], 160);
      }
      tile.set(1, 1, [244, 252, 255], 200);
      tile.set(14, 14, [196, 218, 230], 190);
      for (let d = 0; d < 5; d++) tile.set(3 + d, 8 - d, [240, 250, 255], 190);
      return;
    case 'ancient_debris_side':
    case 'ancient_debris_top':
      grain(tile, rand, [92, 60, 50], 0.16);
      blobs(tile, rand, [58, 38, 32], 5, 2);
      return;
    default:
      break;
  }

  // Unknown material: a neutral speckled tile in the block's own tone is
  // better than an empty slot, and it is still clearly not a game texture.
  grain(tile, rand, [128, 128, 128], 0.14);
  specks(tile, rand, [104, 104, 104], 18);
}

function drawWorldLensTile(tile: Tile, key: string, rand: () => number, base: Rgb) {
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const jitter = 0.82 + rand() * 0.3;
      const edge = x === 0 || y === 0 || x === TILE - 1 || y === TILE - 1 ? 0.92 : 1;
      tile.set(x, y, shade(base, jitter * edge));
    }
  }
  if (key === 'grass_block_side' || key === 'grass_side') {
    for (let y = 0; y < 4; y++) for (let x = 0; x < TILE; x++) tile.set(x, y, [104, 168, 76]);
  }
}

/**
 * Draw a 16x16 tile for a Minecraft texture name. Deterministic: the same name
 * always gives the same pixels, so the atlas does not shimmer between loads.
 */
export function drawFallbackTile(
  name: string,
  style: FallbackStyle,
  blockColor: Rgb,
  tinted = false,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TILE;
  canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const key = name.replace(/^minecraft:/, '').toLowerCase();
  const rand = rng(hashString(key));
  const tile = new Tile(TILE, TILE);

  if (style === 'worldlens') {
    drawWorldLensTile(tile, key, rand, tinted ? [232, 232, 232] : blockColor);
  } else {
    drawMinecraftTile(tile, key, rand);
    // Grass and foliage textures stay bright grey so the biome tint applied by
    // the mesher supplies the colour, exactly like the real game textures.
    if (tinted) tile.toTintGrey();
  }

  ctx.putImageData(tile.data, 0, 0);
  return canvas;
}

export { Tile };
