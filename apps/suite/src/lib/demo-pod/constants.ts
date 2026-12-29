// AUTHORED-BY Claude Opus 5.5
/**
 * Demo pod identity, kept free of seed imports so Node-side tooling (Playwright helpers)
 * can use it without loading every app's seed module.
 */
export const DEMO_ROOT = "https://alice.demo.pod/";
export const DEMO_WEBID = `${DEMO_ROOT}profile/card#me`;
export const DEMO_NAME = "Alice Wilder";

/**
 * A fictional second demo pod: the friends who share things with the demo user keep them here,
 * outside the demo user's own storage. The browser demo serves it read-only.
 */
export const FRIENDS_ROOT = "https://friends.demo.pod/";

/** Whether an address belongs to the demo's fictional hosts, which only the demo pod answers. */
export function isDemoAddress(value: string): boolean {
  try {
    return new URL(value).hostname.endsWith(".demo.pod");
  } catch {
    return false;
  }
}
/**
 * How the demo reads other people's public profiles: the fictional people from the demo pod,
 * anyone else from the web without credentials.
 */
export function demoPublicFetch(session: {
  readonly fetch: typeof globalThis.fetch;
}): typeof globalThis.fetch {
  return (input, init) =>
    isDemoAddress(input instanceof Request ? input.url : String(input))
      ? session.fetch(input, init)
      : globalThis.fetch(input, init);
}

/** Set in localStorage by browser tests of fixture builds that need the demo without its story. */
export const DEMO_PLAIN_KEY = "suite.demo.plain";
