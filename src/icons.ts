// SPDX-License-Identifier: MIT
// Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
// The line icons of Czerner Apps (the Icon component of the design system).
// Grid 24 x 24, 2px stroke, round caps, currentColor. The stroke comes from the class `icon`
// in bundle.css: draw each icon as <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">.
// The icons are data, not markup, so that an app draws them with its own UI library and
// with no innerHTML.

/** 1 element of an icon: a path, a circle or a rectangle with rounded corners. */
export type IconShape =
  | { readonly d: string }
  | { readonly cx: number; readonly cy: number; readonly r: number }
  | { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rx: number };

const p = (d: string): IconShape => ({ d });
const c = (cx: number, cy: number, r: number): IconShape => ({ cx, cy, r });
const rect = (x: number, y: number, width: number, height: number, rx: number): IconShape => ({ x, y, width, height, rx });

/** All icons, by name. The names are the names of the design system. */
export const ICONS = {
  search: [c(11, 11, 7), p('M21 21l-4.35-4.35')],
  plus: [p('M12 5v14M5 12h14')],
  x: [p('M18 6L6 18M6 6l12 12')],
  check: [p('M20 6L9 17l-5-5')],
  'chevron-down': [p('M6 9l6 6 6-6')],
  bell: [p('M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9'), p('M13.7 21a2 2 0 0 1-3.4 0')],
  clock: [c(12, 12, 9), p('M12 7v5l3 2')],
  message: [p('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z')],
  trash: [p('M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6')],
  edit: [p('M12 20h9'), p('M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z')],
  refresh: [p('M21 12a9 9 0 1 1-2.6-6.4'), p('M21 3v6h-6')],
  help: [c(12, 12, 9), p('M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3'), p('M12 17h.01')],
  alert: [p('M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'), p('M12 9v4M12 17h.01')],
  info: [c(12, 12, 9), p('M12 16v-4M12 8h.01')],
  user: [c(12, 8, 4), p('M4 21a8 8 0 0 1 16 0')],
  paperclip: [p('M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7')],
  link: [p('M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1'), p('M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1')],
  key: [c(7.5, 15.5, 4.5), p('M10.7 12.3L21 2M17 6l3 3M15 8l2 2')],
  folder: [p('M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z')],
  lock: [rect(4, 11, 16, 10, 2), p('M8 11V7a4 4 0 0 1 8 0v4')],
  calendar: [rect(3, 5, 18, 16, 2), p('M3 10h18M8 3v4M16 3v4')],
  'arrow-up': [p('M12 19V5M5 12l7-7 7 7')],
  'arrow-down': [p('M12 5v14M19 12l-7 7-7-7')],
  undo: [p('M9 14L4 9l5-5'), p('M4 9h11a5 5 0 0 1 0 10h-3')],
  menu: [p('M3 6h18M3 12h18M3 18h18')],
  circle: [c(12, 12, 8)],
  pause: [c(12, 12, 9), p('M10 9v6M14 9v6')],
  shield: [p('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'), p('M9 12l2 2 4-4')],
  'minus-circle': [c(12, 12, 9), p('M8 12h8')],
  file: [p('M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z'), p('M14 3v6h6')],
  inbox: [p('M3 13h5l2 3h4l2-3h5'), p('M5 5h14l2 8v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6z')],
  verified: [p('M12 2.5l2.8 2.7 3.9.1.1 3.9 2.7 2.8-2.7 2.8-.1 3.9-3.9.1-2.8 2.7-2.8-2.7-3.9-.1-.1-3.9L2.5 12l2.7-2.8.1-3.9 3.9-.1z'), p('M8.5 12l2.5 2.5 4.5-5')],
  chart: [p('M4 4v16h16'), p('M8 16v-4M12 16V8M16 16v-6')],
  external: [p('M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5'), p('M14 4h6v6M20 4l-9 9')],
  upload: [p('M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3'), p('M12 15V4M7 9l5-5 5 5')],
  download: [p('M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3'), p('M12 4v11M7 10l5 5 5-5')],
  'chevron-left': [p('M15 6l-6 6 6 6')],
  'chevron-right': [p('M9 6l6 6-6 6')],
  play: [c(12, 12, 9), p('M10 8v8l6-4z')],
} as const satisfies Record<string, readonly IconShape[]>;

export type IconName = keyof typeof ICONS;
