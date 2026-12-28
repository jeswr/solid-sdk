// AUTHORED-BY GPT-6.3 Astra
import { PresenceRoom, type PresenceRoomOptions, Y_PROTOCOL_V1 } from "@jeswr/y-solid/presence";
import type { PodSession } from "@/lib/session/pod-session";
import { accountChannel, accountScope, accountSocket } from "./account";
import type { Services } from "./services";

export type Awareness = PresenceRoom["awareness"];

function accountActive(session?: Pick<PodSession, "active">, services?: Services) {
  return session?.active || services?.active
    ? () => session?.active?.() !== false && services?.active?.() !== false
    : undefined;
}

/** Use only the advertised relay. No room at all where the storage has none. */
export function openRelayPresence(
  container: string,
  services?: Services,
  webSocket?: PresenceRoomOptions["webSocket"],
  session?: Pick<PodSession, "active">,
): PresenceRoom | undefined {
  const feature = services?.storage.features.realtimeCollab;
  if (services?.mode === "log" || !services?.fetch || feature?.state !== "available") return;
  const { endpoint, protocols, roomTemplate } = feature.detail;
  if (!endpoint || !protocols.includes(Y_PROTOCOL_V1)) return;

  let room: PresenceRoom;
  const active = accountActive(session, services);
  const open = accountScope(active, () => room.destroy());
  const socket = active ? accountSocket(open, webSocket) : webSocket;
  const request = services.fetch;
  // A reconnect asks for a new ticket before it constructs the next socket.
  const fetch: typeof request = (input, init) => {
    if (!open()) throw new DOMException("Account closed", "AbortError");
    return request(input, init);
  };
  room = new PresenceRoom({
    ...(socket && { webSocket: socket }),
    channel: false,
    container,
    relay: { endpoint, fetch, ...(roomTemplate && { roomTemplate }) },
  });
  return room;
}

/** For apps with their own persistence. No content flows through this room. */
export function openPresence(
  session: Pick<PodSession, "webId" | "mode" | "storageUrl" | "active">,
  container: string,
  options: Pick<PresenceRoomOptions, "channel" | "webSocket"> & {
    services?: Services;
    instance?: string;
  } = {},
): PresenceRoom {
  const { services, instance, ...transport } = options;
  const relay = openRelayPresence(container, services, transport.webSocket, session);
  if (relay) return relay;
  let room: PresenceRoom;
  const active = accountActive(session, services);
  const open = accountScope(active, () => room.destroy());
  // Keep a browser's accounts, storage roots and replacements of the same resource separate.
  const key = JSON.stringify([
    session.mode,
    session.webId,
    session.storageUrl,
    container,
    instance,
  ]);
  room = new PresenceRoom({
    ...transport,
    ...(active && { channel: accountChannel(open, transport.channel) }),
    container: key,
  });
  return room;
}

/** A self-reported label, never evidence of identity or permission. Never fetch this address. */
export function livePerson(user: unknown): { id: string; name: string } | undefined {
  if (!user || typeof user !== "object" || !("webId" in user) || !("name" in user)) return;
  // The cursor plug-in also reads the optional colour before calling the app's builder.
  if (
    "color" in user &&
    user.color != null &&
    (typeof user.color !== "string" || !/^#[0-9a-f]{6}$/i.test(user.color))
  )
    return;
  const { webId, name } = user;
  if (typeof webId !== "string" || webId.length > 2048 || typeof name !== "string") return;
  try {
    const url = new URL(webId);
    if (
      !/^https?:\/\//.test(webId) ||
      url.username ||
      url.password ||
      /[\p{Cc}\p{Cf}]/u.test(webId)
    )
      return;
  } catch {
    return;
  }
  const plain = name
    .slice(0, 1000)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (plain) return { id: webId, name: Array.from(plain).slice(0, 80).join("") };
}

/** Announce people once, even when they have several cursors. */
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
