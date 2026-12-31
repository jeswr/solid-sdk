// AUTHORED-BY Claude Opus 5.6
import type { Iri } from "../core/types.js";
import type { AgentRuntime } from "../runtime/agent.js";
import { carriageWire } from "../wire/carriage.js";
import { peekWire } from "../wire/inspect.js";
import { inspectMessagePacket } from "../wire/message-packet.js";
import type { ByteMessage } from "./bytes.js";

/** The kinds of reply with which a peer does not take a message. */
export const DECLINING_KINDS: ReadonlySet<string> = new Set([
  "refuse",
  "indeterminate",
  "unsupported",
  "challenge",
]);

/**
 * Whether the peer's reply says that it did not take our receipt for an acceptance, under version
 * 0.2 of `signed-offer-acceptance`. Such a receipt stays owed, and the work behind it waits. The
 * reply is not verified here, so this only ever delays; the engine decides what the reply means.
 */
export async function declinesReceipt(
  runtime: Partial<Pick<AgentRuntime, "commitment">>,
  sent: Iri,
  read: () => ByteMessage,
): Promise<boolean> {
  if (runtime.commitment?.(sent)?.kind !== "receipt") return false;
  try {
    const wire = carriageWire(read());
    const reply = (await inspectMessagePacket(wire)) ?? peekWire(wire);
    return reply?.inReplyTo === sent && DECLINING_KINDS.has(reply.kind);
  } catch {
    // An answer without a readable message says nothing about the receipt.
    return false;
  }
}
