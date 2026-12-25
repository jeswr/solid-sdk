// AUTHORED-BY Claude Opus 5.6
/** Whether this is a position in the text of a document, as Yjs writes one down. */
export function validPosition(position: unknown): boolean {
  if (!position || typeof position !== "object") return false;
  const { item, type, tname, assoc } = position as Record<string, unknown>;
  const id = (value: unknown) =>
    value === null ||
    value === undefined ||
    (typeof value === "object" &&
      Object.keys(value).length === 2 &&
      "client" in value &&
      "clock" in value &&
      typeof value.client === "number" &&
      typeof value.clock === "number" &&
      Number.isSafeInteger(value.client) &&
      Number.isSafeInteger(value.clock) &&
      value.client >= 0 &&
      value.clock >= 0);
  return (
    Object.keys(position).every((key) => ["item", "type", "tname", "assoc"].includes(key)) &&
    !!(item || type || tname) &&
    id(item) &&
    id(type) &&
    (tname == null || tname === "prosemirror") &&
    (assoc === undefined || assoc === 0 || assoc === -1 || assoc === 1)
  );
}

export function liveCursor(cursor: unknown): { anchor: object; head: object } | undefined {
  if (!cursor || typeof cursor !== "object") return;
  const { anchor, head } = cursor as { anchor?: unknown; head?: unknown };
  return Object.keys(cursor).length === 2 && validPosition(anchor) && validPosition(head)
    ? { anchor: anchor as object, head: head as object }
    : undefined;
}
