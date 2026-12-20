// SPDX-License-Identifier: MIT
// Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
// Checks of the package: generated files are up to date, the stylesheet reads only defined
// tokens, nothing loads from the network, the text tokens have enough contrast, and the
// license list agrees with the font packages. Dark pages print light. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { tokensCss } from '../scripts/tokens.mjs';
import { css as fontsCss, FAMILIES } from '../scripts/fonts.mjs';
import { ICONS } from '../src/icons.ts';

const read = (p: string) => readFileSync(p, 'utf8');
const tokens = JSON.parse(read('tokens/tokens.json'));
const pkg = JSON.parse(read('package.json'));

test('css/tokens.css is generated from tokens/tokens.json', () => {
  assert.equal(read('css/tokens.css'), tokensCss(tokens));
});

test('css/fonts.css and the font files are up to date', () => {
  assert.equal(read('css/fonts.css'), fontsCss());
  for (const m of read('css/fonts.css').matchAll(/url\('\.\.\/(fonts\/[a-z0-9-]+\.woff2)'\)/g)) assert.ok(existsSync(m[1]), m[1]);
});

test('bundle.css reads only tokens that exist', () => {
  const bundle = read('css/bundle.css');
  const defined = new Set([...read('css/tokens.css').matchAll(/--([a-z0-9-]+):/g), ...bundle.matchAll(/--([a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...bundle.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/var\(--([a-z0-9-]+)/g)].map((m) => m[1]));
  // Variables that the app sets at run time. Each use has a fallback in bundle.css.
  const APP_VARS = new Set(['drawer-top', 'appbar-top', 'strip-bottom-h']);
  assert.deepEqual([...used].filter((n) => !defined.has(n) && !APP_VARS.has(n)), []);
  for (const n of APP_VARS) assert.match(bundle, new RegExp(`var\\(--${n}, [^)]+\\)`), n);
});

test('no stylesheet loads from the network', () => {
  for (const f of ['css/bundle.css', 'css/tokens.css']) {
    const text = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(text, /url\(|@import/, f);
  }
  const urls = [...read('css/fonts.css').matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const u of urls) assert.match(u, /^'\.\.\/fonts\/[a-z0-9-]+\.woff2'$/);
});

// WCAG 2.1 relative luminance and contrast ratio of 2 hex colors.
const lum = (hex: string) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((x) => x + x).join('') : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// The value of a color token in a theme, through its aliases.
const colors = new Map<string, Record<string, string>>(tokens.color.tokens.map((t: { name: string; value: unknown }) => [t.name, t.value]));
const colorValue = (name: string, theme: string): string => {
  const v = colors.get(name);
  assert.ok(v, name);
  const s = typeof v === 'string' ? v : (v[theme] ?? v[tokens.color.themes[0].id]);
  const alias = /^\{(.+)\}$/.exec(s);
  return alias ? colorValue(alias[1], theme) : s;
};
const SIGNALS = ['blue', 'teal', 'plum', 'slate', 'ocean', 'moss'];

test('each signal color has its 4 tokens and 2 bundle.css switches', () => {
  const bundle = read('css/bundle.css');
  for (const c of SIGNALS) {
    for (const t of ['', '-hover', '-soft', '-bright']) assert.ok(colors.has(`signal-${c}${t}`), `signal-${c}${t}`);
    assert.ok(bundle.includes(`:root[data-signal='${c}'] { --signal: var(--signal-${c});`), c);
    assert.ok(bundle.includes(`.sig-${c} { --signal: var(--signal-${c});`), c);
  }
});

test('the bright signal colors have 7:1 on chrome in each theme', () => {
  const fails: string[] = [];
  for (const { id } of tokens.color.themes)
    for (const c of SIGNALS) {
      const r = ratio(colorValue(`signal-${c}-bright`, id), colorValue('chrome', id));
      if (r < 7) fails.push(`${id}: signal-${c}-bright on chrome = ${r.toFixed(2)}`);
    }
  assert.deepEqual(fails, []);
});

test('css/tokens.css prints the other themes with the values of the first theme', () => {
  const css = read('css/tokens.css');
  const decls = (block: string) => new Map([...block.matchAll(/--([a-z0-9-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));
  const first = decls(/^:root \{([^}]*)\}/m.exec(css)![1]);
  const print = /^@media print \{\n([\s\S]*)^\}/m.exec(css);
  assert.ok(print, 'no @media print block');
  for (const { id } of tokens.color.themes.slice(1)) {
    const theme = decls(new RegExp(`^:root\\[data-theme='${id}'\\] \\{([^}]*)\\}`, 'm').exec(css)![1]);
    const printed = decls(new RegExp(`^  :root\\[data-theme='${id}'\\] \\{([^}]*)\\}`, 'm').exec(print[1])![1]);
    assert.ok(theme.size > 0, id);
    assert.deepEqual([...printed.keys()].sort(), [...theme.keys()].sort(), id);
    for (const n of theme.keys()) assert.equal(printed.get(n), first.get(n), `${id}: --${n}`);
  }
});

test('text tokens have 4.5:1 on the page grounds in each theme', () => {
  const value = colorValue;
  const texts = ['ink', 'ink-muted', 'ink-subtle', 'success', 'warning', 'danger', 'planned', 'signal-blue', 'signal-teal', 'signal-plum', 'signal-slate', 'signal-ocean', 'signal-moss'];
  const grounds = ['surface', 'canvas', 'surface-sunken'];
  const fails: string[] = [];
  for (const { id } of tokens.color.themes)
    for (const t of texts)
      for (const g of grounds) {
        const r = ratio(value(t, id), value(g, id));
        if (r < 4.5) fails.push(`${id}: ${t} on ${g} = ${r.toFixed(2)}`);
      }
  assert.deepEqual(fails, []);
});

test('icons are valid 24px line icons', () => {
  assert.equal(Object.keys(ICONS).length, 39);
  for (const [name, shapes] of Object.entries(ICONS)) {
    assert.ok(/^[a-z][a-z-]*$/.test(name), name);
    assert.ok(shapes.length > 0, name);
    for (const s of shapes) if ('d' in s) assert.match(s.d, /^M[0-9MmLlHhVvCcSsQqTtAaZz .,-]+$/, name);
  }
});

test('third-party.json lists each vendored font with its package version and license file', () => {
  const list = JSON.parse(read('third-party.json')).components;
  assert.equal(list.length, FAMILIES.length);
  for (const f of FAMILIES) {
    const entry = list.find((c: { name: string }) => c.name === f.family);
    assert.ok(entry, f.family);
    assert.equal(entry.source, `npm:${f.pkg}@${pkg.devDependencies[f.pkg]}`);
    assert.equal(entry.version, pkg.devDependencies[f.pkg]);
    assert.equal(entry.licenseFile, `fonts/${f.license}`);
    assert.match(read(entry.licenseFile), /SIL Open Font License, Version 1\.1/);
    assert.equal(entry.license, 'OFL-1.1');
  }
});

test('the package has no runtime dependencies', () => {
  assert.equal(pkg.dependencies, undefined);
});

test('each source file starts with the license header', () => {
  const files = ['css/bundle.css', 'css/tokens.css', 'css/fonts.css', 'src/icons.ts', 'scripts/tokens.mjs', 'scripts/fonts.mjs', 'test/package.test.ts', 'Makefile'];
  for (const f of files) {
    const head = read(f).split('\n').slice(0, 4).join('\n');
    assert.match(head, /SPDX-License-Identifier: MIT/, f);
    assert.match(head, /Copyright 2026, Lukáš Czerner <lukas@czerner\.cz>/, f);
  }
});
