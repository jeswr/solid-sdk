// AUTHORED-BY Codex GPT-6.1-Sol

import { formFillFields } from '../shared/formfill';
import { MAX_FORM_FILL_VALUE_LENGTH } from '../shared/formfill-values';
import type {
  FormFillCheck,
  FormFillRequest,
  FormFillResponse,
  FormFillStop,
  FormFillTrigger,
} from '../shared/messages';
import {
  type DetectedField,
  detectField,
  detectFields,
  type FieldKind,
  type FormFillElement,
  OWN_HOST_ATTRIBUTE,
  scanOpenShadowRoots,
} from './formfill/detect';
import { call, prop, scanPass } from './formfill/dom';
import { refusalReason } from './formfill/refusal';
import { announceWrite, applyWrite, type PendingWrite, prepareWrite } from './formfill/write';

/**
 * How often an icon may be placed for one form within ICON_WINDOW_MS. Placing the icon
 * can itself make the first field ineligible (`#a:not(:only-child){display:none}`), and
 * each scan would then remove and place it again without end.
 */
export const ICON_PLACEMENTS = 4;
export const ICON_WINDOW_MS = 5_000;
/**
 * A page can change on every frame, and each scan reads all of it. After a scan the next one
 * waits this many times as long as that scan took, up to the limit, so scanning stays a small
 * share of the page's time however large or busy the page is.
 */
export const SCAN_REST = 30;
export const SCAN_REST_MAX_MS = 2_000;
const ICON_SIZE = 24;
/** A slow pod is only mentioned once the wait is long enough to wonder about. */
const SLOW_MS = 700;
const NOTE_MS = 6_000;
const SVG = 'http://www.w3.org/2000/svg';
const OFFSET_X = '--solid-fill-x';
const OFFSET_Y = '--solid-fill-y';

/** ISOLATED only: nothing is exposed on window or relayed through postMessage. */
export function installFormFill(view: Window & typeof globalThis): () => void {
  const document = view.document;
  const icons = new Map<HTMLFormElement, { host: HTMLElement; first: FormFillElement }>();
  const categories = new Set<'contact' | 'address'>(['contact', 'address']);
  /**
   * Where this frame is; null where that cannot be read (a top page of another origin).
   * Read once per pass over the fields, not once per field.
   */
  function here() {
    try {
      return {
        url: view.location.href,
        isTopFrame: view === view.top,
        frameOrigin: view.location.origin,
        topOrigin: view.top!.location.origin,
      };
    } catch {
      return null;
    }
  }
  function permitted(field: DetectedField, page = here()): boolean {
    return !!page && refusalReason({ ...page, field, consentedCategories: categories }) === null;
  }
  const placements = new WeakMap<HTMLFormElement, { count: number; since: number }>();
  /** Counts a placement for `form`; false once it has had its share for now. */
  function mayPlace(form: HTMLFormElement): boolean {
    const now = Date.now();
    let record = placements.get(form);
    if (!record || now - record.since >= ICON_WINDOW_MS) {
      record = { count: 0, since: now };
      placements.set(form, record);
    }
    return record.count++ < ICON_PLACEMENTS;
  }
  /** A page can make a read throw (see ./formfill/dom): such a form has no fields. */
  function eligible(
    root: Document | HTMLFormElement,
    shadow?: readonly FormFillElement[],
  ): DetectedField[] {
    try {
      const page = here();
      return scanPass(() => detectFields(root, shadow).filter((field) => permitted(field, page)));
    } catch {
      return [];
    }
  }
  const isControl = (node: unknown): node is FormFillElement =>
    node instanceof view.HTMLInputElement ||
    node instanceof view.HTMLTextAreaElement ||
    node instanceof view.HTMLSelectElement;
  /**
   * The form a control is filled with. Ownership stops at a shadow boundary, so an
   * ownerless control in an open shadow root joins the nearest form around its hosts.
   */
  function groupOf(control: FormFillElement): HTMLFormElement | Document {
    if (control.form) return control.form;
    let outside = false;
    for (let node: Node | null = control; node; ) {
      if (outside && node instanceof view.HTMLFormElement) return node;
      const host: Element | undefined = prop(node as ShadowRoot, 'host');
      if (host) outside = true;
      node = prop(node, 'parentNode') ?? host ?? null;
    }
    return document;
  }
  /**
   * The fields each scan found fillable, and the time of the scan that first found each
   * one in an unbroken run of scans. A fill takes only fields found before the gesture
   * that asked for it began. A page listener for that gesture runs before the extension's
   * own, and can show a hidden field for the length of the task; the scan its change
   * causes is later than the gesture, so the field is not taken.
   */
  type Group = Document | HTMLFormElement;
  type Seen = { field: FieldKind; group: Group; tree: Node; since: number };
  let shown = new Map<FormFillElement, Seen>();
  /** The trusted pointer or keyboard press that began the gesture. */
  let pressed: number | undefined;
  /** A field may leave its original form, tree or document without losing its identity. */
  function stillSelected({ element, field }: DetectedField, group: Group, before: number) {
    const seen = shown.get(element);
    return (
      seen?.field === field &&
      seen.since < before &&
      seen.group === group &&
      element.isConnected &&
      element.ownerDocument === document &&
      groupOf(element) === group &&
      element.getRootNode() === seen.tree
    );
  }
  /** `before`: when the person's gesture began, on the clock of `performance.now()`. */
  function select(group: Group, anchor: FormFillElement, before: number) {
    const fields = eligible(group).filter((field) => stillSelected(field, group, before));
    if (!fields.some(({ element }) => element === anchor)) return null;
    return { group, anchor, before, fields };
  }
  type Selection = ReturnType<typeof select>;
  let menu: Selection = null;
  let pending: FormFillRequest | null = null;
  // A page restored from the back/forward cache must begin a fresh review.
  function invalidate(): void {
    menu = null;
    pending = null;
  }
  view.addEventListener('pagehide', invalidate);
  let note: HTMLElement | undefined;
  let noteTimer: number | undefined;
  /**
   * A line at the foot of the page for what would otherwise look like nothing happening. It is
   * the extension's own fixed text: nothing from the person's account, and nothing from the page.
   */
  function say(text: string | null, forMs?: number): void {
    view.clearTimeout(noteTimer);
    note?.remove();
    note = undefined;
    const body = prop(document, 'body');
    if (!text || !body) return;
    note = call(document, 'createElement', 'div');
    note.setAttribute(OWN_HOST_ATTRIBUTE, 'note');
    const shadow = note.attachShadow({ mode: 'closed' });
    const style = call(document, 'createElement', 'style');
    style.textContent =
      ':host{all:initial!important;position:fixed!important;z-index:2147483647!important;inset:auto 16px 16px auto!important;pointer-events:none!important}p{margin:0;max-width:320px;padding:12px 16px;border-radius:8px;background:#12262b;color:#fff;font:14px/20px system-ui;box-shadow:0 4px 16px #0005}';
    const line = call(document, 'createElement', 'p');
    line.setAttribute('role', 'status');
    shadow.append(style, line);
    call(body, 'append', note);
    line.textContent = text;
    if (forMs) noteTimer = view.setTimeout(() => say(null), forMs);
  }
  // The review opens in a window of its own, which says the rest.
  const quiet = (): void => say(null);
  view.addEventListener('blur', quiet);
  async function fill(selection: Selection): Promise<void> {
    if (pending || !selection) return;
    const { group, before, fields } = selection;
    const origin = view.location.origin;
    const request: FormFillRequest = {
      type: 'SOLID_FORMFILL_REQUEST',
      nonce: crypto.randomUUID(),
      fields: fields.map(({ field, category }) => ({ field, category })),
    };
    pending = request;
    say(null);
    noteTimer = view.setTimeout(() => say('Getting your details…', NOTE_MS), SLOW_MS);
    try {
      const response = (await chrome.runtime.sendMessage(request)) as FormFillResponse | undefined;
      say(null);
      if (response?.failed)
        say(
          'Your details couldn’t be read. Check that you’re signed in and online, then try again.',
          NOTE_MS,
        );
      if (
        pending !== request ||
        !response ||
        response.origin !== origin ||
        view.location.origin !== origin ||
        !Array.isArray(response.values)
      )
        return;
      catchUp();
      // Preflight the original controls together. A field hidden at this point must stay
      // excluded even if an earlier write reveals it. Never resolve a replacement by id.
      const writes = scanPass(() => {
        const checked: PendingWrite[] = [];
        const page = here();
        for (const field of fields) {
          if (!stillSelected(field, group, before) || !permitted(field, page)) continue;
          const current = detectField(field.element);
          if (current?.field !== field.field || current.category !== field.category) continue;
          const approved = response.values.find(
            (v) => v.field === field.field && v.category === field.category,
          );
          if (
            !approved ||
            !formFillFields([approved]).length ||
            typeof approved.value !== 'string' ||
            approved.value.length > MAX_FORM_FILL_VALUE_LENGTH
          )
            continue;
          const write = prepareWrite(field.element, approved.value);
          if (write) checked.push(write);
        }
        return checked;
      });
      // applyWrite reads fresh layout outside the shared pass. Dispatch events last so a
      // page listener cannot change any of the remaining writes.
      const written = writes.filter(applyWrite);
      for (const write of written) announceWrite(write);
      const filled = written.length;
      await chrome.runtime.sendMessage({
        type: 'SOLID_FORMFILL_REPORT',
        filled,
        skipped: fields.length - filled,
      });
    } catch {
      /* Closed preview, worker restart or unavailable extension: leave the form alone. */
    } finally {
      if (pending === request) pending = null;
    }
  }
  const rememberTarget = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    catchUp();
    // Freeze the selection when the menu opens. Its composed path starts inside open
    // shadow roots. Neither a later focus move nor a replacement can retarget it.
    menu = null;
    const element = event.composedPath()[0] ?? event.target;
    if (!isControl(element)) return;
    menu = select(groupOf(element), element, Math.min(pressed ?? event.timeStamp, event.timeStamp));
  };
  // Window capture runs before page listeners can stop propagation to the document.
  view.addEventListener('contextmenu', rememberTarget, true);
  const receive = (
    message: Partial<FormFillTrigger | FormFillCheck | FormFillStop>,
    sender: chrome.runtime.MessageSender,
    reply: (nonce: string | null) => void,
  ) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    if (message?.type === 'SOLID_FORMFILL_STOP') {
      stop();
      return;
    }
    if (message?.type === 'SOLID_FORMFILL_CHECK') {
      reply(pending && pending.nonce === message.nonce ? pending.nonce : null);
      return;
    }
    if (message?.type !== 'SOLID_FORMFILL_TRIGGER') return;
    const selection = menu;
    menu = null;
    if (!selection) {
      say('There’s nothing in this field that can be filled from your pod.', NOTE_MS);
      return;
    }
    catchUp();
    const { group, anchor, before } = selection;
    const fields = scanPass(() =>
      selection.fields.filter(
        (field) =>
          stillSelected(field, group, before) && detectField(field.element)?.field === field.field,
      ),
    );
    if (fields.some(({ element }) => element === anchor)) void fill({ ...selection, fields });
  };
  const rememberPress = (event: Event) => {
    if (!event.isTrusted) return;
    catchUp();
    // A dismissed native menu has no close event. A new gesture supersedes it.
    menu = null;
    pressed = event.timeStamp;
  };
  view.addEventListener('pointerdown', rememberPress, true);
  view.addEventListener('keydown', rememberPress, true);
  // Assistive technology can click without a press.
  const beforeClick = (event: Event) => {
    if (event.isTrusted) catchUp();
  };
  view.addEventListener('click', beforeClick, true);
  chrome.runtime.onMessage.addListener(receive);

  const observed = {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'autocomplete',
      'type',
      'disabled',
      'readonly',
      'hidden',
      'inert',
      'style',
      'class',
      'form',
      'name',
      'id',
      'slot',
    ],
  };
  /** When the next scan may run, on the clock of `performance.now()`. */
  let rested = 0;
  let waiting: number | undefined;
  let stopped = false;
  function scan(): void {
    view.clearTimeout(waiting);
    waiting = undefined;
    // An update or removal of the extension leaves this copy behind with nothing to talk to.
    if (!chrome.runtime?.id) {
      stop();
      return;
    }
    const began = view.performance.now();
    // A scan runs on every observed mutation; whatever a page does to make one fail must
    // not surface as an error, nor stop later scans.
    try {
      rescan();
    } catch {
      /* Nothing is filled without a scan: an unreadable page simply gets no icon. */
    }
    const ended = view.performance.now();
    rested = ended + Math.min((ended - began) * SCAN_REST, SCAN_REST_MAX_MS);
  }
  /**
   * Scan now if the page has been left alone long enough, otherwise as soon as it has. While a
   * choice of fields is held, by an open menu or a review, every change is still looked at: a
   * field that is hidden and shown again meanwhile must not count as shown throughout.
   */
  function scanWhenRested(): void {
    if (stopped) return;
    const wait = rested - view.performance.now();
    if (wait <= 0 || menu || pending) scan();
    else if (waiting !== undefined) return;
    else waiting = view.setTimeout(scan, Math.ceil(wait));
  }
  /**
   * Run a scan that is still owed. Every trusted press, click and menu calls this before
   * anything is selected, and so does the write, so waiting never lets a field that was
   * hidden in the meantime pass as one that has been on show. A field this scan finds for
   * the first time dates from now, after the gesture began, and is not taken by it.
   */
  function catchUp(): void {
    if (waiting === undefined && !observer.takeRecords().some(relevant)) return;
    scan();
  }
  /** Moving the extension's own button is not a change to the page. */
  const relevant = ({ type, target, addedNodes, removedNodes }: MutationRecord): boolean =>
    type === 'attributes'
      ? !call(target as Element, 'hasAttribute', OWN_HOST_ATTRIBUTE)
      : [...addedNodes, ...removedNodes].some((node) => node !== note && !isNote(node));
  const isNote = (node: Node): boolean =>
    node instanceof view.Element && call(node, 'getAttribute', OWN_HOST_ATTRIBUTE) === 'note';
  /**
   * Lay each button over the end of its field. It is out of the page's flow, so nothing
   * around it moves. Read every position before writing any, so the page is laid out once.
   */
  function position(): void {
    const moves = [...icons.values()].map(({ host, first }) => {
      const field = call(first, 'getBoundingClientRect');
      const at = host.getBoundingClientRect();
      const width = prop(first as HTMLElement, 'offsetWidth');
      const scale = width > 0 ? field.width / width || 1 : 1;
      const size = at.width;
      const rtl = view.getComputedStyle(first).direction === 'rtl';
      // A narrow field keeps its whole width: the button goes just past its end. A
      // drop-down keeps its arrow.
      const gap = (first.tagName === 'SELECT' ? 24 : 4) * scale;
      const inside = field.width >= 4 * size ? size + gap : -4 * scale;
      const left = rtl ? field.left + inside - size : field.right - inside;
      const top =
        first.tagName === 'TEXTAREA'
          ? field.top + 4 * scale
          : field.top + (field.height - size) / 2;
      return { host, x: (left - at.left) / scale, y: (top - at.top) / scale };
    });
    for (const { host, x, y } of moves) {
      // Also stops where the page's own styles keep the button from landing exactly.
      if (!Number.isFinite(x + y) || (Math.abs(x) < 1 && Math.abs(y) < 1)) continue;
      for (const [side, by] of [
        [OFFSET_X, x],
        [OFFSET_Y, y],
      ] as const) {
        const now = Number.parseFloat(host.style.getPropertyValue(side)) || 0;
        host.style.setProperty(side, `${Math.round(now + by)}px`);
      }
    }
  }
  /**
   * One reading of the page: which icons no longer belong, and which forms get one.
   * Records what is fillable now in `shown`. Changes nothing in the page.
   */
  function survey(shadow: ReturnType<typeof scanOpenShadowRoots>) {
    return scanPass(() => {
      const now = view.performance.now();
      const next: typeof shown = new Map();
      for (const { element, field } of eligible(document, shadow.controls)) {
        const seen = shown.get(element);
        const group = groupOf(element);
        const tree = element.getRootNode();
        next.set(
          element,
          seen?.field === field && seen.group === group && seen.tree === tree
            ? seen
            : { field, group, tree, since: now },
        );
      }
      shown = next;
      // An outer form's shadow walk can also find ownerless controls belonging to
      // a nearer form. Only place an icon where its anchor can actually be selected.
      const firstFor = (form: HTMLFormElement) =>
        eligible(form).find(({ element }) => shown.get(element)?.group === form)?.element;
      const stale: HTMLFormElement[] = [];
      for (const [form, icon] of icons) {
        if (!prop(form, 'isConnected') || firstFor(form) !== icon.first || !icon.host.isConnected)
          stale.push(form);
      }
      // Choose every field before placing any icon: a placement changes the layout the
      // next choice would read.
      const chosen: [HTMLFormElement, FormFillElement][] = [];
      for (const form of [...prop(document, 'forms'), ...shadow.forms]) {
        if (icons.has(form)) continue;
        const first = firstFor(form);
        if (first) chosen.push([form, first]);
      }
      return { stale, chosen };
    });
  }
  /** The key of the extension's mark, so the button can be told from the page's own. */
  function keyIcon(): SVGElement {
    const svg = call(document, 'createElementNS', SVG, 'svg') as SVGElement;
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = call(document, 'createElementNS', SVG, 'path') as SVGElement;
    // Lucide "key-round", ISC licence.
    path.setAttribute(
      'd',
      'M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z',
    );
    svg.append(path);
    return svg;
  }
  function rescan(): void {
    // Mutations inside a shadow root do not reach a document observer: watch each open
    // root found. Observing a root again only replaces its options.
    const shadow = scanOpenShadowRoots(document);
    for (const root of shadow.roots) observer.observe(root, observed);
    let { stale, chosen } = survey(shadow);
    if (stale.length) {
      for (const form of stale) {
        icons.get(form)!.host.remove();
        icons.delete(form);
      }
      // Removing an icon changes the layout: read the page again.
      ({ chosen } = survey(shadow));
    }
    for (const [form, first] of chosen) {
      if (!mayPlace(form)) continue;
      const host = call(document, 'createElement', 'span');
      host.setAttribute(OWN_HOST_ATTRIBUTE, '');
      const shadow = host.attachShadow({ mode: 'closed' });
      const style = call(document, 'createElement', 'style');
      style.textContent = `:host{all:initial!important;display:block!important;position:absolute!important;z-index:1!important;margin:var(${OFFSET_Y},0px) 0 0 var(${OFFSET_X},0px)!important;width:${ICON_SIZE}px!important;height:${ICON_SIZE}px!important}button{box-sizing:border-box;margin:0;padding:0;color:#fff;cursor:pointer;border:1px solid #fff;border-radius:50%;width:100%;height:100%;background:#00666e}svg{display:block;margin:auto;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}button:focus-visible{outline:3px solid #1785d1;outline-offset:2px}`;
      const button = call(document, 'createElement', 'button') as HTMLButtonElement;
      button.type = 'button';
      button.append(keyIcon());
      button.setAttribute('aria-label', 'Fill from pod');
      button.title = 'Fill from pod';
      button.addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        // A pointer click (`detail` counts its presses) began at its `pointerdown`.
        const began =
          event.detail > 0 && pressed !== undefined
            ? Math.min(pressed, event.timeStamp)
            : event.timeStamp;
        void fill(select(form, first, began));
      });
      button.addEventListener('keydown', (event) => {
        if (!event.isTrusted || event.repeat || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        void fill(select(form, first, event.timeStamp));
      });
      shadow.append(style, button);
      // Beside a slotted field, the icon is rendered only if it takes the same slot.
      if (first.slot) host.slot = first.slot;
      first.insertAdjacentElement('afterend', host);
      icons.set(form, { host, first });
    }
    if (icons.size) position();
  }
  const observer = new view.MutationObserver((records) => {
    if (records.some(relevant)) scanWhenRested();
  });
  observer.observe(document, observed);
  // Attaching a shadow root produces no mutation record; a later focus rescans. So does
  // what else can change what is shown without a mutation: a click or a change (a
  // stylesheet keyed on `:checked`), the end of a transition or animation (a panel that
  // fades in), and `content-visibility: auto` content being rendered.
  // A page can end hundreds of transitions in one frame, so these share one scan a frame
  // later instead of running one each. A later scan only makes a field fillable later.
  const rescanOn = [
    'click',
    'change',
    'transitionend',
    'animationend',
    'contentvisibilityautostatechange',
  ];
  let queued: number | undefined;
  const scanSoon = (): void => {
    queued ??= view.setTimeout(() => {
      queued = undefined;
      scanWhenRested();
    }, 16);
  };
  call(document, 'addEventListener', 'focusin', scanWhenRested, true);
  view.addEventListener('resize', scanSoon);
  for (const type of rescanOn) call(document, 'addEventListener', type, scanSoon, true);
  scan();
  return stop;
  function stop(): void {
    stopped = true;
    invalidate();
    view.removeEventListener('pagehide', invalidate);
    observer.disconnect();
    quiet();
    view.removeEventListener('blur', quiet);
    view.clearTimeout(queued);
    view.clearTimeout(waiting);
    call(document, 'removeEventListener', 'focusin', scanWhenRested, true);
    view.removeEventListener('resize', scanSoon);
    view.removeEventListener('click', beforeClick, true);
    view.removeEventListener('contextmenu', rememberTarget, true);
    view.removeEventListener('pointerdown', rememberPress, true);
    view.removeEventListener('keydown', rememberPress, true);
    for (const type of rescanOn) call(document, 'removeEventListener', type, scanSoon, true);
    chrome.runtime?.onMessage?.removeListener(receive);
    for (const { host } of icons.values()) host.remove();
    icons.clear();
  }
}
