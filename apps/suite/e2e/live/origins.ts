// AUTHORED-BY Claude Opus 5.6
/**
 * The two public addresses of the live harness, on the default port as in production (the suite's
 * request guard refuses any other). The build bakes POD in as its provider.
 */
export const SUITE_ORIGIN = "https://suite.test";
export const POD_ORIGIN = "https://pod.test";
/** Where the harness really listens. */
export const LIVE_PORT = Number(process.env.SUITE_LIVE_PORT ?? 8443);
/** Chromium flags that send both addresses there. */
export const BROWSER_ARGS = [
  `--host-resolver-rules=MAP *.test:443 127.0.0.1:${LIVE_PORT}`,
  "--no-proxy-server",
];
/** Public settings compiled into the build: the live server is the suite's own provider. */
export const PUBLIC_ENV = {
  NEXT_PUBLIC_SUITE_IDP: `${POD_ORIGIN}/`,
  NEXT_PUBLIC_SUITE_IDP_NAME: "Test pods",
};
