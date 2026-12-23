#!/usr/bin/env node
// sheetgrab check <file or folder>... : lists grabbers drawn by hand; exits 1 when there is one.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { drawnGrabbers } from '../dist/check.js';

const [command, ...paths] = process.argv.slice(2);
if (command !== 'check' || paths.length === 0) {
  console.error('usage: sheetgrab check <file or folder>...');
  process.exit(2);
}
const KINDS = new Set(['.css', '.scss', '.html', '.js', '.mjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte']);
const SKIP = new Set(['node_modules', 'dist', 'build', '.git']);
function* files(path) {
  if (!statSync(path).isDirectory()) return yield path;
  for (const e of readdirSync(path, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) yield* files(join(path, e.name));
    } else if (KINDS.has(extname(e.name))) yield join(path, e.name);
  }
}
let n = 0;
for (const path of paths)
  for (const file of files(path))
    for (const g of drawnGrabbers(readFileSync(file, 'utf8'))) {
      n += 1;
      console.log(`${file}:${g.line}: a grabber drawn by hand: ${g.text}`);
    }
if (n) console.log(`${n} drawn by hand. attachSheet draws one that works; keep one with a "grabber-ok: <why>" comment.`);
process.exit(n ? 1 : 0);
