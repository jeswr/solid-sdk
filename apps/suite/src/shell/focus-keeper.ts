// AUTHORED-BY Claude Opus 5.6
/**
 * Keeps keyboard and screen reader users in their place. When the focused element goes away (its
 * row is deleted, its dialog closes, a page opens over it), the browser drops focus on the body,
 * and the next Tab starts again at the top of the page. This finds the nearest sensible place.
 *
 * It acts only while nothing has focus, a moment after the loss, so an app that moves focus itself
 * always wins. In order it tries:
 * - after a move to another page: the item left there, when coming back; otherwise the heading;
 * - the same control, when a list was drawn again;
 * - the next row, the previous one, or what is beside it;
 * - what had focus before, such as the button that opened a dialog.
 */
const TOASTS = "[data-sonner-toaster]";
const OVERLAY = `[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper], ${TOASTS}`;
const AREA = "main, nav, aside, header";
const ROW = 'tr, li, article, [role="row"], [role="option"], [role="treeitem"], [role="listitem"]';
const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]';
const TYPED = 'input, textarea, select, [contenteditable="true"]';
const REMEMBERED = 20;
/** Long enough for an app's own timers and frames to have put focus somewhere. */
const SETTLE_MS = 50;
const POLL_MS = 100;
/** How long a page may take to draw its heading, or the list that is being returned to. */
const PATIENCE_MS = 2_000;

/** Where a removed element was, from the record of the removal. */
interface Hole {
  parent: Element;
  next: Element | null;
  previous: Element | null;
  /** The removed subtree: the element, its row or something larger. */
  root: Element;
}
interface Place {
  el: HTMLElement;
  url: string;
  overlay: Element | null;
  area: Element | null;
  signature: string;
  hole?: Hole;
}

const address = () => location.pathname + location.search;
const nothingFocused = () => !document.activeElement || document.activeElement === document.body;
const short = (text: string | null | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

/** Recognises an element that was drawn again. Radix ids and class names change; these don't. */
function signatureOf(el: Element): string {
  const row = el.closest(ROW);
  return [
    el.tagName,
    el.getAttribute("role"),
    el.getAttribute("href"),
    short(el.getAttribute("aria-label") ?? el.textContent),
    row && row !== el ? short(row.getAttribute("aria-label") ?? row.textContent) : "",
  ].join("|");
}

function usable(el: HTMLElement): boolean {
  return (
    el.isConnected &&
    !el.matches(":disabled") &&
    !el.closest('[inert], [aria-hidden="true"]') &&
    (el.checkVisibility?.({ visibilityProperty: true }) ?? true)
  );
}

function elementAfter(node: Node | null): Element | null {
  let at = node;
  while (at && !(at instanceof Element)) at = at.nextSibling;
  return at;
}
function elementBefore(node: Node | null): Element | null {
  let at = node;
  while (at && !(at instanceof Element)) at = at.previousSibling;
  return at;
}

export function keepFocus(): () => void {
  let places: Place[] = [];
  /** The pages that led here, for telling a return from a first visit. */
  let trail = [address()];
  const left = new Map<string, string>();
  let returning = false;
  let input: "key" | "touch" | "mouse" = "mouse";
  /** The last press was a key or on a link, so whoever is here wants to be on the new page. */
  let following = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const focus = (el: HTMLElement, scroll = true): boolean => {
    // A field would raise the keyboard on a phone.
    if (!usable(el) || (input === "touch" && el.matches(TYPED))) return false;
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) return false;
    if (scroll) el.scrollIntoView?.({ block: "nearest" });
    return true;
  };

  const noteAddress = () => {
    const url = address();
    if (trail.at(-1) === url) return;
    const before = trail.indexOf(url);
    returning = before >= 0;
    trail = returning ? trail.slice(0, before + 1) : [...trail, url].slice(-REMEMBERED);
  };

  const twin = (signature: string | undefined) => {
    if (signature === undefined) return undefined;
    const main = document.querySelector("main");
    return [...(main?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find(
      (el) => signatureOf(el) === signature && usable(el),
    );
  };

  /** The control in `within` that best stands in for the one that was lost. */
  const standIn = (within: Element, place: Place): boolean => {
    const controls = [...within.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const own = within instanceof HTMLElement && within.matches(FOCUSABLE) ? [within] : [];
    const { el } = place;
    // Only a link or a menu: a second Enter on another row's Delete would delete that too.
    const same =
      place.hole?.root !== el && el.matches("a[href], [aria-haspopup]")
        ? controls.filter(
            (control) =>
              control.tagName === el.tagName &&
              control.getAttribute("aria-haspopup") === el.getAttribute("aria-haspopup"),
          )
        : [];
    const inTabOrder = controls.filter((control) => control.tabIndex >= 0);
    return [...same.slice(0, 1), ...own, ...inTabOrder].some((control) => focus(control));
  };

  const beside = (place: Place): boolean => {
    const { hole, overlay } = place;
    const limit = overlay ?? place.area;
    // Another message is no stand-in for the one that was answered.
    if (!hole || overlay?.matches(TOASTS)) return false;
    if (!limit?.isConnected || !limit.contains(hole.parent)) return false;
    let { parent } = hole;
    const still = (el: Element | null) => (el?.parentElement === parent ? el : null);
    let next = still(hole.next);
    let previous = still(hole.previous);
    // Every row may have been drawn again since.
    if (!next && !previous) next = parent.firstElementChild;
    for (;;) {
      for (let at = next; at; at = at.nextElementSibling) if (standIn(at, place)) return true;
      for (let at = previous; at; at = at.previousElementSibling)
        if (standIn(at, place)) return true;
      if (parent === limit) return false;
      next = parent.nextElementSibling;
      previous = parent.previousElementSibling;
      parent = parent.parentElement as Element;
    }
  };

  /** Focus is nowhere, or on the dialog itself, where Radix puts it when a control in it goes. */
  const adrift = (place: Place | undefined) =>
    nothingFocused() || (!!place?.overlay && document.activeElement === place.overlay);

  const toHeading = (): boolean => {
    const heading = document.querySelector<HTMLElement>("main h1, h1");
    if (!heading || !usable(heading) || !heading.textContent?.trim()) return false;
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    return focus(heading, false);
  };

  const arrive = (until = Date.now() + PATIENCE_MS) => {
    clearTimeout(timer);
    if (!nothingFocused()) return;
    const back = returning ? twin(left.get(address())) : undefined;
    if (back && focus(back)) return;
    const waiting = Date.now() < until;
    // The list that is being returned to may still be loading; its heading is there already.
    if (!(returning && waiting && left.has(address())) && toHeading()) return;
    if (waiting) timer = setTimeout(() => arrive(until), POLL_MS);
    else document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
  };

  const recover = () => {
    timer = undefined;
    const place = places.at(-1);
    if (!place || (place.el.isConnected && !place.el.matches(":disabled")) || !adrift(place))
      return;
    noteAddress();
    const here = address();
    if (place.url !== here) return arrive();
    // It is only busy, and is given focus again when it is ready.
    if (place.el.isConnected) return;
    if (!place.overlay && focus(twin(place.signature) ?? place.el)) return;
    for (const earlier of [...places].reverse()) {
      if (earlier.url !== here) break;
      if (focus(earlier.el) || beside(earlier)) return;
    }
    if (nothingFocused()) toHeading();
  };

  const observer = new MutationObserver((records) => {
    const current = places.at(-1);
    if (!current) return;
    for (const place of places) {
      if (place.hole || place.el.isConnected) continue;
      for (const { target, removedNodes, nextSibling, previousSibling } of records) {
        const root = [...removedNodes].find((node) => node.contains(place.el));
        if (!(root instanceof Element) || !(target instanceof Element)) continue;
        place.hole = {
          parent: target,
          next: elementAfter(nextSibling),
          previous: elementBefore(previousSibling),
          root,
        };
        // Later records may take away what this one was in.
        if (target.isConnected) break;
      }
    }
    const busy = records.some(({ type, target }) => type === "attributes" && target === current.el);
    if (busy && usable(current.el) && nothingFocused() && current.url === address())
      current.el.focus({ preventScroll: true });
    if (!current.el.isConnected && adrift(current)) {
      clearTimeout(timer);
      timer = setTimeout(recover, SETTLE_MS);
    }
  });

  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement)) return;
    const last = places.at(-1);
    if (last && !last.el.isConnected && target === last.overlay) return;
    clearTimeout(timer);
    noteAddress();
    const url = address();
    const overlay = target.closest(OVERLAY);
    const area = target.closest(AREA);
    const signature = signatureOf(target);
    places = [
      ...places.filter(({ el }) => el !== target).slice(1 - REMEMBERED),
      { el: target, url, overlay, area, signature },
    ];
    if (!overlay && area?.matches("main") && target.matches(FOCUSABLE) && !target.matches("h1"))
      left.set(url, signature);
  };
  const onPointerDown = (event: PointerEvent) => {
    input = event.pointerType === "touch" ? "touch" : "mouse";
    following = false;
    clearTimeout(timer);
  };
  const onKeyDown = () => {
    input = "key";
    following = true;
  };
  const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("a[href]")) following = true;
  };
  let shown = location.pathname;
  moved = () => {
    noteAddress();
    const from = shown;
    shown = location.pathname;
    if (from === shown || !following) return;
    following = false;
    arrive();
  };

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributeFilter: ["disabled"],
  });
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("click", onClick, true);
  return () => {
    clearTimeout(timer);
    moved = undefined;
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("click", onClick, true);
  };
}

let moved: (() => void) | undefined;
/** The shell shows another page. A shortcut may have led to it with nothing focused before. */
export function pageMoved(): void {
  moved?.();
}
