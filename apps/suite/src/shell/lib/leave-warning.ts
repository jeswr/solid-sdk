// AUTHORED-BY Claude Opus 5.6
const holders = new Set<symbol>();

/** Ask before the page closes, and make the shell's links ask too. Returns the release. */
export function warnBeforeLeaving(): () => void {
  const holder = Symbol("leave-warning");
  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = "";
  };
  holders.add(holder);
  window.addEventListener("beforeunload", warn);
  return () => {
    holders.delete(holder);
    window.removeEventListener("beforeunload", warn);
  };
}

export const leavingNeedsWarning = () => holders.size > 0;
