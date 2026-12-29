// AUTHORED-BY Claude Opus 5.5
//
// An avatar URL usually comes from a WebID profile, which anyone can write. It becomes an
// `<img src>` that the browser fetches as soon as the account menu renders, so only an absolute
// HTTPS URL without credentials is used, and never one on a loopback host: a profile must not
// make the page probe services on the visitor's own machine, nor load mixed or plain-HTTP
// content. Anything else falls back to initials.

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  // The URL parser has already normalised IPv4 forms (decimal, hex, short) to dotted quads.
  if (/^127\.\d+\.\d+\.\d+$/.test(host) || host === "0.0.0.0") return true;
  if (!host.startsWith("[")) return false;
  // IPv6: the unspecified and loopback addresses, and IPv4-mapped loopback or unspecified
  // (normalised to hex words, e.g. [::ffff:7f00:1]).
  return (
    host === "[::]" ||
    host === "[::1]" ||
    /^\[::ffff:(7f[0-9a-f]{2}:[0-9a-f]{1,4}|0:0)\]$/.test(host)
  );
}

/** The avatar URL to render, or `undefined` when it is not a safe absolute HTTPS URL. */
export function safeAvatarUrl(value: string | null | undefined): string | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  return isLoopbackHost(url.hostname) ? undefined : url.href;
}
