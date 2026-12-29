// AUTHORED-BY Claude Opus 5.6
// Credentials that a site puts in its addresses: recognised by parameter name, remembered so that
// they are redacted everywhere, and never learned as inputs or probe addresses.

/** The lower-case words of a parameter name, split at punctuation and camel-case humps. */
const words = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const CREDENTIAL =
  /^(?:secret|password|passwd|passcode|pwd|otp|jwt|csrf|xsrf|sid|sessid|phpsessid|jsessionid|sessionid|sessiontoken|signature|sig|auth|authorization|authtoken|accesstoken|idtoken|refreshtoken|bearer|credentials?|apikey|accesskey|formkey)$/;
/** `token` beside one of these words is a place in a list, not a credential. */
const PAGING = /^(?:page|next|prev|previous|continuation|cursor|sync|start)$/;
const KEYED = /^(?:api|access|form|secret|private|session|auth)$/;

/** True when a query or fragment parameter's name says that its value is a credential. */
export function isCredentialParam(name: string): boolean {
  const parts = words(name);
  if (parts.some((word) => CREDENTIAL.test(word))) return true;
  if (parts.includes("token")) return !parts.some((word) => PAGING.test(word));
  if (parts.length === 1 && parts[0] === "session") return true;
  return parts.some(
    (word, i) =>
      (word === "key" && KEYED.test(parts[i - 1] ?? "")) ||
      (word === "id" && parts[i - 1] === "session"),
  );
}

/** The credentials in an address: its query, and a fragment written as parameters. */
export function urlCredentials(href: string): string[] {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return [];
  }
  const fragment = url.hash.replace(/^#[/!]?/, "").replace(/^[^?=&]*\?/, "");
  return [
    ...(url.password ? [url.password] : []),
    ...[...url.searchParams, ...new URLSearchParams(fragment)]
      .filter(([name, value]) => value && isCredentialParam(name))
      .map(([, value]) => value),
  ];
}

/** The credentials in the addresses that a page, script or JSON answer mentions. */
export function linkedCredentials(body: string): string[] {
  const out = new Set<string>();
  const parameter =
    /(?:[?#&]|&amp;|&#38;|\\u0026)([\w.~%[\]-]{1,100})=([^\s"'<>&#\\`(){}$;,]{1,4000})(?![\w.$]*[({])/gi;
  for (const [, name = "", value = ""] of body.matchAll(parameter)) {
    const [key, text] = [name, value.replaceAll("+", " ")].map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    }) as [string, string];
    if (isCredentialParam(key)) out.add(text).add(value);
  }
  return [...out];
}
