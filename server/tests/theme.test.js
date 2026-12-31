import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const names = (text) => new Set([...text.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]));
const css = read('src/index.css');
const light = css.match(/^:root \{([\s\S]*?)^\}/m)[1];
const dark = css.match(/^:root\[data-theme="dark"\] \{([\s\S]*?)^\}/m)[1];

test('every colour of the light theme has a dark value and the other way round', () => {
  const shared = /^--(font|sidebar|navbar|radius|transition)/;
  assert.deepEqual([...names(light)].filter((n) => !shared.test(n)).sort(), [...names(dark)].sort());
});

test('every CSS variable the pages use is defined', () => {
  const defined = names(light);
  const files = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter((f) => /\.(jsx?|css)$/.test(f));
  const missing = files.flatMap((f) => [...read(`src/${f}`).matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]).filter((n) => !defined.has(n)).map((n) => `${f}: ${n}`));
  assert.deepEqual(missing, []);
});

test('the script that runs before the first paint uses the same storage key as the switch', () => {
  const key = read('src/utils/theme.js').match(/STORAGE_KEY = '([^']+)'/)[1];
  assert.ok(read('public/theme.js').includes(`'${key}'`));
});
