// SPDX-License-Identifier: MIT
// Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
// The graph component: nodes and edges in SVG, drawn with the code of this file and no drawing library.
// The file has 2 parts:
// 1. The view: mountGraph() draws the graph into an element with the DOM, and tells the app what the user chose.
//    It is the supported way to use the component.
// 2. The model, with no DOM: the layout, the moves of the keys, the names, the view box (pan and zoom). The view
//    uses it. It is exported for the tests and for special cases.
// The styles are in css/graph.css. The component reads no data: the app gives the nodes and the edges, and
// the app writes a change. README.md, "Graph", gives the API, the layout's bound and the keys.
// The file imports nothing, so that an app can compile it as a part of its own sources.
/// <reference lib="dom" />

// ---------- The model ----------

/** The default bound: the layout takes the first 1,000 nodes of the input and cuts the rest. */
export const GRAPH_MAX_NODES = 1000;
/** The default bound of the edges between the nodes that the layout keeps. */
export const GRAPH_MAX_EDGES = 5000;
/** The radius of a node's mark, in the units of the layout. */
export const GRAPH_NODE_RADIUS = 10;

/** The colors of a kind: the 6 signal colors of the tokens, or the neutral ink. */
export type GraphTone = 'neutral' | 'blue' | 'teal' | 'plum' | 'slate' | 'ocean' | 'moss';
/** The marks of a kind. A mark tells 2 kinds apart without their color. */
export type GraphShape = 'circle' | 'square' | 'diamond' | 'triangle';

/** A kind of node: its name for a person, its color and its mark. */
export interface GraphKind {
  readonly label: string;
  readonly tone?: GraphTone;
  readonly shape?: GraphShape;
}

export interface GraphNode {
  readonly id: string;
  readonly label: string;
  /** A key of GraphInput.kinds. A node with no kind, or with a kind that kinds does not have, is a neutral circle. */
  readonly kind?: string;
}

export interface GraphEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  /** The name of the edge from its source, for example "parent of". */
  readonly label?: string;
  /** The name of the edge from its target, for example "child of". Only for a directed edge. */
  readonly reverseLabel?: string;
  /** True: the edge goes from source to target and has an arrow. False or absent: it has no direction. */
  readonly directed?: boolean;
}

export interface GraphInput {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly kinds?: Readonly<Record<string, GraphKind>>;
}

export interface GraphLayoutOptions {
  /** The bound of the nodes. Default GRAPH_MAX_NODES. */
  readonly maxNodes?: number;
  /** The bound of the edges. Default GRAPH_MAX_EDGES. */
  readonly maxEdges?: number;
  /**
   * The layout before a change. A node is touched if it is new or its neighbours changed. If the touched and the
   * removed nodes are at most 5, or at most 1/10 of the nodes, each node of the previous layout keeps its point,
   * and only a new node gets a point: a free point near its placed neighbours. Else the layout starts again.
   */
  readonly previous?: GraphLayout;
}

export interface LaidNode extends GraphNode {
  readonly x: number;
  readonly y: number;
  readonly tone: GraphTone;
  readonly shape: GraphShape;
  /** The name of the node's kind, or undefined. */
  readonly kindLabel: string | undefined;
  /** The number of drawn edges at the node. */
  readonly degree: number;
  /** The position in the reading order: by label, then by id. */
  readonly index: number;
}

export interface LaidEdge extends GraphEdge {
  readonly directed: boolean;
  /** The SVG path of the line, from the source's mark to the target's mark. */
  readonly path: string;
  /** The SVG path of the arrow head at the target, or null for an edge with no direction. */
  readonly arrow: string | null;
  readonly labelX: number;
  readonly labelY: number;
}

export interface GraphBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface GraphLayout {
  /** The drawn nodes, in the reading order. */
  readonly nodes: readonly LaidNode[];
  /** The drawn edges, in the order of the input. */
  readonly edges: readonly LaidEdge[];
  readonly nodeById: ReadonlyMap<string, LaidNode>;
  readonly edgeById: ReadonlyMap<string, LaidEdge>;
  /** The box around the nodes and their labels. */
  readonly bounds: GraphBox;
  /** What the bound cut: the nodes past maxNodes, and the edges past maxEdges or with a cut end. */
  readonly cut: { readonly nodes: number; readonly edges: number };
  /** What the layout ignored as wrong: a node with an id again, an edge with an id again, an end that no node has, or the same end 2 times. */
  readonly ignored: { readonly nodes: number; readonly edges: number };
}

// The ideal length of an edge, and the space that a node and its label need.
const EDGE_LENGTH = 110;
const LABEL_HALF_W = 70;
const LABEL_BELOW = 30;
const COMPONENT_GAP = 20;
const ITERATIONS = 200;
// A layout from a previous one: a new node goes to the first free point of a square spiral around its target, in
// steps of SLOT. A point is free if no node is nearer than SLOT_CLEAR (5.5 times the radius of a mark), and no
// drawn edge is nearer than LINE_CLEAR, so that a new node does not sit on a line that is not its own. The label
// pass hides a label that has no room. The spiral has 41 by 41 points: up to 20 steps from the target.
const SLOT = EDGE_LENGTH / 4;
const SLOT_CLEAR = EDGE_LENGTH / 2;
const LINE_CLEAR = GRAPH_NODE_RADIUS + 6;
const SLOT_TRIES = 41 * 41;
const PARALLEL_GAP = 22;
const ARROW_LENGTH = 8;
const ARROW_HALF_W = 4;

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const round = (v: number): number => Math.round(v * 10) / 10;
const fmt = (v: number): string => String(round(v));

/** The item at an index that the code knows to exist. */
const item = <T>(list: readonly T[], i: number): T => {
  const v = list[i];
  if (v === undefined) throw new Error(`graph: no item ${i}`);
  return v;
};
/** The value of a key that the code knows to exist. */
const entry = <K, V>(map: ReadonlyMap<K, V>, key: K): V => {
  const v = map.get(key);
  if (v === undefined) throw new Error(`graph: no entry ${String(key)}`);
  return v;
};

interface Point {
  x: number;
  y: number;
}

const unit = (dx: number, dy: number): Point => {
  const d = Math.sqrt(dx * dx + dy * dy);
  return d === 0 ? { x: 1, y: 0 } : { x: dx / d, y: dy / d };
};

// The points of a square spiral on a grid: (0,0), (1,0), (1,1), (0,1), (-1,1), (-1,0), ... with no trigonometry,
// so that each JavaScript engine gives the same numbers.
const spiral = (count: number): Point[] => {
  const out: Point[] = [];
  let x = 0;
  let y = 0;
  let dx = 1;
  let dy = 0;
  let run = 1;
  let step = 0;
  let turns = 0;
  for (let i = 0; i < count; i++) {
    out.push({ x, y });
    x += dx;
    y += dy;
    step++;
    if (step === run) {
      step = 0;
      [dx, dy] = [-dy, dx];
      turns++;
      if (turns % 2 === 0) run++;
    }
  }
  return out;
};
const SLOT_SPIRAL = spiral(SLOT_TRIES);

// Fruchterman-Reingold on 1 connected component: a fixed number of steps, a temperature that falls in a line, and
// a repulsion only between nodes in the same or in a next cell of a grid (cells of 2 edge lengths). Each step
// visits the cells in a fixed order, so the result is the same for the same input.
const FORWARD: readonly (readonly [number, number])[] = [[1, -1], [1, 0], [1, 1], [0, 1]];
const forceLayout = (pos: Point[], links: readonly (readonly [number, number])[], steps: number, t0: number): void => {
  const n = pos.length;
  if (n < 2) return;
  const k = EDGE_LENGTH;
  const cell = 2 * k;
  const px = Float64Array.from(pos, (p) => p.x);
  const py = Float64Array.from(pos, (p) => p.y);
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  const keyOf = (cx: number, cy: number): number => (cx + 32768) * 65536 + (cy + 32768);
  const push = (i: number, j: number) => {
    let dx = (px[i] ?? 0) - (px[j] ?? 0);
    let dy = (py[i] ?? 0) - (py[j] ?? 0);
    let d2 = dx * dx + dy * dy;
    if (d2 === 0) {
      // 2 nodes at 1 point: push them apart along a fixed line.
      dx = 0.01 * (j - i);
      dy = 0.01;
      d2 = dx * dx + dy * dy;
    }
    if (d2 >= cell * cell) return;
    // The force k²/d along the unit vector (dx, dy)/d is (dx, dy) * k²/d².
    const f = (k * k) / d2;
    fx[i] = (fx[i] ?? 0) + dx * f;
    fy[i] = (fy[i] ?? 0) + dy * f;
    fx[j] = (fx[j] ?? 0) - dx * f;
    fy[j] = (fy[j] ?? 0) - dy * f;
  };
  for (let it = 0; it < steps; it++) {
    fx.fill(0);
    fy.fill(0);
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const key = keyOf(Math.floor((px[i] ?? 0) / cell), Math.floor((py[i] ?? 0) / cell));
      const list = grid.get(key);
      if (list) list.push(i);
      else grid.set(key, [i]);
    }
    for (const [key, list] of grid) {
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) push(item(list, a), item(list, b));
      const cx = Math.floor(key / 65536) - 32768;
      const cy = (key % 65536) - 32768;
      for (const [ox, oy] of FORWARD) {
        const other = grid.get(keyOf(cx + ox, cy + oy));
        if (other) for (const i of list) for (const j of other) push(i, j);
      }
    }
    for (const [a, b] of links) {
      const dx = (px[a] ?? 0) - (px[b] ?? 0);
      const dy = (py[a] ?? 0) - (py[b] ?? 0);
      // The force d²/k along the unit vector is (dx, dy) * d/k.
      const f = Math.sqrt(dx * dx + dy * dy) / k;
      fx[a] = (fx[a] ?? 0) - dx * f;
      fy[a] = (fy[a] ?? 0) - dy * f;
      fx[b] = (fx[b] ?? 0) + dx * f;
      fy[b] = (fy[b] ?? 0) + dy * f;
    }
    const t = t0 * (1 - it / steps);
    for (let i = 0; i < n; i++) {
      const ix = fx[i] ?? 0;
      const iy = fy[i] ?? 0;
      const len = Math.sqrt(ix * ix + iy * iy);
      if (len === 0) continue;
      const m = Math.min(len, t) / len;
      px[i] = (px[i] ?? 0) + ix * m;
      py[i] = (py[i] ?? 0) + iy * m;
    }
  }
  for (let i = 0; i < n; i++) pos[i] = { x: px[i] ?? 0, y: py[i] ?? 0 };
};

/** The bounds of points, with the space of a mark and its label. */
const boxOf = (points: readonly Point[]): { minX: number; minY: number; maxX: number; maxY: number } => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
};

/**
 * Computes the layout. The same input gives the same layout, in any order of its nodes and edges. With
 * options.previous, the same input and the same previous layout give the same layout.
 */
export function layoutGraph(input: GraphInput, options: GraphLayoutOptions = {}): GraphLayout {
  const maxNodes = Math.max(0, Math.floor(options.maxNodes ?? GRAPH_MAX_NODES));
  const maxEdges = Math.max(0, Math.floor(options.maxEdges ?? GRAPH_MAX_EDGES));
  const kinds = input.kinds ?? {};

  // The nodes: the first with an id wins; the bound keeps the first maxNodes of the input.
  const unique = new Map<string, GraphNode>();
  let ignoredNodes = 0;
  for (const node of input.nodes) {
    if (unique.has(node.id)) ignoredNodes++;
    else unique.set(node.id, node);
  }
  const kept = [...unique.values()].slice(0, maxNodes);
  const keptIds = new Set(kept.map((n) => n.id));

  // The edges: a wrong edge is ignored; an edge with a cut end, or past maxEdges, is cut.
  const edgeIds = new Set<string>();
  const edges: GraphEdge[] = [];
  let ignoredEdges = 0;
  let cutEdges = 0;
  for (const edge of input.edges) {
    if (edgeIds.has(edge.id) || edge.source === edge.target || !unique.has(edge.source) || !unique.has(edge.target)) {
      ignoredEdges++;
      continue;
    }
    edgeIds.add(edge.id);
    if (!keptIds.has(edge.source) || !keptIds.has(edge.target) || edges.length >= maxEdges) cutEdges++;
    else edges.push(edge);
  }

  // The positions, computed in the order of the ids, so that the order of the input does not change them.
  const sorted = [...kept].sort((a, b) => byCode(a.id, b.id));
  const at = new Map(sorted.map((n, i) => [n.id, i]));
  const neighbours: number[][] = sorted.map(() => []);
  const pairs = new Set<string>();
  const links: [number, number][] = [];
  for (const e of [...edges].sort((a, b) => byCode(a.id, b.id))) {
    const a = entry(at, e.source);
    const b = entry(at, e.target);
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    if (pairs.has(key)) continue;
    pairs.add(key);
    links.push(a < b ? [a, b] : [b, a]);
    item(neighbours, a).push(b);
    item(neighbours, b).push(a);
  }
  for (const list of neighbours) list.sort((p, q) => p - q);

  // The connected components, each as a sorted list of indexes.
  const component = new Array<number>(sorted.length).fill(-1);
  const comps: number[][] = [];
  for (let s = 0; s < sorted.length; s++) {
    if (component[s] !== -1) continue;
    const members: number[] = [];
    const stack = [s];
    component[s] = comps.length;
    for (let v = stack.pop(); v !== undefined; v = stack.pop()) {
      members.push(v);
      for (const w of item(neighbours, v))
        if (component[w] === -1) {
          component[w] = comps.length;
          stack.push(w);
        }
    }
    members.sort((p, q) => p - q);
    comps.push(members);
  }
  const linksOf = (local: ReadonlyMap<number, number>) =>
    links.flatMap(([a, b]) => {
      const la = local.get(a);
      const lb = local.get(b);
      return la === undefined || lb === undefined ? [] : [[la, lb] as const];
    });

  const position: Point[] = sorted.map(() => ({ x: 0, y: 0 }));
  // A node is touched if the previous layout lacks it or its neighbours changed. The layout starts from the
  // previous one only if the touched and the removed nodes are at most 5, or at most 1/10 of the nodes.
  const prev = options.previous;
  let fromPrevious = false;
  if (prev && prev.nodes.length && sorted.length) {
    const before = new Map<string, Set<string>>();
    for (const e of prev.edges) {
      for (const [p, q] of [[e.source, e.target], [e.target, e.source]] as const) {
        const set = before.get(p);
        if (set) set.add(q);
        else before.set(p, new Set([q]));
      }
    }
    const touched = sorted.map((n, v) => {
      if (!prev.nodeById.has(n.id)) return true;
      const old = before.get(n.id) ?? new Set<string>();
      const now = item(neighbours, v);
      return old.size !== now.length || now.some((w) => !old.has(item(sorted, w).id));
    });
    let changed = touched.filter((t) => t).length;
    for (const n of prev.nodes) if (!keptIds.has(n.id)) changed++;
    fromPrevious = changed <= Math.max(5, Math.floor(sorted.length / 10));
  }

  if (prev && fromPrevious) {
    // Each node of the previous layout keeps its point: an added or a removed edge between them moves nothing.
    // A new node goes to the first free point near the middle of its placed neighbours. A new node with no
    // placed neighbour goes to the first free point near the top right corner of the previous bounds. No node
    // that is placed moves for a new one.
    const placed = sorted.map((n, v) => {
      const p = prev.nodeById.get(n.id);
      if (p) position[v] = { x: p.x, y: p.y };
      return p !== undefined;
    });
    // The points that are taken, in a grid of cells of SLOT_CLEAR, so that a test reads 9 cells.
    const taken = new Map<string, Point[]>();
    const cellOf = (p: Point) => [Math.floor(p.x / SLOT_CLEAR), Math.floor(p.y / SLOT_CLEAR)] as const;
    const takePoint = (p: Point) => {
      const [cx, cy] = cellOf(p);
      const list = taken.get(`${cx} ${cy}`);
      if (list) list.push(p);
      else taken.set(`${cx} ${cy}`, [p]);
    };
    // The drawn edges, in the same grid: each edge is in the cell of each point along it, at steps of SLOT_CLEAR / 2.
    // A segment nearer than LINE_CLEAR to a point has such a point in the 9 cells around it.
    const lines = new Map<string, Set<number>>();
    const segments: [Point, Point][] = [];
    const takeLine = (a: Point, b: Point) => {
      const i = segments.length;
      segments.push([a, b]);
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (SLOT_CLEAR / 2)));
      for (let k = 0; k <= steps; k++) {
        const [cx, cy] = cellOf({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
        const set = lines.get(`${cx} ${cy}`);
        if (set) set.add(i);
        else lines.set(`${cx} ${cy}`, new Set([i]));
      }
    };
    const toSegment = (p: Point, [a, b]: [Point, Point]): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    };
    const isFree = (p: Point): boolean => {
      const [cx, cy] = cellOf(p);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          for (const q of taken.get(`${cx + dx} ${cy + dy}`) ?? []) if (Math.hypot(q.x - p.x, q.y - p.y) < SLOT_CLEAR) return false;
          for (const i of lines.get(`${cx + dx} ${cy + dy}`) ?? []) if (toSegment(p, item(segments, i)) < LINE_CLEAR) return false;
        }
      return true;
    };
    for (let v = 0; v < sorted.length; v++) if (placed[v]) takePoint(item(position, v));
    for (const [a, b] of links) if (placed[a] && placed[b]) takeLine(item(position, a), item(position, b));
    const freeNear = (target: Point): Point => {
      let last = target;
      for (const s of SLOT_SPIRAL) {
        last = { x: round(target.x + s.x * SLOT), y: round(target.y + s.y * SLOT) };
        if (isFree(last)) break;
      }
      return last;
    };
    const place = (v: number, target: Point) => {
      const p = freeNear(target);
      position[v] = p;
      takePoint(p);
      placed[v] = true;
      for (const w of item(neighbours, v)) if (placed[w] && w !== v) takeLine(p, item(position, w));
    };
    for (let left = placed.filter((p) => !p).length; left > 0; ) {
      let progress = false;
      for (let v = 0; v < sorted.length; v++) {
        if (placed[v]) continue;
        const near = item(neighbours, v).filter((w) => placed[w]);
        if (!near.length) continue;
        const mx = near.reduce((s, w) => s + item(position, w).x, 0) / near.length;
        const my = near.reduce((s, w) => s + item(position, w).y, 0) / near.length;
        place(v, { x: mx, y: my });
        left--;
        progress = true;
      }
      if (progress || left === 0) continue;
      // No new node has a placed neighbour: the first of them starts near the top right corner, and its own new
      // neighbours follow it in the next round.
      const v = placed.indexOf(false);
      place(v, { x: prev.bounds.x + prev.bounds.w + LABEL_HALF_W + COMPONENT_GAP, y: prev.bounds.y + GRAPH_NODE_RADIUS });
      left--;
    }
  } else {
    // Each component starts at its node with the most neighbours, and its nodes get the points of a spiral in the
    // order of a breadth-first search, so that linked nodes start near each other.
    const boxes = comps.map((members) => {
      let root = item(members, 0);
      for (const v of members) if (item(neighbours, v).length > item(neighbours, root).length) root = v;
      const order: number[] = [root];
      const seen = new Set([root]);
      for (let i = 0; i < order.length; i++)
        for (const w of item(neighbours, item(order, i)))
          if (!seen.has(w)) {
            seen.add(w);
            order.push(w);
          }
      const local = new Map(order.map((v, i) => [v, i]));
      const pos = spiral(order.length).map((p) => ({ x: p.x * EDGE_LENGTH, y: p.y * EDGE_LENGTH }));
      forceLayout(pos, linksOf(local), ITERATIONS, EDGE_LENGTH);
      const { minX, minY, maxX, maxY } = boxOf(pos);
      return { order, pos, minX, minY, w: maxX - minX + 2 * LABEL_HALF_W, h: maxY - minY + GRAPH_NODE_RADIUS + LABEL_BELOW + GRAPH_NODE_RADIUS };
    });

    // The components in rows: the largest first, each row as wide as the widest component, or as a box of the
    // area of all with the shape of a wide drawing (8 by 5).
    const placing = boxes.map((b, i) => ({ b, i })).sort((p, q) => q.b.order.length - p.b.order.length || p.i - q.i);
    const area = boxes.reduce((s, b) => s + (b.w + COMPONENT_GAP) * (b.h + COMPONENT_GAP), 0);
    const rowWidth = Math.max(Math.sqrt((area * 8) / 5), ...boxes.map((b) => b.w));
    let cx = 0;
    let cy = 0;
    let rowH = 0;
    for (const { b } of placing) {
      if (cx > 0 && cx + b.w > rowWidth) {
        cx = 0;
        cy += rowH + COMPONENT_GAP;
        rowH = 0;
      }
      const ox = cx + LABEL_HALF_W - b.minX;
      const oy = cy + GRAPH_NODE_RADIUS - b.minY;
      b.order.forEach((v, i) => {
        const p = item(b.pos, i);
        position[v] = { x: round(p.x + ox), y: round(p.y + oy) };
      });
      cx += b.w + COMPONENT_GAP;
      rowH = Math.max(rowH, b.h);
    }
  }

  // The reading order: by label, then by id.
  const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  const degree = new Map<string, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const reading = [...kept].sort((a, b) => collator.compare(a.label, b.label) || byCode(a.id, b.id));
  const nodes: LaidNode[] = reading.map((n, index) => {
    const kind = n.kind === undefined ? undefined : kinds[n.kind];
    const p = item(position, entry(at, n.id));
    return { ...n, x: p.x, y: p.y, tone: kind?.tone ?? 'neutral', shape: kind?.shape ?? 'circle', kindLabel: kind?.label, degree: degree.get(n.id) ?? 0, index };
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // The edges' lines. The edges between 1 pair of nodes bend apart from each other, in the order of their ids.
  const groups = new Map<string, string[]>();
  for (const e of edges) {
    const key = byCode(e.source, e.target) < 0 ? `${e.source}\u0000${e.target}` : `${e.target}\u0000${e.source}`;
    const list = groups.get(key);
    if (list) list.push(e.id);
    else groups.set(key, [e.id]);
  }
  for (const list of groups.values()) list.sort(byCode);
  const laidEdges: LaidEdge[] = edges.map((e) => {
    const lo = byCode(e.source, e.target) < 0 ? e.source : e.target;
    const hi = lo === e.source ? e.target : e.source;
    const list = entry(groups, `${lo}\u0000${hi}`);
    const offset = (list.indexOf(e.id) - (list.length - 1) / 2) * PARALLEL_GAP;
    const a = entry(nodeById, lo);
    const b = entry(nodeById, hi);
    const along = unit(b.x - a.x, b.y - a.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    // The control point of a quadratic curve that passes `offset` from the straight line at its middle.
    const c = { x: mid.x - along.y * 2 * offset, y: mid.y + along.x * 2 * offset };
    const s = entry(nodeById, e.source);
    const t = entry(nodeById, e.target);
    const directed = e.directed === true;
    const us = unit(c.x - s.x, c.y - s.y);
    const ut = unit(c.x - t.x, c.y - t.y);
    const endGap = GRAPH_NODE_RADIUS + (directed ? 2 : 0);
    const start = { x: s.x + us.x * GRAPH_NODE_RADIUS, y: s.y + us.y * GRAPH_NODE_RADIUS };
    const end = { x: t.x + ut.x * endGap, y: t.y + ut.y * endGap };
    const path = offset === 0 ? `M${fmt(start.x)} ${fmt(start.y)}L${fmt(end.x)} ${fmt(end.y)}` : `M${fmt(start.x)} ${fmt(start.y)}Q${fmt(c.x)} ${fmt(c.y)} ${fmt(end.x)} ${fmt(end.y)}`;
    let arrow: string | null = null;
    if (directed) {
      const u = { x: -ut.x, y: -ut.y };
      const base = { x: end.x - u.x * ARROW_LENGTH, y: end.y - u.y * ARROW_LENGTH };
      arrow = `M${fmt(end.x)} ${fmt(end.y)}L${fmt(base.x - u.y * ARROW_HALF_W)} ${fmt(base.y + u.x * ARROW_HALF_W)}L${fmt(base.x + u.y * ARROW_HALF_W)} ${fmt(base.y - u.x * ARROW_HALF_W)}Z`;
    }
    return { ...e, directed, path, arrow, labelX: round(0.25 * start.x + 0.5 * c.x + 0.25 * end.x), labelY: round(0.25 * start.y + 0.5 * c.y + 0.25 * end.y) };
  });

  let bounds: GraphBox = { x: 0, y: 0, w: 0, h: 0 };
  if (nodes.length) {
    const { minX, minY, maxX, maxY } = boxOf(nodes);
    const x = minX - LABEL_HALF_W;
    const y = minY - GRAPH_NODE_RADIUS;
    bounds = { x, y, w: maxX + LABEL_HALF_W - x, h: maxY + GRAPH_NODE_RADIUS + LABEL_BELOW - y };
  }
  return {
    nodes,
    edges: laidEdges,
    nodeById,
    edgeById: new Map(laidEdges.map((e) => [e.id, e])),
    bounds,
    cut: { nodes: unique.size - kept.length, edges: cutEdges },
    ignored: { nodes: ignoredNodes, edges: ignoredEdges },
  };
}

/** The other end of an edge, seen from 1 of its ends. */
export const otherEnd = (edge: GraphEdge, nodeId: string): string => (edge.source === nodeId ? edge.target : edge.source);

/** The edges of a node, in the reading order of their other ends, then by id. */
export function edgesOf(layout: GraphLayout, nodeId: string): LaidEdge[] {
  const indexOf = (e: LaidEdge) => layout.nodeById.get(otherEnd(e, nodeId))?.index ?? 0;
  return layout.edges.filter((e) => e.source === nodeId || e.target === nodeId).sort((a, b) => indexOf(a) - indexOf(b) || byCode(a.id, b.id));
}

/** The keys that move the focus from node to node. */
export type GraphMoveKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End';

/**
 * The node that a key moves the focus to. Home and End go to the first and the last node of the reading order.
 * An arrow goes to the nearest node in its direction, inside a quarter of the plane (45 degrees to each side);
 * a node off the arrow's line counts as 2 times farther. With no node in that direction, the focus stays.
 */
export function moveFocus(layout: GraphLayout, fromId: string | null, key: GraphMoveKey): string | null {
  const first = layout.nodes[0];
  const last = layout.nodes[layout.nodes.length - 1];
  if (!first || !last) return null;
  if (key === 'Home') return first.id;
  if (key === 'End') return last.id;
  const from = fromId === null ? undefined : layout.nodeById.get(fromId);
  if (!from) return first.id;
  const [ax, ay] = key === 'ArrowRight' ? [1, 0] : key === 'ArrowLeft' ? [-1, 0] : key === 'ArrowDown' ? [0, 1] : [0, -1];
  let best: LaidNode | undefined;
  let bestScore = Infinity;
  for (const n of layout.nodes) {
    if (n.id === from.id) continue;
    const dx = n.x - from.x;
    const dy = n.y - from.y;
    const along = dx * ax + dy * ay;
    const across = Math.abs(dx * ay - dy * ax);
    if (along <= 0 || across > along) continue;
    const score = along + 2 * across;
    if (score < bestScore) {
      best = n;
      bestScore = score;
    }
  }
  return best ? best.id : from.id;
}

/**
 * The texts of the component. The default is English. For another language, an app gives each text: a text that
 * it does not give stays English. textSummary, nodeName and cut get `number` as their last argument.
 */
export interface GraphStrings {
  /** The role description of the drawing, for a screen reader. */
  readonly graph: string;
  readonly keys: string;
  readonly tools: string;
  readonly zoomIn: string;
  readonly zoomOut: string;
  readonly fit: string;
  readonly startLink: string;
  readonly removeLink: string;
  /** The hint beside the edit buttons, while "link" is held because no node is selected. */
  readonly hintStartLink: string;
  /** The hint while a new link waits for its second node. */
  readonly hintLinkTarget: string;
  /** The hint while "remove" is held because no link is selected. */
  readonly hintRemoveLink: string;
  readonly empty: string;
  /**
   * A count as text, for example 1,200 in English. The view gives it as the last argument to each text below that
   * has a count. Given alone, it changes only the format of the counts: the words stay English.
   */
  readonly number: (n: number) => string;
  readonly textSummary: (nodes: number, edges: number, number?: (n: number) => string) => string;
  readonly columnNode: string;
  readonly columnKind: string;
  readonly columnLinks: string;
  readonly noLinks: string;
  /** The name of a node in the drawing: its label, its kind, its number of edges. */
  readonly nodeName: (node: LaidNode, number?: (n: number) => string) => string;
  /** The name of an edge in the drawing. */
  readonly edgeName: (edge: LaidEdge, source: LaidNode, target: LaidNode) => string;
  /** 1 edge of a node in the text alternative: what the edge is, seen from `from`, to `other`. */
  readonly linkPhrase: (edge: LaidEdge, from: LaidNode, other: LaidNode) => string;
  readonly cut: (cut: GraphLayout['cut'], shownNodes: number, shownEdges: number, number?: (n: number) => string) => string;
  readonly linkPrompt: (source: LaidNode) => string;
}

/** A count in English: the digits in groups of 3, with a comma between them. */
const englishNumber = (n: number): string => {
  const digits = String(Math.abs(Math.trunc(n)));
  let out = '';
  for (let i = 0; i < digits.length; i++) out += (i > 0 && (digits.length - i) % 3 === 0 ? ',' : '') + digits.charAt(i);
  return n < 0 ? `-${out}` : out;
};
const plural = (n: number, one: string, many: string, number: (n: number) => string): string => `${number(n)} ${n === 1 ? one : many}`;

export const GRAPH_STRINGS_EN: GraphStrings = {
  graph: 'graph',
  keys: 'Keys: arrows move to the next node in that direction. Home and End go to the first and the last node. Shift with an arrow moves through the links of the node, and an arrow on a link goes to its other end. Enter or Space selects. Escape goes back or clears the choice. Plus, minus and 0 zoom in, zoom out and fit.',
  tools: 'Graph tools',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit',
  startLink: 'Link from the selected node',
  removeLink: 'Remove the selected link',
  hintStartLink: 'Select a node to start a link.',
  hintLinkTarget: 'Select the second node of the link, or press Escape.',
  hintRemoveLink: 'Select a link to remove it.',
  empty: 'The graph has no nodes.',
  number: englishNumber,
  textSummary: (nodes, edges, number = englishNumber) => `Nodes and links as a table: ${plural(nodes, 'node', 'nodes', number)}, ${plural(edges, 'link', 'links', number)}`,
  columnNode: 'Node',
  columnKind: 'Kind',
  columnLinks: 'Links',
  noLinks: 'No links',
  nodeName: (n, number = englishNumber) => [n.label, n.kindLabel, plural(n.degree, 'link', 'links', number)].filter((s) => s !== undefined).join(', '),
  edgeName: (e, s, t) => `${e.label ?? 'link'}: ${s.label} ${e.directed ? 'to' : 'and'} ${t.label}`,
  linkPhrase: (e, from, other) => {
    if (!e.directed || e.source === from.id) return `${e.label ?? 'linked to'} ${other.label}`;
    return e.reverseLabel !== undefined ? `${e.reverseLabel} ${other.label}` : `${e.label ?? 'linked'}, from ${other.label}`;
  },
  cut: (cut, shownNodes, shownEdges, number = englishNumber) =>
    `The graph is too large. It shows ${number(shownNodes)} of ${number(shownNodes + cut.nodes)} nodes and ${number(shownEdges)} of ${number(shownEdges + cut.edges)} links.`,
  linkPrompt: (s) => `Choose the node to link to ${s.label}. Escape cancels.`,
};

/** The view: the part of the layout that the drawing shows, in the units of the layout. */
export type GraphViewBox = GraphBox;

const VIEW_PAD = 20;
const MIN_VIEW: GraphBox = { x: 0, y: 0, w: 400, h: 240 };
/** The view zooms in to 1/8 of the fitted width, and out to 2 times the fitted width. */
export const GRAPH_ZOOM_IN_LIMIT = 8;
export const GRAPH_ZOOM_OUT_LIMIT = 2;

/** The view that shows the whole layout, with a margin. An empty or small layout gets a view of 400 by 240 units. */
export function fitView(layout: GraphLayout): GraphViewBox {
  if (!layout.nodes.length) return MIN_VIEW;
  const b = layout.bounds;
  const w = Math.max(b.w + 2 * VIEW_PAD, MIN_VIEW.w);
  const h = Math.max(b.h + 2 * VIEW_PAD, MIN_VIEW.h);
  return { x: round(b.x + b.w / 2 - w / 2), y: round(b.y + b.h / 2 - h / 2), w: round(w), h: round(h) };
}

/** Zooms the view by `factor` (above 1 zooms in) around a point, by default its center, inside the zoom limits. */
export function zoomView(view: GraphViewBox, factor: number, fit: GraphViewBox, at?: { x: number; y: number }): GraphViewBox {
  const w = Math.min(Math.max(view.w / factor, fit.w / GRAPH_ZOOM_IN_LIMIT), fit.w * GRAPH_ZOOM_OUT_LIMIT);
  const scale = w / view.w;
  const px = at?.x ?? view.x + view.w / 2;
  const py = at?.y ?? view.y + view.h / 2;
  return { x: round(px - (px - view.x) * scale), y: round(py - (py - view.y) * scale), w: round(w), h: round(view.h * scale) };
}

/** Moves the view by dx and dy units of the layout. */
export const panView = (view: GraphViewBox, dx: number, dy: number): GraphViewBox => ({ ...view, x: round(view.x + dx), y: round(view.y + dy) });

/**
 * The view, moved as little as is necessary to show a point with a margin around it: by default 30 units (a node's
 * mark and its label), and at most 1/4 of the view. A point that the view shows with its margin keeps the view.
 */
export function revealPoint(view: GraphViewBox, p: { x: number; y: number }, margin = 30): GraphViewBox {
  const mx = Math.min(margin, view.w / 4);
  const my = Math.min(margin, view.h / 4);
  let { x, y } = view;
  if (p.x < x + mx) x = p.x - mx;
  else if (p.x > x + view.w - mx) x = p.x - view.w + mx;
  if (p.y < y + my) y = p.y - my;
  else if (p.y > y + view.h - my) y = p.y - view.h + my;
  return x === view.x && y === view.y ? view : { ...view, x: round(x), y: round(y) };
}

// ---------- The labels ----------

/** The size of a node's label on the screen, in pixels, at each zoom. */
export const GRAPH_LABEL_PX = 13;
/** The size of an edge's label on the screen, in pixels, at each zoom. */
export const GRAPH_EDGE_LABEL_PX = 12;
// The width of a character, as a part of the font size, in 5 classes measured with the sans font of the tokens
// (IBM Plex Sans 500) in Chromium, and a sixth class of 1 em for Chinese, Japanese and Korean. The pass reads no
// DOM, so it measures no text. For the labels of the preview's
// graphs, the estimate was 0.91 to 1.02 times the real width. The height of a label's line, as a part of the font
// size.
const NARROW_CHARS = /[\s'ijlí,.!:;[\]|]/u;
const SEMI_CHARS = /[ftťrř(){}\-/\\"IÍ]/u;
const WIDE_CHARS = /[mMwW@%…]/u;
const CAPITALS = /\p{Lu}/u;
// Chinese, Japanese and Korean characters are about 1 em wide in each font.
const FULL_CHARS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const charWidth = (ch: string): number =>
  NARROW_CHARS.test(ch) ? 0.28 : SEMI_CHARS.test(ch) ? 0.37 : WIDE_CHARS.test(ch) ? 0.88 : FULL_CHARS.test(ch) ? 1 : CAPITALS.test(ch) ? 0.66 : 0.57;
const LINE_HEIGHT = 1.25;
// The space around a label that no other label and no mark takes, in pixels: its halo of 2 pixels outside the
// glyphs (a stroke of 4 pixels on the outline).
const LABEL_PAD_PX = 2;
// A node's label is at least 11 pixels and at least 17 units from the node's center: outside the mark and its
// focus ring (15 units, with a stroke of 2 pixels). css/graph.css has the same numbers.
const LABEL_TOP_PX = 11;
const LABEL_TOP_UNITS = GRAPH_NODE_RADIUS + 7;
// The mark of each other node is at least this much farther from a label than the label's own mark, in pixels, so
// that a person sees which node a label names.
const OTHER_MARK_MARGIN_PX = 4;
// The cells of the grid that finds the boxes near a box, in pixels.
const LABEL_CELL_PX = 64;

/** The text of a label: at most 24 characters. */
export const labelText = (s: string): string => (s.length > 24 ? `${s.slice(0, 23)}…` : s);
/** The estimated width of a label's text on the screen, in pixels, for a font size in pixels. */
export const labelWidth = (text: string, px: number): number => {
  let em = 0;
  for (const ch of text) em += charWidth(ch);
  return round(em * px);
};

/** The order of the label pass: what the user is at, then what is near it. */
export interface GraphLabelFocus {
  /** The nodes whose labels show in each case: the selected and the focused node. */
  readonly nodes?: readonly string[];
  /** The edges whose labels show in each case: the selected and the focused edge. */
  readonly edges?: readonly string[];
  /** The nodes that come next, before the others: the neighbours of `nodes`. */
  readonly nearNodes?: readonly string[];
  /** The edges that can show a label, after `nearNodes`: the edges of `nodes`. The other edges show no label. */
  readonly nearEdges?: readonly string[];
}

/** Where a node's label is: below the mark (the default), right of it, above it, or left of it. */
export type GraphLabelSide = 'below' | 'right' | 'above' | 'left';
// The order in which the pass tries the sides.
const LABEL_SIDES: readonly GraphLabelSide[] = ['below', 'right', 'above', 'left'];

export interface GraphLabels {
  /** The nodes whose labels show, with the side of each. */
  readonly nodes: ReadonlyMap<string, GraphLabelSide>;
  /** The edges whose labels show. */
  readonly edges: ReadonlySet<string>;
  /** The box of each label that shows, in pixels from the drawing's top left corner. The key is "n:" or "e:" and the id. */
  readonly boxes: ReadonlyMap<string, GraphBox>;
}

// For each layout: the order of the pass for the other nodes, and the width of each node's label.
const labelCaches = new WeakMap<GraphLayout, { order: readonly LaidNode[]; widths: Map<string, number> }>();

/**
 * The labels that show in a drawing of `width` by `height` pixels that shows the part `view` of the layout. A
 * greedy pass in a fixed order puts each label where no label and no mark is, or hides it: first the labels of
 * focus.nodes and focus.edges (these show in each case), then focus.nearNodes, then focus.nearEdges, then the
 * other nodes by their number of edges (the most first), then by the reading order. A node's label goes to the
 * first free side of below, right, above and left. The marks of all nodes come before all labels. A label that is
 * not fully inside the drawing does not show, but for those of focus.nodes and focus.edges. The sizes come from labelWidth(): the pass reads no DOM, and the same input gives the
 * same labels.
 */
export function placeLabels(layout: GraphLayout, view: GraphViewBox, width: number, height: number, focus: GraphLabelFocus = {}): GraphLabels {
  const nodes = new Map<string, GraphLabelSide>();
  const edges = new Set<string>();
  const boxes = new Map<string, GraphBox>();
  if (!(width > 0 && height > 0 && view.w > 0)) return { nodes, edges, boxes };
  let cache = labelCaches.get(layout);
  if (!cache) {
    cache = { order: [...layout.nodes].sort((a, b) => b.degree - a.degree || a.index - b.index), widths: new Map() };
    labelCaches.set(layout, cache);
  }
  const { order, widths } = cache;
  const s = width / view.w;
  const cols = Math.ceil(width / LABEL_CELL_PX);
  const rows = Math.ceil(height / LABEL_CELL_PX);
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);
  // The boxes that are taken, with their owner: a node's mark has the node's position + 1, a label has -1.
  const x0s: number[] = [];
  const y0s: number[] = [];
  const x1s: number[] = [];
  const y1s: number[] = [];
  const owners: number[] = [];
  const clampCol = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor(x / LABEL_CELL_PX)));
  const clampRow = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / LABEL_CELL_PX)));
  const onScreen = (x0: number, y0: number, x1: number, y1: number) => x1 > 0 && x0 < width && y1 > 0 && y0 < height;
  // The mark of another node counts as grown by `grow` pixels (set below).
  const hits = (x0: number, y0: number, x1: number, y1: number, own: number): boolean => {
    for (let r = clampRow(y0 - grow); r <= clampRow(y1 + grow); r++)
      for (let c = clampCol(x0 - grow); c <= clampCol(x1 + grow); c++)
        for (const b of cells[r * cols + c] ?? []) {
          const owner = owners[b] ?? -1;
          if (owner === own) continue;
          const g = owner > 0 ? grow : 0;
          if ((x0s[b] ?? 0) - g < x1 && x0 < (x1s[b] ?? 0) + g && (y0s[b] ?? 0) - g < y1 && y0 < (y1s[b] ?? 0) + g) return true;
        }
    return false;
  };
  const take = (x0: number, y0: number, x1: number, y1: number, own: number) => {
    const b = x0s.length;
    x0s.push(x0);
    y0s.push(y0);
    x1s.push(x1);
    y1s.push(y1);
    owners.push(own);
    for (let r = clampRow(y0); r <= clampRow(y1); r++) for (let c = clampCol(x0); c <= clampCol(x1); c++) cells[r * cols + c]?.push(b);
  };
  const sx = (x: number) => (x - view.x) * s;
  const sy = (y: number) => (y - view.y) * s;

  const markR = GRAPH_NODE_RADIUS * s + 1.5;
  const gap = Math.max(LABEL_TOP_PX, LABEL_TOP_UNITS * s);
  // A label's own mark center is `gap` from the label. Another mark's center must be OTHER_MARK_MARGIN_PX farther:
  // its box (markR) grows by the rest, after the label's pad.
  const grow = Math.max(0, gap + OTHER_MARK_MARGIN_PX - markR - LABEL_PAD_PX);
  const position = new Map<string, number>();
  layout.nodes.forEach((n, i) => {
    position.set(n.id, i);
    const cx = sx(n.x);
    const cy = sy(n.y);
    // A mark just off the drawing still names a label near the edge: it counts if its grown box is on the drawing.
    if (onScreen(cx - markR - grow, cy - markR - grow, cx + markR + grow, cy + markR + grow)) take(cx - markR, cy - markR, cx + markR, cy + markR, i + 1);
  });


  const nodeH = GRAPH_LABEL_PX * LINE_HEIGHT;
  const edgeH = GRAPH_EDGE_LABEL_PX * LINE_HEIGHT;
  const free = (x: number, y: number, w: number, h: number, own: number): boolean => {
    const x0 = x - LABEL_PAD_PX;
    const y0 = y - LABEL_PAD_PX;
    const x1 = x + w + LABEL_PAD_PX;
    const y1 = y + h + LABEL_PAD_PX;
    return x >= 0 && y >= 0 && x + w <= width && y + h <= height && !hits(x0, y0, x1, y1, own);
  };
  const keep = (key: string, x: number, y: number, w: number, h: number) => {
    take(x - LABEL_PAD_PX, y - LABEL_PAD_PX, x + w + LABEL_PAD_PX, y + h + LABEL_PAD_PX, -1);
    boxes.set(key, { x: round(x), y: round(y), w: round(w), h: round(h) });
  };
  const tryNode = (id: string, always: boolean) => {
    const n = layout.nodeById.get(id);
    if (!n || nodes.has(id)) return;
    let w = widths.get(id);
    if (w === undefined) {
      w = labelWidth(labelText(n.label), GRAPH_LABEL_PX);
      widths.set(id, w);
    }
    const cx = sx(n.x);
    const cy = sy(n.y);
    const own = (position.get(id) ?? -2) + 1;
    const at = (side: GraphLabelSide): [number, number] =>
      side === 'below' ? [cx - w / 2, cy + gap] : side === 'right' ? [cx + gap, cy - nodeH / 2] : side === 'above' ? [cx - w / 2, cy - gap - nodeH] : [cx - gap - w, cy - nodeH / 2];
    let side = LABEL_SIDES.find((d) => free(...at(d), w, nodeH, own));
    if (side === undefined && always) side = 'below';
    if (side === undefined) return;
    keep(`n:${id}`, ...at(side), w, nodeH);
    nodes.set(id, side);
  };
  const tryEdge = (id: string, always: boolean) => {
    const e = layout.edgeById.get(id);
    if (!e || e.label === undefined || edges.has(id)) return;
    const w = labelWidth(labelText(e.label), GRAPH_EDGE_LABEL_PX);
    const x = sx(e.labelX) - w / 2;
    const y = sy(e.labelY) - edgeH / 2;
    if (!always && !free(x, y, w, edgeH, 0)) return;
    keep(`e:${id}`, x, y, w, edgeH);
    edges.add(id);
  };

  for (const id of focus.nodes ?? []) tryNode(id, true);
  for (const id of focus.edges ?? []) tryEdge(id, true);
  for (const id of focus.nearNodes ?? []) tryNode(id, false);
  for (const id of focus.nearEdges ?? []) tryEdge(id, false);
  for (const n of order) tryNode(n.id, false);
  return { nodes, edges, boxes };
}

// ---------- The view ----------

/** What the user chose: a node, an edge, or nothing. */
export type GraphSelection = { readonly type: 'node'; readonly id: string } | { readonly type: 'edge'; readonly id: string };

export interface GraphViewOptions {
  readonly input: GraphInput;
  /** The accessible name of the drawing, for example "Links of Jana Nováková". */
  readonly label: string;
  readonly strings?: Partial<GraphStrings>;
  /** The bounds of the layout. The view passes its previous layout itself. */
  readonly layout?: Omit<GraphLayoutOptions, 'previous'>;
  /** True: the toolbar has "link" and "remove", and the Delete key asks to remove the selected link. */
  readonly editable?: boolean;
  /** The selection that the app sets. The component does not change it by itself: it tells onSelect. */
  readonly selection?: GraphSelection | null;
  /** The app's own text in the status line, for example that its source cut the graph. An empty text clears it. */
  readonly notice?: string;
  /** The user selected a node or an edge, or cleared the selection (null). */
  readonly onSelect?: (selection: GraphSelection | null) => void;
  /** The user chose 2 nodes for a new link: first the source, then the target. The app asks the rest and writes. */
  readonly onAddEdge?: (ends: { readonly source: string; readonly target: string }) => void;
  /** The user asked to remove an edge. The app confirms and writes. */
  readonly onRemoveEdge?: (edgeId: string) => void;
}

export interface GraphView {
  /**
   * Changes options. An option that is absent or undefined keeps its value. A new input (another object) computes
   * the layout again from the previous one; the same values again change nothing.
   */
  update(options: Partial<GraphViewOptions>): void;
  /** Moves the focus to a node, or to the current node. */
  focus(nodeId?: string): void;
  /**
   * Computes the layout again from the start, with no previous layout, and shows it at the fit. The focus and the
   * selection stay. Kept nodes never move after a small change, so an app calls it when the user asks for a new
   * picture, for example after many small changes have made long links.
   */
  relayout(): void;
  readonly layout: GraphLayout;
  readonly view: GraphViewBox;
  /** Removes the drawing and its listeners. */
  destroy(): void;
}

const SVG = 'http://www.w3.org/2000/svg';
let mounted = 0;

const markOf = (shape: GraphShape): { tag: 'rect' | 'path' | 'circle'; attrs: Record<string, string> } => {
  const r = GRAPH_NODE_RADIUS;
  if (shape === 'square') return { tag: 'rect', attrs: { x: String(-r + 1), y: String(-r + 1), width: String(2 * r - 2), height: String(2 * r - 2), rx: '2' } };
  if (shape === 'diamond') return { tag: 'path', attrs: { d: `M0 ${-r - 1}L${r + 1} 0L0 ${r + 1}L${-r - 1} 0Z` } };
  if (shape === 'triangle') return { tag: 'path', attrs: { d: `M0 ${-r - 1}L${r + 1} ${r - 1}L${-r - 1} ${r - 1}Z` } };
  return { tag: 'circle', attrs: { r: String(r) } };
};

const sameSelection = (a: GraphSelection | null | undefined, b: GraphSelection | null | undefined): boolean => (a ?? null) === (b ?? null) || (!!a && !!b && a.type === b.type && a.id === b.id);
const sameLayoutOptions = (a: GraphViewOptions['layout'], b: GraphViewOptions['layout']): boolean => a?.maxNodes === b?.maxNodes && a?.maxEdges === b?.maxEdges;
const sameStrings = (a: Partial<GraphStrings> | undefined, b: Partial<GraphStrings> | undefined): boolean => {
  const x: Record<string, unknown> = { ...a };
  const y: Record<string, unknown> = { ...b };
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => x[k] === y[k]);
};

type Current = { type: 'node'; id: string } | { type: 'edge'; id: string; anchor: string };
const keyOf = (c: { type: 'node' | 'edge'; id: string } | null | undefined): string | null => (c ? `${c.type === 'node' ? 'n' : 'e'}:${c.id}` : null);

/**
 * Draws a graph into `container` and keeps it in step with update(). The drawing is an SVG with role
 * "application": its nodes and edges get the focus, and the arrow keys reach the component also in the browse
 * mode of a screen reader. Below it, a table gives the same nodes and links as text.
 */
export function mountGraph(container: HTMLElement, initial: GraphViewOptions): GraphView {
  const doc = container.ownerDocument;
  const uid = `graph-${++mounted}`;
  let opts: GraphViewOptions = initial;
  let strings: GraphStrings = { ...GRAPH_STRINGS_EN, ...initial.strings };
  let layout = layoutGraph(opts.input, opts.layout);
  let fit = fitView(layout);
  let view = fit;
  // The item with tabindex 0: a node, or an edge reached from its anchor node.
  let current: Current | null = null;
  let linkSource: string | null = null;
  const nodeEls = new Map<string, SVGGElement>();
  const edgeEls = new Map<string, SVGGElement>();
  const cleanups: (() => void)[] = [];

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] => {
    const e = doc.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  const listen = (target: EventTarget, type: string, fn: (e: Event) => void, options?: AddEventListenerOptions) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  const has = (parent: Node, child: Element | null): boolean => child !== null && parent.contains(child);

  // The frame: the toolbar with the hint of the edit buttons beside it, the status line, the drawing, the keys and
  // the table.
  const root = el('div', { class: 'graph' });
  const head = el('div', { class: 'graph-head' });
  const bar = el('div', { class: 'graph-bar', role: 'toolbar', 'aria-controls': `${uid}-svg` });
  const btn = () => el('button', { type: 'button', class: 'btn btn-sm' });
  const zoomInBtn = btn();
  zoomInBtn.textContent = '+';
  const zoomOutBtn = btn();
  zoomOutBtn.textContent = '−';
  const fitBtn = btn();
  // The edit buttons are in the toolbar only while the graph is editable. A held button has aria-disabled, never
  // disabled, so that it keeps the focus and tells why it does nothing.
  const linkBtn = btn();
  const removeBtn = btn();
  // The hint tells why an edit button is held, with 1 part for each button (its aria-describedby). It is no live
  // region: the status line tells the steps of a new link.
  const hint = el('p', { class: 'graph-hint' });
  const linkHint = el('span', { id: `${uid}-hint-link` });
  const removeHint = el('span', { id: `${uid}-hint-remove` });
  hint.append(linkHint, removeHint);
  linkBtn.setAttribute('aria-describedby', `${uid}-hint-link`);
  removeBtn.setAttribute('aria-describedby', `${uid}-hint-remove`);
  const status = el('p', { class: 'graph-status', role: 'status' });
  const svg = svgEl('svg', { class: 'graph-canvas', id: `${uid}-svg`, role: 'application', 'aria-describedby': `${uid}-keys`, preserveAspectRatio: 'xMidYMid meet' });
  const ground = svgEl('rect', { class: 'graph-ground' });
  const edgeLayer = svgEl('g', { class: 'graph-edges' });
  const nodeLayer = svgEl('g', { class: 'graph-nodes' });
  svg.append(ground, edgeLayer, nodeLayer);
  const keys = el('p', { class: 'graph-keys', id: `${uid}-keys` });
  const details = el('details', { class: 'graph-text' });
  const summary = el('summary');
  details.append(summary);
  bar.append(zoomInBtn, zoomOutBtn, fitBtn);
  head.append(bar);
  root.append(head, status, svg, keys, details);
  container.append(root);

  const node = (id: string) => layout.nodeById.get(id);
  const selected = (): GraphSelection | null => opts.selection ?? null;
  const select = (s: GraphSelection | null) => opts.onSelect?.(s);
  const held = (b: HTMLButtonElement) => b.getAttribute('aria-disabled') === 'true';

  // The part of the layout that the drawing shows: the view, grown to the shape of the drawing
  // (preserveAspectRatio "xMidYMid meet").
  const visibleIn = (r: { width: number; height: number }): GraphViewBox => {
    if (!r.width || !r.height) return view;
    const scale = Math.max(view.w / r.width, view.h / r.height);
    const w = r.width * scale;
    const h = r.height * scale;
    return { x: view.x + view.w / 2 - w / 2, y: view.y + view.h / 2 - h / 2, w, h };
  };
  // The size of the drawing in pixels. It is read at each new layout and when the ResizeObserver tells a new size,
  // so that a zoom, a pan or a move of the focus reads no layout from the DOM.
  let size = { width: 0, height: 0 };
  const measure = () => {
    const r = svg.getBoundingClientRect();
    size = { width: r.width, height: r.height };
  };
  const visible = (): GraphViewBox => visibleIn(size);

  // The labels: placeLabels() chooses them at each change of the view, the size, the focus, the selection and
  // the layout. A node whose label does not show has data-label "hidden", and a node whose label is not below its
  // mark has its side ("right", "above", "left"). An edge whose label shows has data-label "shown". Only the
  // elements whose state differs change.
  let labelFocus: GraphLabelFocus = {};
  let shownLabels = new Map<string, string>();
  const drawLabels = () => {
    const r = size;
    // The value of data-label for each element that has one: a node's label that is hidden or not below its mark,
    // and an edge's label that shows.
    const next = new Map<string, string>();
    if (r.width > 0 && r.height > 0) {
      const placed = placeLabels(layout, visibleIn(r), r.width, r.height, labelFocus);
      for (const n of layout.nodes) {
        const side = placed.nodes.get(n.id) ?? 'hidden';
        if (side !== 'below') next.set(`n:${n.id}`, side);
      }
      for (const id of placed.edges) next.set(`e:${id}`, 'shown');
    } else {
      // A drawing with no size yet: each node's label, and the labels of the edges near the focus.
      for (const id of [...(labelFocus.edges ?? []), ...(labelFocus.nearEdges ?? [])]) next.set(`e:${id}`, 'shown');
    }
    for (const k of shownLabels.keys()) if (!next.has(k)) itemEl(k)?.removeAttribute('data-label');
    const kept = new Map<string, string>();
    for (const [k, v] of next) {
      const g = itemEl(k);
      if (!g) continue;
      if (shownLabels.get(k) !== v) g.setAttribute('data-label', v);
      kept.set(k, v);
    }
    shownLabels = kept;
  };

  let shownUnit = '';
  const drawView = () => {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    // The ground takes the clicks and the drags of the empty space; it is larger than each view at this zoom.
    ground.setAttribute('x', String(view.x - view.w));
    ground.setAttribute('y', String(view.y - view.h));
    ground.setAttribute('width', String(3 * view.w));
    ground.setAttribute('height', String(3 * view.h));
    // The labels keep their size in pixels at each zoom: --graph-unit is the units of the layout in 1 pixel. The
    // property is set through the CSSOM, which a CSP without 'unsafe-inline' permits.
    const r = size;
    // The property is set only when its text changes: a pan keeps it, and so needs no new style for each label.
    const unit = r.width > 0 ? String(Math.round((visibleIn(r).w / r.width) * 1000) / 1000) : '';
    if (unit !== shownUnit) {
      if (unit) svg.style.setProperty('--graph-unit', unit);
      else svg.style.removeProperty('--graph-unit');
      shownUnit = unit;
    }
    drawLabels();
  };
  const setView = (next: GraphViewBox) => {
    view = next;
    drawView();
  };

  // The state on the elements, changed only where it differs from what is shown, so that a move of the focus
  // touches a few elements, also at the bound.
  let shownTab: string | null = null;
  let shownSel: string | null = null;
  let shownLink: string | null = null;
  let shownNear = new Set<string>();
  const itemEl = (key: string | null): SVGGElement | undefined => (key === null ? undefined : key.startsWith('n:') ? nodeEls.get(key.slice(2)) : edgeEls.get(key.slice(2)));
  const forget = (key: string) => {
    if (shownTab === key) shownTab = null;
    if (shownSel === key) shownSel = null;
    if (shownLink === key) shownLink = null;
    shownNear.delete(key);
    shownLabels.delete(key);
  };

  // The Tab stop of a drawing that never had the focus: the selected node, else the node nearest to the top left
  // corner of the layout (the first in the reading order of the picture).
  const firstStop = (): Current | null => {
    const sel = selected();
    if (sel?.type === 'node' && layout.nodeById.has(sel.id)) return { type: 'node', id: sel.id };
    const b = layout.bounds;
    let best: LaidNode | undefined;
    let bestD = Infinity;
    for (const n of layout.nodes) {
      const d = (n.x - b.x) ** 2 + (n.y - b.y) ** 2;
      if (d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best ? { type: 'node', id: best.id } : null;
  };

  // A key whose element does not exist yet counts as not shown, so that the next drawState marks the new element.
  const shownIfDrawn = (key: string | null): string | null => (itemEl(key) ? key : null);
  // focusIn: the drawing holds the focus. Only then the current item counts as near. `current` stays the item that
  // had the focus last. The Tab stop is the selected node while the focus is outside the drawing, else `current`.
  let stateFocusIn = false;
  const drawState = (focusIn = has(svg, doc.activeElement)) => {
    stateFocusIn = focusIn;
    const sel = selected();
    const stop: Current | null = !focusIn && sel?.type === 'node' && nodeEls.has(sel.id) ? { type: 'node', id: sel.id } : current;
    const tab = stop ? keyOf(stop) : null;
    if (tab !== shownTab) {
      itemEl(shownTab)?.setAttribute('tabindex', '-1');
      itemEl(tab)?.setAttribute('tabindex', '0');
      shownTab = shownIfDrawn(tab);
    }
    const selKey = keyOf(sel);
    if (selKey !== shownSel) {
      itemEl(shownSel)?.setAttribute('aria-pressed', 'false');
      itemEl(selKey)?.setAttribute('aria-pressed', 'true');
      shownSel = shownIfDrawn(selKey);
    }
    const linkKey = linkSource === null ? null : `n:${linkSource}`;
    if (linkKey !== shownLink) {
      itemEl(shownLink)?.removeAttribute('data-link-source');
      itemEl(linkKey)?.setAttribute('data-link-source', 'true');
      shownLink = shownIfDrawn(linkKey);
    }
    // Near: the selected node, and the focused node while the drawing holds the focus, with their edges and their
    // neighbours.
    const near = new Set<string>();
    const centers: string[] = [];
    const nearNodes: string[] = [];
    const nearEdges: string[] = [];
    const focusedId = !focusIn ? null : current?.type === 'node' ? current.id : (current?.anchor ?? null);
    for (const id of [sel?.type === 'node' ? sel.id : null, focusedId]) {
      if (id === null || !nodeEls.has(id) || near.has(`n:${id}`)) continue;
      near.add(`n:${id}`);
      centers.push(id);
    }
    for (const id of centers)
      for (const e of edgesOf(layout, id)) {
        near.add(`e:${e.id}`);
        nearEdges.push(e.id);
        const other = otherEnd(e, id);
        if (!near.has(`n:${other}`)) nearNodes.push(other);
        near.add(`n:${other}`);
      }
    for (const k of shownNear) if (!near.has(k)) itemEl(k)?.removeAttribute('data-near');
    for (const k of near) if (!shownNear.has(k)) itemEl(k)?.setAttribute('data-near', 'true');
    shownNear = near;
    const pinnedEdges = [sel?.type === 'edge' ? sel.id : null, focusIn && current?.type === 'edge' ? current.id : null].filter((id): id is string => id !== null);
    labelFocus = { nodes: centers, edges: pinnedEdges, nearNodes, nearEdges };
    drawLabels();

    linkBtn.setAttribute('aria-disabled', String(sel?.type !== 'node' || linkSource !== null));
    removeBtn.setAttribute('aria-disabled', String(sel?.type !== 'edge'));
    // The hint: the reason of each held edit button, or the next step of a new link.
    const linkText = linkSource !== null ? strings.hintLinkTarget : sel?.type === 'node' ? '' : strings.hintStartLink;
    const removeText = sel?.type === 'edge' && linkSource === null ? '' : strings.hintRemoveLink;
    if (linkHint.textContent !== linkText) linkHint.textContent = linkText;
    if (removeHint.textContent !== removeText) removeHint.textContent = removeText;
    const shown = layout.nodes.length;
    const lines: string[] = [];
    if (opts.notice) lines.push(opts.notice);
    if (!shown) lines.push(strings.empty);
    if (layout.cut.nodes || layout.cut.edges) lines.push(strings.cut(layout.cut, shown, layout.edges.length, strings.number));
    const source = linkSource === null ? undefined : node(linkSource);
    if (source) lines.push(strings.linkPrompt(source));
    // The same text again is not set again, so that a screen reader does not read it again.
    const text = lines.join(' ');
    if (status.textContent !== text) status.textContent = text;
    drawTablePressed();
  };

  const focusItem = (to: Current | null) => {
    current = to;
    // The focus goes into the drawing now: the state is drawn as it is with the focus.
    drawState(true);
    if (!to) return;
    const target = to.type === 'node' ? nodeEls.get(to.id) : edgeEls.get(to.id);
    const n = to.type === 'node' ? node(to.id) : undefined;
    const e = to.type === 'edge' ? layout.edgeById.get(to.id) : undefined;
    const p = n ?? (e ? { x: e.labelX, y: e.labelY } : undefined);
    if (p) {
      // The drawing shows more than the view where its shape differs: the reveal reads what it shows.
      const seen = visible();
      const next = revealPoint(seen, p);
      if (next !== seen) setView(panView(view, next.x - seen.x, next.y - seen.y));
    }
    target?.focus({ preventScroll: true });
    // The focus call fails in a hidden container: then the state is drawn as it is without the focus.
    if (!has(svg, doc.activeElement)) drawState(false);
  };

  const chooseNode = (id: string) => {
    if (linkSource !== null) {
      const source = linkSource;
      if (source === id) return;
      linkSource = null;
      drawState();
      opts.onAddEdge?.({ source, target: id });
      return;
    }
    select({ type: 'node', id });
  };

  // The elements of the nodes and the edges are made 1 time for each id, and a new layout changes only their
  // attributes. So an element keeps the focus through an update.
  const makeNode = (id: string): SVGGElement => {
    const g = svgEl('g', { role: 'button', tabindex: '-1', 'aria-pressed': 'false', 'data-id': id });
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      focusItem({ type: 'node', id });
      chooseNode(id);
    });
    g.addEventListener('focus', () => {
      if (current?.type !== 'node' || current.id !== id) {
        current = { type: 'node', id };
        drawState();
      }
    });
    return g;
  };
  const paintNode = (g: SVGGElement, n: LaidNode) => {
    g.setAttribute('class', `graph-node graph-tone-${n.tone}`);
    g.setAttribute('transform', `translate(${n.x} ${n.y})`);
    g.setAttribute('aria-label', strings.nodeName(n, strings.number));
    const mark = markOf(n.shape);
    const label = svgEl('text', { class: 'graph-label', y: String(GRAPH_NODE_RADIUS + 16), 'aria-hidden': 'true' });
    label.textContent = labelText(n.label);
    g.replaceChildren(svgEl('circle', { class: 'graph-ring', r: String(GRAPH_NODE_RADIUS + 5) }), svgEl(mark.tag, { class: 'graph-mark', ...mark.attrs }), label);
  };
  const makeEdge = (id: string): SVGGElement => {
    const g = svgEl('g', { class: 'graph-edge', role: 'button', tabindex: '-1', 'aria-pressed': 'false', 'data-id': id });
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const e = layout.edgeById.get(id);
      if (!e) return;
      const anchor = current?.type === 'node' && (current.id === e.source || current.id === e.target) ? current.id : e.source;
      focusItem({ type: 'edge', id, anchor });
      select({ type: 'edge', id });
    });
    g.addEventListener('focus', () => {
      const e = layout.edgeById.get(id);
      if (e && (current?.type !== 'edge' || current.id !== id)) {
        current = { type: 'edge', id, anchor: e.source };
        drawState();
      }
    });
    return g;
  };
  const paintEdge = (g: SVGGElement, e: LaidEdge) => {
    const s = entry(layout.nodeById, e.source);
    const t = entry(layout.nodeById, e.target);
    g.setAttribute('aria-label', strings.edgeName(e, s, t));
    const parts: SVGElement[] = [svgEl('path', { class: 'graph-hit', d: e.path }), svgEl('path', { class: 'graph-line', d: e.path })];
    if (e.arrow) parts.push(svgEl('path', { class: 'graph-arrow', d: e.arrow }));
    if (e.label !== undefined) {
      const label = svgEl('text', { class: 'graph-edge-label', x: String(e.labelX), y: String(e.labelY), 'aria-hidden': 'true' });
      label.textContent = labelText(e.label);
      parts.push(label);
    }
    g.replaceChildren(...parts);
  };

  // After a change, the focus stays on its item. If the item went: a removed link gives the focus to its anchor
  // node; a removed node to a neighbour that is still drawn, else to the nearest node, else to the first node.
  const fallback = (goneId: string, old: GraphLayout): Current | null => {
    if (layout.nodeById.has(goneId)) return { type: 'node', id: goneId };
    const near = old.edges
      .filter((e) => e.source === goneId || e.target === goneId)
      .map((e) => layout.nodeById.get(otherEnd(e, goneId)))
      .filter((n): n is LaidNode => n !== undefined)
      .sort((a, b) => a.index - b.index)[0];
    if (near) return { type: 'node', id: near.id };
    const was = old.nodeById.get(goneId);
    let best: LaidNode | undefined;
    if (was)
      for (const n of layout.nodes)
        if (!best || Math.hypot(n.x - was.x, n.y - was.y) < Math.hypot(best.x - was.x, best.y - was.y)) best = n;
    best ??= layout.nodes[0];
    return best ? { type: 'node', id: best.id } : null;
  };

  // While the sync runs, the removal of the focused element fires a focusout (Chromium does): it is ignored, and
  // the sync moves the focus itself.
  let syncing = false;
  const syncGraph = (old: GraphLayout) => {
    syncing = true;
    try {
      syncElements(old);
    } finally {
      syncing = false;
    }
  };
  const syncElements = (old: GraphLayout) => {
    measure();
    const focusInside = has(svg, doc.activeElement);
    for (const [id, g] of nodeEls)
      if (!layout.nodeById.has(id)) {
        g.remove();
        nodeEls.delete(id);
        forget(`n:${id}`);
      }
    for (const [id, g] of edgeEls)
      if (!layout.edgeById.has(id)) {
        g.remove();
        edgeEls.delete(id);
        forget(`e:${id}`);
      }
    for (const e of layout.edges) {
      let g = edgeEls.get(e.id);
      if (!g) {
        g = makeEdge(e.id);
        edgeEls.set(e.id, g);
        edgeLayer.append(g);
      }
      paintEdge(g, e);
    }
    for (const n of layout.nodes) {
      let g = nodeEls.get(n.id);
      if (!g) {
        g = makeNode(n.id);
        nodeEls.set(n.id, g);
        nodeLayer.append(g);
      }
      paintNode(g, n);
    }
    if (current?.type === 'edge' && !edgeEls.has(current.id)) current = fallback(current.anchor, old);
    else if (current?.type === 'node' && !nodeEls.has(current.id)) current = fallback(current.id, old);
    current ??= firstStop();
    if (linkSource !== null && !nodeEls.has(linkSource)) linkSource = null;
    summary.textContent = strings.textSummary(layout.nodes.length, layout.edges.length, strings.number);
    if (details.open) drawTable();
    drawView();
    if (focusInside && current) focusItem(current);
    else drawState();
  };

  // The text alternative: 1 row for each node, with its kind and its links. A node's name and each link are
  // buttons that select, as the drawing does. It is drawn when it opens and after a new layout, never for a
  // selection: a selection changes only the aria-pressed of 2 keys' buttons.
  let tableBox: HTMLDivElement | null = null;
  let tableLayout: GraphLayout | null = null;
  let tableButtons: HTMLButtonElement[] = [];
  let pressedKeys = new Map<string, HTMLButtonElement[]>();
  let tablePressed: string | null = null;
  const drawTablePressed = () => {
    const key = keyOf(selected());
    if (key === tablePressed) return;
    for (const b of tablePressed === null ? [] : (pressedKeys.get(tablePressed) ?? [])) b.setAttribute('aria-pressed', 'false');
    for (const b of key === null ? [] : (pressedKeys.get(key) ?? [])) b.setAttribute('aria-pressed', 'true');
    tablePressed = key;
  };
  const drawTable = () => {
    // The focus in the table stays on the button of the same row and key, else of the same key, else of the row.
    const active = doc.activeElement;
    const keep = tableBox && active && has(tableBox, active) ? { row: active.getAttribute('data-row'), key: active.getAttribute('data-key') } : null;
    tableBox?.remove();
    const box = el('div', { class: 'table-box' });
    const table = el('table', { class: 'table' });
    const head = el('tr');
    for (const h of [strings.columnNode, strings.columnKind, strings.columnLinks]) head.append(el('th', { scope: 'col' }, h));
    const thead = el('thead');
    thead.append(head);
    const tbody = el('tbody');
    const buttons: HTMLButtonElement[] = [];
    const keyed = new Map<string, HTMLButtonElement[]>();
    const button = (row: string, key: string, text: string, onClick: () => void) => {
      const b = el('button', { type: 'button', class: 'btn-link', 'aria-pressed': 'false', 'data-row': row, 'data-key': key }, text);
      b.addEventListener('click', onClick);
      buttons.push(b);
      const list = keyed.get(key);
      if (list) list.push(b);
      else keyed.set(key, [b]);
      return b;
    };
    for (const n of layout.nodes) {
      const tr = el('tr');
      const th = el('th', { scope: 'row' });
      th.append(button(n.id, `n:${n.id}`, n.label, () => chooseNode(n.id)));
      const td = el('td');
      const list = edgesOf(layout, n.id);
      if (!list.length) td.textContent = strings.noLinks;
      else {
        const ul = el('ul', { class: 'graph-links' });
        for (const e of list) {
          const other = node(otherEnd(e, n.id));
          if (!other) continue;
          const li = el('li');
          li.append(button(n.id, `e:${e.id}`, strings.linkPhrase(e, n, other), () => select({ type: 'edge', id: e.id })));
          ul.append(li);
        }
        td.append(ul);
      }
      tr.append(th, el('td', {}, n.kindLabel ?? ''), td);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    box.append(table);
    details.append(box);
    tableBox = box;
    tableLayout = layout;
    tableButtons = buttons;
    pressedKeys = keyed;
    tablePressed = null;
    drawTablePressed();
    if (keep) {
      const to =
        tableButtons.find((b) => b.getAttribute('data-row') === keep.row && b.getAttribute('data-key') === keep.key) ??
        tableButtons.find((b) => b.getAttribute('data-key') === keep.key) ??
        tableButtons.find((b) => b.getAttribute('data-key') === `n:${keep.row ?? ''}`);
      (to ?? summary).focus({ preventScroll: true });
    }
  };
  listen(details, 'toggle', () => {
    if (details.open && tableLayout !== layout) drawTable();
  });

  // The focus comes into the drawing or goes out of it: the current item counts as near only while it is inside.
  // The listeners are on the root, not on the SVG: Chromium makes an SVG element with a focus listener a Tab stop.
  listen(root, 'focusin', (event) => {
    if (!stateFocusIn && has(svg, event.target as Element | null)) drawState(true);
  });
  listen(root, 'focusout', (event) => {
    // relatedTarget is the element that gets the focus, or null.
    const to = (event as FocusEvent).relatedTarget as Element | null;
    if (!syncing && stateFocusIn && !has(svg, to)) drawState(false);
  });

  // The keys of the drawing. Each key that the component uses has preventDefault, so the page does not scroll.
  listen(svg, 'keydown', (event) => {
    const e = event as KeyboardEvent;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    const cur = current;
    let used = true;
    if (k === '+' || k === '=') setView(zoomView(view, 1.25, fit));
    else if (k === '-' || k === '_') setView(zoomView(view, 0.8, fit));
    else if (k === '0') setView(fit);
    else if (!cur) used = false;
    else if (k === 'Enter' || k === ' ') {
      if (cur.type === 'node') chooseNode(cur.id);
      else select({ type: 'edge', id: cur.id });
    } else if (k === 'Escape') {
      if (linkSource !== null) {
        linkSource = null;
        drawState();
      } else if (cur.type === 'edge') focusItem({ type: 'node', id: cur.anchor });
      else if (selected()) select(null);
      else used = false;
    } else if ((k === 'Delete' || k === 'Backspace') && opts.editable) {
      const sel = selected();
      const id = cur.type === 'edge' ? cur.id : sel?.type === 'edge' ? sel.id : null;
      if (id !== null) opts.onRemoveEdge?.(id);
      else used = false;
    } else if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight' || k === 'Home' || k === 'End') {
      const anchor = cur.type === 'node' ? cur.id : cur.anchor;
      if (e.shiftKey && k.startsWith('Arrow')) {
        // Shift and an arrow: the next or the previous link of the anchor node.
        const list = edgesOf(layout, anchor);
        if (list.length) {
          const pos = cur.type === 'edge' ? list.findIndex((x) => x.id === cur.id) : -1;
          const forward = k === 'ArrowRight' || k === 'ArrowDown';
          const next = pos === -1 ? (forward ? 0 : list.length - 1) : (pos + (forward ? 1 : list.length - 1)) % list.length;
          focusItem({ type: 'edge', id: item(list, next).id, anchor });
        }
      } else if (cur.type === 'edge' && k.startsWith('Arrow')) {
        // An arrow on a link: its other end.
        const edge = layout.edgeById.get(cur.id);
        if (edge) focusItem({ type: 'node', id: otherEnd(edge, anchor) });
      } else {
        const to = moveFocus(layout, anchor, k);
        if (to !== null) focusItem({ type: 'node', id: to });
      }
    } else used = false;
    if (used) e.preventDefault();
  });

  // The pointer: a click on a node or an edge selects it; a primary click on the empty space clears the
  // selection; a drag on the empty space pans; Ctrl or Cmd with the wheel zooms (a pinch on a touchpad sends the
  // same).
  const toLayout = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const scale = Math.max(view.w / r.width, view.h / r.height);
    return { x: view.x + view.w / 2 + (clientX - r.left - r.width / 2) * scale, y: view.y + view.h / 2 + (clientY - r.top - r.height / 2) * scale };
  };
  let drag: { x: number; y: number; view: GraphViewBox; moved: boolean } | null = null;
  listen(ground, 'pointerdown', (event) => {
    const e = event as PointerEvent;
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, view, moved: false };
    ground.setPointerCapture(e.pointerId);
  });
  listen(ground, 'pointermove', (event) => {
    const e = event as PointerEvent;
    if (!drag) return;
    const a = toLayout(drag.x, drag.y);
    const b = toLayout(e.clientX, e.clientY);
    if (!a || !b) return;
    if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) drag.moved = true;
    if (drag.moved) setView(panView(drag.view, a.x - b.x, a.y - b.y));
  });
  listen(ground, 'pointerup', () => {
    const click = drag !== null && !drag.moved;
    drag = null;
    if (click && selected()) select(null);
  });
  for (const type of ['pointercancel', 'lostpointercapture'])
    listen(ground, type, () => {
      drag = null;
    });
  listen(svg, 'wheel', (event) => {
    const e = event as WheelEvent;
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setView(zoomView(view, e.deltaY < 0 ? 1.1 : 1 / 1.1, fit, toLayout(e.clientX, e.clientY) ?? undefined));
  }, { passive: false });

  listen(zoomInBtn, 'click', () => setView(zoomView(view, 1.25, fit)));
  listen(zoomOutBtn, 'click', () => setView(zoomView(view, 0.8, fit)));
  listen(fitBtn, 'click', () => setView(fit));
  listen(linkBtn, 'click', () => {
    const sel = selected();
    if (held(linkBtn) || sel?.type !== 'node') return;
    linkSource = sel.id;
    // The focus goes back to the drawing, where the user chooses the target.
    focusItem({ type: 'node', id: sel.id });
  });
  listen(removeBtn, 'click', () => {
    const sel = selected();
    if (!held(removeBtn) && sel?.type === 'edge') opts.onRemoveEdge?.(sel.id);
  });

  const placeEditButtons = () => {
    const inBar = linkBtn.parentNode === bar;
    if (opts.editable && !inBar) {
      bar.append(linkBtn, removeBtn);
      head.append(hint);
    }
    if (!opts.editable && inBar) {
      const hadFocus = has(bar, doc.activeElement) && (doc.activeElement === linkBtn || doc.activeElement === removeBtn);
      linkBtn.remove();
      removeBtn.remove();
      hint.remove();
      if (linkSource !== null) linkSource = null;
      if (hadFocus && current) focusItem(current);
    }
  };
  const setLabels = () => {
    zoomInBtn.setAttribute('aria-label', strings.zoomIn);
    zoomInBtn.title = strings.zoomIn;
    zoomOutBtn.setAttribute('aria-label', strings.zoomOut);
    zoomOutBtn.title = strings.zoomOut;
    fitBtn.textContent = strings.fit;
    linkBtn.textContent = strings.startLink;
    removeBtn.textContent = strings.removeLink;
    bar.setAttribute('aria-label', strings.tools);
    svg.setAttribute('aria-roledescription', strings.graph);
    keys.textContent = strings.keys;
  };

  // The size of the drawing changes what a label measures on the screen.
  const Observer = doc.defaultView?.ResizeObserver;
  if (Observer) {
    const ro = new Observer(() => {
      measure();
      drawView();
    });
    ro.observe(svg);
    cleanups.push(() => ro.disconnect());
  }

  setLabels();
  svg.setAttribute('aria-label', opts.label);
  placeEditButtons();
  syncGraph(layout);

  return {
    update(given) {
      // An absent or undefined option keeps its value.
      const next = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as Partial<GraphViewOptions>;
      const before = opts;
      opts = { ...opts, ...next };
      const relayout = (next.input !== undefined && next.input !== before.input) || (next.layout !== undefined && !sameLayoutOptions(next.layout, before.layout));
      const renamed = next.strings !== undefined && !sameStrings(next.strings, before.strings);
      if (renamed) {
        strings = { ...GRAPH_STRINGS_EN, ...opts.strings };
        setLabels();
        tableLayout = null;
      }
      if (next.label !== undefined && next.label !== before.label) svg.setAttribute('aria-label', opts.label);
      if (next.editable !== undefined && next.editable !== before.editable) placeEditButtons();
      if (relayout) {
        const old = layout;
        layout = layoutGraph(opts.input, { ...opts.layout, previous: old });
        const oldFit = fit;
        fit = fitView(layout);
        if (view === oldFit) view = fit;
        syncGraph(old);
      } else if (renamed) syncGraph(layout);
      else if ((next.selection !== undefined && !sameSelection(next.selection, before.selection)) || (next.notice !== undefined && next.notice !== before.notice) || (next.editable !== undefined && next.editable !== before.editable)) drawState();
    },
    focus(nodeId) {
      const id = nodeId ?? (current?.type === 'node' ? current.id : current?.anchor);
      if (id !== undefined && nodeEls.has(id)) focusItem({ type: 'node', id });
    },
    get layout() {
      return layout;
    },
    relayout() {
      const old = layout;
      layout = layoutGraph(opts.input, opts.layout);
      fit = fitView(layout);
      view = fit;
      syncGraph(old);
    },
    get view() {
      return view;
    },
    destroy() {
      for (const c of cleanups) c();
      root.remove();
    },
  };
}
