// AUTHORED-BY Claude Opus 5.6
interface Holder {
  unsaved(): boolean;
  within: string | undefined;
  save: (() => Promise<boolean>) | undefined;
}
const holders = new Map<object, Holder>();

export const LEAVE_QUESTION = "Leave without saving your changes?";

/** The part of the Navigation API used here; older browsers do not have it. */
interface HistoryEntry {
  readonly key: string;
  readonly url: string | null;
}
interface HistoryEntries extends EventTarget {
  readonly currentEntry: HistoryEntry | null;
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
}
/** How long to wait for the event of a move made here: one that finds no entry raises none. */
const EXPECT_MS = 1_000;

const historyEntries = () => (window as { navigation?: HistoryEntries }).navigation;
const pageOf = (url: string | null) => url?.split("#")[0];
const isWithin = (path: string, app: string) => path === app || path.startsWith(`${app}/`);
/** What a move to `path` would lose. */
const lostBy = (path: string) =>
  [...holders.values()].filter(
    ({ unsaved, within }) => !(within && isWithin(path, within)) && unsaved(),
  );
const unsavedHolders = () => [...holders.values()].filter(({ unsaved }) => unsaved());

/** How long a move waits for the work to be saved before it asks after all. */
export const SAVE_WAIT_MS = 10_000;
/** Saves the work of all of them, or undefined when one of them can't. Resolves whether it worked. */
function saveAll(losing: Holder[]): Promise<boolean> | undefined {
  const saves = losing.flatMap(({ save }) => (save ? [save] : []));
  if (saves.length < losing.length) return undefined;
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, SAVE_WAIT_MS, false);
    void Promise.all(saves.map((save) => save()))
      .then(
        (saved) => saved.every(Boolean),
        () => false,
      )
      .then((saved) => {
        clearTimeout(timer);
        resolve(saved);
      });
  });
}

/** The entry that the last move left, noted while something could be lost. */
let left: HistoryEntry | undefined;
/** The page on which something could first be lost, for browsers that do not say what was left. */
let held: string | undefined;
const moved = (event: Event) => {
  left = (event as Event & { from?: HistoryEntry }).from;
};
/** Holds for one `popstate`, and never past a time by which it would have come. */
function expectMove() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    const expected = timer !== undefined;
    clearTimeout(timer);
    timer = undefined;
    return expected;
  };
  return {
    start() {
      clear();
      timer = setTimeout(clear, EXPECT_MS);
    },
    /** Whether the move was expected; the next one is not. */
    take: clear,
  };
}
/** The return after "stay", and the entry it returns to where the browser can name it. */
const restoring = expectMove();
let stayOn: HistoryEntry | undefined;
/** A Back that the person has already agreed to. */
const agreed = expectMove();

let givenUp = false;
function close(event: Event) {
  if (givenUp) event.stopImmediatePropagation();
  givenUp = false;
}

function returnTo(entry: HistoryEntry, entries: HistoryEntries) {
  restoring.start();
  // Not `history.go`: Chrome drops that one when a second Back meanwhile tries to leave the site.
  const { committed, finished } = entries.traverseTo(entry.key);
  // Another move can overtake it; the event of that one brings it back here.
  committed.catch(() => {});
  finished.catch(() => {});
}

/** Back has moved the address and waits for the work to be saved; the page is still there. */
let saving = false;

function back(event: Event) {
  if (saving) {
    event.stopImmediatePropagation();
    return;
  }
  const from = left;
  left = undefined;
  if (restoring.take()) {
    event.stopImmediatePropagation();
    // A second Back pressed before the answer lands somewhere else: keep going to the entry.
    const entries = historyEntries();
    if (stayOn && entries && entries.currentEntry?.key !== stayOn.key) returnTo(stayOn, entries);
    return;
  }
  const losing = agreed.take() ? [] : lostBy(window.location.pathname);
  if (!losing.length) return;
  const entries = historyEntries();
  const to = entries?.currentEntry;
  // A link to a heading is the same page: nothing is lost.
  if (from && to ? pageOf(from.url) === pageOf(to.url) : held === pageOf(window.location.href))
    return;
  const saved = saveAll(losing);
  if (saved) {
    event.stopImmediatePropagation();
    saving = true;
    void saved.then((worked) => {
      saving = false;
      if (!worked && !window.confirm(LEAVE_QUESTION)) {
        stay(from, entries);
        return;
      }
      // The router has not heard of the move yet.
      agreed.start();
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    });
    return;
  }
  if (window.confirm(LEAVE_QUESTION)) return;
  event.stopImmediatePropagation();
  stay(from, entries);
}

function stay(from: HistoryEntry | undefined, entries: HistoryEntries | undefined) {
  stayOn = from;
  if (from && entries) {
    returnTo(from, entries);
    return;
  }
  // Without the Navigation API the direction is unknown; it is nearly always Back.
  restoring.start();
  window.history.go(1);
}

/**
 * Browser Back and Forward inside the suite raise `popstate`, not `beforeunload`, and only after
 * the address has changed. Ask then. To stay, return to the entry that was left and keep the
 * event from the router, so the page, and what was typed in it, never unmounts.
 *
 * Chrome runs the `popstate` listeners of `window` in the order they were added, capture or not,
 * so this only works when it is called before the router adds its own: `instrumentation-client.ts`
 * does. The listener stays for the life of the page; calling again changes nothing.
 */
export function watchHistory(): void {
  window.addEventListener("popstate", back, true);
  window.addEventListener("beforeunload", close, true);
}

/**
 * Ask before the page closes, before Back or Forward leaves it, and make the shell's links ask
 * too. Returns the release.
 *
 * `within` is the path of an app that keeps the work going while its own pages change, such as
 * "/photos": Back and Forward between those pages lose nothing, so they don't ask.
 *
 * `save` keeps the work and resolves whether that worked. With it, a move inside the suite saves
 * and goes, and asks only when saving failed. Closing the page still asks: it can't wait.
 */
export function warnBeforeLeaving(
  unsaved: () => boolean = () => true,
  { within, save }: { within?: string; save?: () => Promise<boolean> } = {},
): () => void {
  const warn = (event: BeforeUnloadEvent) => {
    if (!holders.has(warn) || !unsaved()) return;
    event.preventDefault();
    event.returnValue = "";
  };
  watchHistory();
  if (!holders.size) {
    held = pageOf(window.location.href);
    historyEntries()?.addEventListener("currententrychange", moved);
  }
  holders.set(warn, { unsaved, within, save });
  window.addEventListener("beforeunload", warn);
  return () => {
    holders.delete(warn);
    window.removeEventListener("beforeunload", warn);
    if (holders.size) return;
    historyEntries()?.removeEventListener("currententrychange", moved);
    left = undefined;
  };
}

export const leavingNeedsWarning = () => unsavedHolders().length > 0;

/**
 * Everything unsaved has been given up, so the next close of the page asks nothing. Some apps
 * listen for it themselves; `close` was added first, so it hears of it before they do.
 */
export function leaveWithoutAsking(): void {
  holders.clear();
  givenUp = true;
}

let ask: ((go: () => void) => void) | undefined;

/** The phone app shows the question itself. Returns the release. */
export function answerLeaving(question: (go: () => void) => void): () => void {
  ask = question;
  return () => {
    if (ask === question) ask = undefined;
  };
}

/** The last move that waits for a save; an earlier one is no longer wanted. */
let waiting: object | undefined;

/** Moves within the app: at once, once saved, after the app's own question, or by a load that asks. */
export function leaveBy(go: () => void, load: () => void): void {
  waiting = undefined;
  const losing = unsavedHolders();
  if (!losing.length) {
    go();
    return;
  }
  const question = () => (ask ? ask(go) : load());
  const saved = saveAll(losing);
  if (!saved) {
    question();
    return;
  }
  const move = {};
  waiting = move;
  void saved.then((worked) => {
    if (waiting !== move) return;
    waiting = undefined;
    if (worked) go();
    else question();
  });
}

/** Back, for the phone's own button. An answer to the app's question is not asked for again. */
export function leaveByBack(): void {
  const go = () => window.history.back();
  // Where Back leads is known only once it has moved. Work that goes on within its own app may
  // not be lost by it, so `back` decides then.
  if (![...holders.values()].some(({ unsaved, within }) => !within && unsaved())) {
    go();
    return;
  }
  leaveBy(() => {
    agreed.start();
    go();
  }, go);
}

/** For moves that load no page, such as an account switch: true when nothing would be lost. */
export const mayLeave = () => !leavingNeedsWarning() || window.confirm(LEAVE_QUESTION);
