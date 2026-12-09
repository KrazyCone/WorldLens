/**
 * Block textures bundled with WorldLens so the 3D view works with no
 * Minecraft installation at all.
 *
 * Source: Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by
 * XSSheep, licensed CC BY 4.0. See THIRD_PARTY_NOTICES.md.
 * https://modrinth.com/resourcepack/pixel-perfection-fidelity
 *
 * The PNG files are imported inline as data URLs. A data URL never taints the
 * atlas canvas, and it works the same in the browser preview and in the
 * packaged Electron app.
 */
export const BUNDLED_TEXTURES_CREDIT =
  'Pixel Perfection Fidelity by SourAlien, based on Pixel Perfection by XSSheep (CC BY 4.0)';

const files = import.meta.glob('./pack/*.png', {
  eager: true,
  query: '?inline',
  import: 'default',
}) as Record<string, string>;

const sources = new Map<string, string>();
for (const [path, dataUrl] of Object.entries(files)) {
  const name = path.slice(path.lastIndexOf('/') + 1, -'.png'.length).toLowerCase();
  sources.set(name, dataUrl);
}

/** Decode the bundled pack into bitmaps, a few files at a time. */
export async function loadBundledTextures(): Promise<Map<string, ImageBitmap>> {
  const out = new Map<string, ImageBitmap>();
  const entries = Array.from(sources.entries());
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= entries.length) return;
      const [name, dataUrl] = entries[index];
      try {
        const blob = await (await fetch(dataUrl)).blob();
        out.set(name, await createImageBitmap(blob));
      } catch {
        // A missing or unreadable file is covered by the generated tile.
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(16, entries.length) }, worker));
  return out;
}
