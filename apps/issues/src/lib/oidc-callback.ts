// AUTHORED-BY Claude Opus 5.5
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
] as const;

/** True when the query or the fragment carries any authorization-response parameter. */
export function isOidcCallback(search: string, hash: string): boolean {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  return OIDC_CALLBACK_KEYS.some((key) => query.has(key) || fragment.has(key));
}
