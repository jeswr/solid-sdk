// AUTHORED-BY Claude Opus 5.6
/** What somebody else's page says of its person and their place. It is checked before use. */

export function livePerson(user: unknown): { id: string; name: string } | undefined {
  if (!user || typeof user !== "object" || !("webId" in user) || !("name" in user)) return;
  const { webId, name } = user;
  if (
    typeof webId !== "string" ||
    webId.length > 2048 ||
    !/^https?:\/\//.test(webId) ||
    typeof name !== "string" ||
    !name.trim()
  )
    return;
  return { id: webId, name: name.trim().slice(0, 80) };
}

/** Whether this is a position in the text of a document, as Yjs writes one down. */
export function validPosition(position: unknown): boolean {
  if (!position || typeof position !== "object") return false;
  const { item, type, tname, assoc } = position as Record<string, unknown>;
  const id = (value: unknown) =>
    value === null ||
    value === undefined ||
    (typeof value === "object" &&
      "client" in value &&
      "clock" in value &&
      typeof value.client === "number" &&
      typeof value.clock === "number" &&
      Number.isSafeInteger(value.client) &&
      Number.isSafeInteger(value.clock) &&
      value.client >= 0 &&
      value.clock >= 0);
  return (
    !!(item || type || tname) &&
    id(item) &&
    id(type) &&
    (tname == null || tname === "prosemirror") &&
    (assoc === undefined || Number.isSafeInteger(assoc))
  );
}

export function liveCursor(cursor: unknown): { anchor: object; head: object } | undefined {
  if (!cursor || typeof cursor !== "object") return;
  const { anchor, head } = cursor as { anchor?: unknown; head?: unknown };
  return validPosition(anchor) && validPosition(head)
    ? { anchor: anchor as object, head: head as object }
    : undefined;
}

/** What a screen reader says when the people in a document change: who came, and who left. */
export function presenceNews(
  before: ReadonlyMap<string, string>,
  now: ReadonlyMap<string, string>,
) {
  const names = (people: ReadonlyMap<string, string>, without: ReadonlyMap<string, string>) =>
    [...people].filter(([id]) => !without.has(id)).map(([, name]) => name);
  const list = new Intl.ListFormat("en-GB");
  const came = names(now, before);
  const left = names(before, now);
  return [
    came.length ? `${list.format(came)} ${came.length > 1 ? "are" : "is"} here too.` : "",
    left.length ? `${list.format(left)} left.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
