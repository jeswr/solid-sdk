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
 * - the next row, the previous one, or what is beside it, but never a button that a second Enter
 *   would press, such as the next "Remove": then the row itself;
 * - what had focus before, such as the button that opened a dialog.
 */
const TOASTS = "[data-sonner-toaster]";
const OVERLAY = `[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper], ${TOASTS}`;
const AREA = "main, nav, aside, header";
const ROW = 'tr, li, article, [role="row"], [role="option"], [role="treeitem"], [role="listitem"]';
const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]';
const TYPED = 'input, textarea, select, [contenteditable="true"]';
/** Buttons that act at once. A menu's button only opens it. */
const ACTS = "button:not([aria-haspopup]), [role='button']:not([aria-haspopup])";
const TICKS = 'input[type="checkbox"], [role="checkbox"], [role="switch"]';
const REMOVES =
  /^((remove|delete|discard|clear|take|leave|revoke|unpin|unlike|archive|undo)\b|[×✕])/i;
const REMEMBERED = 20;
/** Long enough for an app's own timers and frames to have put focus somewhere. */
const SETTLE_MS = 50;
const POLL_MS = 100;
/** How long a page may take to draw its heading, or the list that is being returned to. */
const PATIENCE_MS = 2_000;
/** How long the row of an item gets to come back before the ones beside it will do. */
const LISTED_MS = 400;
/** A field that is still there this long after it lost focus was left on purpose. */
const LET_GO_MS = 150;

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
  /** The address the page has moved on to since, while the element stayed. */
  later?: string;
  overlay: Element | null;
  area: Element | null;
  signature: string;
  hole?: Hole;
  /** Nothing like it was left when it went, so one that comes later is the same control. */
  only?: boolean;
}
/** The words of the rows after and before one. */
type Near = [next: string | undefined, previous: string | undefined];

const address = () => location.pathname + location.search;
const isAt = ({ url, later }: Place, at: string) => url === at || later === at;
const nothingFocused = () => !document.activeElement || document.activeElement === document.body;
const appOf = (url: string) => url.split(/[/?]/)[1];
const short = (text: string | null | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

const nameOf = (el: Element) => short(el.getAttribute("aria-label") ?? el.textContent);
const firstWord = (el: Element) => nameOf(el).split(" ")[0];

/** Recognises an element that was drawn again. Radix ids and class names change; these don't. */
function signatureOf(el: Element): string {
  const row = el.closest(ROW);
  return [
    el.tagName,
    el.getAttribute("role"),
    el.getAttribute("href"),
    nameOf(el),
    row && row !== el ? nameOf(row) : "",
  ].join("|");
}

function neighbours(el: Element): Near {
  const row = el.closest(ROW);
  const words = (at?: Element | null) => (at?.matches(ROW) && nameOf(at)) || undefined;
  return [words(row?.nextElementSibling), words(row?.previousElementSibling)];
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

/** What this gave focus to, until the person presses a key or a button. */
let given: Element | undefined;
/**
 * Whether the person has put focus somewhere themselves. An app that has a better place, but had to
 * wait for its data to show it, may take focus as long as they haven't.
 */
export function movedOn(): boolean {
  return !nothingFocused() && document.activeElement !== given;
}

export function keepFocus(): () => void {
  let places: Place[] = [];
  /** The pages that led here, for telling a return from a first visit. */
  let trail = [address()];
  const left = new Map<string, { signature: string; near: Near }>();
  let returning = false;
  /** The address that Back or Forward has just led to. */
  let popped: string | undefined;
  /** The person moved off the last place themselves, so its going away takes nothing from them. */
  let letGo = false;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  let input: "key" | "touch" | "mouse" = "mouse";
  /** The last press was a key or on a link, so whoever is here wants to be on the new page. */
  let following = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The page as a whole, given focus only because the opener of a pane has gone. */
  let fellBack: Element | undefined;
  /** The keeper itself found nothing better than that. */
  let resorting = false;
  const lost = () => nothingFocused() || (!!fellBack && document.activeElement === fellBack);

  // The page stays put under a mouse or a finger: whoever scrolled on would be thrown back.
  const focus = (el: HTMLElement, scroll = input === "key"): boolean => {
    // A field would raise the keyboard on a phone.
    if (!usable(el) || (input === "touch" && el.matches(TYPED))) return false;
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) return false;
    given = el;
    if (scroll) el.scrollIntoView?.({ block: "nearest" });
    return true;
  };

  const noteAddress = () => {
    const url = address();
    const back = popped === url;
    popped = undefined;
    const last = trail.at(-1);
    if (last === url) return;
    const before = trail.lastIndexOf(url);
    // A link to the page before, such as "All trips", also goes back. One to another app doesn't.
    returning =
      before >= 0 && (back || (before === trail.length - 2 && appOf(url) === appOf(last ?? "")));
    trail = returning ? trail.slice(0, before + 1) : [...trail, url].slice(-REMEMBERED);
  };

  const twins = (signature: string) => {
    const main = document.querySelector("main");
    // Another item's "Remove" looks the same without a row whose words tell them apart, and one
    // called "Remove image 2" becomes "Remove image 1" when the first has gone.
    const mistakable = (el: Element) =>
      el.matches(ACTS) &&
      REMOVES.test(nameOf(el)) &&
      !short(el.closest(ROW)?.textContent?.replace(el.textContent ?? "", ""));
    return [...(main?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
      (el) => signatureOf(el) === signature && usable(el) && !mistakable(el),
    );
  };
  const twin = (signature: string | undefined) =>
    signature === undefined ? undefined : twins(signature)[0];

  /**
   * The row between the two that were beside an item, when its words changed while it was open;
   * the next or the previous one, when it was deleted.
   */
  const between = ([next, previous]: Near): Element | undefined => {
    const rows = [...document.querySelectorAll("main :is(li, tr, article, [role])")].filter((el) =>
      el.matches(ROW),
    );
    const after = next && rows.find((el) => nameOf(el) === next);
    const before = previous ? rows.find((el) => nameOf(el) === previous) : undefined;
    const changed = after ? after.previousElementSibling : before?.nextElementSibling;
    if (changed && changed !== before && changed.matches(ROW)) {
      const alone = before ? changed.previousElementSibling === before : !previous;
      if (alone && !(before && !after && next)) return changed;
    }
    return after || before || undefined;
  };

  /** Whether a second Enter, meant for the control that was lost, would do something here. */
  const unsafe = (control: Element, { el, hole }: Place) => {
    // Nor would Space, unless it was a tick that was lost.
    const ticks = control.matches(TICKS) && !el.matches(TICKS);
    if (!ticks && !control.matches(ACTS)) return false;
    const row = control.closest(ROW);
    if (row && !row.contains(hole?.parent ?? null)) return true;
    return (
      REMOVES.test(nameOf(control)) || (el.matches(ACTS) && firstWord(el) === firstWord(control))
    );
  };

  /** Focuses a row as a whole, for as long as it has focus. A screen reader reads all of it. */
  const focusRow = (row: Element | null): boolean => {
    if (!(row instanceof HTMLElement) || row.closest("thead")) return false;
    if (row.hasAttribute("tabindex")) return focus(row);
    row.tabIndex = -1;
    const done = () => row.removeAttribute("tabindex");
    if (!focus(row)) {
      done();
      return false;
    }
    row.addEventListener("blur", done, { once: true });
    return true;
  };

  /** The control in `within` that best stands in for the one that was lost. */
  const standIn = (within: Element, place: Place): boolean => {
    // Such as the place where messages appear, which has a tabindex of its own.
    if (within.matches("[aria-live]")) return false;
    const controls = [...within.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const own = within instanceof HTMLElement && within.matches(FOCUSABLE) ? [within] : [];
    const { el } = place;
    // Only a link or a menu: see `unsafe`.
    const same =
      place.hole?.root !== el && el.matches("a[href], [aria-haspopup]")
        ? controls.filter(
            (control) =>
              control.tagName === el.tagName &&
              control.getAttribute("aria-haspopup") === el.getAttribute("aria-haspopup"),
          )
        : [];
    const inTabOrder = controls.filter((control) => control.tabIndex >= 0);
    const safe = [...same.slice(0, 1), ...own, ...inTabOrder].filter(
      (control) => !unsafe(control, place),
    );
    return (
      safe.some((control) => focus(control)) ||
      focusRow(within.matches(ROW) ? within : within.querySelector(ROW))
    );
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

  /**
   * Focus is nowhere, or on a dialog itself, where Radix puts it when a control in it goes, or
   * when another dialog over it closes.
   */
  const isOwnOverlay = (el: Element | null) => {
    const overlay = places.at(-1)?.overlay;
    if (!el || !overlay) return false;
    // Such as a menu and its dialog, closed together over a drawer.
    const under = places.findLast(
      (place) => place.overlay !== overlay && place.overlay?.isConnected !== false,
    );
    return el === overlay || el === under?.overlay;
  };
  const adrift = () => lost() || isOwnOverlay(document.activeElement);

  const toHeading = (): boolean => {
    // Not one that is being written in an editor.
    const heading = [...document.querySelectorAll<HTMLElement>("h1")].find(
      (el) => !el.closest("[contenteditable]"),
    );
    if (!heading || !usable(heading) || !heading.textContent?.trim()) return false;
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    return focus(heading, false);
  };

  const arrive = (until = Date.now() + PATIENCE_MS) => {
    clearTimeout(timer);
    timer = undefined;
    if (!lost()) return;
    if (returning) {
      const here = address();
      const { signature: known, near } = left.get(here) ?? {};
      // The list may have been there all along, beside the item.
      const row = places.findLast((place) => isAt(place, here) && place.signature === known);
      if (row && focus(row.el)) return;
      const back = twin(known);
      if (back && focus(back)) return;
      // The row has gone since: the item was deleted.
      if (row && beside(row)) return;
      // On a phone the whole list was away while the item was open. Its rows may still be coming.
      const neighbour =
        near && Date.now() > until - PATIENCE_MS + LISTED_MS ? between(near) : undefined;
      const link = neighbour?.querySelector<HTMLElement>("a[href]");
      if ((link && focus(link)) || focusRow(neighbour ?? null)) return;
    }
    const waiting = Date.now() < until;
    // The list that is being returned to may still be loading; its heading is there already.
    if (!(returning && waiting && left.has(address())) && toHeading()) return;
    if (waiting) timer = setTimeout(() => arrive(until), POLL_MS);
    else {
      timer = undefined;
      resorting = true;
      document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
      resorting = false;
      fellBack = undefined;
    }
  };

  const recover = () => {
    timer = undefined;
    const place = places.at(-1);
    if (!place || letGo || (place.el.isConnected && !place.el.matches(":disabled")) || !adrift())
      return;
    noteAddress();
    const here = address();
    // A row can put itself in the address while it is selected, and leaves the same list behind.
    const samePage =
      isAt(place, here) ||
      (!!place.hole?.root.matches(ROW) &&
        place.hole.parent.isConnected &&
        place.url.split("?")[0] === location.pathname);
    // A heading that goes was only there while the page loaded.
    if (!samePage || place.el.matches("h1")) return arrive();
    // It is only busy, and is given focus again when it is ready.
    if (place.el.isConnected) return;
    if (!place.overlay && focus(twin(place.signature) ?? place.el)) return;
    for (const earlier of [...places].reverse()) {
      if (!isAt(earlier, place.url)) break;
      if (focus(earlier.el)) return;
      // A phone's + button goes while its dialog is open, and is drawn again after.
      const again = earlier.only ? twin(earlier.signature) : undefined;
      if ((again && focus(again)) || beside(earlier)) return;
    }
    if (lost()) toHeading();
    fellBack = undefined;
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
      const alike = place.hole && !place.overlay ? twins(place.signature) : undefined;
      // One that came at the same moment is the list drawn again.
      const redrawn = (el: Element) =>
        records.some(({ addedNodes }) => [...addedNodes].some((node) => node.contains(el)));
      place.only = !!alike && (!alike[0] || (alike.length === 1 && redrawn(alike[0])));
    }
    // The control itself, or the form it is in, was only busy.
    const freed = records.find(
      ({ type, target }) =>
        type === "attributes" &&
        target instanceof Element &&
        target.contains(current.el) &&
        !target.matches(":disabled"),
    );
    if (freed && !letGo && nothingFocused() && isAt(current, address())) {
      const { el } = current;
      if (usable(el)) el.focus({ preventScroll: true });
      else if (el.isConnected && el.matches(":disabled") && el.parentElement)
        // Nothing is left to save, so its button stays disabled.
        beside({
          ...current,
          hole: {
            parent: el.parentElement,
            next: el.nextElementSibling,
            previous: el.previousElementSibling,
            root: el,
          },
        });
    }
    // Not put off by later changes: a page that never stops changing would never get there.
    if (!letGo && !current.el.isConnected && adrift()) timer ??= setTimeout(recover, SETTLE_MS);
  });

  const stay = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement)) return;
    const last = places.at(-1);
    if (last && !last.el.isConnected && isOwnOverlay(target)) return;
    // The page as a whole is what the frame falls back on when a pane's opener has gone.
    if (last && !last.el.isConnected && !letGo && !resorting && target.matches("main")) {
      fellBack = target;
      timer ??= setTimeout(recover, SETTLE_MS);
      return;
    }
    stay();
    fellBack = undefined;
    clearTimeout(leaving);
    letGo = false;
    noteAddress();
    const url = address();
    const overlay = target.closest(OVERLAY);
    const area = target.closest(AREA);
    const signature = signatureOf(target);
    // A page can settle on its full address, as /calendar does on /calendar/week, while what
    // opens this dialog already has focus.
    if (overlay && last && !last.overlay && last.el.isConnected) last.later = url;
    places = [
      ...places
        .filter((place) => place.el !== target && (isAt(place, url) || place.el.isConnected))
        .slice(1 - REMEMBERED),
      { el: target, url, overlay, area, signature },
    ];
    if (!overlay && area?.matches("main") && target.matches(FOCUSABLE) && !target.matches("h1"))
      left.set(url, { signature, near: neighbours(target) });
    if (left.size > 100) left.delete([...left.keys()][0] as string);
  };
  const onFocusOut = ({ target, relatedTarget }: FocusEvent) => {
    clearTimeout(leaving);
    if (relatedTarget || !(target instanceof HTMLElement)) return;
    const check = () => {
      if (nothingFocused() && usable(target)) letGo = true;
    };
    leaving = setTimeout(check, LET_GO_MS);
  };
  /** The page settled on its full address under an open dialog, which is still being used. */
  const stillHere = () => {
    const last = places.at(-1);
    if (!last?.overlay || last.el !== document.activeElement) return;
    last.later = address();
    const opener = places.findLast((place) => !place.overlay);
    if (opener?.el.isConnected) opener.later = address();
  };
  const onPointerDown = (event: PointerEvent) => {
    fellBack = given = undefined;
    stillHere();
    input = event.pointerType === "touch" ? "touch" : "mouse";
    following = false;
    stay();
    if (nothingFocused()) letGo = true;
  };
  const onWheel = () => {
    input = "mouse";
  };
  const onPopState = () => {
    popped = address();
  };
  const onKeyDown = ({ key }: KeyboardEvent) => {
    fellBack = given = undefined;
    stillHere();
    // Page Down scrolls on, as a wheel does.
    input = key.startsWith("Page") ? "mouse" : "key";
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
  document.addEventListener("focusout", onFocusOut, true);
  document.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("popstate", onPopState, true);
  return () => {
    clearTimeout(timer);
    clearTimeout(leaving);
    moved = given = undefined;
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("focusout", onFocusOut, true);
    document.removeEventListener("wheel", onWheel, true);
    window.removeEventListener("popstate", onPopState, true);
  };
}

let moved: (() => void) | undefined;
/** The shell shows another page. A shortcut may have led to it with nothing focused before. */
export function pageMoved(): void {
  moved?.();
}
