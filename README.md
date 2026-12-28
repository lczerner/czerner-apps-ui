# czerner-apps-ui

The shared design language of the Czerner Apps: small office apps in 1 HTML file that run offline from a shared folder. The first 2 apps are `system-vzdelavani` (Systém vzdělávání) and `mytasker` (Úkoly).

The source of the design is the design system artifact "Czerner Apps" (README, components, previews). This package has the parts that the apps use at build time:

| Export | File | Content |
|---|---|---|
| `czerner-apps-ui/tokens.css` | `css/tokens.css` | CSS custom properties: colors (light and dark theme), spacing, radius, sizes, shadow, font stacks. Generated from `tokens/tokens.json` |
| `czerner-apps-ui/bundle.css` | `css/bundle.css` | The stylesheet of all components. It reads only tokens, and 4 variables that the app sets: `--drawer-top` (the Drawer guideline of the design system), `--appbar-top`, the height of a `.demo-strip.sticky-top` above the app bar, `--strip-bottom-h`, the height of a `.demo-strip.sticky-bottom`, and `--avatar-size`, the size of an `.avatar` that is not 26px. The drawer and the shell keep clear of the strips. Without the variables, the drawer and the app bar start at the top of the window and no space is kept for a bottom strip, and an avatar is 26px with 12px initials |
| `czerner-apps-ui/fonts.css` | `css/fonts.css` | `@font-face` rules of the vendored fonts in `fonts/` |
| `czerner-apps-ui/icons` | `src/icons.ts` | The 39 line icons as data (`ICONS`, `IconName`, `IconShape`) |
| `czerner-apps-ui/graph.css` | `css/graph.css` | The styles of the graph component. It reads only tokens, and `--graph-height`, the height of the drawing (default 480px). It is not a copy of the design system |
| `czerner-apps-ui/graph` | `src/graph.ts` | The graph component: the layout, the keys and the names as a model with no DOM, and `mountGraph()`, which draws the graph in SVG ("Graph" below) |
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

## Graph

`src/graph.ts` draws nodes and edges in SVG with its own code. It has no drawing library and no dependency, and it imports nothing, so an app compiles it with its own sources. It reads no data: the app gives the nodes and the edges, and the app writes each change. Load `css/graph.css` after `bundle.css`.

`mountGraph()` is the supported way to use the component. The model with no DOM (`layoutGraph` and the functions after it in the table below) is exported for the tests and for special cases.

```ts
import 'czerner-apps-ui/graph.css';
import { mountGraph } from 'czerner-apps-ui/graph';

const view = mountGraph(element, {
  label: 'Links of Jana Nováková',             // the accessible name of the drawing
  input: {
    kinds: { person: { label: 'identity', tone: 'plum', shape: 'circle' } },
    nodes: [{ id: 'n1', label: 'Jana Nováková', kind: 'person' }, { id: 'n2', label: 'Petr Novák', kind: 'person' }],
    edges: [{ id: 'e1', source: 'n1', target: 'n2', label: 'parent of', reverseLabel: 'child of', directed: true }],
  },
  editable: true,                               // adds "link" and "remove" to the toolbar, and lets Delete remove a link
  notice: '',                                   // the app's own text in the status line; '' clears it
  selection: null,                              // the app keeps the selection
  onSelect: (s) => view.update({ selection: s }), // { type: 'node' | 'edge', id } or null
  onAddEdge: ({ source, target }) => {},        // the app asks the link's type, then writes it
  onRemoveEdge: (edgeId) => {},                 // the app asks for a confirmation, then removes it
});
view.update({ input: next });                   // a new input object computes the layout from the previous one
view.destroy();
```

In React, call `mountGraph()` in an effect on a `ref`'s element, call `update()` when a prop changes, and call `destroy()` in the effect's cleanup.

`update()` keeps each option that is absent or `undefined`. It compares what it gets with what it has: another `input` object, or other `layout` values, compute the layout again. Other `strings` values draw the names again. A new `label` changes only the drawing's name, and a new `selection` changes only the marks of the selection. So a wrapper can pass all its props on each render: the same values cause no layout and no drawing. Give `input` as a stable object: a new object with the same content computes the layout and draws the nodes and the links again. Give `strings` as a stable object too: a new function in it on each render counts as a change. An update keeps the elements of the nodes and the links that stay, so the focus stays on its element.

**The API.**

| Name | What it is |
|---|---|
| `GraphNode` | `id`, `label`, and `kind`, an optional key of `kinds` |
| `GraphEdge` | `id`, `source`, `target`, and the optional `label`, `reverseLabel` (the name from the target) and `directed` (true: an arrow from source to target) |
| `GraphKind` | `label`, `tone` (`neutral` or 1 of the 6 signal colors) and `shape` (`circle`, `square`, `diamond`, `triangle`). The mark tells 2 kinds apart without their color |
| `GraphViewOptions` | `input`, `label`, `strings`, `layout` (`maxNodes`, `maxEdges`), `editable`, `selection`, `notice`, `onSelect`, `onAddEdge`, `onRemoveEdge` |
| `GraphView` | `update(options)`, `focus(nodeId?)`, `relayout()`, `layout`, `view`, `destroy()` |
| `layoutGraph(input, options)` | the layout with no DOM: each node's point, each edge's path and arrow, the bounds, and what the bound cut or the layout ignored. `options.previous` is the layout before a change |
| `moveFocus`, `edgesOf`, `fitView`, `zoomView`, `panView`, `revealPoint` | the moves of the keys and of the view, for an app that draws the model with its own UI library |
| `placeLabels(layout, view, width, height, focus)`, `labelText`, `labelWidth` | the label pass ("The look" below): which labels show, on which side, and their boxes in pixels |
| `GRAPH_STRINGS_EN` | the texts in English. For another language, an app gives each text in `strings`: a text that it does not give stays English. `number` formats each count (English: `1,200`). The view gives it as the last argument to `textSummary`, `nodeName` and `cut`. Given alone, `number` changes only the format of the counts |

The component does not change the selection by itself: it calls `onSelect`, and the app sets `selection`. A new link takes 2 choices: the user selects the source, chooses "Link from the selected node", and then chooses the target with a click or Enter. Escape cancels it. The 2 edit buttons are in the toolbar only while `editable` is true. A button that cannot act now has `aria-disabled="true"` and ignores a press. It never gets `disabled`, so it keeps its place in the Tab order.

While `editable` is true, a hint line beside the toolbar tells why a button is held: "Select a node to start a link." and "Select a link to remove it.". During a new link it tells the next step: "Select the second node of the link, or press Escape.". Each button's `aria-describedby` points to its part of the hint. The hint is no live region, because the status line tells the steps of a new link. In a narrow drawing the hint wraps under the buttons. Its texts are `hintStartLink`, `hintLinkTarget` and `hintRemoveLink` of the strings.

**The layout.** A force layout (Fruchterman-Reingold) on each connected component: 200 steps, a temperature that falls in a line, and a repulsion only between nodes in the same or a next cell of a grid. The nodes start on a square spiral in the order of a breadth-first search from the node with the most links. The components go in rows, the largest first. The layout uses no random numbers and no trigonometry, and it sorts the nodes by id first. So the same nodes and edges give the same layout in any input order. 2 or more edges between 1 pair of nodes bend apart.

After a change, the view computes the layout from the previous one, so that the picture stays the picture that the user knows. A node is touched if it is new or its neighbours changed. If the touched and the removed nodes are at most 5, or at most 1/10 of the nodes, each node of the previous layout keeps its point, and no node moves. A link between 2 kept nodes can be long: the layout does not pull its ends together. Only a new node gets a point: the first free point of a square spiral around the middle of its placed neighbours, in steps of 27.5 units. A point is free if no node is nearer than 55 units and no drawn link is nearer than 16 units, so that a new node is not on a line that is not its own. A new node with no placed neighbour starts near the top right corner of the previous bounds. A new node pushes no other node: the bound of that push is 0 units. The label pass hides a label that has no room. A larger change starts the layout again. The same input and the same previous layout give the same layout.

Measured with clustered graphs (clusters of 8 to 37 nodes, each linked to 1 or 2 clusters before it), for each kept node:

| Change | 40 nodes | 300 nodes | 1,000 nodes |
|---|---|---|---|
| 1 added link between the 2 nodes that are farthest apart (1,096, 3,058 and 3,626 units) | 0 units, 0 nodes moved | 0 units, 0 nodes moved | 0 units, 0 nodes moved |
| 1 removed link | 0 units | 0 units | 0 units |
| 1 added node with 1 link, to each of the first 40, 200 and 200 nodes in turn | 0 units. The new node is 55 to 78 units from its neighbour | 0 units. 55 to 138 units, more than 110 in 2 of 200 cases | 0 units. 55 to 507 units (median 61), more than 110 in 55 of 200 cases |
| 1 removed node with 3 links or fewer | 0 units | 0 units | 0 units |

In those cases, no new node was nearer than 16 units to the line of another link. In a dense graph, the first free point can be far from the neighbour.

Because kept nodes never move, many small changes one after another can make long links. A larger change makes a new layout from the start. The app can also call `relayout()`: it computes the layout from the start, with no previous layout, and shows it at the fit. The focus and the selection stay. Call it when the user asks for a new picture, for example from a "New layout" button of the app after many edits.

**The bound.** 1,000 nodes and 5,000 edges (`GRAPH_MAX_NODES`, `GRAPH_MAX_EDGES`). At the bound, a layout from the start took 0.24 to 0.43 seconds in Node.js 24 on the development laptop (the higher times with other work on the host), and a layout from the previous one after 1 removed link took about 0.01 seconds. A browser runs it on its main thread. Past the bound, the component keeps the first 1,000 nodes of the input and the first 5,000 edges between them. It cuts the rest, and the status line tells how many nodes and links it shows of how many. Give a smaller graph past the bound, for example the graph around 1 node. The layout ignores, and counts, a node with an id that came before, an edge with an id that came before, an edge to a node that the input does not have, and an edge from a node to itself.

**The keys.** Tab goes into the drawing, to 1 node, and out of it. That node is the selected node if there is one, else the node or link that had the focus last, else the node nearest to the top left corner of the layout, so that the first arrow key goes where a person expects. While the drawing has the focus, a selection from the app does not move the focus.

| Key | Action |
|---|---|
| Arrows | the nearest node in that direction |
| Home, End | the first and the last node, by label |
| Shift and an arrow | the next or the previous link of the node |
| An arrow on a link | the other end of the link |
| Enter, Space | select the node or the link. In a new link: choose the target |
| Escape | cancel a new link, go back from a link to its node, or clear the selection |
| Delete, Backspace | ask to remove the link (only when `editable`) |
| `+`, `-`, `0` | zoom in, zoom out, fit |

The focus moves the view when the focused node is outside it. After an update, the focus stays on its node or link. If that item went, a removed link gives the focus to the node that the user came from, and a removed node gives it to a neighbour that is still drawn, else to the nearest node. When the app's own dialog closes after a confirmed remove, the dialog's opener is gone: call `view.focus()` with no argument, which gives the focus to that node. The toolbar has the same zoom actions as buttons. With the pointer: a click selects, a primary click on the empty space clears the selection, a drag on the empty space pans, and Ctrl or Cmd with the wheel zooms. A right click clears nothing.

**The screen reader.** The drawing is an SVG with the role `application`, its `label` as its name, and the role description "graph". The role `application` sends the arrow keys to the component also in the browse mode of a screen reader. Each node and each link is a `button` with a name ("Jana Nováková, identity, 2 links", "parent of: Jana Nováková to Petr Novák") and `aria-pressed` for the selection. `aria-describedby` points to the keys, which also show below the drawing. Below the drawing, a disclosure (`details`) opens a table with 1 row for each node: its name, its kind and its links, as buttons that select as the drawing does. It is the text alternative, for a user who reads in the browse mode. The status line (`role="status"`) tells the app's `notice`, an empty graph, a cut graph and the steps of a new link. It is in the page from the start, also when it is empty, so that a screen reader reads its first text. The table is drawn when it opens and after a new layout. A selection changes only the `aria-pressed` of its buttons, so the focus in the table stays. After a new layout, the focus goes to the button of the same node and link.

**The look.** Both themes come from the tokens. The focus mark is a ring in `--signal`, as `:focus-visible` in `bundle.css`. A kind's mark has its color and its shape. The lines, the marks and the focus ring keep their width in pixels at each zoom. The labels keep their size in pixels at each zoom: 13 pixels for a node and 12 pixels for a link. Each label has a halo of 2 pixels outside its glyphs (a stroke of 4 pixels) in `--surface`, the color of the drawing's ground (`paint-order` and a stroke), so that a line under it does not make it hard to read.

A label shows only where it has room: the label pass (`placeLabels`) hides a label that would cover another label or a node's mark at the current zoom. It is a greedy pass in a fixed order:
1. The marks of all nodes.
2. The labels of the selected node, of the selected link, and of the focused node or link while the drawing has the focus. These show in each case.
3. The labels of their neighbours, then the labels of their links. A link's label shows only on these links.
4. The labels of the other nodes, the nodes with the most links first, then in the reading order.

A node's label is at least 11 pixels and at least 17 units from its node's center: outside the mark and the focus ring. The mark of each other node is at least 4 pixels farther from the label than its own mark, so that a person sees which node a label names. In a dense part of a graph, this hides many labels. A node's label goes below its mark, or else to the first free side of right, above and left. A label of step 3 or 4 shows only if it is fully inside the drawing. The pass reads no DOM: it estimates the width of a label from 5 classes of characters, from 0.28 to 0.88 times the font size, measured with IBM Plex Sans 500 in Chromium, and a sixth class of 1 em for Chinese, Japanese and Korean. So its result is the same for the same input. For the labels of the preview's graphs, the estimate was 0.91 to 1.02 times the real width. The fonts have only Latin subsets: for another script, for example Cyrillic, a fallback font draws the text, and the estimate can be wrong. It runs at each zoom, pan, resize, focus move, selection and layout, and changes only the elements whose label changed. At the fit view of a drawing of 800 by 480 pixels, it showed 14 of 14 labels, 38 of 40, 23 of 300 and 17 of 1,000 in clustered graphs, and it took about 0.8 milliseconds at 1,000 nodes in Node.js 24 on the development laptop. The selected node and the focused node always show their labels. Zoom in to read the others, or read them in the table. The component has no animation, and `css/graph.css` turns off each transition and animation inside it for `prefers-reduced-motion: reduce`. With forced colors, it uses the system colors.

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
