// AUTHORED-BY Codex GPT-6
/** If-Match must name just the version we read. A wildcard or a list can match a newer one. */
export function isStrongEtag(value: string | null): value is string {
  return typeof value === "string" && /^"[!#-~\x80-\xff]*"$/u.test(value);
}
