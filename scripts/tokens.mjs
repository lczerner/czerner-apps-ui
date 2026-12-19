#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
// Makes css/tokens.css (CSS custom properties) from tokens/tokens.json.
//
//   node scripts/tokens.mjs          write css/tokens.css
//   node scripts/tokens.mjs --check  exit 1 if css/tokens.css is not up to date
//
// tokens/tokens.json is a copy of project/tokens.json of the design system artifact
// (README.md, "Update from the design system"). Each family is a list of
// { name, value, usage }. A color value is a string (the first theme) or an object with
// 1 value for each theme. "{other}" is an alias of another color token.
// The first theme goes on :root. Each other theme goes on :root[data-theme='<id>'], with only
// the values that differ from the first theme. A page prints in the first theme: a @media print block
// gives each other theme the values of the first theme back (dark text on white paper).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// True if Node runs this file as a script, not as an import of a test. (The property "main" of
// import.meta does not exist before Node 22.18.)
const isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const ALIAS = /^\{([a-z][a-z0-9-]{0,63})\}$/;

export function tokensCss(tokens) {
  const themes = tokens.color.themes.map((t) => t.id);
  const [first] = themes;
  const decls = Object.fromEntries(themes.map((t) => [t, []]));
  const print = Object.fromEntries(themes.map((t) => [t, []]));
  const seen = new Set();
  const colors = new Set(tokens.color.tokens.map((t) => t.name));
  const value = (v) => {
    if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`bad token value ${JSON.stringify(v)}`);
    const s = String(v);
    const m = ALIAS.exec(s);
    if (m) {
      if (!colors.has(m[1])) throw new Error(`alias of a missing color token: ${s}`);
      return `var(--${m[1]})`;
    }
    if (/[;{}<>]/.test(s)) throw new Error(`bad character in token value ${s}`);
    return s;
  };
  const add = (t, family) => {
    if (!NAME.test(t.name)) throw new Error(`bad token name ${t.name} in ${family}`);
    if (seen.has(t.name)) throw new Error(`token ${t.name} is defined 2 times`);
    seen.add(t.name);
    const v = typeof t.value === 'object' && t.value !== null ? t.value : { [first]: t.value };
    if (v[first] === undefined) throw new Error(`token ${t.name} has no value for the theme ${first}`);
    decls[first].push(`  --${t.name}: ${value(v[first])};`);
    for (const th of themes.slice(1))
      if (v[th] !== undefined && v[th] !== v[first]) {
        decls[th].push(`  --${t.name}: ${value(v[th])};`);
        print[th].push(`    --${t.name}: ${value(v[first])};`);
      }
  };
  for (const [family, def] of Object.entries(tokens)) {
    if (family === 'type' || typeof def !== 'object' || def === null || !Array.isArray(def.tokens)) continue;
    for (const t of def.tokens) add(t, family);
  }
  for (const [name, stack] of Object.entries(tokens.type.families)) add({ name: `font-${name}`, value: stack }, 'type');

  let out = `/* ${tokens.name} — generated from tokens.json by scripts/tokens.mjs: do not edit by hand.
   SPDX-License-Identifier: MIT
   Copyright 2026, Lukáš Czerner <lukas@czerner.cz> */
:root {
${decls[first].join('\n')}
}
`;
  for (const th of themes.slice(1)) out += `:root[data-theme='${th}'] {\n${decls[th].join('\n')}\n}\n`;
  out += '@media print {\n';
  for (const th of themes.slice(1)) out += `  :root[data-theme='${th}'] {\n${print[th].join('\n')}\n  }\n`;
  out += '}\n';
  return out;
}

if (isMain) {
  const out = tokensCss(JSON.parse(readFileSync('tokens/tokens.json', 'utf8')));
  if (process.argv.includes('--check')) {
    if (!existsSync('css/tokens.css') || readFileSync('css/tokens.css', 'utf8') !== out) {
      console.error('css/tokens.css is not up to date. Run: node scripts/tokens.mjs');
      process.exit(1);
    }
    console.log('ok: css/tokens.css is up to date');
  } else {
    writeFileSync('css/tokens.css', out);
    console.log('wrote css/tokens.css');
  }
}
