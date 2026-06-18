#!/usr/bin/env node
// Regenerates the built sw.js `PRECACHE` array from a walk of the deploy dir
// (dist/), then stamps `const VERSION = '<hash>'` with a sha256 of the same
// content (excluding sw.js itself, dotfiles, .DS_Store, and .map sourcemaps).
// Run from `npm run build` after `vite build` so the SW cache key changes iff
// the shipped bundle does. Vite content-hashes asset filenames, so walking the
// built dir is what keeps the precache list in sync with the real bytes.
//
// Caveat: changes to sw.js *logic* alone (fetch handler, etc.) won't bump
// VERSION, since sw.js is excluded from the hash. Touch any other file in the
// deploy dir, or hand-edit VERSION, to force invalidation in that case.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const appDir = process.argv[2];
if (!appDir) {
  console.error('usage: prepare-sw.js <appDir>');
  process.exit(1);
}

try {
  if (!statSync(appDir).isDirectory()) throw new Error('not a directory');
} catch {
  console.error(`prepare-sw: ${appDir} is not a directory`);
  process.exit(1);
}

const swPath = join(appDir, 'sw.js');
const swSrc = readFileSync(swPath, 'utf8');
if (!/const VERSION = '[^']+';/.test(swSrc)) {
  console.error(`prepare-sw: no VERSION constant found in ${swPath}`);
  process.exit(1);
}
if (!/const PRECACHE = \[[\s\S]*?\];/.test(swSrc)) {
  console.error(`prepare-sw: no PRECACHE array found in ${swPath}`);
  process.exit(1);
}

function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const files = walk(appDir)
  .filter((f) => relative(appDir, f) !== 'sw.js')
  // Sourcemaps ship for debugging but are pointless to precache (multi-MB and
  // never fetched by the running app).
  .filter((f) => !f.endsWith('.map'))
  .sort();

// PRECACHE always includes the navigation URL ('./') so offline visits to the
// site root resolve from cache.
const precacheEntries = ['./', ...files.map((f) => './' + relative(appDir, f))];
const precacheLines = precacheEntries.map((e) => `\t'${e}',`).join('\n');
const precacheBlock = `const PRECACHE = [\n${precacheLines}\n];`;

let updated = swSrc.replace(/const PRECACHE = \[[\s\S]*?\];/, precacheBlock);

// Hash after PRECACHE rewrite so the hash reflects exactly what we're about to
// ship — but exclude sw.js from the hash itself (chicken-and-egg).
const hash = createHash('sha256');
for (const f of files) {
  hash.update(relative(appDir, f) + '\0');
  hash.update(readFileSync(f));
  hash.update('\0');
}
const version = hash.digest('hex').slice(0, 10);

updated = updated.replace(/const VERSION = '[^']+';/, `const VERSION = '${version}';`);

if (updated === swSrc) {
  console.log(`prepare-sw: ${appDir} VERSION already ${version} — no change`);
} else {
  writeFileSync(swPath, updated);
  console.log(`prepare-sw: ${appDir} VERSION → ${version}`);
}
