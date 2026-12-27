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
  layoutGraph,
  mountGraph,
  moveFocus,
  revealPoint,
  zoomView,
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

test('a layout from the previous one moves the kept nodes little, and is the same for the same input', () => {
  const g = bigGraph(300, 400, 21);
  const first = layoutGraph(g);
  const next = { ...g, edges: [...g.edges, { id: 'new', source: 'n00003', target: 'n00250' }] };
  const after = layoutGraph(next, { previous: first });
  assert.deepEqual(positions(layoutGraph(next, { previous: first })), positions(after));
  const moves = after.nodes.map((n) => Math.hypot(n.x - first.nodeById.get(n.id)!.x, n.y - first.nodeById.get(n.id)!.y));
  const mean = moves.reduce((s, d) => s + d, 0) / moves.length;
  // Measured: 1.7 units for this graph, and at most 4.1 for 1 added or removed edge in 4 synthetic graphs. A new
  // layout from the start moves them about 150 units.
  assert.ok(mean < 10, `the mean move is ${mean.toFixed(1)} units`);
  assert.ok(moves.filter((d) => d === 0).length > 200, 'the nodes far from the change stay');
  // A large change starts again: the same layout as with no previous one. Here the same nodes get other edges.
  const other = { nodes: g.nodes, edges: bigGraph(300, 400, 22).edges };
  assert.deepEqual(positions(layoutGraph(other, { previous: first })), positions(layoutGraph(other)));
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
  // 1 item has tabindex 0: the first node of the reading order.
  assert.deepEqual(m.tabbable(), ['a']);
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
  assert.equal(m.focused(), 'a');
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

test('at a small zoom the labels hide, but for the nodes near the focus and the selection', () => {
  const small = mount();
  assert.equal(small.svg.getAttribute('data-far'), null, 'the family is readable at its fit');
  const big = mount({ input: bigGraph(300, 400, 21) });
  assert.equal(big.svg.getAttribute('data-far'), 'true', '300 nodes at the fit');
  assert.ok(Number(big.svg.styles.get('--graph-unit')) > 13 / 9, 'the units of the layout in 1 pixel');
  big.view.focus('n00003');
  assert.equal(big.nodeEl('n00003').getAttribute('data-near'), 'true');
  for (const e of edgesOf(big.view.layout, 'n00003')) assert.equal(big.edgeEl(e.id).getAttribute('data-near'), 'true');
  for (let i = 0; i < 12; i++) big.key('+');
  assert.equal(big.svg.getAttribute('data-far'), null, 'zoomed in, the labels show');
  assert.equal(big.svg.styles.get('--graph-unit'), undefined);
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
