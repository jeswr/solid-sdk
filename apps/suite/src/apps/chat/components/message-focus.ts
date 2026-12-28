// AUTHORED-BY Claude Opus 5.6

/** A message's own part of its address: the rest changes when the pod files it in a day. */
export const fragment = (id: string) => id.split("#")[1] ?? id;
/** The article of a message in the room, or in the open thread, wherever a refresh has put it. */
export function messageElement(id: string, inThread = false): HTMLElement | undefined {
  const rows = [
    ...document.querySelectorAll<HTMLElement>(
      `${inThread ? ".chat-thread" : ".chat-room"} [data-message-id]`,
    ),
  ];
  return (
    rows.find((row) => row.dataset.messageId === id) ??
    rows.find((row) => fragment(row.dataset.messageId ?? "") === fragment(id))
  );
}
/** Puts the focus back on a message, or on the button of it that `part` finds. */
export function focusMessage(id: string, options: { inThread?: boolean; part?: string } = {}) {
  const article = messageElement(id, options.inThread);
  const part = options.part ? article?.querySelector<HTMLElement>(options.part) : undefined;
  (part ?? article)?.focus({ preventScroll: true });
}
