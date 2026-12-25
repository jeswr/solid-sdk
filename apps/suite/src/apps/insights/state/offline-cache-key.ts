// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** A device copy is specific to both the signed-in person and their storage. */
export const INSIGHTS_CACHE_PREFIX = "suite.insights.cache.v1.";
export const insightsCacheKey = ({ webId, storageUrl }: { webId: string; storageUrl: string }) =>
  `${INSIGHTS_CACHE_PREFIX}${webId}\u0000${storageUrl}`;
