// AUTHORED-BY Claude Opus 5.6
/** How often an open board is checked for what others have drawn: a small request each time. */
export const LOOK_MS = 3000;
/** Someone who has just drawn is probably still drawing, so for a while the next look is sooner. */
export const BUSY_LOOK_MS = 1000;
export const BUSY_FOR_MS = 60_000;
/** A board that is left open with nothing going on asks for little. */
export const QUIET_LOOK_MS = 10_000;
export const QUIET_AFTER_MS = 5 * 60_000;
/** What somebody does on this page, wherever on it. */
const USE = ["pointerdown", "keydown"] as const;
/**
 * Checks while the page is on screen, until it is told to stop. `check` says, once it is done,
 * whether something new had come in. The next wait begins only then, so slow answers never pile up.
 */
export function lookOften(check: () => unknown): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let looking = false;
  let stopped = false;
  let found = Number.NEGATIVE_INFINITY;
  let [asked, used] = [Date.now(), Date.now()];
  const pace = () => {
    const now = Date.now();
    if (now - found < BUSY_FOR_MS) return BUSY_LOOK_MS;
    return now - Math.max(found, used) < QUIET_AFTER_MS ? LOOK_MS : QUIET_LOOK_MS;
  };
  const wait = () => {
    clearTimeout(timer);
    if (stopped || looking || document.visibilityState !== "visible") return;
    timer = setTimeout(look, Math.max(0, asked + pace() - Date.now()));
  };
  const look = async () => {
    clearTimeout(timer);
    looking = true;
    // Whoever asks deals with what went wrong. Here it is only nothing new.
    const news = await Promise.resolve()
      .then(check)
      .catch(() => false);
    looking = false;
    asked = Date.now();
    if (news === true) found = asked;
    wait();
  };
  const shown = () => {
    if (document.visibilityState !== "visible") clearTimeout(timer);
    else if (!looking) void look();
  };
  const use = () => {
    const before = pace();
    used = Date.now();
    if (pace() !== before) wait();
  };
  document.addEventListener("visibilitychange", shown);
  // On the way down, as the canvas keeps some of these to itself.
  for (const kind of USE) document.addEventListener(kind, use, { capture: true, passive: true });
  wait();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", shown);
    for (const kind of USE) document.removeEventListener(kind, use, { capture: true });
  };
}
