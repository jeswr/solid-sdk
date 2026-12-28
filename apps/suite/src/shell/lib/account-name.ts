// AUTHORED-BY Claude Opus 5.6
/**
 * What to call an account whose profile gives no name. The profile of a new pod often has none,
 * and a WebID such as `https://pod.example/fern/profile/card#me` is no name: the person's own part
 * of the address ("fern") is the closest thing to one that they will recognise.
 */

/** The longest part shown, so a crafted address cannot flood the account menu. */
const MAX_LENGTH = 40;
/** Path segments and host labels that name a place on the server, not the person. */
const GENERIC = new Set([
  "card",
  "id",
  "identity",
  "people",
  "pod",
  "pods",
  "profile",
  "storage",
  "u",
  "user",
  "users",
  "webid",
  "www",
]);
/** Identifiers a server makes up (a UUID, a long hash) mean nothing to the person. */
const MADE_UP = /^[0-9a-f-]{20,}$/iu;

function personal(part: string): string | undefined {
  let text = part;
  try {
    text = decodeURIComponent(part);
  } catch {
    /* Shown as written. */
  }
  text = text.trim();
  if (!text || text.includes(".") || GENERIC.has(text.toLowerCase()) || MADE_UP.test(text)) return;
  return text.slice(0, MAX_LENGTH);
}

function parse(address: string): URL | undefined {
  return URL.canParse(address) ? new URL(address) : undefined;
}

/** "https://pod.example/fern/…" and "https://fern.pod.example/…" are both "fern". */
export function accountNameFromAddress(webId: string, storageUrl: string): string {
  const id = parse(webId);
  for (const url of [parse(storageUrl), id])
    for (const segment of url?.pathname.split("/") ?? []) {
      const name = personal(segment);
      if (name) return name;
    }
  if (!id) return webId;
  // A pod with an address of its own: only when something is left to be the provider's name.
  const labels = id.hostname.split(".");
  return (
    (labels.length > 2 && /[a-z]/iu.test(id.hostname) && personal(labels[0] as string)) || id.host
  );
}
