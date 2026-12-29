// AUTHORED-BY Claude Opus 5.5
/** Display helpers for issuer-supplied credential claims, so raw keys and JSON never reach the
 * page (review C-21). Display only: nothing here asserts authenticity. */

/** A readable label for a claim key: an IRI's last segment, with camelCase split into words. */
export function claimLabel(name: string): string {
  let key = name;
  if (URL.canParse(name)) {
    const url = new URL(name);
    key = url.hash.slice(1) || url.pathname.split("/").filter(Boolean).at(-1) || name;
  }
  try {
    key = decodeURIComponent(key);
  } catch {
    // Keep the raw segment.
  }
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0]?.toUpperCase() + words.slice(1) : name;
}

/** How a credential's status entry reads to a person. */
export function statusLabel(status: unknown): string {
  if (status === undefined || status === null)
    return "The issuer supplies no revocation mechanism.";
  const entries = Array.isArray(status) ? status : [status];
  const types = entries.flatMap((entry) => {
    const type =
      typeof entry === "object" && entry !== null ? (entry as { type?: unknown }).type : undefined;
    return (Array.isArray(type) ? type : [type]).filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  });
  return types.length
    ? `The issuer publishes a status for this credential (${[...new Set(types)].map(claimLabel).join(", ")}).`
    : "The issuer publishes a status for this credential.";
}
