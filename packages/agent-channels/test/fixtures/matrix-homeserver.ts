// AUTHORED-BY Claude Opus 5.5
// A small in-memory Matrix homeserver for real Olm/Megolm session tests. It implements
// only what the binding calls: m.direct, /sync, keys upload/query/claim, to-device,
// room state, room send and event lookup. Synthetic users and rooms only.
import type { guardedFetch } from "@jeswr/guarded-fetch";

type Json = Record<string, unknown>;
export interface FakeRequest {
  readonly user: string;
  readonly method: string;
  readonly path: string;
  readonly body: string;
}
export function fakeHomeserver(rooms: Record<string, { members: string[]; encrypted: boolean }>) {
  const devices: Record<string, Record<string, Json>> = {};
  const oneTimeKeys: Record<string, Record<string, Record<string, Json>>> = {};
  const inbox: Record<string, Json[]> = {};
  const timelines: Record<string, Json[]> = {};
  const delivered: Record<string, number> = {};
  const transactions = new Map<string, string>();
  const requests: FakeRequest[] = [];
  let counter = 0;
  for (const id of Object.keys(rooms)) timelines[id] = [];

  function handle(
    user: string,
    device: string,
    method: string,
    path: string,
    body: string,
  ): unknown {
    requests.push({ user, method, path, body });
    const data = body ? (JSON.parse(body) as Json) : {};
    if (path.endsWith("/account_data/m.direct"))
      return {
        "@peer:example.org": Object.keys(rooms).filter((id) => rooms[id]?.members.includes(user)),
      };
    if (path === "/sync") {
      const events = inbox[user] ?? [];
      inbox[user] = [];
      const join: Json = {};
      for (const id of Object.keys(rooms)) {
        if (!rooms[id]?.members.includes(user)) continue;
        const key = `${user}|${id}`;
        const timeline = timelines[id] ?? [];
        join[id] = { timeline: { events: timeline.slice(delivered[key] ?? 0), limited: false } };
        delivered[key] = timeline.length;
      }
      return {
        next_batch: `s${++counter}`,
        to_device: { events },
        device_one_time_keys_count: {
          signed_curve25519: Object.keys(oneTimeKeys[user]?.[device] ?? {}).length,
        },
        rooms: { join },
      };
    }
    if (path === "/keys/upload") {
      if (data.device_keys)
        devices[user] = { ...devices[user], [device]: data.device_keys as Json };
      oneTimeKeys[user] ??= {};
      const own = oneTimeKeys[user];
      own[device] = { ...own[device], ...(data.one_time_keys as Json | undefined) } as Record<
        string,
        Json
      >;
      return { one_time_key_counts: { signed_curve25519: Object.keys(own[device]).length } };
    }
    if (path === "/keys/query") {
      const result: Json = {};
      for (const id of Object.keys(data.device_keys as Json)) result[id] = devices[id] ?? {};
      return { device_keys: result, failures: {} };
    }
    if (path === "/keys/claim") {
      const result: Record<string, Record<string, Json>> = {};
      for (const [id, wanted] of Object.entries(data.one_time_keys as Json)) {
        for (const target of Object.keys(wanted as Json)) {
          const keys = oneTimeKeys[id]?.[target] ?? {};
          const [key] = Object.keys(keys);
          if (key === undefined) continue;
          result[id] ??= {};
          result[id][target] = { [key]: keys[key] as Json };
          delete keys[key];
        }
      }
      return { one_time_keys: result, failures: {} };
    }
    const toDevice = /^\/sendToDevice\/([^/]+)\/([^/]+)$/.exec(path);
    if (toDevice) {
      for (const [id, targets] of Object.entries(data.messages as Json))
        for (const content of Object.values(targets as Json)) {
          inbox[id] ??= [];
          inbox[id].push({
            sender: user,
            type: decodeURIComponent(toDevice[1] as string),
            content,
          });
        }
      return {};
    }
    const state = /^\/rooms\/([^/]+)\/state$/.exec(path);
    if (state) {
      const id = decodeURIComponent(state[1] as string);
      const room = rooms[id];
      if (!room) return new Response(null, { status: 404 });
      return [
        { type: "m.room.create", state_key: "", content: {} },
        ...room.members.map((member) => ({
          type: "m.room.member",
          state_key: member,
          content: { membership: "join" },
        })),
        ...(room.encrypted
          ? [
              {
                type: "m.room.encryption",
                state_key: "",
                content: { algorithm: "m.megolm.v1.aes-sha2" },
              },
            ]
          : []),
      ];
    }
    const send = /^\/rooms\/([^/]+)\/send\/([^/]+)\/([^/]+)$/.exec(path);
    if (send) {
      const id = decodeURIComponent(send[1] as string);
      const txn = `${user}|${send[3]}`;
      const known = transactions.get(txn);
      if (known) return { event_id: known };
      const eventId = `$event${++counter}`;
      transactions.set(txn, eventId);
      timelines[id]?.push({
        event_id: eventId,
        room_id: id,
        sender: user,
        origin_server_ts: 1700000000000 + counter,
        type: decodeURIComponent(send[2] as string),
        content: data,
      });
      return { event_id: eventId };
    }
    const lookup = /^\/rooms\/([^/]+)\/event\/([^/]+)$/.exec(path);
    if (lookup) {
      const id = decodeURIComponent(lookup[1] as string);
      const found = timelines[id]?.find(
        (value) => value.event_id === decodeURIComponent(lookup[2] as string),
      );
      return found ?? new Response(null, { status: 404 });
    }
    return new Response(null, { status: 400 });
  }
  /** Transport options for one device, in the shape `matrixRest` accepts. */
  function transport(user: string, device: string) {
    const serve = (async (input: Parameters<typeof guardedFetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const body = init?.body ? await new Response(init.body).text() : "";
      const path = url.pathname.replace("/_matrix/client/v3", "");
      const reply = handle(user, device, init?.method ?? "GET", path, body);
      return reply instanceof Response ? reply : Response.json(reply);
    }) as typeof guardedFetch;
    return {
      createTransport:
        ({ beforeDispatch }: { beforeDispatch?: () => void } = {}) =>
        (input: Parameters<typeof guardedFetch>[0], init?: RequestInit) => {
          beforeDispatch?.();
          return serve(input, init);
        },
      dnsLookup: async () => [{ address: "1.1.1.1", family: 4 as const }],
    };
  }
  return { handle, transport, requests, timelines };
}
