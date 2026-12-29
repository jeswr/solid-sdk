// AUTHORED-BY Claude Opus 5.6
/** Which page addresses may be saved, and the one spelling they are saved under. */

const MAX_ADDRESS = 8_192;

/**
 * Query parameters that only ever identify an advertising click or campaign. Anything else is
 * kept: a parameter that merely looks like tracking can still select the page's content.
 */
const TRACKING = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'gclid',
  'dclid',
  'fbclid',
  'msclkid',
]);

/**
 * The address to save for a page or link, or null when it must not be saved: anything but
 * http(s), an address carrying a user name or password, or an oversized one. Campaign
 * parameters and the browser's own text-highlight directive (`#:~:text=`) are dropped; every
 * other byte of the query and fragment is kept as the site wrote it.
 */
export function savableAddress(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_ADDRESS) return null;
  const raw = value.trim();
  // The URL parser would repair "https:evil.example" or "https:\\evil.example".
  if (!/^https?:\/\/[^/\\]/i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || !url.hostname) return null;
  if (url.search) {
    const parts = url.search.slice(1).split('&');
    const kept = parts.filter((part) => !TRACKING.has(part.split('=')[0].toLowerCase()));
    if (kept.length !== parts.length) url.search = kept.join('&');
  }
  const directive = url.hash.indexOf(':~:');
  if (directive !== -1) url.hash = url.hash.slice(0, directive).replace(/^#$/, '');
  return url.href;
}

/** Why an address is refused, for the person looking at the page. */
export function refusalMessage(value: unknown): string {
  // The browser hides the addresses of its own pages, the web store and other extensions.
  if (!value)
    return 'Your browser keeps this page private from extensions. Only web pages can be saved.';
  let url: URL | undefined;
  try {
    url = new URL(String(value));
  } catch {
    // Reported below as an address that cannot be saved.
  }
  if (url?.username || url?.password)
    return 'This address contains a user name or password, so it can’t be saved.';
  if (url && url.protocol !== 'https:' && url.protocol !== 'http:')
    return 'This is a browser page or a file on your computer. Only web pages can be saved.';
  return 'This page’s address can’t be saved.';
}
