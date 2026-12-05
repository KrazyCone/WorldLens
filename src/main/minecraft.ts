import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { MinecraftInstallation, ModInstallResult } from '../shared/types';

function dataRoots(): { root: string; launcher: string }[] {
  const home = os.homedir();
  const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  const roots: { root: string; launcher: string }[] = [];
  const push = (root: string, launcher: string) => {
    if (root && existsSync(root) && !roots.some((entry) => entry.root === root)) roots.push({ root, launcher });
  };

  if (process.platform === 'win32') {
    push(path.join(appData, '.minecraft'), 'Minecraft Launcher');
    push(path.join(appData, 'CurseForge', 'minecraft', 'Instances'), 'CurseForge');
    push(path.join(appData, 'PrismLauncher', 'instances'), 'Prism Launcher');
    push(path.join(appData, 'ModrinthApp', 'profiles'), 'Modrinth App');
    push(path.join(appData, 'ATLauncher', 'instances'), 'ATLauncher');
    push(path.join(appData, 'com.modrinth.theseus', 'profiles'), 'Modrinth App');
  } else if (process.platform === 'darwin') {
    push(path.join(home, 'Library', 'Application Support', 'minecraft'), 'Minecraft Launcher');
    push(path.join(home, 'Library', 'Application Support', 'CurseForge', 'minecraft', 'Instances'), 'CurseForge');
    push(path.join(home, 'Library', 'Application Support', 'PrismLauncher', 'instances'), 'Prism Launcher');
    push(path.join(home, 'Library', 'Application Support', 'ModrinthApp', 'profiles'), 'Modrinth App');
    push(path.join(home, 'Library', 'Application Support', 'ATLauncher', 'instances'), 'ATLauncher');
  } else {
    push(path.join(home, '.minecraft'), 'Minecraft Launcher');
    push(path.join(home, '.local', 'share', 'PrismLauncher', 'instances'), 'Prism Launcher');
    push(path.join(home, '.local', 'share', 'multimc', 'instances'), 'MultiMC');
    push(path.join(home, '.local', 'share', 'ModrinthApp', 'profiles'), 'Modrinth App');
    push(path.join(home, '.local', 'share', 'ATLauncher', 'instances'), 'ATLauncher');
    push(path.join(home, '.var', 'app', 'com.modrinth.ModrinthApp', '.local', 'share', 'ModrinthApp', 'profiles'), 'Modrinth App');
    push(path.join(home, 'curseforge', 'minecraft', 'Instances'), 'CurseForge');
  }
  return roots;
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function detectLoader(profileFiles: string[]): { loader: MinecraftInstallation['loader']; loaderVersion?: string } {
  for (const file of profileFiles) {
    if (/fabric/i.test(file)) return { loader: 'fabric' };
    if (/neoforge/i.test(file)) return { loader: 'neoforge' };
    if (/forge/i.test(file)) return { loader: 'forge' };
  }
  return { loader: 'vanilla' };
}

async function loadGameDir(gameDir: string, launcher: string, id: string): Promise<MinecraftInstallation> {
  const modsDir = path.join(gameDir, 'mods');
  let modFiles: string[] = [];
  try {
    modFiles = await readdir(modsDir);
  } catch {
    /* no mods folder */
  }
  const hasWorldLensMod = modFiles.some((file) => /worldlens/i.test(file) && file.endsWith('.jar'));

  let version = '';
  let loader: MinecraftInstallation['loader'] = 'vanilla';
  let loaderVersion: string | undefined;

  const profile = await readJson<{
    id?: string;
    lastVersionId?: string;
    gameDir?: string;
  }>(path.join(gameDir, 'launcher_profiles.json'));
  if (profile?.lastVersionId) version = profile.lastVersionId;

  const pack = await readJson<{ components?: { uid: string; version: string }[] }>(
    path.join(gameDir, 'mmc-pack.json'),
  );
  if (pack?.components) {
    const minecraft = pack.components.find((component) => component.uid === 'net.minecraft');
    if (minecraft?.version) version = minecraft.version;
    const modLoader = pack.components.find((component) => /fabric-loader|forge|neoforge/i.test(component.uid));
    if (modLoader) {
      loader = /fabric/i.test(modLoader.uid) ? 'fabric' : /neo/i.test(modLoader.uid) ? 'neoforge' : 'forge';
      loaderVersion = modLoader.version;
    }
  }

  if (!version) {
    try {
      const versions = await readdir(path.join(gameDir, 'versions'));
      version = versions.sort().at(-1) ?? 'unknown';
    } catch {
      version = 'unknown';
    }
  }

  const profileFiles = [version, ...modFiles];
  const detected = detectLoader(profileFiles);
  if (detected.loader !== 'vanilla') {
    loader = detected.loader;
    if (!loaderVersion) {
      const match = version.match(/(fabric|forge|neoforge)[-_]?([\d.]+)/i);
      loaderVersion = match?.[2];
    }
  }

  if (loader === 'vanilla') {
    if (existsSync(path.join(gameDir, 'libraries', 'net', 'fabricmc'))) loader = 'fabric';
    else if (existsSync(path.join(gameDir, 'libraries', 'net', 'neoforged'))) loader = 'neoforge';
    else if (existsSync(path.join(gameDir, 'libraries', 'net', 'minecraftforge'))) loader = 'forge';
  }

  return {
    id,
    launcher,
    root: gameDir,
    gameDir,
    version,
    loader,
    loaderVersion,
    modsDir,
    hasWorldLensMod,
  };
}

export async function discoverMinecraft(): Promise<MinecraftInstallation[]> {
  const installs: MinecraftInstallation[] = [];
  const seen = new Set<string>();
  for (const { root, launcher } of dataRoots()) {
    if (/instances|profiles/i.test(root)) {
      let children: string[] = [];
      try {
        children = (await readdir(root, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory())
          .map((entry) => path.join(root, entry.name));
      } catch {
        continue;
      }
      for (const child of children) {
        if (seen.has(child)) continue;
        seen.add(child);
        installs.push(await loadGameDir(child, launcher, child));
      }
    } else {
      if (seen.has(root)) continue;
      seen.add(root);
      installs.push(await loadGameDir(root, launcher, root));
    }
  }
  return installs.sort((a, b) => Number(b.hasWorldLensMod) - Number(a.hasWorldLensMod) || a.launcher.localeCompare(b.launcher));
}

async function findBundledModJar(): Promise<string | null> {
  const candidates: string[] = [];
  const resources = (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (resources) {
    const modDir = path.join(resources, 'mod');
    if (existsSync(modDir)) {
      try {
        for (const file of await readdir(modDir)) {
          if (/^worldlens.*\.jar$/i.test(file)) candidates.push(path.join(modDir, file));
        }
      } catch {
        /* ignore */
      }
    }
  }
  const local = path.resolve(process.cwd(), 'mod', 'build', 'libs');
  if (existsSync(local)) {
    try {
      for (const file of await readdir(local)) {
        if (/^worldlens.*\.jar$/i.test(file) && !/sources|dev/i.test(file)) candidates.push(path.join(local, file));
      }
    } catch {
      /* ignore */
    }
  }
  return candidates[0] ?? null;
}

export async function installCompanionMod(installId: string): Promise<ModInstallResult> {
  const installs = await discoverMinecraft();
  const install = installs.find((entry) => entry.id === installId);
  if (!install) return { ok: false, message: 'That Minecraft installation could not be found any more.' };
  const jar = await findBundledModJar();
  if (!jar) {
    return {
      ok: false,
      message:
        'This build does not bundle the companion mod JAR. Build it from the mod/ folder (see mod/README.md) and place the jar in mod/build/libs, or drop it into the mods folder manually.',
    };
  }
  try {
    await mkdir(install.modsDir, { recursive: true });
    const target = path.join(install.modsDir, path.basename(jar));
    await copyFile(jar, target);
    return { ok: true, path: target, message: `Installed ${path.basename(jar)} into ${install.modsDir}. Restart Minecraft to load it.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not copy the mod jar.' };
  }
}

export function standardSearchPaths(): string[] {
  return dataRoots().map((entry) => entry.root);
}
