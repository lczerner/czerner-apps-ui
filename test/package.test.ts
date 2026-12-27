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
  const APP_VARS = new Set(['drawer-top', 'appbar-top', 'strip-bottom-h', 'avatar-size']);
  assert.deepEqual([...used].filter((n) => !defined.has(n) && !APP_VARS.has(n)), []);
  for (const n of APP_VARS) assert.match(bundle, new RegExp(`var\\(--${n}, [^)]+\\)`), n);
});

test('no stylesheet loads from the network', () => {
  for (const f of ['css/bundle.css', 'css/tokens.css', 'css/graph.css']) {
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
  // surface-hover: the ground of a hovered card link and of a hovered table row.
  const grounds = ['surface', 'canvas', 'surface-sunken', 'surface-hover'];
  const fails: string[] = [];
  for (const { id } of tokens.color.themes)
    for (const t of texts)
      for (const g of grounds) {
        const r = ratio(value(t, id), value(g, id));
        if (r < 4.5) fails.push(`${id}: ${t} on ${g} = ${r.toFixed(2)}`);
      }
  assert.deepEqual(fails, []);
});

// The body of the rule whose whole selector is `selector`, at a line's start, in bundle.css without its comments.
const rule = (selector: string): string => {
  const css = read('css/bundle.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^${escaped} \\{([^}]*)\\}`, 'm').exec(css);
  assert.ok(m, `no rule ${selector}`);
  return m[1];
};

test('a panel head is a sunken band that reaches the panel\'s edges', () => {
  const head = rule('.panel-head');
  assert.match(head, /background: var\(--surface-sunken\);/);
  assert.match(head, /border-bottom: 1px solid var\(--line\);/);
  assert.match(head, /padding: var\(--space-3\) var\(--space-4\);/);
  const first = rule('.panel-head:first-child');
  assert.match(first, /margin-top: calc\(-1 \* var\(--space-4\)\);/);
  assert.match(first, /border-top-left-radius: calc\(var\(--radius-md\) - 1px\);/);
  const last = rule('.panel-head:last-child');
  assert.match(last, /margin-bottom: calc\(-1 \* var\(--space-4\)\);/);
  assert.match(last, /border-bottom: 0;/);
});

test('a card link\'s hover shows the signal color', () => {
  const hover = rule('a.card:hover');
  assert.match(hover, /border-color: var\(--signal\);/);
  assert.match(hover, /background: var\(--surface-hover\);/);
});

test('a neutral chip, a plain count and code show on the panel head\'s band', () => {
  // Their own ground is surface-sunken, the band's. A status chip and a colored count keep their own ground.
  const neutral = rule('.panel-head .chip:not(.chip-success, .chip-warning, .chip-danger, .chip-planned), .panel-head .count:not(.count-signal, .count-danger), .panel-head code');
  assert.match(neutral, /background: var\(--surface\);/);
  assert.match(rule('.chip-info'), /background: var\(--surface-sunken\);/);
});

test('a dialog\'s foot wraps its items', () => {
  assert.match(rule('.dialog-foot'), /flex-wrap: wrap;/);
});

test('a checked button of a radio group has the pressed look', () => {
  // A radio group drawn as buttons (role=radio, aria-checked) shows its choice as a toggle button shows its state.
  const chosen = rule(".btn[aria-pressed='true'], .btn[aria-checked='true']");
  assert.match(chosen, /background: var\(--signal-soft\);/);
  assert.match(chosen, /border-color: var\(--signal\);/);
  assert.match(chosen, /color: var\(--signal\);/);
  assert.match(chosen, /font-weight: 600;/);
});

// Each rule of bundle.css without its comments: its selectors, split at the commas outside parentheses, and its body.
const rules = (): { selectors: string[]; body: string }[] => {
  const css = read('css/bundle.css').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/^([^{}@]+)\{([^}]*)\}/gm)].map((m) => ({ selectors: m[1].split(/,(?![^(]*\))/).map((s) => s.trim()), body: m[2] }));
};
const HELD = ":hover:not(:disabled, [aria-disabled='true']";

test('a held button does not change on hover, and keeps its focus ring', () => {
  // A held button has aria-disabled='true': it is not :disabled, so each hover rule of a button excludes both.
  const all = rules();
  const selectors = all.flatMap((r) => r.selectors);
  const hovers = selectors.filter((s) => /\.btn/.test(s) && s.includes(':hover'));
  const expected = ['.btn', '.btn-primary', '.btn-danger', '.btn-ghost', '.btn-link', '.appbar .btn', '.gate-top .btn', '.appbar .btn-primary', '.appbar .popover .btn', '.appbar .popover .btn-ghost', '.toast .btn'];
  assert.deepEqual(hovers.map((s) => s.replace(/:hover.*$/, '')).sort(), [...expected].sort());
  for (const s of hovers) assert.ok(s.includes(HELD) && s.endsWith(')'), s);
  // The focus ring is for every focused element, a held button too: no rule takes it away from a held or a disabled one.
  assert.match(rule(':focus-visible'), /outline: 2px solid var\(--signal\);/);
  assert.deepEqual(selectors.filter((s) => s.includes(':focus-visible') && s.includes('aria-disabled')), []);
  const unringed = all.filter((r) => r.selectors.some((s) => s.includes('aria-disabled') || s.includes(':disabled')) && /(^|[;\s])outline(-[a-z]+)?\s*:/.test(r.body));
  assert.deepEqual(unringed.map((r) => r.selectors.join(', ')), []);
});

test('a pressed or chosen button keeps its look on hover', () => {
  // Its pressed rule is (0,2,0); each hover rule of a button kind is (0,3,0) and so excludes a pressed and a checked button.
  const chosen = ":hover:not(:disabled, [aria-disabled='true'], [aria-pressed='true'], [aria-checked='true'])";
  for (const kind of ['.btn', '.btn-primary', '.btn-danger', '.btn-ghost']) assert.ok(rules().some((r) => r.selectors.includes(kind + chosen)), kind);
});

test('a disabled or held segment does not change on hover, and a chosen one keeps its look', () => {
  // :where() keeps the hover rule at (0,2,1), so the pressed and the checked segment's rules, later, still win.
  const hover = rule(".segmented button:hover:where(:not(:disabled, [aria-disabled='true']))");
  assert.match(hover, /background: var\(--surface-hover\);/);
  const css = read('css/bundle.css');
  const at = (s: string) => { const i = css.indexOf(s); assert.ok(i >= 0, s); return i; };
  const h = at('.segmented button:hover:where(');
  assert.ok(h < at(".segmented button[aria-pressed='true'], .segmented button[aria-selected='true'] {"));
  assert.ok(h < at(".segmented button[aria-checked='true'] {"));
  assert.deepEqual(rules().flatMap((r) => r.selectors).filter((s) => s.startsWith('.segmented button:hover') && !s.includes(':where(:not(:disabled, ')), []);
});

test('2 wide initials fit inside the border of each avatar size', () => {
  const avatar = rule('.avatar');
  assert.match(avatar, /width: var\(--avatar-size, 26px\); height: var\(--avatar-size, 26px\);/);
  assert.match(avatar, /border: 2px solid var\(--surface\);/);
  const font = /font: 600 min\((\d+)px, \(var\(--avatar-size, 26px\) - (\d+)px\) \* (\d+) \/ (\d+)\)\/1 var\(--font-sans\);/.exec(avatar);
  assert.ok(font, avatar);
  const [cap, inset, num, den] = font.slice(1).map(Number);
  assert.equal(inset, 4, 'the inset is the 2 borders');
  // The advance widths of IBM Plex Sans 600 (fonts/ibm-plex-sans-latin-600.woff2): M 0.817 em, W 0.949 em.
  const MW = 0.817 + 0.949;
  for (const size of [16, 20, 22, 24, 26, 28, 32, 34, 40, 48]) {
    const px = Math.min(cap, ((size - inset) * num) / den);
    assert.ok(MW * px <= size - inset, `"MW" in a ${size}px avatar: ${(MW * px).toFixed(1)}px in ${size - inset}px`);
    // From 26px up, the initials keep the size that they had before the avatar scaled them.
    if (size >= 26) assert.equal(px, 12, `${size}px`);
  }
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
  const files = ['css/bundle.css', 'css/tokens.css', 'css/fonts.css', 'css/graph.css', 'src/icons.ts', 'src/graph.ts', 'scripts/tokens.mjs', 'scripts/fonts.mjs', 'test/package.test.ts', 'test/graph.test.ts', 'test/fake-dom.ts', 'Makefile'];
  for (const f of files) {
    const head = read(f).split('\n').slice(0, 4).join('\n');
    assert.match(head, /SPDX-License-Identifier: MIT/, f);
    assert.match(head, /Copyright 2026, Lukáš Czerner <lukas@czerner\.cz>/, f);
  }
});
