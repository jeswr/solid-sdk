// AUTHORED-BY Claude Opus 5.6
/**
 * Asks before the page closes while an app is still saving. Moving to another app doesn't ask:
 * what is on its way then finishes. Give the result to the app's queue, and tell it when changes
 * begin to wait for the pod and when none does. Each opening of an app needs its own, because an
 * earlier one may still be saving.
 */
export function askWhileSaving(): (busy: boolean) => void {
  const ask = (event: BeforeUnloadEvent) => event.preventDefault();
  return (busy) =>
    busy ? addEventListener("beforeunload", ask) : removeEventListener("beforeunload", ask);
}
