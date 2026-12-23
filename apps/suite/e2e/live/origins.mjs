// AUTHORED-BY Claude Opus 5.6
/** The two public addresses of the live harness. The build bakes POD in as its provider. */
export const LIVE_PORT = Number(process.env.SUITE_LIVE_PORT ?? 8443);
export const SUITE_ORIGIN = `https://suite.test:${LIVE_PORT}`;
export const POD_ORIGIN = `https://pod.test:${LIVE_PORT}`;
