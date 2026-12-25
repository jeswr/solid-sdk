// AUTHORED-BY Claude Opus 5.6
import { PresenceRoom, Y_PROTOCOL_V1 } from "@jeswr/y-solid/presence";
import { documentServices } from "@/apps/docs/editor/collaboration";
import type { PodSession } from "@/lib/session/pod-session";
import type { SuiteEnv } from "@/shell/lib/env";

/**
 * Where the people who have this spreadsheet open now meet. Other devices are reached through a
 * relay on the server that holds it, as in Docs; most Solid servers have none, and then only the
 * windows of this browser meet. Nothing is stored anywhere.
 */
export async function openRoom(
  session: PodSession,
  container: string,
  capabilities: SuiteEnv["SUITE_TEST_CAPS"],
): Promise<PresenceRoom> {
  const relay = await relayOf(session, container, capabilities).catch(() => undefined);
  return new PresenceRoom({ container, ...(relay && { relay }) });
}

async function relayOf(
  session: PodSession,
  container: string,
  capabilities: SuiteEnv["SUITE_TEST_CAPS"],
) {
  const { storage, mode, fetch } = await documentServices(session, capabilities, container);
  const { realtimeCollab } = storage.features;
  if (mode === "log" || !fetch || realtimeCollab.state !== "available") return undefined;
  const { endpoint, protocols, roomTemplate } = realtimeCollab.detail;
  if (!endpoint || !protocols.includes(Y_PROTOCOL_V1)) return undefined;
  return { endpoint, fetch, ...(roomTemplate && { roomTemplate }) };
}
