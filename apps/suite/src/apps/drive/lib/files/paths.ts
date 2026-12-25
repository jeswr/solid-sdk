// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Display name for a URL: the decoded last path segment. */
export function nameOf(url: string): string {
  const path = new URL(url).pathname;
  const segment = path.split("/").filter(Boolean).pop() ?? new URL(url).host;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The folder that contains `url` (`undefined` for a storage root). */
export function parentOf(url: string): string | undefined {
  const parsed = new URL(url);
  if (parsed.pathname === "/") return undefined;
  return new URL(url.endsWith("/") ? ".." : ".", url).href;
}

/** How the files are named that put a document of another app in a Drive folder. */
export const SHORTCUT_ENDING = ".shortcut.ttl";
export const isShortcut = (url: string): boolean => url.endsWith(SHORTCUT_ENDING);
