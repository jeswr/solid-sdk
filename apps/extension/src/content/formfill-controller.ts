// AUTHORED-BY Codex GPT-6.1-Sol

import { formFillFields } from '../shared/formfill';
import { MAX_FORM_FILL_VALUE_LENGTH } from '../shared/formfill-values';
import type { FormFillRequest, FormFillResponse, FormFillTrigger } from '../shared/messages';
import {
  type DetectedField,
  detectField,
  detectFields,
  type FieldKind,
  type FormFillElement,
  fieldRefusalReason,
  OWN_HOST_ATTRIBUTE,
  SHADOW_LIMITS,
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

/** ISOLATED only: nothing is exposed on window or relayed through postMessage. */
export function installFormFill(view: Window & typeof globalThis): () => void {
  const document = view.document;
  let busy = false;
  let target: FormFillElement | null = null;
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
  /** Focus inside open shadow roots (including delegatesFocus hosts) reports the host. */
  function deepActiveElement(): Element | null {
    let active = prop(document, 'activeElement');
    for (let depth = 0; depth < SHADOW_LIMITS.depth; depth++) {
      const inner: Element | null | undefined = active && prop(active, 'shadowRoot')?.activeElement;
      if (!inner) break;
      active = inner;
    }
    return active;
  }
  /**
   * The fields each scan found fillable, and the time of the scan that first found each
   * one in an unbroken run of scans. A fill takes only fields found before the gesture
   * that asked for it began. A page listener for that gesture runs before the extension's
   * own, and can show a hidden field for the length of the task; the scan its change
   * causes is later than the gesture, so the field is not taken.
   */
  let shown = new Map<FormFillElement, { field: FieldKind; since: number }>();
  /** `timeStamp` of the last trusted `pointerdown`, which begins a pointer click. */
  let pressed: number | undefined;
  /** `timeStamp` of the last trusted `contextmenu`, which precedes a worker trigger. */
  let menu: number | undefined;
  /** `before`: when the person's gesture began, on the clock of `performance.now()`. */
  async function fill(root: Document | HTMLFormElement, before: number): Promise<void> {
    if (busy) return;
    const fields = eligible(root).filter(({ element, field }) => {
      const seen = shown.get(element);
      return seen?.field === field && seen.since < before;
    });
    if (!fields.length) return;
    const origin = view.location.origin;
    busy = true;
    try {
      const request: FormFillRequest = {
        type: 'SOLID_FORMFILL_REQUEST',
        fields: fields.map(({ field, category }) => ({ field, category })),
      };
      const response = (await chrome.runtime.sendMessage(request)) as FormFillResponse | undefined;
      if (
        !response ||
        response.origin !== origin ||
        view.location.origin !== origin ||
        !Array.isArray(response.values)
      )
        return;
      // Check every field, then write every field, then dispatch every event. The first
      // page listener runs only once all values are in, so nothing a listener does (such
      // as showing a hidden field) can change what is written.
      const writes = scanPass(() => {
        const checked: PendingWrite[] = [];
        const page = here();
        for (const field of fields) {
          if (
            !field.element.isConnected ||
            fieldRefusalReason(field.element) ||
            !permitted(field, page)
          )
            continue;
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
      busy = false;
    }
  }
  const rememberTarget = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    menu = event.timeStamp;
    // The composed path starts inside open shadow roots; closed roots stay retargeted.
    const element = event.composedPath()[0] ?? event.target;
    target = isControl(element) ? element : null;
  };
  call(document, 'addEventListener', 'contextmenu', rememberTarget as EventListener, true);
  const receive = (message: Partial<FormFillTrigger>, sender: chrome.runtime.MessageSender) => {
    if (message?.type !== 'SOLID_FORMFILL_TRIGGER' || sender.id !== chrome.runtime.id || sender.tab)
      return;
    const active = target ?? deepActiveElement();
    if (!isControl(active)) return;
    void fill(groupOf(active), menu ?? view.performance.now());
  };
  const rememberPress = (event: Event) => {
    if (event.isTrusted) pressed = event.timeStamp;
  };
  call(document, 'addEventListener', 'pointerdown', rememberPress, true);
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
  function scan(): void {
    // A scan runs on every observed mutation; whatever a page does to make one fail must
    // not surface as an error, nor stop later scans.
    try {
      rescan();
    } catch {
      /* Nothing is filled without a scan: an unreadable page simply gets no icon. */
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
        next.set(element, { field, since: seen?.field === field ? seen.since : now });
      }
      shown = next;
      const stale: HTMLFormElement[] = [];
      for (const [form, icon] of icons) {
        if (
          !prop(form, 'isConnected') ||
          eligible(form)[0]?.element !== icon.first ||
          !icon.host.isConnected
        )
          stale.push(form);
      }
      // Choose every field before placing any icon: a placement changes the layout the
      // next choice would read.
      const chosen: [HTMLFormElement, FormFillElement][] = [];
      for (const form of [...prop(document, 'forms'), ...shadow.forms]) {
        if (icons.has(form)) continue;
        const first = eligible(form)[0]?.element;
        if (first) chosen.push([form, first]);
      }
      return { stale, chosen };
    });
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
      style.textContent =
        ':host{display:inline-block!important;vertical-align:middle!important;margin:0 4px!important}button{font:14px system-ui;cursor:pointer;border:1px solid #777;border-radius:50%;width:28px;height:28px;color:#fff;background:#6554c0}button:focus-visible{outline:3px solid #1785d1;outline-offset:2px}';
      const button = call(document, 'createElement', 'button') as HTMLButtonElement;
      button.type = 'button';
      button.textContent = '✦';
      button.setAttribute('aria-label', 'Fill from pod');
      button.title = 'Fill from pod';
      button.addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        // A pointer click (`detail` counts its presses) began at its `pointerdown`.
        const began =
          event.detail > 0 && pressed !== undefined
            ? Math.min(pressed, event.timeStamp)
            : event.timeStamp;
        void fill(form, began);
      });
      button.addEventListener('keydown', (event) => {
        if (!event.isTrusted || event.repeat || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        void fill(form, event.timeStamp);
      });
      shadow.append(style, button);
      // Beside a slotted field, the icon is rendered only if it takes the same slot.
      if (first.slot) host.slot = first.slot;
      first.insertAdjacentElement('afterend', host);
      icons.set(form, { host, first });
    }
  }
  const observer = new view.MutationObserver(scan);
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
      scan();
    }, 16);
  };
  call(document, 'addEventListener', 'focusin', scan, true);
  for (const type of rescanOn) call(document, 'addEventListener', type, scanSoon, true);
  scan();
  return () => {
    observer.disconnect();
    view.clearTimeout(queued);
    call(document, 'removeEventListener', 'focusin', scan, true);
    call(document, 'removeEventListener', 'contextmenu', rememberTarget as EventListener, true);
    call(document, 'removeEventListener', 'pointerdown', rememberPress, true);
    for (const type of rescanOn) call(document, 'removeEventListener', type, scanSoon, true);
    chrome.runtime.onMessage.removeListener(receive);
    for (const { host } of icons.values()) host.remove();
  };
}
