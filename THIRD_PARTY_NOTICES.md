# Third-party notices

## Block textures

`src/renderer/features/viewer/pack/` contains a subset of the block textures
from **Pixel Perfection Fidelity** by SourAlien, based on **Pixel Perfection**
by XSSheep (Hugh Rutland).

- Source: <https://modrinth.com/resourcepack/pixel-perfection-fidelity>
- License: Creative Commons Attribution 4.0 International (CC BY 4.0),
  <https://creativecommons.org/licenses/by/4.0/>
- Changes: only the block PNG files that WorldLens renders are included.
  Filenames are unchanged apart from the texture-name matching described
  above. The viewer draws them as 16 x 16 tiles in its texture atlas.

WorldLens is not endorsed by the authors. The rest of WorldLens is not derived
from these textures.

## SeedCraft (design reference)

[SeedCraft](https://github.com/mrdarrengriffin/seedcraft) (MIT) was studied for
its distant-terrain and map-to-world interaction approach during the 0.1.1
work. No SeedCraft source code, shaders or assets are included in WorldLens;
the LOD and transition implementations here are original. The MIT licence of
SeedCraft is therefore not redistributed with this project, and this note
records the reference only.

SeedCraft is not affiliated with WorldLens and does not endorse it.
