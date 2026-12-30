// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare module specifiers
// Click, fill and choose on the very node that a reference stands for. Everything runs in the
// driver's own world: a page can replace the node, but it can't make another one take its place.
import type { CDPSession, Page } from "playwright";
import { setTimeout as delay } from "timers/promises";

/** Call a function with the node as `this`. */
export async function onNode<T>(
  cdp: CDPSession,
  objectId: string,
  functionDeclaration: string,
  ...args: unknown[]
): Promise<T> {
  const called = await cdp.send("Runtime.callFunctionOn", {
    objectId,
    functionDeclaration,
    arguments: args.map((value) => ({ value })),
    returnByValue: true,
    awaitPromise: true,
  });
  if (called.exceptionDetails) throw new Error("The page element could not be used.");
  return called.result.value as T;
}

/** Whether what lies at a point of the page belongs to the node, or is a label of it. */
const HITS = `(node, x, y) => {
  const hit = node.getRootNode().elementFromPoint(x, y);
  return !!hit && (node.contains(hit) || [...(node.labels || [])].some(l => l.contains(hit)));
}`;

const POINT = `async function() {
  const usable = () => this.isConnected && this.ownerDocument === document;
  if (!usable()) return { gone: true };
  this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const box = () => { const r = this.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); };
  const first = box();
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  if (!usable()) return { gone: true };
  if (box() !== first || this.matches(':disabled') || getComputedStyle(this).visibility !== 'visible') return {};
  const hits = ${HITS};
  for (const r of this.getClientRects()) {
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (r.width > 0 && r.height > 0 && hits(this, x, y)) return { x, y };
  }
  return {};
}`;

/** In the page and visible, as a person needs it. */
const SEEN = `(() => {
  const { width, height } = this.getBoundingClientRect();
  return this.isConnected && this.ownerDocument === document && width > 0 && height > 0 &&
    getComputedStyle(this).visibility === 'visible';
})()`;

const EVENTS = "['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']";
const GUARD = `function() {
  const state = { clicked: false, missed: false };
  // From outside a closed shadow root, the path of an event ends at its host.
  const root = this.getRootNode();
  let outer = this;
  for (let at = root; at.host; at = at.host.getRootNode()) if (at.mode === 'closed') outer = at.host;
  const check = event => {
    if (!event.isTrusted) return;
    const path = event.composedPath();
    const inside = event.currentTarget !== window;
    const wanted = inside || outer === this ? [this, ...(this.labels || [])] : [outer];
    if (this.isConnected && wanted.some(node => path.includes(node))) {
      state.clicked ||= inside && event.type === 'click';
      return;
    }
    state.missed = true;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of ${EVENTS}) for (const at of [window, root]) at.addEventListener(type, check, true);
  this.sabGuard = { state, stop: () => { for (const type of ${EVENTS}) for (const at of [window, root]) at.removeEventListener(type, check, true); } };
}`;

/** A real mouse click that reaches the node, or nothing. */
export async function clickNode(
  page: Page,
  cdp: CDPSession,
  objectId: string,
  timeoutMs: number,
): Promise<boolean> {
  const end = performance.now() + timeoutMs;
  let point: { gone?: boolean; x?: number; y?: number } = {};
  while (point.x === undefined || point.y === undefined) {
    point = await onNode(cdp, objectId, POINT);
    if (point.gone || performance.now() > end) return false;
    if (point.x === undefined) await delay(50);
  }
  await onNode(cdp, objectId, GUARD);
  await page.mouse.click(point.x, point.y);
  try {
    // A disabled or removed target gets no click, and its replacement gets none either.
    const state = await onNode<{ clicked: boolean; missed: boolean }>(
      cdp,
      objectId,
      "function() { this.sabGuard.stop(); return this.sabGuard.state; }",
    );
    return state.clicked && !state.missed;
  } catch {
    return true; // The click left the page, and its document is gone.
  }
}

const PREPARE = `function() {
  if (!${SEEN} ||
    this.matches(':disabled') || this.readOnly) return false;
  if (this instanceof HTMLTextAreaElement) { this.focus(); this.select(); return true; }
  if (this instanceof HTMLInputElement) {
    if (this.type === 'range') { this.focus(); return true; }
    if (!['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(this.type)) return false;
    this.focus(); this.select(); return true;
  }
  if (!this.isContentEditable) return false;
  this.focus();
  getSelection().selectAllChildren(this);
  return true;
}`;
/** In one go, so that no script runs between the look at the focus and the input. */
const INSERT = `function(text) {
  if (!this.isConnected || this.getRootNode().activeElement !== this) return 'focus';
  if (this instanceof HTMLInputElement && this.type === 'range') {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(this, text);
    if (Number(this.value) !== Number(text)) return 'no';
    this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    this.dispatchEvent(new Event('change', { bubbles: true }));
    return 'done';
  }
  const empty = () => ('value' in this ? this.value : this.textContent) === '';
  if (text === '') { if (!empty()) document.execCommand('delete'); return 'done'; }
  return document.execCommand('insertText', false, text) ? 'done' : 'no';
}`;

/** Replace the text of the node. `check` looks at the focused element before anything is typed. */
export async function fillNode(
  cdp: CDPSession,
  objectId: string,
  text: string,
  check: () => Promise<boolean>,
): Promise<"done" | "focus" | "no"> {
  if (!(await onNode<boolean>(cdp, objectId, PREPARE))) return "no";
  if (!(await check())) return "focus";
  return onNode(cdp, objectId, INSERT, text);
}

/** Choose an option by its value or its label, as a person would. */
export function selectNode(cdp: CDPSession, objectId: string, value: string): Promise<boolean> {
  return onNode(
    cdp,
    objectId,
    `function(wanted) {
      if (!(this instanceof HTMLSelectElement) || !${SEEN} ||
        this.matches(':disabled')) return false;
      const options = [...this.options].filter(o => !o.disabled);
      const option = options.find(o => o.value === wanted) || options.find(o => o.label === wanted);
      if (!option) return false;
      this.focus();
      if (this.multiple) for (const o of this.options) o.selected = o === option;
      else this.selectedIndex = option.index;
      this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      this.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }`,
    value,
  );
}
