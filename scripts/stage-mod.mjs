#!/usr/bin/env node
/*
 * Collects companion-mod jars into build/mod so electron-builder can ship
 * them as extra resources. Missing jars are fine: the app then explains how
 * to build and install the mod manually.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const target = path.join(root, 'build', 'mod');
mkdirSync(target, { recursive: true });

let copied = 0;
for (const loader of ['fabric', 'forge', 'neoforge']) {
  const libs = path.join(root, 'mod', loader, 'build', 'libs');
  if (!existsSync(libs)) continue;
  for (const file of readdirSync(libs)) {
    if (!file.endsWith('.jar') || /sources|javadoc|dev/i.test(file)) continue;
    copyFileSync(path.join(libs, file), path.join(target, file));
    copied++;
    console.log(`Staged mod jar: ${file}`);
  }
}

console.log(copied ? `Staged ${copied} companion mod jar(s) in build/mod.` : 'No companion mod jars found; packaging without a bundled mod.');
