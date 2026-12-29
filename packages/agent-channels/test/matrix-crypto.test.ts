// AUTHORED-BY Codex GPT-6.1-Sol
import { digestBytes } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { createMatrixCrypto } from "../src/matrix/crypto.js";
import { cursor, direct, event, reader, required, roomId, sync } from "./fixtures/matrix.js";
import { bridgedSync, bridgeState } from "./fixtures/matrix-bridges.js";
import { account, limits } from "./fixtures/signed.js";

vi.mock("@matrix-org/matrix-sdk-crypto-nodejs", () => {
  class Id {
    constructor(readonly value: string) {}
  }
  class DeviceLists {
    constructor(
      readonly changed: unknown,
      readonly left: unknown,
    ) {}
  }
  class EncryptionSettings {
    sharingStrategy = 0;
  }
  return { UserId: Id, RoomId: Id, DeviceLists, EncryptionSettings };
});

it("feeds an empty to-device list to the machine when the sync object omits events", async () => {
  const machine = {
    receiveSyncChanges: vi.fn(async () => "[]"),
    outgoingRequests: vi.fn(async () => []),
  };
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  const r = reader([direct, sync([event()], { to_device: {} })], { crypto });
  const result = await r.binding.ingest.list(account, undefined, limits);
  expect(machine.receiveSyncChanges).toHaveBeenCalledExactlyOnceWith(
    "[]",
    { changed: undefined, left: undefined },
    {},
    [],
  );
  expect(result.items.map((item) => r.binding.ingest.parse(item).textBody)).toEqual([
    "Hello fixture",
  ]);
  expect(result.refusals).toBeUndefined();
  expect(JSON.parse(result.next)).toEqual(JSON.parse(cursor({ since: "s1" })));
});

it("refuses non-array to-device events before the machine and retries the same checkpoint", async () => {
  const machine = {
    receiveSyncChanges: vi.fn(async () => "[]"),
    outgoingRequests: vi.fn(async () => []),
  };
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  const r = reader(
    [
      direct,
      sync([event()], { to_device: { events: {} } }),
      direct,
      sync([event()], { next_batch: "s2", to_device: { events: [] } }),
    ],
    { crypto },
  );
  const previous = cursor();
  await expect(r.binding.ingest.list(account, previous, limits)).rejects.toThrow(
    "invalid Matrix to-device events",
  );
  expect(machine.receiveSyncChanges).not.toHaveBeenCalled();
  expect(machine.outgoingRequests).not.toHaveBeenCalled();
  const result = await r.binding.ingest.list(account, previous, limits);
  expect(machine.receiveSyncChanges).toHaveBeenCalledExactlyOnceWith(
    "[]",
    { changed: undefined, left: undefined },
    {},
    [],
  );
  expect(result.items.map(({ id }) => id)).toEqual(["$one"]);
  expect(result.refusals).toBeUndefined();
  expect(JSON.parse(result.next)).toEqual(JSON.parse(cursor({ since: "s2" })));
  for (const index of [1, 3])
    expect(required(r.requests[index]).url.searchParams.get("since")).toBe("s0");
});

it.each([
  false,
  true,
])("drops deep to-device events before the machine (key retry: %s)", async (retry) => {
  const normal = {
    type: "m.room_key",
    content: { synthetic: true, padding: "x".repeat(65537), wide: Array(513).fill(0) },
  };
  const machine = {
    receiveSyncChanges: vi.fn(async (_events: string) => "[]"),
    decryptRoomEvent: vi.fn(async () => ({ event: JSON.stringify(event("$cipher")) })),
    outgoingRequests: vi.fn(async () => []),
  };
  if (retry) machine.decryptRoomEvent.mockRejectedValueOnce(new Error("missing key"));
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  const body = JSON.stringify(
    sync([], { to_device: { events: [{ type: "m.dummy", content: "DEEP" }, normal] } }),
  ).replace('"DEEP"', `${'{"a":'.repeat(20_000)}0${"}".repeat(20_000)}`);
  const r = reader(retry ? [new Response(body)] : [{}, new Response(body)], { crypto });
  const previous = retry
    ? cursor({ pending: [{ ...event("$cipher"), type: "m.room.encrypted" }] })
    : undefined;
  const result = await r.binding.ingest.list(account, previous, limits);
  expect(result.items.map(({ id }) => id)).toEqual(retry ? ["$cipher"] : []);
  expect(machine.receiveSyncChanges).toHaveBeenCalledTimes(1);
  expect(JSON.parse(required(machine.receiveSyncChanges.mock.calls[0])[0] as string)).toEqual([
    normal,
  ]);
});

it.each([
  [false, "deep", { deep: JSON.parse(`${'{"a":'.repeat(20)}0${"}".repeat(20)}`) }, true],
  [true, "deep", { deep: JSON.parse(`${'{"a":'.repeat(20)}0${"}".repeat(20)}`) }, true],
  [false, "large", { padding: "x".repeat(65537) }, true],
  [true, "large", { padding: "x".repeat(65537) }, true],
  [false, "deep", { deep: JSON.parse(`${'{"a":'.repeat(20)}0${"}".repeat(20)}`) }, false],
])("key retry %s: refuses %s decrypted plaintext alone (case %#)", async (retry, _name, content, bridged) => {
  const cipher = { ...event("$bad"), type: "m.room.encrypted" };
  const machine = {
    receiveSyncChanges: vi.fn(async () => "[]"),
    decryptRoomEvent: vi.fn(async () => ({ event: JSON.stringify(event("$bad", content)) })),
    outgoingRequests: vi.fn(async () => []),
  };
  if (retry) machine.decryptRoomEvent.mockRejectedValueOnce(new Error("missing key"));
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  const r = reader(
    [
      direct,
      bridged
        ? bridgedSync([event("$before"), cipher, event("$after")], [bridgeState("signal")])
        : sync([event("$before"), cipher, event("$after")]),
      ...(retry ? [sync([])] : []),
    ],
    { crypto },
  );
  const result = await r.binding.ingest.list(account, undefined, limits);
  expect(result.items.map(({ id }) => id)).toEqual(["$before", "$after"]);
  for (const item of result.items) {
    expect(r.binding.ingest.parse(item)).toMatchObject({
      channel: bridged ? "signal" : "matrix",
      textBody: "Hello fixture",
    });
  }
  expect(result.refusals).toEqual([
    { id: "$bad", digest: digestBytes(JSON.stringify(cipher)), reason: "bounds-exceeded" },
  ]);
  expect(JSON.parse(result.next)).toMatchObject({ since: "s1", pending: [] });
  expect(JSON.parse(result.next).bridges).toEqual(bridged ? {} : undefined);
  expect(machine.decryptRoomEvent).toHaveBeenCalledTimes(retry ? 2 : 1);
  expect(machine.receiveSyncChanges).toHaveBeenCalledTimes(retry ? 2 : 1);
  expect(r.requests).toHaveLength(retry ? 3 : 2);
});

it("feeds complete sync crypto metadata before decrypting through the native SDK interface", async () => {
  const machine = {
    receiveSyncChanges: vi.fn(async () => "[]"),
    decryptRoomEvent: vi.fn(async () => ({ event: JSON.stringify(event()) })),
  };
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  await crypto.receiveSync({});
  expect(machine.receiveSyncChanges).toHaveBeenCalledWith(
    "[]",
    { changed: undefined, left: undefined },
    {},
    [],
  );
  await crypto.receiveSync({
    to_device: { events: [{ type: "m.room_key", content: { synthetic: true } }] },
    device_lists: { changed: ["@peer:example.org"], left: ["@left:example.org"] },
    device_one_time_keys_count: { signed_curve25519: 1 },
    device_unused_fallback_key_types: ["signed_curve25519"],
  });
  expect(machine.receiveSyncChanges).toHaveBeenLastCalledWith(
    expect.stringContaining("m.room_key"),
    { changed: [{ value: "@peer:example.org" }], left: [{ value: "@left:example.org" }] },
    { signed_curve25519: 1 },
    ["signed_curve25519"],
  );
  expect(await crypto.decrypt(event(), roomId)).toEqual(event());
  expect(machine.decryptRoomEvent).toHaveBeenCalledWith(JSON.stringify(event()), { value: roomId });
});
it("surfaces crypto failures instead of returning undecrypted or unbounded content", async () => {
  const machine = {
    receiveSyncChanges: vi.fn(async () => "[]"),
    decryptRoomEvent: vi.fn(async () => ({ event: "x".repeat(65537) })),
  };
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  await expect(crypto.decrypt(event(), roomId)).rejects.toThrow("JSON");
  machine.receiveSyncChanges.mockRejectedValue(new Error("synthetic SDK failure"));
  await expect(crypto.receiveSync({})).rejects.toThrow("SDK failure");
});
it("returns only the four allowlisted upkeep requests and reports responses by type", async () => {
  const machine = {
    receiveSyncChanges: vi.fn(),
    decryptRoomEvent: vi.fn(),
    outgoingRequests: vi.fn(async () => [
      { id: "u", type: 0, body: "{}" },
      { id: "q", type: 1, body: "{}" },
      { id: "c", type: 2, body: "{}" },
      { id: "t", type: 3, body: "{}", eventType: "m.room.encrypted", txnId: "tx" },
      { id: "", type: 3, body: "{}", eventType: "m.room.encrypted", txnId: "tx-room-key" },
      { id: "v", type: 3, body: "{}", eventType: "m.key.verification.request", txnId: "tx-v" },
      { id: "s", type: 4, body: "{}" },
      { id: "m", type: 5, body: "{}", eventType: "m.room.message", txnId: "tx", roomId },
      { id: "b", type: 6, body: "{}" },
    ]),
    markRequestAsSent: vi.fn(async () => true),
  };
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  expect(await crypto.outgoing()).toEqual([
    { id: "u", type: "keys-upload", body: "{}" },
    { id: "q", type: "keys-query", body: "{}" },
    { id: "c", type: "keys-claim", body: "{}" },
    { id: "t", type: "to-device", body: "{}", eventType: "m.room.encrypted", txnId: "tx" },
    {
      id: "tx-room-key",
      type: "to-device",
      body: "{}",
      eventType: "m.room.encrypted",
      txnId: "tx-room-key",
    },
  ]);
  await crypto.markSent("t", "to-device", "{}");
  await crypto.markSent("u", "keys-upload", '{"one_time_key_counts":{}}');
  expect(machine.markRequestAsSent.mock.calls).toEqual([
    ["t", 3, "{}"],
    ["u", 0, '{"one_time_key_counts":{}}'],
  ]);
  await expect(crypto.markSent("s", "signature-upload" as "keys-upload", "{}")).rejects.toThrow(
    "allowlisted",
  );
  await expect(crypto.markSent("u", "keys-upload", "not json")).rejects.toThrow("JSON");
  expect(machine.markRequestAsSent).toHaveBeenCalledTimes(2);
});
it("shares a room key in order (track, query, claim, to-device) and encrypts through the SDK", async () => {
  const order: string[] = [];
  const machine = {
    receiveSyncChanges: vi.fn(),
    decryptRoomEvent: vi.fn(),
    outgoingRequests: vi.fn(async () => {
      order.push("outgoing");
      return [{ id: "q", type: 1, body: "{}" }];
    }),
    markRequestAsSent: vi.fn(async (id: string) => {
      order.push(`mark ${id}`);
      return true;
    }),
    updateTrackedUsers: vi.fn(async () => {
      order.push("track");
    }),
    getMissingSessions: vi
      .fn()
      .mockResolvedValueOnce({ id: "c", type: 2, body: "{}" })
      .mockResolvedValueOnce(null),
    shareRoomKey: vi.fn(async (_room: unknown, _users: unknown, settings: unknown) => {
      order.push(`share ${(settings as { sharingStrategy: number }).sharingStrategy}`);
      return [
        { id: "", type: 3, eventType: "m.room.encrypted", txnId: "tx1", body: "{}" },
        { id: "t2", type: 3, eventType: "m.room.encrypted", txnId: "tx2", body: "{}" },
      ];
    }),
    encryptRoomEvent: vi.fn(async () => '{"algorithm":"m.megolm.v1.aes-sha2","ciphertext":"QQ"}'),
  };
  const send = vi.fn(async (request: { id: string }) => {
    order.push(`send ${request.id}`);
    return "{}";
  });
  const crypto = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
  );
  await crypto.shareRoomKey(roomId, ["@peer:example.org"], send);
  expect(order).toEqual([
    "track",
    "outgoing",
    "send q",
    "mark q",
    "send c",
    "mark c",
    "share 0",
    "send tx1",
    "mark tx1",
    "send t2",
    "mark t2",
  ]);
  expect(machine.updateTrackedUsers).toHaveBeenCalledWith([{ value: "@peer:example.org" }]);
  expect(machine.shareRoomKey.mock.calls[0]?.[0]).toEqual({ value: roomId });
  expect(send.mock.calls.map(([request]) => request).at(-1)).toEqual({
    id: "t2",
    type: "to-device",
    body: "{}",
    eventType: "m.room.encrypted",
    txnId: "tx2",
  });
  // No missing sessions: no claim is sent; identity-based sharing is passed through.
  const strict = await createMatrixCrypto(
    machine as unknown as Parameters<typeof createMatrixCrypto>[0],
    { roomKeySharing: "identity-based" },
  );
  order.length = 0;
  machine.outgoingRequests.mockResolvedValueOnce([]);
  machine.shareRoomKey.mockResolvedValueOnce([]);
  await strict.shareRoomKey(roomId, [], send);
  expect(order).toEqual(["track"]);
  expect(machine.shareRoomKey.mock.calls.at(-1)?.[2]).toEqual({ sharingStrategy: 2 });
  expect(await crypto.encrypt(roomId, "m.room.message", { body: "x" })).toEqual({
    algorithm: "m.megolm.v1.aes-sha2",
    ciphertext: "QQ",
  });
  expect(machine.encryptRoomEvent).toHaveBeenCalledWith(
    { value: roomId },
    "m.room.message",
    '{"body":"x"}',
  );
  machine.encryptRoomEvent.mockResolvedValueOnce("not json");
  await expect(crypto.encrypt(roomId, "m.room.message", {})).rejects.toThrow("JSON");
});
