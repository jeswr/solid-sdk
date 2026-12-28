// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Where the suite opens after sign-in (02-suite-shell §1).
 */
export const START_PAGE = "/home";
/** The start page's app name, for "Go to …" links (server components cannot read the registry). */
export const START_PAGE_NAME = "Home";

/**
 * Stands in for the suite's own origin, so the server and the browser decide alike. A path that
 * leaves this origin would leave the real one too, and no path can name it.
 */
const OWN_ORIGIN = "https://suite.invalid";

/**
 * The page to open after sign-in: `next` when it is a page of this suite, else the start page.
 * The path is checked as written and decoded, because encoded delimiters and dot segments can
 * become another site's address after normalisation. What follows the first "?" or "#" cannot
 * change which site is opened, so it may hold whole addresses (`/chat/new?with=https://…`).
 */
export function safeNext(next: string | null | undefined): string {
  if (!next) return START_PAGE;
  // Browsers drop tabs and line breaks from an address and read a backslash as "/".
  if (/[\\\p{Cc}]/u.test(next)) return START_PAGE;
  const path = next.split(/[?#]/u, 1)[0] as string;
  try {
    // Check where the browser would go first. A same-origin result still needs
    // to be a local path as written, including after the router decodes it.
    const url = new URL(next, OWN_ORIGIN);
    if (url.origin !== OWN_ORIGIN || url.username || url.password || url.pathname.startsWith("//"))
      return START_PAGE;
    const decoded = decodeURIComponent(path);
    // A "%" left after decoding was encoded twice.
    if (/[\\%\p{Cc}]/u.test(decoded)) return START_PAGE;
    for (const value of [path, decoded])
      if (!value.startsWith("/") || value.includes("//")) return START_PAGE;
  } catch {
    return START_PAGE;
  }
  return next;
}
