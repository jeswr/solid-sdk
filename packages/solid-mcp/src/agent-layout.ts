// AUTHORED-BY Codex GPT-6.1-Sol
/** Conventional owner-only agent layout (ADR 0004 and agent-registry). */
export const SHARED_CONTEXT_CONTAINER = "agent/context/";
/** Conventional location of the shared-context document, relative to the pod root. */
export const SHARED_CONTEXT_PATH = `${SHARED_CONTEXT_CONTAINER}shared-context.md`;
const AGENT_MEMORY_CONTAINER = "agent/memory/";
/**
 * Health facts sit in their own container so that their ACL and mandate scope can differ from
 * other memory (ADR 0004). It lies inside agent/memory/, so generic operations already refuse
 * it, but its own advertised ACL/metadata can live anywhere in the pod and must be discovered.
 */
export const AGENT_HEALTH_CONTAINER = `${AGENT_MEMORY_CONTAINER}health/`;
const AGENT_ACCOUNTS_CONTAINER = "agent/accounts/";

/** All generic operations reserve these areas, including their ACL/metadata aliases. */
export const PROTECTED_AGENT_CONTAINERS = [
  SHARED_CONTEXT_CONTAINER,
  AGENT_MEMORY_CONTAINER,
  AGENT_ACCOUNTS_CONTAINER,
] as const;

/** Where the Suite's Health app keeps its files; health_query's facts live in agent memory. */
export const HEALTH_CONTAINER = "health/";

// AUTHORED-BY Claude Opus 5.6
/** The Suite's connectors import each service into a folder of its own in here. */
export const CONNECTOR_CONTAINER = "integrations/";
/** What pod-connectors calls health data, by folder, inside any connector's own folder. */
const CONNECTOR_HEALTH_FOLDERS = [
  "health/",
  // Strava's workouts.
  "fitness/",
  // Activity files: each recording (heart rate and route included) beside its original file.
  "activities/",
] as const;
/** Folders that only hold health data for one connector. */
const OWN_HEALTH_FOLDERS: Readonly<Record<string, readonly string[]>> = {
  // When each recording was made, how long it lasted and of what.
  "activity-files": ["indexes/"],
  // Rides and commutes, described with their average and highest heart rate.
  garmin: ["mobility/"],
};
/** Every folder a connector keeps health data in, relative to its own folder. */
export function connectorHealthFolders(connector: string): readonly string[] {
  const own = Object.hasOwn(OWN_HEALTH_FOLDERS, connector) ? OWN_HEALTH_FOLDERS[connector] : [];
  return [...CONNECTOR_HEALTH_FOLDERS, ...(own ?? [])];
}

/** Protected areas whose own auxiliary associations each mutation rediscovers. */
export const INDEPENDENTLY_GOVERNED_AGENT_CONTAINERS = [
  ...PROTECTED_AGENT_CONTAINERS,
  AGENT_HEALTH_CONTAINER,
  HEALTH_CONTAINER,
] as const;
