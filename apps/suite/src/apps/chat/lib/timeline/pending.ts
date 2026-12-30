// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/** A chat day document: `<container>YYYY/MM/DD.ttl`. */
export const DAY_DOCUMENT = /\/\d{4}\/\d{2}\/\d{2}\.ttl$/;

/** A send still waiting in the outbox, under its room-level intent ID. */
export interface PendingSend {
  id: string;
  localId: string;
  room: string;
  author?: string | undefined;
}
/** A message as the timeline read it back from the pod. */
export interface StoredMessage {
  id: string;
  author?: string | undefined;
}

/**
 * Whether a stored message is this queued intent, written under another document: a
 * member-container (v2) room stores a send in the sender's own container, so its stored ID is not
 * the room-level intent ID. Same room, same day document name and same local ID.
 */
export function landedAs(entry: PendingSend, stored: StoredMessage): boolean {
  const [document = "", fragment] = stored.id.split("#");
  const day = DAY_DOCUMENT.exec(entry.id.split("#")[0] as string)?.[0];
  return (
    stored.id !== entry.id &&
    fragment === entry.localId &&
    day !== undefined &&
    document.startsWith(entry.room) &&
    (document.endsWith(day) || document === `${entry.room}${day.slice(1, -4)}/chat.ttl`)
  );
}

/**
 * The outbox rows the timeline should still show next to `stored`. A pending row whose write
 * already landed under its stored ID (a v2 room) is left out: the stored copy stands for it. The
 * outbox prunes such a row only after the reread renders (and another tab's send reaches this tab
 * through the shared queue at its own pace), so without this the message shows twice meanwhile.
 * Only a message by the row's own author counts, so another member's message with the same
 * fragment never hides a send.
 */
export function unlandedSends<T extends PendingSend & { status?: unknown }>(
  outgoing: readonly T[],
  stored: readonly StoredMessage[],
): T[] {
  return outgoing.filter(
    (entry) =>
      entry.status === undefined ||
      !stored.some((message) => message.author === entry.author && landedAs(entry, message)),
  );
}
