// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
/** Shared storage scenarios, lifecycle runner, feature gating, and deterministic reports. */

export { accessCases } from "./access-cases.js";
export { authCases, authRoundtrip, observedTransport } from "./auth-cases.js";
export { moveProbe, storageCases } from "./cases.js";
export { facilityPresent, SECOND_IDENTITY } from "./facilities.js";
export { ConformanceGap, compareClaims, evaluateCase, runTarget } from "./harness.js";
export { notifyCases, notifyProbe } from "./notify-cases.js";
export { optionalServiceCases, sq8Cases, trashProbe, versioningProbe } from "./optional-cases.js";
export { generateMatrix, writeReports } from "./report.js";
export { accessControlProbe, casesFor, sparqCases, sparqlProbe } from "./sparq-cases.js";
export { realtimeProbe, StorageUpdateStore, syncCases } from "./sync-cases.js";
export { cssTarget } from "./targets/css.js";
export { selectTargets } from "./targets/index.js";
export { memoryTarget } from "./targets/memory.js";
export { SPARQ_LWS_BIN, sparqLwsTarget } from "./targets/sparq-lws.js";
export { sparqSolidTarget } from "./targets/sparq-solid.js";
export type * from "./types.js";
