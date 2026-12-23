// AUTHORED-BY Claude Opus 5.6
const holders = new Map<object, () => boolean>();

export const LEAVE_QUESTION = "Leave without saving your changes?";

/** The part of the Navigation API used here; older browsers do not have it. */
interface HistoryEntry {
  readonly index: number;
  readonly url: string | null;
}
interface HistoryEntries extends EventTarget {
  readonly currentEntry: HistoryEntry | null;
}
/** How long to expect the event of a move that this guard makes itself. */
const RESTORE_MS = 1_000;

const pageOf = (entry: HistoryEntry) => entry.url?.split("#")[0];

/**
 * Browser Back and Forward inside the suite raise `popstate`, not `beforeunload`, and only after
 * the address has changed. Ask then. To stay, return to the entry that was left and keep the
 * event from the router, so the page, and what was typed in it, never unmounts. Listening in the
 * capture phase puts this before the router's own listener, whichever was added first.
 */
function askOnBack(): () => void {
  const entries = (window as { navigation?: HistoryEntries }).navigation;
  let left: HistoryEntry | undefined;
  let restoring: ReturnType<typeof setTimeout> | undefined;
  const moved = (event: Event) => {
    left = (event as Event & { from?: HistoryEntry }).from;
  };
  const back = (event: Event) => {
    const from = left;
    left = undefined;
    if (restoring !== undefined) {
      clearTimeout(restoring);
      restoring = undefined;
      event.stopImmediatePropagation();
      return;
    }
    if (!leavingNeedsWarning()) return;
    const to = entries?.currentEntry;
    // A link to a heading is the same page: nothing is lost.
    if (from && to && pageOf(from) === pageOf(to)) return;
    if (window.confirm(LEAVE_QUESTION)) return;
    event.stopImmediatePropagation();
    // If the return finds no entry to go to, it raises no event: never swallow a later Back.
    restoring = setTimeout(() => {
      restoring = undefined;
    }, RESTORE_MS);
    // Without the Navigation API the direction is unknown; it is nearly always Back.
    window.history.go(from && to ? from.index - to.index : 1);
  };
  entries?.addEventListener("currententrychange", moved);
  window.addEventListener("popstate", back, true);
  return () => {
    clearTimeout(restoring);
    entries?.removeEventListener("currententrychange", moved);
    window.removeEventListener("popstate", back, true);
  };
}
let stopAsking: (() => void) | undefined;

/**
 * Ask before the page closes, before Back or Forward leaves it, and make the shell's links ask
 * too. Returns the release.
 */
export function warnBeforeLeaving(unsaved: () => boolean = () => true): () => void {
  const warn = (event: BeforeUnloadEvent) => {
    if (!unsaved()) return;
    event.preventDefault();
    event.returnValue = "";
  };
  holders.set(warn, unsaved);
  window.addEventListener("beforeunload", warn);
  stopAsking ??= askOnBack();
  return () => {
    holders.delete(warn);
    window.removeEventListener("beforeunload", warn);
    if (holders.size) return;
    stopAsking?.();
    stopAsking = undefined;
  };
}

export const leavingNeedsWarning = () => [...holders.values()].some((unsaved) => unsaved());

let ask: ((go: () => void) => void) | undefined;

/** The phone app shows the question itself. Returns the release. */
export function answerLeaving(question: (go: () => void) => void): () => void {
  ask = question;
  return () => {
    if (ask === question) ask = undefined;
  };
}

/** Moves within the app: at once, after the app's own question, or by a load that asks. */
export function leaveBy(go: () => void, load: () => void): void {
  if (!leavingNeedsWarning()) go();
  else if (ask) ask(go);
  else load();
}

/** For moves that load no page, such as an account switch: true when nothing would be lost. */
export const mayLeave = () => !leavingNeedsWarning() || window.confirm(LEAVE_QUESTION);
