# czerner-apps-ui

The shared design language of the Czerner Apps: small office apps in 1 HTML file that run offline from a shared folder. The first 2 apps are `system-vzdelavani` (Systém vzdělávání) and `mytasker` (Úkoly).

The source of the design is the design system artifact "Czerner Apps" (README, components, previews). This package has the parts that the apps use at build time:

| Export | File | Content |
|---|---|---|
| `czerner-apps-ui/tokens.css` | `css/tokens.css` | CSS custom properties: colors (light and dark theme), spacing, radius, sizes, shadow, font stacks. Generated from `tokens/tokens.json` |
| `czerner-apps-ui/bundle.css` | `css/bundle.css` | The stylesheet of all components. It reads only tokens, and 4 variables that the app sets: `--drawer-top` (the Drawer guideline of the design system), `--appbar-top`, the height of a `.demo-strip.sticky-top` above the app bar, `--strip-bottom-h`, the height of a `.demo-strip.sticky-bottom`, and `--avatar-size`, the size of an `.avatar` that is not 26px. The drawer and the shell keep clear of the strips. Without the variables, the drawer and the app bar start at the top of the window and no space is kept for a bottom strip, and an avatar is 26px with 12px initials |
| `czerner-apps-ui/fonts.css` | `css/fonts.css` | `@font-face` rules of the vendored fonts in `fonts/` |
| `czerner-apps-ui/icons` | `src/icons.ts` | The 39 line icons as data (`ICONS`, `IconName`, `IconShape`) |
| `czerner-apps-ui/third-party.json` | `third-party.json` | The third-party works in this package (the fonts) for the notices and the SBOM of an app |

The package has no runtime dependencies and no build step. It exports the source files directly.

## Use in an app

1. Link the package as `"czerner-apps-ui": "file:../czerner-apps-ui"` and pin its commit in the app, as the app does for `oplog-core`.
2. Import the 3 stylesheets in this order, before the styles of the app:

   ```ts
   import 'czerner-apps-ui/fonts.css';
   import 'czerner-apps-ui/tokens.css';
   import 'czerner-apps-ui/bundle.css';
   ```

   The build (Vite with `vite-plugin-singlefile` and a high `assetsInlineLimit`) inlines the font files as `data:` URLs. The CSP of the app must permit `font-src data:`.
3. Set the app color and the theme on the root element: `<html data-signal="blue" data-theme="light">`. The signal colors are `blue`, `teal`, `plum`, `slate`, `ocean` and `moss`. Without `data-signal`, the app gets blue.
4. Draw icons from `ICONS` as `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">` with 1 element for each shape. An icon-only button needs `aria-label`.
5. Add the entries of `third-party.json` to the third-party notices and to the runtime SBOM of the app. The font licenses (SIL Open Font License 1.1) require the notice.

The class names of the component previews in the design system are the contract between this stylesheet and the components of an app.

## Fonts

| Family | Weights | Use |
|---|---|---|
| IBM Plex Sans | 400, 500, 600 | All UI text |
| JetBrains Mono | 500, 700 | The app mark, fingerprints, IDs, file paths, the version |

Each weight has 2 files: `latin` (ASCII, Latin-1 and the punctuation of Czech and English text) and `latin-ext` (Latin Extended-A: all Czech and Slovak letters and most other European letters). The browser loads a file only for the characters of its `unicode-range`. A character outside both ranges uses the next font of the stack (for example Segoe UI). The 10 files are about 131 KB.

`scripts/fonts.mjs` makes the files from the Fontsource packages (dev dependencies with exact versions) with `pyftsubset`. It runs `pyftsubset` with `uvx`, so it needs `uv`. The result is committed. Run it only when you change a font, a weight or a range, and update `third-party.json` when you change a font package version.

## Update from the design system

1. Download `project/tokens.json` and `project/components/bundle.css` of the design system artifact.
2. Copy `tokens.json` to `tokens/tokens.json`.
3. Copy `bundle.css` to `css/bundle.css`, and put the 2 license header lines first.
4. Run `make tokens`. Then run `make check`.
5. Read the change of `css/bundle.css`. A renamed class breaks the components of the apps.

## Commands

```sh
make help       # all targets
make install    # npm ci
make check      # typecheck + tests. Must pass before each commit.
make tokens     # css/tokens.css from tokens/tokens.json
make fonts      # font subsets and css/fonts.css (needs uv)
```

## License

MIT, see `LICENSE`. The font files in `fonts/` are under the SIL Open Font License 1.1 (`fonts/OFL-*.txt`).
