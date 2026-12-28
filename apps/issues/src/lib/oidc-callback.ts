// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

/** The popup element checks the sender window. Require its reply from our own page too. */
export async function localSignInResponse(open: () => Promise<string>): Promise<string> {
  let reply: string | undefined;
  const observe = (event: MessageEvent) => {
    if (typeof event.data === "string") {
      reply = event.origin === location.origin ? event.data : undefined;
    }
  };
  window.addEventListener("message", observe, true);
  try {
    const response = await open();
    if (!reply || reply !== response)
      throw new Error("We could not confirm this sign-in. Please try again.");
    return response;
  } finally {
    window.removeEventListener("message", observe, true);
  }
}

/**
 * Recognises an OIDC authorization response landing on this origin. `/` is a registered
 * `redirect_uri` (see `src/app/clientid.jsonld/route.ts`), so the suite redirect must leave such a
 * request with this app: forwarding it would put `code`, `state` and `iss` on the suite URL
 * (history, logs, Referer). A response may arrive in the query (`response_mode=query`) or in the
 * fragment (`response_mode=fragment`, implicit flows), so both are checked (sst-qff9, sst-0dnv).
 */
export const OIDC_CALLBACK_KEYS = [
  "code",
  "state",
  "error",
  "iss",
  "session_state",
  "id_token",
  "access_token",
  "token",
  "refresh_token",
  "error_description",
  "code_verifier",
] as const;

/**
 * True when the query or the fragment carries any authorization-response parameter. A
 * router-style fragment (`#/cb?code=…`) is checked after its `?` too.
 */
export function isOidcCallback(search: string, hash: string): boolean {
  const fragment = hash.replace(/^#/, "");
  const query = fragment.indexOf("?");
  const sources = [search, fragment, ...(query === -1 ? [] : [fragment.slice(query + 1)])].map(
    (part) => new URLSearchParams(part),
  );
  return OIDC_CALLBACK_KEYS.some((key) => sources.some((params) => params.has(key)));
}

/**
 * The fragment to forward to the suite: only a plain anchor such as `#issue-4`. Anything else
 * (parameters, router paths, long values) is dropped, so no response or token can travel on.
 */
export function forwardableHash(hash: string): string {
  return /^#[A-Za-z0-9._~-]{1,128}$/.test(hash) ? hash : "";
}
