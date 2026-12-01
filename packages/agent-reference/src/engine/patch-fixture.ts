// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)

/** A literal deep patch; arrays replace, objects merge. No code is evaluated. */
export function patch<T>(original: T, change: unknown, listKey = "id"): T {
  if (!change || typeof change !== "object" || Array.isArray(change))
    return structuredClone(change) as T;
  // A map over an existing id-keyed list upserts entries by id. Literal arrays still replace.
  // This extends the branch patch syntax without changing any existing branch arrays.
  if (Array.isArray(original)) {
    const result = structuredClone(original) as Array<Record<string, unknown>>;
    for (const [id, value] of Object.entries(change)) {
      if (
        ["__proto__", "prototype", "constructor"].includes(id) ||
        !value ||
        typeof value !== "object" ||
        Array.isArray(value)
      )
        throw new Error("unsafe keyed-list patch");
      if (listKey in value && (value as Record<string, unknown>)[listKey] !== id)
        throw new Error("keyed-list identity mismatch");
      const index = result.findIndex((entry) => entry[listKey] === id);
      const entry = result[index];
      if (entry === undefined) result.push({ [listKey]: id, ...structuredClone(value) });
      else result[index] = patch(entry, value);
    }
    return result as T;
  }
  const out: Record<string, unknown> =
    original && typeof original === "object" && !Array.isArray(original)
      ? (structuredClone(original) as Record<string, unknown>)
      : {};
  for (const [key, value] of Object.entries(change)) {
    if (["__proto__", "prototype", "constructor"].includes(key))
      throw new Error("unsafe patch key");
    // Profile claim rules are keyed by their claim kind.
    out[key] = patch(
      out[key],
      value,
      key === "mandates" ? "agent" : key === "claims" ? "kind" : "id",
    );
  }
  return out as T;
}
