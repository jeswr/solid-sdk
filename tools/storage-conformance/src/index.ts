// AUTHORED-BY Codex GPT-6.1-Sol
/** Shared storage scenarios, lifecycle runner, feature gating, and deterministic reports. */
export { accessCases, accessRequestsProbe } from "./access-cases.js";
export { authCases } from "./auth-cases.js";
export { moveProbe, storageCases } from "./cases.js";
export { compareClaims, evaluateCase, runTarget, TargetUnavailableError } from "./harness.js";
export { liveUpdatesProbe, notifyCases } from "./notify-cases.js";
export { optionalServiceCases, sq8Cases, trashProbe, versioningProbe } from "./optional-cases.js";
export { generateMatrix, writeReports } from "./report.js";
export { sqCases } from "./sq-cases.js";
export { cssTarget } from "./targets/css.js";
export { selectTargets } from "./targets/index.js";
export { memoryTarget } from "./targets/memory.js";
export {
  launchSparqLws,
  type SparqLwsConfig,
  type SparqLwsProcess,
  sparqLwsConfig,
  sparqLwsTarget,
} from "./targets/sparq-lws.js";
export { sparqSolidTarget } from "./targets/sparq-solid.js";
export type * from "./types.js";
