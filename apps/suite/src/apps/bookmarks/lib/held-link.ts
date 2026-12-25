// AUTHORED-BY Claude Opus 5.6
/** Long enough to sign in, or to make an account. */
const HELD_MS = 30 * 60_000;
let held: { hash: string; until: number } | undefined;

/**
 * Remember the link that the browser button put after the `#`: signing in first replaces the
 * address, which used to lose it. Only this tab's memory has it, and only for a while.
 */
export function holdLink(hash: string, now = Date.now()): void {
  const link = hash.slice(1);
  if (new URLSearchParams(link).has("add")) held = { hash: link, until: now + HELD_MS };
}
/** The link that was held, once. Empty when there is none. */
export function takeHeldLink(now = Date.now()): string {
  const link = held && now < held.until ? held.hash : "";
  held = undefined;
  return link;
}
