// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * The public addresses of the live harness, on the default port as in production (the suite's
 * request guard refuses any other). The build bakes POD in as its provider.
 */
export const SUITE_ORIGIN = "https://suite.test";
export const POD_ORIGIN = "https://pod.test";
export const SOLIDOS_ORIGIN = "https://solidos.test";
/** A plain web host, for WebIDs kept away from any pod. A test PUTs a profile; everyone reads it. */
export const ID_ORIGIN = "https://id.test";
/** SUITE_CSS_PODS=subdomain gives each pod its own hostname, as many public servers do. */
export const podUrl = (slug: string) =>
  process.env.SUITE_CSS_PODS === "subdomain"
    ? `https://${slug}.${new URL(POD_ORIGIN).host}/`
    : `${POD_ORIGIN}/${slug}/`;
/** Where the harness really listens. */
export const LIVE_PORT = Number(process.env.SUITE_LIVE_PORT ?? 8443);
/** Which browser the journeys run in: "chromium" (default), "firefox" or "webkit". */
export const LIVE_BROWSER = (process.env.SUITE_LIVE_BROWSER || "chromium") as
  | "chromium"
  | "firefox"
  | "webkit";
/** Firefox and WebKit cannot be told where a name points, so they reach the harness by proxy. */
export const PROXY_PORT = LIVE_PORT + 1;
/**
 * Chromium flags that send these addresses there. A service worker's script is fetched outside any
 * page, where a context's `ignoreHTTPSErrors` does not count: without the last flag this machine's
 * own certificate is refused, no worker starts, and nothing opens without a connection.
 */
export const BROWSER_ARGS = [
  `--host-resolver-rules=MAP *.test:443 127.0.0.1:${LIVE_PORT}`,
  "--no-proxy-server",
  "--ignore-certificate-errors",
];
/** Public settings compiled into the build: the live server is the suite's own provider. */
export const PUBLIC_ENV = {
  NEXT_PUBLIC_SUITE_IDP: `${POD_ORIGIN}/`,
  NEXT_PUBLIC_SUITE_IDP_NAME: "Test pods",
};
