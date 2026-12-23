// AUTHORED-BY Claude Opus 5.6
const holders = new Map<object, () => boolean>();

/** Ask before the page closes, and make the shell's links ask too. Returns the release. */
export function warnBeforeLeaving(unsaved: () => boolean = () => true): () => void {
  const warn = (event: BeforeUnloadEvent) => {
    if (!unsaved()) return;
    event.preventDefault();
    event.returnValue = "";
  };
  holders.set(warn, unsaved);
  window.addEventListener("beforeunload", warn);
  return () => {
    holders.delete(warn);
    window.removeEventListener("beforeunload", warn);
  };
}

export const leavingNeedsWarning = () => [...holders.values()].some((unsaved) => unsaved());
