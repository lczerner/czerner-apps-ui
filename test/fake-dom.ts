// SPDX-License-Identifier: MIT
// Copyright 2026, Lukáš Czerner <lukas@czerner.cz>
// A small DOM for the tests of the graph view: elements, attributes, text, events that bubble, and the focus.
// It has only what src/graph.ts uses, so the package needs no DOM library.

type Listener = (event: FakeEvent) => void;

export class FakeEvent {
  defaultPrevented = false;
  stopped = false;
  target: FakeElement | null = null;
  readonly type: string;
  [key: string]: unknown;
  constructor(type: string, init: Record<string, unknown> = {}) {
    this.type = type;
    Object.assign(this, init);
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.stopped = true;
  }
}

export class FakeElement {
  readonly attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  private text = '';
  private readonly listeners = new Map<string, Listener[]>();
  hidden = false;
  disabled = false;
  open = false;
  title = '';
  readonly styles = new Map<string, string>();
  readonly style = {
    setProperty: (name: string, value: string) => void this.styles.set(name, value),
    removeProperty: (name: string) => void this.styles.delete(name),
  };
  readonly ownerDocument: FakeDocument;
  readonly tagName: string;
  readonly namespaceURI: string | null;
  constructor(ownerDocument: FakeDocument, tagName: string, namespaceURI: string | null) {
    this.ownerDocument = ownerDocument;
    this.tagName = tagName;
    this.namespaceURI = namespaceURI;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  append(...nodes: FakeElement[]): void {
    for (const n of nodes) {
      n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  replaceChildren(...nodes: FakeElement[]): void {
    for (const c of [...this.children]) c.remove();
    this.text = '';
    this.append(...nodes);
  }
  /**
   * Takes the element out of its parent. If the focus was in it, the focused element gets focusout (it bubbles,
   * relatedTarget null) while it is still in the document, and the focus goes to nothing, as in Chromium.
   */
  remove(): void {
    if (!this.parentNode) return;
    const active = this.ownerDocument.activeElement;
    if (active && this.contains(active)) {
      active.dispatch(new FakeEvent('focusout', { relatedTarget: null }));
      this.ownerDocument.activeElement = null;
    }
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  contains(other: FakeElement | null): boolean {
    for (let at = other; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(value: string) {
    this.replaceChildren();
    this.text = value;
  }
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  hasListener(type: string): boolean {
    return (this.listeners.get(type) ?? []).length > 0;
  }
  ownListenerCount(): number {
    let n = 0;
    for (const list of this.listeners.values()) n += list.length;
    return n;
  }
  /** Calls the listeners of this element, then of each parent, until one stops the event. */
  dispatch(event: FakeEvent): FakeEvent {
    event.target = this;
    for (let at: FakeElement | null = this; at && !event.stopped; at = at.parentNode) for (const fn of at.listeners.get(event.type) ?? []) fn(event);
    return event;
  }
  /**
   * Takes the focus, as a browser does: not for an element outside the document, hidden, or disabled, and no
   * events for the element that has the focus. The events come in the order of a browser: focusout on the element
   * that had the focus (it bubbles), focus on this element (it does not bubble), then focusin on it (it bubbles).
   * relatedTarget is the other element.
   */
  focus(): void {
    if (!this.ownerDocument.body.contains(this) || this.disabled) return;
    for (let at: FakeElement | null = this; at; at = at.parentNode) if (at.hidden) return;
    const before = this.ownerDocument.activeElement;
    if (before === this) return;
    before?.dispatch(new FakeEvent('focusout', { relatedTarget: this }));
    this.ownerDocument.activeElement = this;
    for (const fn of this.listeners.get('focus') ?? []) fn(new FakeEvent('focus', { relatedTarget: before }));
    this.dispatch(new FakeEvent('focusin', { relatedTarget: before }));
  }
  /** Gives the focus away, as blur() does: focusout with no relatedTarget. */
  blur(): void {
    if (this.ownerDocument.activeElement !== this) return;
    this.ownerDocument.activeElement = null;
    this.dispatch(new FakeEvent('focusout', { relatedTarget: null }));
  }
  getBoundingClientRect() {
    this.ownerDocument.layoutReads++;
    return { left: 0, top: 0, width: 800, height: 480 };
  }
  setPointerCapture(): void {}
  /** Each element below this one, in document order, that passes the test. */
  findAll(test: (e: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (e: FakeElement) => {
      for (const c of e.children) {
        if (test(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  find(test: (e: FakeElement) => boolean): FakeElement {
    const found = this.findAll(test)[0];
    if (!found) throw new Error('no such element');
    return found;
  }
}

export class FakeDocument {
  activeElement: FakeElement | null = null;
  /** The number of calls of getBoundingClientRect: each one can force a layout in a browser. */
  layoutReads = 0;
  readonly body: FakeElement = new FakeElement(this, 'body', null);
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag, null);
  }
  createElementNS(ns: string, tag: string): FakeElement {
    return new FakeElement(this, tag, ns);
  }
}

/** A container in a new document, typed as the HTMLElement that mountGraph takes. */
export const fakeContainer = (): { doc: FakeDocument; box: FakeElement; host: HTMLElement } => {
  const doc = new FakeDocument();
  const box = doc.createElement('div');
  doc.body.append(box);
  return { doc, box, host: box as unknown as HTMLElement };
};
