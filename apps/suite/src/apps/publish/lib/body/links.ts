// AUTHORED-BY Claude Opus 5.6
import { safeContentUrl } from "@jeswr/solid-publish";

/** The published page's own rule for an address, so the editor never offers one it would drop. */
export function isSafeContentLink(url: string): boolean {
  return safeContentUrl(url) !== undefined;
}
/** What someone types as a link, made into an address: `example.org`, `me@example.org`, a URL. */
export function typedLink(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) return safeContentUrl(`mailto:${text}`);
  if (/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/]+\.[^/]+:\d/.test(text))
    return safeContentUrl(text);
  if (/^[./#?]/.test(text)) return safeContentUrl(text);
  return safeContentUrl(`https://${text}`);
}
