// SPDX-License-Identifier: MIT
// Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
// Checks of the graph component (src/graph.ts, css/graph.css): the layout is the same for the same input, the
// bound, the edges in both directions, the keys, the roles and the names, the events, and the styles read only
// tokens. The nodes and the edges are synthetic. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GRAPH_MAX_EDGES,
  GRAPH_MAX_NODES,
  GRAPH_STRINGS_EN,
  edgesOf,
  fitView,
  labelText,
  labelWidth,
  layoutGraph,
  mountGraph,
  moveFocus,
  placeLabels,
  revealPoint,
  zoomView,
  type GraphBox,
  type GraphEdge,
  type GraphInput,
  type GraphLayout,
  type GraphSelection,
  type GraphViewOptions,
  type LaidNode,
} from '../src/graph.ts';
import { FakeElement, FakeEvent, fakeContainer } from './fake-dom.ts';

const read = (p: string) => readFileSync(p, 'utf8');

// A repeatable random source (mulberry32), so that a large synthetic graph is the same in each run.
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const bigGraph = (nodes: number, edges: number, seed = 1): GraphInput => {
  const r = random(seed);
  const list = Array.from({ length: nodes }, (_, i) => ({ id: `n${String(i).padStart(5, '0')}`, label: `Node ${i}` }));
  const out = [];
  for (let i = 0; out.length < edges; i++) {
    const a = Math.floor(r() * nodes);
    const b = Math.floor(r() * nodes);
    if (a !== b) out.push({ id: `e${i}`, source: list[a]!.id, target: list[b]!.id, directed: r() < 0.5 });
  }
  return { nodes: list, edges: out };
};

// Clusters of 8 to 37 nodes, each a tree with some more links inside, and 1 or 2 links to the clusters before it:
// the shape of a graph of people and their groups.
const clustered = (count: number, seed: number): GraphInput => {
  const r = random(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const nodes: { id: string; label: string }[] = [];
  const edges: GraphEdge[] = [];
  const pairs = new Set<string>();
  const link = (a: string, b: string) => {
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    if (a === b || pairs.has(key)) return;
    pairs.add(key);
    edges.push({ id: `e${edges.length}`, source: a, target: b });
  };
  const clusters: string[][] = [];
  while (nodes.length < count) {
    const size = Math.min(count - nodes.length, 8 + Math.floor(r() * 30));
    const members: string[] = [];
    for (let i = 0; i < size; i++) {
      const id = `c${String(nodes.length).padStart(5, '0')}`;
      nodes.push({ id, label: `Person ${nodes.length + 1}` });
      if (members.length) link(pick(members), id);
      members.push(id);
    }
    for (let i = 0; i < Math.floor(size / 2); i++) link(pick(members), pick(members));
    if (clusters.length) for (let i = 1 + Math.floor(r() * 2); i > 0; i--) link(pick(members), pick(pick(clusters)));
    clusters.push(members);
  }
  return { nodes, edges };
};

const family: GraphInput = {
  kinds: { person: { label: 'person', tone: 'plum', shape: 'circle' }, org: { label: 'organization', tone: 'teal', shape: 'square' } },
  nodes: [
    { id: 'a', label: 'Ana', kind: 'person' },
    { id: 'b', label: 'Bob', kind: 'person' },
    { id: 'c', label: 'Cyril', kind: 'person' },
    { id: 'o', label: 'Office', kind: 'org' },
  ],
  edges: [
    { id: 'ab', source: 'a', target: 'b', label: 'parent of', reverseLabel: 'child of', directed: true },
    { id: 'ba', source: 'b', target: 'a', label: 'manages', reverseLabel: 'managed by', directed: true },
    { id: 'bc', source: 'b', target: 'c', label: 'sibling of' },
    { id: 'co', source: 'c', target: 'o', label: 'employed by', reverseLabel: 'employs', directed: true },
  ],
};

const positions = (l: GraphLayout) => Object.fromEntries(l.nodes.map((n) => [n.id, [n.x, n.y]]));
/** The distance of a point from a segment. */
const toSegment = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
/** The distance of a point from a box. */
const toBox = (x: number, y: number, b: GraphBox) => Math.hypot(Math.max(b.x - x, 0, x - (b.x + b.w)), Math.max(b.y - y, 0, y - (b.y + b.h)));
/** The labels whose box has another node's mark less than 3 pixels farther than its own: a person cannot tell which node they name. */
const ambiguous = (l: GraphLayout, v: GraphBox, w: number, placed: ReturnType<typeof placeLabels>) => {
  const s = w / v.w;
  const out: string[] = [];
  for (const [id] of placed.nodes) {
    const b = placed.boxes.get(`n:${id}`)!;
    const n = l.nodeById.get(id)!;
    const own = toBox((n.x - v.x) * s, (n.y - v.y) * s, b);
    for (const o of l.nodes) if (o.id !== id && toBox((o.x - v.x) * s, (o.y - v.y) * s, b) < own + 3) {
      out.push(`${id} near ${o.id}`);
      break;
    }
  }
  return out;
};
/** The node nearest to the top left corner of the layout's bounds. */
const topLeft = (l: GraphLayout) => [...l.nodes].sort((a, b) => Math.hypot(a.x - l.bounds.x, a.y - l.bounds.y) - Math.hypot(b.x - l.bounds.x, b.y - l.bounds.y) || a.index - b.index)[0]!.id;
/** The view of a drawing of w by h pixels at the fit: the fitted view, grown to the shape of the drawing. */
const grow = (v: GraphBox, w: number, h: number): GraphBox => {
  const s = Math.max(v.w / w, v.h / h);
  return { x: v.x + v.w / 2 - (w * s) / 2, y: v.y + v.h / 2 - (h * s) / 2, w: w * s, h: h * s };
};
const fitIn = (l: GraphLayout, w: number, h: number): GraphBox => grow(fitView(l), w, h);

test('the layout is the same for the same input, in any order of the input', () => {
  const g = bigGraph(150, 300, 7);
  const first = layoutGraph(g);
  assert.deepEqual(positions(layoutGraph(g)), positions(first));
  const r = random(99);
  const shuffle = <T>(xs: readonly T[]) => xs.map((x) => [r(), x] as const).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
  const again = layoutGraph({ nodes: shuffle(g.nodes), edges: shuffle(g.edges) });
  assert.deepEqual(positions(again), positions(first));
  assert.deepEqual(again.edges.map((e) => [e.id, e.path]).sort(), first.edges.map((e) => [e.id, e.path]).sort());
});

test('the layout keeps the nodes apart and the linked nodes near', () => {
  const l = layoutGraph(bigGraph(200, 260, 3));
  let closest = Infinity;
  for (const a of l.nodes) for (const b of l.nodes) if (a.id < b.id) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y));
  assert.ok(closest > 20, `2 nodes are ${closest.toFixed(1)} units apart`);
  const lengths = l.edges.map((e) => Math.hypot(l.nodeById.get(e.source)!.x - l.nodeById.get(e.target)!.x, l.nodeById.get(e.source)!.y - l.nodeById.get(e.target)!.y)).sort((p, q) => p - q);
  const median = lengths[Math.floor(lengths.length / 2)]!;
  assert.ok(median < 400, `the median edge is ${median.toFixed(0)} units`);
  for (const n of l.nodes) {
    assert.ok(n.x >= l.bounds.x && n.x <= l.bounds.x + l.bounds.w, n.id);
    assert.ok(n.y >= l.bounds.y && n.y <= l.bounds.y + l.bounds.h, n.id);
  }
});

test('an empty graph and a graph of 1 node', () => {
  const empty = layoutGraph({ nodes: [], edges: [] });
  assert.equal(empty.nodes.length, 0);
  assert.deepEqual(empty.bounds, { x: 0, y: 0, w: 0, h: 0 });
  assert.equal(moveFocus(empty, null, 'ArrowRight'), null);
  assert.deepEqual(fitView(empty), { x: 0, y: 0, w: 400, h: 240 });

  const one = layoutGraph({ nodes: [{ id: 'x', label: 'Xenia' }], edges: [] });
  assert.equal(one.nodes.length, 1);
  assert.ok(Number.isFinite(one.nodes[0]!.x) && Number.isFinite(one.nodes[0]!.y));
  assert.equal(moveFocus(one, 'x', 'ArrowLeft'), 'x');
  assert.equal(GRAPH_STRINGS_EN.nodeName(one.nodes[0]!), 'Xenia, 0 links');
});

test('an edge in each direction between 2 nodes: 2 lines apart, each with its arrow at its target', () => {
  const l = layoutGraph(family);
  const ab = l.edgeById.get('ab')!;
  const ba = l.edgeById.get('ba')!;
  assert.notEqual(ab.path, ba.path);
  const tip = (arrow: string) => arrow.match(/^M(-?[\d.]+) (-?[\d.]+)/)!.slice(1).map(Number) as [number, number];
  const a = l.nodeById.get('a')!;
  const b = l.nodeById.get('b')!;
  const dist = (p: [number, number], n: LaidNode) => Math.hypot(p[0] - n.x, p[1] - n.y);
  assert.ok(dist(tip(ab.arrow!), b) < dist(tip(ab.arrow!), a), 'the arrow of a to b is at b');
  assert.ok(dist(tip(ba.arrow!), a) < dist(tip(ba.arrow!), b), 'the arrow of b to a is at a');
  // An edge with no direction has no arrow.
  assert.equal(l.edgeById.get('bc')!.arrow, null);
  assert.equal(l.edgeById.get('bc')!.directed, false);
  // The names read the direction.
  const s = GRAPH_STRINGS_EN;
  assert.equal(s.edgeName(ab, a, b), 'parent of: Ana to Bob');
  assert.equal(s.edgeName(l.edgeById.get('bc')!, b, l.nodeById.get('c')!), 'sibling of: Bob and Cyril');
  assert.equal(s.linkPhrase(ab, a, b), 'parent of Bob');
  assert.equal(s.linkPhrase(ab, b, a), 'child of Ana');
  assert.equal(s.linkPhrase({ ...ab, reverseLabel: undefined }, b, a), 'parent of, from Ana');
  assert.deepEqual(edgesOf(l, 'b').map((e) => e.id), ['ab', 'ba', 'bc']);
});

test('the layout ignores a wrong node or edge, and counts it', () => {
  const l = layoutGraph({
    nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'a', label: 'A again' }],
    edges: [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e1', source: 'b', target: 'a' },
      { id: 'e2', source: 'a', target: 'a' },
      { id: 'e3', source: 'a', target: 'nobody' },
    ],
  });
  assert.deepEqual(l.nodes.map((n) => n.label), ['A', 'B']);
  assert.deepEqual(l.edges.map((e) => e.id), ['e1']);
  assert.deepEqual(l.ignored, { nodes: 1, edges: 3 });
  assert.deepEqual(l.cut, { nodes: 0, edges: 0 });
});

test('the bound: 1,000 nodes and 5,000 edges, in time; the rest is cut and counted', () => {
  assert.equal(GRAPH_MAX_NODES, 1000);
  assert.equal(GRAPH_MAX_EDGES, 5000);
  const atBound = bigGraph(1000, 5000, 11);
  const t0 = performance.now();
  const l = layoutGraph(atBound);
  const ms = performance.now() - t0;
  assert.equal(l.nodes.length, 1000);
  assert.equal(l.edges.length, 5000);
  assert.ok(ms < 5000, `the layout of the bound took ${ms.toFixed(0)} ms`);

  const over = bigGraph(1200, 6000, 12);
  const cut = layoutGraph(over);
  assert.equal(cut.nodes.length, 1000);
  assert.equal(cut.cut.nodes, 200);
  // The first 1,000 nodes of the input stay.
  assert.ok(cut.nodeById.has('n00999') && !cut.nodeById.has('n01000'));
  assert.ok(cut.edges.length <= 5000);
  assert.equal(cut.edges.length + cut.cut.edges + cut.ignored.edges, over.edges.length);
  for (const e of cut.edges) assert.ok(cut.nodeById.has(e.source) && cut.nodeById.has(e.target));

  const small = layoutGraph(family, { maxNodes: 2, maxEdges: 1 });
  assert.equal(small.nodes.length, 2);
  assert.deepEqual(small.cut, { nodes: 2, edges: 3 });
  assert.equal(small.edges.length, 1);
});

test('a layout from the previous one keeps each kept node, and is the same for the same input', () => {
  const g = bigGraph(300, 400, 21);
  const first = layoutGraph(g);
  const next = { ...g, edges: [...g.edges, { id: 'new', source: 'n00003', target: 'n00250' }] };
  const after = layoutGraph(next, { previous: first });
  assert.deepEqual(positions(layoutGraph(next, { previous: first })), positions(after));
  const moves = after.nodes.map((n) => Math.hypot(n.x - first.nodeById.get(n.id)!.x, n.y - first.nodeById.get(n.id)!.y));
  // Each kept node keeps its point. A new layout from the start moves them about 150 units.
  assert.deepEqual(moves.filter((d) => d !== 0), [], 'no node moves');
  // A large change starts again: the same layout as with no previous one. Here the same nodes get other edges.
  const other = { nodes: g.nodes, edges: bigGraph(300, 400, 22).edges };
  assert.deepEqual(positions(layoutGraph(other, { previous: first })), positions(layoutGraph(other)));
});

test('a small change in a clustered graph moves no kept node, and a new node goes to a free point near its neighbour', () => {
  for (const count of [40, 300, 1000]) {
    const g = clustered(count, count);
    const first = layoutGraph(g);
    const moved = (after: GraphLayout) => after.nodes.filter((n) => first.nodeById.has(n.id) && (first.nodeById.get(n.id)!.x !== n.x || first.nodeById.get(n.id)!.y !== n.y)).map((n) => n.id);
    // 1 added link between the 2 nodes that are farthest apart: the link is long, and nothing moves.
    let far: [LaidNode, LaidNode] = [first.nodes[0]!, first.nodes[0]!];
    for (const a of first.nodes) for (const b of first.nodes) if (Math.hypot(a.x - b.x, a.y - b.y) > Math.hypot(far[0].x - far[1].x, far[0].y - far[1].y)) far = [a, b];
    const longer = { ...g, edges: [...g.edges, { id: 'far', source: far[0].id, target: far[1].id }] };
    const added = layoutGraph(longer, { previous: first });
    assert.deepEqual(moved(added), [], `${count} nodes: 1 added link`);
    assert.deepEqual(positions(layoutGraph(longer, { previous: first })), positions(added), 'the same input and the same previous layout give the same layout');
    assert.ok(added.edgeById.has('far'));
    // 1 removed link.
    assert.deepEqual(moved(layoutGraph({ ...g, edges: g.edges.slice(1) }, { previous: first })), [], `${count} nodes: 1 removed link`);
    // 1 removed node with its links: a node with 3 links or fewer, so that the change is small at each size.
    const gone = first.nodes.find((n) => n.degree <= 3)!.id;
    const shrunk = layoutGraph({ nodes: g.nodes.filter((n) => n.id !== gone), edges: g.edges.filter((e) => e.source !== gone && e.target !== gone) }, { previous: first });
    assert.deepEqual(moved(shrunk), [], `${count} nodes: 1 removed node`);
    assert.equal(shrunk.nodes.length, count - 1);
    // 1 added node with 1 link: only the new node gets a point, near its neighbour and clear of each other node.
    // At 1,000 nodes the bound grows by 1 for it.
    const hub = g.nodes[Math.floor(count / 2)]!.id;
    const grown = layoutGraph({ nodes: [...g.nodes, { id: 'new', label: 'New' }], edges: [...g.edges, { id: 'to-new', source: hub, target: 'new' }] }, { previous: first, maxNodes: count + 1 });
    assert.deepEqual(moved(grown), [], `${count} nodes: 1 added node`);
    const n = grown.nodeById.get('new')!;
    const h = grown.nodeById.get(hub)!;
    // Measured for this node: 62 to 78 units. Over 200 cases at 1,000 nodes: 55 to 507 (README, "The layout").
    assert.ok(Math.hypot(n.x - h.x, n.y - h.y) <= 2 * 110, `the new node is ${Math.hypot(n.x - h.x, n.y - h.y).toFixed(0)} units from its neighbour`);
    for (const o of grown.nodes) if (o.id !== 'new') assert.ok(Math.hypot(o.x - n.x, o.y - n.y) >= 55, `${o.id} is too near the new node`);
    // The new node is on no line of another link: at least 16 units from each.
    for (const e of grown.edges) if (e.id !== 'to-new') assert.ok(toSegment(n, grown.nodeById.get(e.source)!, grown.nodeById.get(e.target)!) >= 16, `the new node is on the line of ${e.id}`);
  }
});

test('new nodes with no placed neighbour go near the top right corner, each to a free point', () => {
  const g = clustered(40, 3);
  const first = layoutGraph(g);
  const next = layoutGraph({ nodes: [...g.nodes, { id: 'x1', label: 'X1' }, { id: 'x2', label: 'X2' }, { id: 'y', label: 'Y' }], edges: [...g.edges, { id: 'x', source: 'x1', target: 'x2' }] }, { previous: first });
  const added = ['x1', 'x2', 'y'].map((id) => next.nodeById.get(id)!);
  for (const n of added) {
    assert.ok(n.x > first.bounds.x + first.bounds.w, `${n.id} is right of the previous bounds`);
    for (const o of next.nodes) if (o.id !== n.id) assert.ok(Math.hypot(o.x - n.x, o.y - n.y) >= 55, `${o.id} is too near ${n.id}`);
  }
  for (const n of first.nodes) assert.deepEqual([next.nodeById.get(n.id)!.x, next.nodeById.get(n.id)!.y], [n.x, n.y]);
});

// A layout with the given points, for the moves of the keys.
const at = (points: Record<string, [number, number]>): GraphLayout => {
  const nodes = Object.entries(points).map(([id, [x, y]], index) => ({ id, label: id, x, y, tone: 'neutral', shape: 'circle', kindLabel: undefined, degree: 0, index }) as LaidNode);
  return { nodes, edges: [], nodeById: new Map(nodes.map((n) => [n.id, n])), edgeById: new Map(), bounds: { x: 0, y: 0, w: 0, h: 0 }, cut: { nodes: 0, edges: 0 }, ignored: { nodes: 0, edges: 0 } };
};

test('an arrow key moves to the nearest node in its direction; Home and End to the ends of the reading order', () => {
  const l = at({ m: [0, 0], r: [100, 10], far: [300, 0], d: [5, 100], l: [-100, -20], u: [0, -50], diag: [80, 90] });
  assert.equal(moveFocus(l, 'm', 'ArrowRight'), 'r');
  assert.equal(moveFocus(l, 'm', 'ArrowDown'), 'd');
  assert.equal(moveFocus(l, 'm', 'ArrowLeft'), 'l');
  assert.equal(moveFocus(l, 'm', 'ArrowUp'), 'u');
  assert.equal(moveFocus(l, 'r', 'ArrowRight'), 'far');
  assert.equal(moveFocus(l, 'far', 'ArrowRight'), 'far', 'no node: the focus stays');
  assert.equal(moveFocus(l, 'm', 'Home'), 'm');
  assert.equal(moveFocus(l, 'm', 'End'), 'diag');
  assert.equal(moveFocus(l, null, 'ArrowDown'), 'm');
});

test('the view zooms inside its limits, fits, and moves to show a point', () => {
  const l = layoutGraph(bigGraph(100, 120, 5));
  const fit = fitView(l);
  const inMost = Array.from({ length: 30 }).reduce<typeof fit>((v) => zoomView(v, 2, fit), fit);
  assert.ok(Math.abs(inMost.w - fit.w / 8) < 0.2);
  const outMost = Array.from({ length: 30 }).reduce<typeof fit>((v) => zoomView(v, 0.5, fit), fit);
  assert.ok(Math.abs(outMost.w - fit.w * 2) < 0.2);
  const v = { x: 0, y: 0, w: 100, h: 100 };
  assert.equal(revealPoint(v, { x: 50, y: 50 }), v);
  assert.deepEqual(revealPoint(v, { x: 200, y: -40 }), { x: 125, y: -65, w: 100, h: 100 });
  assert.equal(revealPoint(v, { x: 26, y: 74 }), v, 'a point inside the margin of 25 keeps the view');
  assert.deepEqual(revealPoint({ x: 0, y: 0, w: 400, h: 400 }, { x: 10, y: 395 }), { x: -20, y: 25, w: 400, h: 400 });
});

// ---------- The view ----------

const mount = (extra: Partial<GraphViewOptions> = {}) => {
  const { doc, box, host } = fakeContainer();
  const events: { select: (GraphSelection | null)[]; add: { source: string; target: string }[]; remove: string[] } = { select: [], add: [], remove: [] };
  const view = mountGraph(host, {
    input: family,
    label: 'The family of Ana',
    onSelect: (s) => events.select.push(s),
    onAddEdge: (e) => events.add.push({ ...e }),
    onRemoveEdge: (id) => events.remove.push(id),
    ...extra,
  });
  const svg = box.find((e) => e.tagName === 'svg');
  const nodeEl = (id: string) => box.find((e) => e.getAttribute('class')?.startsWith('graph-node') === true && e.getAttribute('data-id') === id);
  const edgeEl = (id: string) => box.find((e) => e.getAttribute('class') === 'graph-edge' && e.getAttribute('data-id') === id);
  const key = (k: string, mods: Record<string, unknown> = {}) => (doc.activeElement ?? svg).dispatch(new FakeEvent('keydown', { key: k, ...mods }));
  const focused = () => doc.activeElement?.getAttribute('data-id');
  const tabbable = () => box.findAll((e) => e.getAttribute('tabindex') === '0').map((e) => e.getAttribute('data-id'));
  const button = (text: string) => box.find((e) => e.tagName === 'button' && (e.textContent === text || e.getAttribute('aria-label') === text));
  const status = () => box.find((e) => e.getAttribute('role') === 'status').textContent;
  return { doc, box, view, svg, events, nodeEl, edgeEl, key, focused, tabbable, button, status };
};

test('the roles and the names of the drawing, the toolbar and the keys', () => {
  const m = mount();
  assert.equal(m.svg.getAttribute('role'), 'application');
  assert.equal(m.svg.getAttribute('aria-label'), 'The family of Ana');
  assert.equal(m.svg.getAttribute('aria-roledescription'), 'graph');
  // The SVG has no focus listener: Chromium makes an SVG element with one a Tab stop of its own.
  for (const type of ['focus', 'blur', 'focusin', 'focusout']) assert.equal(m.svg.hasListener(type), false, type);
  const keys = m.box.find((e) => e.getAttribute('id') === m.svg.getAttribute('aria-describedby'));
  assert.match(keys.textContent, /arrows move/);
  const bar = m.box.find((e) => e.getAttribute('role') === 'toolbar');
  assert.equal(bar.getAttribute('aria-label'), 'Graph tools');
  assert.equal(bar.getAttribute('aria-controls'), m.svg.getAttribute('id'));
  for (const name of ['Zoom in', 'Zoom out', 'Fit']) assert.equal(m.button(name).getAttribute('type'), 'button');
  const a = m.nodeEl('a');
  assert.equal(a.getAttribute('role'), 'button');
  assert.equal(a.getAttribute('aria-label'), 'Ana, person, 2 links');
  assert.equal(a.getAttribute('aria-pressed'), 'false');
  assert.equal(m.nodeEl('o').getAttribute('aria-label'), 'Office, organization, 1 link');
  assert.equal(m.edgeEl('co').getAttribute('aria-label'), 'employed by: Cyril to Office');
  // The labels inside are hidden from a screen reader: the group's name says them.
  for (const t of m.box.findAll((e) => e.tagName === 'text')) assert.equal(t.getAttribute('aria-hidden'), 'true');
  // The kind's color and mark come from classes.
  assert.match(a.getAttribute('class')!, /graph-tone-plum/);
  assert.equal(m.nodeEl('o').find((e) => e.getAttribute('class') === 'graph-mark').tagName, 'rect');
  // 1 item has tabindex 0: the node nearest to the top left corner of the layout.
  assert.deepEqual(m.tabbable(), [topLeft(m.view.layout)]);
  assert.equal(m.status(), '');
});

test('the selection that the app sets shows as pressed, and the component does not change it by itself', () => {
  const m = mount({ selection: { type: 'node', id: 'b' } });
  assert.equal(m.nodeEl('b').getAttribute('aria-pressed'), 'true');
  // The edges of the selected node show their labels.
  assert.equal(m.edgeEl('bc').getAttribute('data-near'), 'true');
  m.view.update({ selection: { type: 'edge', id: 'co' } });
  assert.equal(m.nodeEl('b').getAttribute('aria-pressed'), 'false');
  assert.equal(m.edgeEl('co').getAttribute('aria-pressed'), 'true');
  m.nodeEl('a').dispatch(new FakeEvent('click'));
  assert.deepEqual(m.events.select, [{ type: 'node', id: 'a' }]);
  assert.equal(m.edgeEl('co').getAttribute('aria-pressed'), 'true');
});

test('the keys: arrows, Home, End, the links of a node with Shift, Enter, Space and Escape', () => {
  const m = mount();
  m.view.focus();
  assert.equal(m.focused(), topLeft(m.view.layout));
  const home = m.key('Home');
  assert.ok(home.defaultPrevented);
  assert.equal(m.key('End').defaultPrevented, true);
  assert.equal(m.focused(), 'o');
  assert.deepEqual(m.tabbable(), ['o']);
  m.key('Home');
  assert.equal(m.focused(), 'a');
  // Each arrow moves to a node in its direction, or stays.
  const l = m.view.layout;
  for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) {
    m.view.focus('b');
    m.key(k);
    assert.equal(m.focused(), moveFocus(l, 'b', k as 'ArrowUp'), k);
  }
  // Shift and an arrow: through the links of the node; an arrow on a link: its other end.
  m.view.focus('b');
  m.key('ArrowRight', { shiftKey: true });
  assert.equal(m.focused(), 'ab');
  assert.deepEqual(m.tabbable(), ['ab']);
  m.key('ArrowRight', { shiftKey: true });
  assert.equal(m.focused(), 'ba');
  m.key('ArrowLeft', { shiftKey: true });
  m.key('ArrowLeft', { shiftKey: true });
  assert.equal(m.focused(), 'bc', 'the previous link of the first is the last');
  m.key('Enter');
  assert.deepEqual(m.events.select.at(-1), { type: 'edge', id: 'bc' });
  m.key('Escape');
  assert.equal(m.focused(), 'b', 'Escape on a link goes back to its node');
  m.key('ArrowDown', { shiftKey: true });
  m.key('ArrowLeft');
  assert.equal(m.focused(), 'a', 'an arrow on the link b-a goes to a');
  m.key(' ');
  assert.deepEqual(m.events.select.at(-1), { type: 'node', id: 'a' });
  // Escape clears the selection that the app set.
  m.view.update({ selection: { type: 'node', id: 'a' } });
  m.key('Escape');
  assert.equal(m.events.select.at(-1), null);
  // Tab and a key with Ctrl are the browser's.
  assert.equal(m.key('Tab').defaultPrevented, false);
  assert.equal(m.key('ArrowRight', { ctrlKey: true }).defaultPrevented, false);
});

test('the zoom keys and buttons change the view, and 0 fits it', () => {
  const m = mount();
  const fit = m.view.view;
  m.view.focus();
  m.key('+');
  assert.ok(m.view.view.w < fit.w);
  m.key('0');
  assert.deepEqual(m.view.view, fit);
  m.button('Zoom out').dispatch(new FakeEvent('click'));
  assert.ok(m.view.view.w > fit.w);
  assert.equal(m.svg.getAttribute('viewBox'), `${m.view.view.x} ${m.view.view.y} ${m.view.view.w} ${m.view.view.h}`);
  m.button('Fit').dispatch(new FakeEvent('click'));
  assert.deepEqual(m.view.view, fit);
  // Ctrl and the wheel zoom; the wheel alone scrolls the page.
  const plain = m.svg.dispatch(new FakeEvent('wheel', { deltaY: -100, clientX: 400, clientY: 240 }));
  assert.equal(plain.defaultPrevented, false);
  assert.deepEqual(m.view.view, fit);
  m.svg.dispatch(new FakeEvent('wheel', { deltaY: -100, clientX: 400, clientY: 240, ctrlKey: true }));
  assert.ok(m.view.view.w < fit.w);
});

test('the pointer: a click selects a node or an edge, a click on the empty space clears, a drag pans', () => {
  const m = mount({ selection: { type: 'node', id: 'a' } });
  m.edgeEl('bc').dispatch(new FakeEvent('click'));
  assert.deepEqual(m.events.select, [{ type: 'edge', id: 'bc' }]);
  assert.equal(m.focused(), 'bc');
  const ground = m.box.find((e) => e.getAttribute('class') === 'graph-ground');
  // A right click on the empty space clears nothing; a primary click clears the selection.
  ground.dispatch(new FakeEvent('pointerdown', { clientX: 100, clientY: 100, pointerId: 1, button: 2 }));
  ground.dispatch(new FakeEvent('pointerup', { clientX: 100, clientY: 100 }));
  assert.equal(m.events.select.length, 1);
  ground.dispatch(new FakeEvent('pointerdown', { clientX: 100, clientY: 100, pointerId: 1, button: 0 }));
  ground.dispatch(new FakeEvent('pointerup', { clientX: 100, clientY: 100 }));
  assert.equal(m.events.select.at(-1), null);
  // A cancelled pointer ends the drag, and its pointerup is no click.
  ground.dispatch(new FakeEvent('pointerdown', { clientX: 100, clientY: 100, pointerId: 1, button: 0 }));
  ground.dispatch(new FakeEvent('pointercancel'));
  ground.dispatch(new FakeEvent('pointerup', { clientX: 100, clientY: 100 }));
  assert.equal(m.events.select.length, 2);
  const before = m.view.view;
  ground.dispatch(new FakeEvent('pointerdown', { clientX: 100, clientY: 100, pointerId: 1, button: 0 }));
  ground.dispatch(new FakeEvent('pointermove', { clientX: 150, clientY: 100 }));
  ground.dispatch(new FakeEvent('pointerup', { clientX: 150, clientY: 100 }));
  assert.ok(m.view.view.x < before.x, 'a drag to the right shows more of the left');
  assert.equal(m.events.select.length, 2, 'a drag does not clear the selection');
});

test('a new link: the user chooses the source, then the target, and the app gets both', () => {
  const m = mount({ editable: true });
  const link = m.button('Link from the selected node');
  // A held button has aria-disabled, never disabled, and a press does nothing.
  assert.equal(link.getAttribute('aria-disabled'), 'true');
  link.dispatch(new FakeEvent('click'));
  assert.equal(m.status(), '');
  m.view.update({ selection: { type: 'node', id: 'a' } });
  assert.equal(link.getAttribute('aria-disabled'), 'false');
  link.dispatch(new FakeEvent('click'));
  assert.equal(link.getAttribute('aria-disabled'), 'true', 'held during a new link');
  assert.equal(m.focused(), 'a');
  assert.equal(m.nodeEl('a').getAttribute('data-link-source'), 'true');
  assert.match(m.status(), /Choose the node to link to Ana/);
  m.key('Enter');
  assert.deepEqual(m.events.add, [], 'the source itself is not a target');
  m.view.focus('c');
  m.key('Enter');
  assert.deepEqual(m.events.add, [{ source: 'a', target: 'c' }]);
  assert.equal(m.status(), '');
  // Escape cancels a new link.
  link.dispatch(new FakeEvent('click'));
  m.key('Escape');
  m.nodeEl('o').dispatch(new FakeEvent('click'));
  assert.equal(m.events.add.length, 1);
  assert.deepEqual(m.events.select.at(-1), { type: 'node', id: 'o' });
});

test('a link to remove: Delete on a link, or the button for the selected link; only when the graph is editable', () => {
  const m = mount({ editable: true });
  const remove = m.button('Remove the selected link');
  assert.equal(remove.getAttribute('aria-disabled'), 'true');
  remove.dispatch(new FakeEvent('click'));
  assert.deepEqual(m.events.remove, []);
  m.view.focus('c');
  m.key('ArrowRight', { shiftKey: true });
  assert.equal(m.key('Delete').defaultPrevented, true);
  assert.deepEqual(m.events.remove, [m.focused()]);
  m.view.update({ selection: { type: 'edge', id: 'ab' } });
  assert.equal(remove.getAttribute('aria-disabled'), 'false');
  assert.equal(remove.disabled, false);
  remove.dispatch(new FakeEvent('click'));
  assert.deepEqual(m.events.remove.at(-1), 'ab');

  // A read-only graph has no edit buttons in the DOM; update adds them and takes them away.
  const ro = mount();
  const editButtons = () => ro.box.findAll((e) => e.tagName === 'button' && /link/i.test(e.textContent)).map((e) => e.textContent);
  assert.deepEqual(editButtons(), []);
  ro.view.focus('c');
  ro.key('ArrowRight', { shiftKey: true });
  assert.equal(ro.key('Delete').defaultPrevented, false);
  assert.deepEqual(ro.events.remove, []);
  ro.view.update({ editable: true });
  assert.deepEqual(editButtons(), ['Link from the selected node', 'Remove the selected link']);
  ro.view.update({ editable: false });
  assert.deepEqual(editButtons(), []);
});

test('the text alternative: a table of each node with its kind and its links, which select', () => {
  const m = mount();
  const details = m.box.find((e) => e.tagName === 'details');
  assert.equal(details.find((e) => e.tagName === 'summary').textContent, 'Nodes and links as a table: 4 nodes, 4 links');
  assert.deepEqual(details.findAll((e) => e.tagName === 'table'), [], 'the table is drawn when it opens');
  details.open = true;
  details.dispatch(new FakeEvent('toggle'));
  const rows = details.findAll((e) => e.tagName === 'tr').slice(1);
  assert.deepEqual(rows.map((r) => r.find((e) => e.tagName === 'th').textContent), ['Ana', 'Bob', 'Cyril', 'Office']);
  for (const th of details.findAll((e) => e.tagName === 'th')) assert.ok(['col', 'row'].includes(th.getAttribute('scope')!));
  const bob = rows[1]!;
  assert.deepEqual(bob.findAll((e) => e.tagName === 'li').map((li) => li.textContent), ['child of Ana', 'manages Ana', 'sibling of Cyril']);
  assert.equal(rows[3]!.findAll((e) => e.tagName === 'td')[0]!.textContent, 'organization');
  bob.find((e) => e.tagName === 'button' && e.textContent === 'sibling of Cyril').dispatch(new FakeEvent('click'));
  assert.deepEqual(m.events.select.at(-1), { type: 'edge', id: 'bc' });
  const bobButton = bob.find((e) => e.tagName === 'button' && e.textContent === 'Bob');
  bobButton.focus();
  bobButton.dispatch(new FakeEvent('click'));
  assert.deepEqual(m.events.select.at(-1), { type: 'node', id: 'b' });
  // A selection changes only aria-pressed: the table stays, and the focus stays on its button.
  const table = details.find((e) => e.tagName === 'table');
  m.view.update({ selection: { type: 'node', id: 'b' } });
  assert.equal(bobButton.getAttribute('aria-pressed'), 'true');
  assert.equal(details.find((e) => e.tagName === 'table'), table);
  assert.equal(m.doc.activeElement, bobButton);
  m.view.update({ selection: { type: 'edge', id: 'bc' } });
  assert.equal(bobButton.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(details.findAll((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.textContent), ['sibling of Cyril', 'sibling of Bob']);
  // A new layout draws the table again, and the focus goes to the button of the same row and key.
  const link = bob.find((e) => e.tagName === 'button' && e.textContent === 'sibling of Cyril');
  link.focus();
  m.view.update({ input: { ...family, edges: [...family.edges, { id: 'ao', source: 'a', target: 'o' }] } });
  assert.notEqual(details.find((e) => e.tagName === 'table'), table);
  assert.equal(m.doc.activeElement?.textContent, 'sibling of Cyril');
  assert.equal(m.doc.activeElement?.getAttribute('data-row'), 'b');
  m.view.update({ input: { nodes: [{ id: 'z', label: 'Zora' }], edges: [] } });
  assert.deepEqual(details.findAll((e) => e.tagName === 'tr').slice(1).map((r) => r.textContent), ['ZoraNo links']);
});

test('the view of an empty graph, of 1 node, and past the bound', () => {
  const empty = mount({ input: { nodes: [], edges: [] } });
  assert.equal(empty.status(), 'The graph has no nodes.');
  assert.deepEqual(empty.tabbable(), []);
  assert.equal(empty.key('ArrowRight').defaultPrevented, false);

  const one = mount({ input: { nodes: [{ id: 'x', label: 'Xenia' }], edges: [] } });
  assert.deepEqual(one.tabbable(), ['x']);
  one.view.focus();
  one.key('ArrowRight');
  assert.equal(one.focused(), 'x');

  const over = mount({ input: bigGraph(30, 40, 2), layout: { maxNodes: 20, maxEdges: 10 } });
  assert.match(over.status(), /^The graph is too large\. It shows 20 of 30 nodes and 10 of \d+ links\.$/);
  assert.equal(over.box.findAll((e) => e.getAttribute('class')?.startsWith('graph-node ') === true).length, 20);
});

test('an app gives its own texts, and a new input keeps the focus where it can', () => {
  const m = mount();
  m.view.focus('c');
  m.view.update({ strings: { zoomIn: 'Přiblížit', nodeName: (n) => `Uzel ${n.label}` } });
  assert.equal(m.button('Přiblížit').getAttribute('aria-label'), 'Přiblížit');
  assert.equal(m.nodeEl('c').getAttribute('aria-label'), 'Uzel Cyril');
  assert.deepEqual(m.tabbable(), ['c']);
  m.view.update({ input: { ...family, nodes: family.nodes.filter((n) => n.id !== 'c'), edges: family.edges.filter((e) => e.id === 'ab') } });
  // Cyril went: the focus goes to a neighbour that is still drawn, Bob before Office in the reading order.
  assert.deepEqual(m.tabbable(), ['b']);
  assert.equal(m.focused(), 'b');
  m.view.update({ input: { nodes: [{ id: 'far', label: 'Far' }, { id: 'a', label: 'Ana' }], edges: [] } });
  assert.equal(m.focused(), 'a', 'with no neighbour left, the nearest node');
});

test('an update keeps the focus on its element, and moves it from a removed link to its node', () => {
  const m = mount();
  m.view.focus('b');
  const b = m.doc.activeElement;
  m.view.update({ input: { ...family, edges: [...family.edges, { id: 'ac', source: 'a', target: 'c' }] } });
  assert.equal(m.doc.activeElement, b, 'the same element keeps the focus');
  assert.equal(m.nodeEl('b').getAttribute('aria-label'), 'Bob, person, 3 links');
  // A removed focused link gives the focus to its anchor node.
  m.key('ArrowLeft', { shiftKey: true });
  assert.equal(m.focused(), 'bc');
  m.view.update({ input: { ...family, edges: family.edges.filter((e) => e.id !== 'bc') } });
  assert.equal(m.focused(), 'b');
  assert.deepEqual(m.tabbable(), ['b']);
  // After a remove through Delete, when the app removes the link.
  const e = mount({ editable: true });
  e.view.focus('c');
  e.key('ArrowRight', { shiftKey: true });
  const gone = e.focused();
  e.key('Delete');
  e.view.update({ input: { ...family, edges: family.edges.filter((x) => x.id !== gone) } });
  assert.equal(e.focused(), 'c');
});

test('a selection that the app sets before its item exists shows when the item comes', () => {
  const two: GraphInput = { nodes: [{ id: 'a', label: 'Ana' }, { id: 'b', label: 'Bob' }], edges: [] };
  const m = mount({ input: two });
  const details = m.box.find((e) => e.tagName === 'details');
  details.open = true;
  details.dispatch(new FakeEvent('toggle'));
  m.view.update({ selection: { type: 'edge', id: 'new' } });
  m.view.update({ input: { ...two, edges: [{ id: 'new', source: 'a', target: 'b', label: 'friend of' }] } });
  assert.equal(m.edgeEl('new').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(details.findAll((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.textContent), ['friend of Bob', 'friend of Ana']);
  m.view.update({ selection: { type: 'node', id: 'c' } });
  assert.equal(m.edgeEl('new').getAttribute('aria-pressed'), 'false');
  m.view.update({ input: { nodes: [...two.nodes, { id: 'c', label: 'Cyril' }], edges: [] } });
  assert.equal(m.nodeEl('c').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(details.findAll((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.textContent), ['Cyril']);
});

test('after the app\'s dialog for a remove closes, focus() with no argument goes to the link\'s node', () => {
  const m = mount({ editable: true });
  m.view.focus('c');
  m.key('ArrowRight', { shiftKey: true });
  const gone = m.focused();
  m.key('Delete');
  // The app's dialog takes the focus, and then the app removes the link and closes the dialog.
  m.box.find((e) => e.tagName === 'summary').focus();
  m.view.update({ input: { ...family, edges: family.edges.filter((x) => x.id !== gone) } });
  assert.equal(m.doc.activeElement?.tagName, 'summary', 'the focus is not in the drawing');
  m.view.focus();
  assert.equal(m.focused(), 'c');
});

test('the same options again change nothing; a new label changes only the name', () => {
  const m = mount({ layout: { maxNodes: 50 }, strings: { fit: 'Fit' } });
  const layout = m.view.layout;
  const mark = m.nodeEl('a').children[1];
  m.view.update({ input: family, label: 'The family of Ana', layout: { maxNodes: 50 }, strings: { fit: 'Fit' }, selection: null, editable: false, notice: undefined });
  assert.equal(m.view.layout, layout);
  assert.equal(m.nodeEl('a').children[1], mark, 'no element was drawn again');
  m.view.update({ label: 'Another name' });
  assert.equal(m.svg.getAttribute('aria-label'), 'Another name');
  assert.equal(m.nodeEl('a').children[1], mark);
  m.view.update({ layout: { maxNodes: 2 } });
  assert.notEqual(m.view.layout, layout);
  assert.equal(m.view.layout.nodes.length, 2);
});

test('the app\'s notice shows in the status line, and an empty text clears it', () => {
  const m = mount({ notice: 'The source cut the graph.' });
  assert.equal(m.status(), 'The source cut the graph.');
  const status = m.box.find((e) => e.getAttribute('role') === 'status');
  assert.equal(status.hidden, false);
  m.view.update({ notice: '' });
  assert.equal(m.status(), '');
});

// 14 nodes with names of the length of a person's name, as in an app.
const people: GraphInput = {
  nodes: ['Jana Nováková', 'Petr Novák', 'Eva Svobodová', 'Lucie Nováková', 'Tomáš Dvořák', 'Martin Král', 'Oliver Hughes', 'Emma Clarke', 'Acme School', 'City Library', 'Riverside Clinic', '@jana.novakova', '@lucie.reads', '@citylibrary'].map((label, i) => ({ id: `p${i}`, label })),
  edges: [[2, 0], [0, 3], [1, 3], [0, 1], [0, 8], [4, 8], [5, 9], [1, 10], [0, 11], [9, 13], [3, 12], [4, 5], [2, 5], [4, 1], [6, 7]].map(([a, b], i) => ({ id: `q${i}`, source: `p${a}`, target: `p${b}`, label: 'friend of' })),
};
const overlaps = (boxes: ReadonlyMap<string, GraphBox>): string[] => {
  const list = [...boxes];
  const out: string[] = [];
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const [ka, a] = list[i]!;
      const [kb, b] = list[j]!;
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${ka} ${kb}`);
    }
  return out;
};

test('the label pass shows each label of a small graph, most of 40 nodes, and those that fit of 1,000; no 2 overlap', () => {
  const counts: Record<string, number> = {};
  for (const [name, g] of [['14', people], ['40', clustered(40, 40)], ['300', clustered(300, 300)], ['1000', clustered(1000, 1000)]] as const) {
    const l = layoutGraph(g);
    const placed = placeLabels(l, fitIn(l, 800, 480), 800, 480);
    counts[name] = placed.nodes.size;
    assert.deepEqual(overlaps(placed.boxes), [], `${name} nodes`);
    for (const b of placed.boxes.values()) assert.ok(b.x >= 0 && b.x + b.w <= 800 && b.y >= 0 && b.y + b.h <= 480, 'fully inside the drawing');
    // No label covers a mark: the mark of a node is at its point, 10 units and 1.5 pixels around it.
    const v = fitIn(l, 800, 480);
    const s = 800 / v.w;
    for (const n of l.nodes) {
      const cx = (n.x - v.x) * s;
      const cy = (n.y - v.y) * s;
      const r = 10 * s + 1.5;
      for (const [k, b] of placed.boxes) assert.ok(!(b.x < cx + r && cx - r < b.x + b.w && b.y < cy + r && cy - r < b.y + b.h), `${k} covers the mark of ${n.id}`);
    }
    assert.deepEqual([...placeLabels(l, fitIn(l, 800, 480), 800, 480).nodes], [...placed.nodes], 'the same input gives the same labels');
    // Each label is clearly nearer to its own mark than to each other mark, also zoomed in.
    assert.deepEqual(ambiguous(l, v, 800, placed), [], `${name} nodes at the fit`);
    let z = fitView(l);
    for (let i = 0; i < 6; i++) z = zoomView(z, 1.25, fitView(l));
    const zv = grow(z, 800, 480);
    assert.deepEqual(ambiguous(l, zv, 800, placeLabels(l, zv, 800, 480)), [], `${name} nodes zoomed in`);
  }
  // Measured: 14 of 14, 38 of 40, 23 of 300 and 17 of 1,000 (README, "The look").
  assert.equal(counts['14'], 14);
  assert.ok(counts['40']! >= 30, `40 nodes: ${counts['40']}`);
  assert.ok(counts['300']! >= 12 && counts['1000']! >= 10, `300: ${counts['300']}, 1000: ${counts['1000']}`);
});

test('the label pass: the focus first, then its neighbours and its links, and an edge label only where it is free', () => {
  const l = layoutGraph(clustered(1000, 1000));
  const v = fitIn(l, 800, 480);
  // A node with few links and a late label gets its label when it is in focus.nodes, also in a crowd.
  const quiet = [...l.nodes].sort((a, b) => a.degree - b.degree || b.index - a.index)[0]!;
  assert.equal(placeLabels(l, v, 800, 480).nodes.has(quiet.id), false);
  const focused = placeLabels(l, v, 800, 480, { nodes: [quiet.id], nearNodes: edgesOf(l, quiet.id).map((e) => (e.source === quiet.id ? e.target : e.source)) });
  assert.equal(focused.nodes.has(quiet.id), true);
  // An edge shows a label only if focus names it; pinned edges show in each case.
  const fam = layoutGraph(family);
  const fv = fitIn(fam, 800, 480);
  assert.equal(placeLabels(fam, fv, 800, 480).edges.size, 0);
  const near = placeLabels(fam, fv, 800, 480, { nodes: ['b'], nearNodes: ['a', 'c'], nearEdges: ['ab', 'ba', 'bc'] });
  assert.ok(near.edges.size >= 1);
  assert.deepEqual(overlaps(near.boxes), []);
  assert.equal(placeLabels(fam, fv, 800, 480, { edges: ['co'] }).edges.has('co'), true);
  // An edge's label that would cover a mark hides, unless the focus names the edge: 2 nodes 33 pixels apart.
  const two = layoutGraph({ nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], edges: [{ id: 'ab', source: 'a', target: 'b', label: 'friend of' }] });
  const [p, q] = two.nodes;
  const wide = { x: (p!.x + q!.x) / 2 - 1600, y: (p!.y + q!.y) / 2 - 960, w: 3200, h: 1920 };
  assert.equal(placeLabels(two, wide, 800, 480, { nearEdges: ['ab'] }).edges.size, 0);
  assert.deepEqual([...placeLabels(two, wide, 800, 480, { edges: ['ab'] }).edges], ['ab']);
  // A drawing with no size places nothing.
  assert.equal(placeLabels(fam, fv, 0, 0).nodes.size, 0);
  // The width estimate: 5 classes of characters, from 0.28 to 0.88 of the font size.
  assert.equal(labelWidth('Jana', 13), 30.8);
  assert.equal(labelWidth('il .', 10), 11.2);
  assert.equal(labelWidth('mW@', 10), 26.4);
  assert.equal(labelWidth('ftIr', 10), 14.8);
  assert.equal(labelWidth('ŘÁ', 10), 13.2);
  assert.equal(labelText('A label that is longer than 24 characters'), 'A label that is longer …');
});

test('the label pass at the bound is fast', () => {
  const l = layoutGraph(clustered(1000, 1000));
  const v = fitIn(l, 800, 480);
  const near = edgesOf(l, l.nodes[0]!.id);
  placeLabels(l, v, 800, 480);
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) placeLabels(l, zoomView(v, 1 + i / 50, v), 800, 480, { nodes: [l.nodes[0]!.id], nearEdges: near.map((e) => e.id) });
  const ms = (performance.now() - t0) / 50;
  // Measured: about 0.8 ms in Node.js 24 on the development laptop.
  assert.ok(ms < 20, `the pass took ${ms.toFixed(2)} ms`);
});

test('the view: the labels keep their size, the pass marks the hidden labels, and it runs again at a zoom', () => {
  const big = mount({ input: clustered(300, 300) });
  const unit = Number(big.svg.styles.get('--graph-unit'));
  assert.ok(unit > 1, 'the units of the layout in 1 pixel');
  const hidden = () => big.box.findAll((e) => e.getAttribute('data-label') === 'hidden').length;
  const placed = placeLabels(big.view.layout, fitIn(big.view.layout, 800, 480), 800, 480);
  assert.equal(hidden(), 300 - placed.nodes.size);
  for (const [id, side] of placed.nodes) assert.equal(big.nodeEl(id).getAttribute('data-label'), side === 'below' ? null : side);
  for (let i = 0; i < 12; i++) big.key('+');
  assert.ok(Number(big.svg.styles.get('--graph-unit')) < unit);
  const zoomed = placeLabels(big.view.layout, grow(big.view.view, 800, 480), 800, 480);
  assert.notDeepEqual([...zoomed.nodes.keys()].sort(), [...placed.nodes.keys()].sort(), 'zoomed in, other labels show');
  assert.equal(hidden(), 300 - zoomed.nodes.size);
  // The family at its fit shows each label.
  const small = mount();
  assert.equal(small.box.findAll((e) => e.getAttribute('data-label') === 'hidden').length, 0);
  assert.equal(small.svg.getAttribute('data-far'), null);
});

test('the labels near the focus: from the selection, and from the focused node only while the drawing has the focus', () => {
  const m = mount({ editable: true });
  // Before any focus, nothing is near: the Tab stop alone does not count.
  assert.deepEqual(m.box.findAll((e) => e.getAttribute('data-near') === 'true'), []);
  assert.deepEqual(m.box.findAll((e) => e.getAttribute('data-label') === 'shown'), []);
  m.view.focus('c');
  assert.equal(m.nodeEl('c').getAttribute('data-near'), 'true');
  assert.equal(m.edgeEl('co').getAttribute('data-near'), 'true');
  assert.ok(m.box.findAll((e) => e.getAttribute('data-label') === 'shown').length >= 1, 'a link of the focused node shows its label');
  // The focus goes out of the drawing: the near marks go.
  m.button('Fit').focus();
  assert.deepEqual(m.box.findAll((e) => e.getAttribute('data-near') === 'true'), []);
  m.view.update({ selection: { type: 'node', id: 'o' } });
  assert.deepEqual(m.box.findAll((e) => e.getAttribute('data-near') === 'true').map((e) => e.getAttribute('data-id')).sort(), ['c', 'co', 'o']);
  (m.doc.activeElement as FakeElement).blur();
  assert.equal(m.nodeEl('o').getAttribute('data-near'), 'true');
});

test('the Tab stop: the selected node, else the node that had the focus last, else the node at the top left', () => {
  const m = mount();
  const first = topLeft(m.view.layout);
  assert.notEqual(first, m.view.layout.nodes[0]!.id, 'not the first by label');
  assert.deepEqual(m.tabbable(), [first]);
  // The app selects a node while the focus is outside the drawing: it becomes the Tab stop.
  m.view.update({ selection: { type: 'node', id: 'b' } });
  assert.deepEqual(m.tabbable(), ['b']);
  // While the drawing has the focus, the app's selection does not move it.
  m.view.focus('c');
  m.view.update({ selection: { type: 'node', id: 'a' } });
  assert.equal(m.focused(), 'c');
  assert.deepEqual(m.tabbable(), ['c']);
  // The focus leaves: the selected node is the Tab stop again.
  m.button('Fit').focus();
  assert.deepEqual(m.tabbable(), ['a']);
  // With no selected node, the Tab stop stays on the node that had the focus last.
  m.view.focus('c');
  m.view.update({ selection: { type: 'edge', id: 'ab' } });
  m.button('Fit').focus();
  assert.deepEqual(m.tabbable(), ['c'], 'a selected link does not move it');
  m.view.update({ selection: null });
  assert.deepEqual(m.tabbable(), ['c']);
  m.view.update({ selection: { type: 'node', id: 'o' } });
  assert.deepEqual(m.tabbable(), ['o']);
  // A drawing that mounts with a selection starts there.
  assert.deepEqual(mount({ selection: { type: 'node', id: 'c' } }).tabbable(), ['c']);
});

test('the hint of the edit buttons tells why a button is held, and the next step of a new link', () => {
  const m = mount({ editable: true });
  const link = m.button('Link from the selected node');
  const remove = m.button('Remove the selected link');
  const hintOf = (b: FakeElement) => m.box.find((e) => e.getAttribute('id') === b.getAttribute('aria-describedby')).textContent;
  const hint = () => m.box.find((e) => e.getAttribute('class') === 'graph-hint');
  assert.equal(hintOf(link), 'Select a node to start a link.');
  assert.equal(hintOf(remove), 'Select a link to remove it.');
  assert.equal(hint().getAttribute('role'), null, 'no live region');
  assert.equal(hint().getAttribute('aria-live'), null);
  // The hint is in the row of the toolbar, after it.
  const bar = m.box.find((e) => e.getAttribute('role') === 'toolbar');
  assert.equal(hint().parentNode, bar.parentNode);
  m.view.update({ selection: { type: 'node', id: 'a' } });
  assert.equal(hintOf(link), '');
  assert.equal(hintOf(remove), 'Select a link to remove it.');
  link.dispatch(new FakeEvent('click'));
  assert.equal(hintOf(link), 'Select the second node of the link, or press Escape.');
  assert.equal(hintOf(remove), 'Select a link to remove it.', 'each held button has its reason');
  m.key('Escape');
  m.view.update({ selection: { type: 'edge', id: 'ab' } });
  assert.equal(hintOf(link), 'Select a node to start a link.');
  assert.equal(hintOf(remove), '');
  // An app gives its own texts; a read-only graph has no hint.
  m.view.update({ strings: { hintStartLink: 'Vyberte uzel.' } });
  assert.equal(hintOf(link), 'Vyberte uzel.');
  m.view.update({ editable: false });
  assert.deepEqual(m.box.findAll((e) => e.getAttribute('class') === 'graph-hint'), []);
  assert.deepEqual(mount().box.findAll((e) => e.getAttribute('class') === 'graph-hint'), []);
});

test('the counts have a separator of the thousands, and an app gives its own format', () => {
  const n = GRAPH_STRINGS_EN.number;
  assert.deepEqual([0, 7, 999, 1000, 1200, 65536, 1234567].map(n), ['0', '7', '999', '1,000', '1,200', '65,536', '1,234,567']);
  assert.equal(GRAPH_STRINGS_EN.cut({ nodes: 200, edges: 1500 }, 1000, 5000), 'The graph is too large. It shows 1,000 of 1,200 nodes and 5,000 of 6,500 links.');
  assert.equal(GRAPH_STRINGS_EN.textSummary(1000, 4321), 'Nodes and links as a table: 1,000 nodes, 4,321 links');
  // The view gives the strings' format to each text with a count.
  const m = mount({ strings: { number: (x) => `#${x}` } });
  assert.equal(m.box.find((e) => e.tagName === 'summary').textContent, 'Nodes and links as a table: #4 nodes, #4 links');
  assert.equal(m.nodeEl('a').getAttribute('aria-label'), 'Ana, person, #2 links');
  const over = mount({ input: bigGraph(30, 40, 2), layout: { maxNodes: 20, maxEdges: 10 }, strings: { number: (x) => `#${x}` } });
  assert.match(over.status(), /^The graph is too large\. It shows #20 of #30 nodes and #10 of #\d+ links\.$/);
});

test('the item that had the focus stays known: focus() after the app\'s dialog, and a removed focused node', () => {
  // a) A node is selected, the focus is on a link of another node, the app's dialog removes the link.
  const m = mount({ editable: true, selection: { type: 'node', id: 'a' } });
  m.view.focus('c');
  m.key('ArrowRight', { shiftKey: true });
  const gone = m.focused();
  m.key('Delete');
  m.box.find((e) => e.tagName === 'summary').focus();
  assert.deepEqual(m.tabbable(), ['a'], 'outside the drawing, the Tab stop is the selected node');
  m.view.update({ input: { ...family, edges: family.edges.filter((x) => x.id !== gone) } });
  m.view.focus();
  assert.equal(m.focused(), 'c', 'focus() goes to the node of the removed link, not to the selected node');
  // b) The focused node goes in an update while another node is selected: the focus goes to a neighbour.
  const n = mount({ selection: { type: 'node', id: 'o' } });
  n.view.focus('b');
  n.view.update({ input: { ...family, nodes: family.nodes.filter((x) => x.id !== 'b'), edges: family.edges.filter((e) => e.source !== 'b' && e.target !== 'b') } });
  assert.equal(n.focused(), 'a', 'a neighbour that is still drawn, first in the reading order');
});

test('relayout() makes a new layout from the start and keeps the focus and the selection', () => {
  const g = clustered(40, 7);
  const m = mount({ input: g, selection: { type: 'node', id: g.nodes[3]!.id } });
  // Many small changes: each removes 1 link and adds a link between 2 far nodes.
  let input = g;
  for (let i = 0; i < 12; i++) {
    const l = m.view.layout;
    const a = l.nodes[i]!;
    const b = [...l.nodes].sort((p, q) => Math.hypot(q.x - a.x, q.y - a.y) - Math.hypot(p.x - a.x, p.y - a.y))[0]!;
    input = { ...input, edges: [...input.edges.slice(1), { id: `far${i}`, source: a.id, target: b.id }] };
    m.view.update({ input });
  }
  m.view.focus(g.nodes[5]!.id);
  const before = m.view.layout;
  m.view.relayout();
  assert.notEqual(m.view.layout, before);
  assert.deepEqual(positions(m.view.layout), positions(layoutGraph(input)), 'the same as a layout with no previous one');
  assert.deepEqual(m.view.view, fitView(m.view.layout), 'the view is the new fit');
  assert.equal(m.focused(), g.nodes[5]!.id);
  assert.equal(m.nodeEl(g.nodes[3]!.id).getAttribute('aria-pressed'), 'true');
  const mean = (l: GraphLayout) => l.edges.reduce((s, e) => s + Math.hypot(l.nodeById.get(e.source)!.x - l.nodeById.get(e.target)!.x, l.nodeById.get(e.source)!.y - l.nodeById.get(e.target)!.y), 0) / l.edges.length;
  assert.ok(mean(m.view.layout) < mean(before), 'the links are shorter');
});

test('a zoom, a pan and a move of the focus read no layout from the DOM; a focus that fails leaves the state outside', () => {
  const m = mount({ input: clustered(300, 300) });
  const unit = m.svg.styles.get('--graph-unit');
  const reads = m.doc.layoutReads;
  m.button('Zoom in').dispatch(new FakeEvent('click'));
  m.view.focus(m.view.layout.nodes[0]!.id);
  m.key('ArrowRight');
  assert.equal(m.doc.layoutReads, reads, 'no getBoundingClientRect');
  assert.notEqual(m.svg.styles.get('--graph-unit'), unit);
  // A drag pans: --graph-unit keeps its value (the property is set only when it changes).
  let sets = 0;
  const set = m.svg.style.setProperty;
  m.svg.style.setProperty = (k: string, v: string) => {
    sets++;
    set(k, v);
  };
  const ground = m.box.find((e) => e.getAttribute('class') === 'graph-ground');
  ground.dispatch(new FakeEvent('pointerdown', { clientX: 100, clientY: 100, pointerId: 1, button: 0 }));
  ground.dispatch(new FakeEvent('pointermove', { clientX: 160, clientY: 120 }));
  ground.dispatch(new FakeEvent('pointerup', { clientX: 160, clientY: 120 }));
  assert.equal(sets, 0);
  // The drawing is hidden: focus() fails, and the Tab stop follows the app's selection.
  const h = mount({ selection: null });
  (h.box.children[0] as FakeElement).hidden = true;
  h.view.focus('c');
  assert.equal(h.doc.activeElement, null);
  h.view.update({ selection: { type: 'node', id: 'b' } });
  assert.deepEqual(h.tabbable(), ['b']);
  assert.deepEqual(h.box.findAll((e) => e.getAttribute('data-near') === 'true').map((e) => e.getAttribute('data-id')).sort(), ['a', 'ab', 'b', 'ba', 'bc', 'c']);
});

test('destroy removes the drawing and its listeners', () => {
  const m = mount();
  assert.equal(m.box.children.length, 1);
  const root = m.box.children[0] as FakeElement;
  m.view.destroy();
  assert.equal(m.box.children.length, 0);
  // The listeners on the frame are gone; those of the nodes and the edges go with their elements.
  const frame = root.findAll((e) => e.tagName === 'svg' || e.tagName === 'button' || e.tagName === 'details' || e.getAttribute('class') === 'graph-ground');
  assert.ok(frame.length >= 6);
  assert.deepEqual(frame.filter((e) => e.ownListenerCount() > 0).map((e) => e.tagName), []);
});

// ---------- The styles ----------

const graphCss = read('css/graph.css');
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');

test('graph.css reads only tokens that exist, loads nothing, and has no raw color', () => {
  const css = noComments(graphCss);
  const defined = new Set([...read('css/tokens.css').matchAll(/--([a-z0-9-]+):/g), ...css.matchAll(/--([a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\(--([a-z0-9-]+)/g)].map((m) => m[1]));
  // --graph-height: the app sets it. --graph-unit: the component sets it at a small zoom. Each use has a fallback.
  const APP_VARS = new Set(['graph-height', 'graph-unit']);
  for (const m of css.matchAll(/var\(--graph-(height|unit)([^)]*)\)/g)) assert.match(m[2]!, /^, [^)]+$/, m[0]);
  assert.deepEqual([...used].filter((n) => !defined.has(n!) && !APP_VARS.has(n!)), []);
  assert.match(css, /var\(--graph-height, 480px\)/);
  assert.doesNotMatch(css, /url\(|@import/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  // Each tone of the model has its class.
  for (const tone of ['blue', 'teal', 'plum', 'slate', 'ocean', 'moss']) assert.match(css, new RegExp(`\\.graph-tone-${tone} \\{ --graph-tone: var\\(--signal-${tone}\\); --graph-tone-soft: var\\(--signal-${tone}-soft\\); \\}`));
  // The focus mark is the signal color, as :focus-visible in bundle.css.
  assert.match(css, /\.graph-node:focus-visible \.graph-ring \{ stroke: var\(--signal\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(css.replace(/@media \(prefers-reduced-motion: reduce\)[^\n]*/, ''), /transition|animation/);
});

test('the lines and the marks of the graph have 3:1 on the drawing\'s ground in each theme', () => {
  const tokens = JSON.parse(read('tokens/tokens.json'));
  const colors = new Map<string, unknown>(tokens.color.tokens.map((t: { name: string; value: unknown }) => [t.name, t.value]));
  const value = (name: string, theme: string): string => {
    const v = colors.get(name) as string | Record<string, string>;
    assert.ok(v, name);
    const s = typeof v === 'string' ? v : (v[theme] ?? v[tokens.color.themes[0].id])!;
    const alias = /^\{(.+)\}$/.exec(s);
    return alias ? value(alias[1]!, theme) : s;
  };
  const lum = (hex: string) => {
    const h = hex.replace('#', '').slice(0, 6);
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x! + 0.05) / (y! + 0.05);
  };
  const strokes = ['line-control', 'ink-muted', 'signal-blue', 'signal-teal', 'signal-plum', 'signal-slate', 'signal-ocean', 'signal-moss'];
  const fails: string[] = [];
  for (const { id } of tokens.color.themes)
    for (const s of strokes) {
      const r = ratio(value(s, id), value('surface', id));
      if (r < 3) fails.push(`${id}: ${s} on surface = ${r.toFixed(2)}`);
    }
  assert.deepEqual(fails, []);
});
