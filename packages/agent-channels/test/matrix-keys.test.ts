// AUTHORED-BY Claude Opus 5.5
// Key upkeep (sst-dpn part B): the reader sends the crypto machine's outgoing requests
// through the pinned homeserver after each receiveSync, under the read grant only.
import { describe, expect, it } from "vitest";
import {
  flushOutgoing,
  MATRIX_OUTGOING_CAP,
  type MatrixOutgoingRequest,
  outgoingEndpoint,
} from "../src/matrix/keys.js";
import { MatrixRoomError } from "../src/matrix.js";
import { cursor, direct, event, homeserver, reader, required, sync } from "./fixtures/matrix.js";
import { account, limits } from "./fixtures/signed.js";

const upload: MatrixOutgoingRequest = {
  id: "req-upload",
  type: "keys-upload",
  body: JSON.stringify({ device_keys: { synthetic: true }, one_time_keys: {} }),
};
const query: MatrixOutgoingRequest = {
  id: "req-query",
  type: "keys-query",
  body: JSON.stringify({ device_keys: { "@peer:example.org": [] } }),
};
const claim: MatrixOutgoingRequest = {
  id: "req-claim",
  type: "keys-claim",
  body: JSON.stringify({ one_time_keys: { "@peer:example.org": { DEV: "signed_curve25519" } } }),
};
const toDevice: MatrixOutgoingRequest = {
  id: "req-todevice",
  type: "to-device",
  eventType: "m.room.encrypted",
  txnId: "txn/1",
  body: JSON.stringify({ messages: { "@peer:example.org": { DEV: { ciphertext: "x" } } } }),
};

describe("Matrix key upkeep", () => {
  it("sends the four allowlisted requests after receiveSync and reports each response", async () => {
    const r = reader([
      direct,
      sync([event()]),
      { one_time_key_counts: { signed_curve25519: 50 } },
      { device_keys: {}, failures: {} },
      { one_time_keys: {}, failures: {} },
      {},
    ]);
    r.crypto.outgoing.mockResolvedValueOnce([upload, query, claim, toDevice]);
    const page = await r.binding.ingest.list(account, undefined, limits);
    expect(page.items.map((item) => item.id)).toEqual(["$one"]);
    expect(
      r.requests.slice(2).map((request) => [request.method, request.url.pathname, request.body]),
    ).toEqual([
      ["POST", "/_matrix/client/v3/keys/upload", upload.body],
      ["POST", "/_matrix/client/v3/keys/query", query.body],
      ["POST", "/_matrix/client/v3/keys/claim", claim.body],
      ["PUT", "/_matrix/client/v3/sendToDevice/m.room.encrypted/txn%2F1", toDevice.body],
    ]);
    for (const request of r.requests) {
      expect(request.url.origin).toBe(homeserver);
      expect(request.headers.get("authorization")).toBe("Bearer test-read-token-0123456789");
    }
    expect(r.requests.slice(2).every((request) => request.headers.get("content-type"))).toBe(true);
    expect(r.tokens.calls.every((call) => call.access === "read")).toBe(true);
    expect(r.crypto.markSent.mock.calls).toEqual([
      [
        "req-upload",
        "keys-upload",
        JSON.stringify({ one_time_key_counts: { signed_curve25519: 50 } }),
      ],
      ["req-query", "keys-query", JSON.stringify({ device_keys: {}, failures: {} })],
      ["req-claim", "keys-claim", JSON.stringify({ one_time_keys: {}, failures: {} })],
      ["req-todevice", "to-device", "{}"],
    ]);
    expect(r.crypto.receiveSync.mock.invocationCallOrder[0]).toBeLessThan(
      required(r.crypto.outgoing.mock.invocationCallOrder[0]),
    );
  });

  it("drives upkeep after the crypto-only sync that unblocks pending ciphertext", async () => {
    const pending = { ...event(), type: "m.room.encrypted" };
    const r = reader([sync([], { next_batch: "s1" }), {}]);
    r.crypto.decrypt.mockRejectedValueOnce(new Error("missing key"));
    r.crypto.outgoing.mockResolvedValueOnce([toDevice]);
    const page = await r.binding.ingest.list(account, cursor({ pending: [pending] }), limits);
    expect(page.items).toHaveLength(1);
    expect(required(r.requests[1]).url.pathname).toContain("/sendToDevice/");
    expect(r.crypto.markSent).toHaveBeenCalledWith("req-todevice", "to-device", "{}");
  });

  it("fails the poll without advancing when a key request fails, leaving it unmarked", async () => {
    for (const reply of [
      new Response(null, { status: 400 }),
      new Response("not json"),
      new Error("synthetic transport failure"),
    ]) {
      const r = reader([direct, sync([event()]), reply]);
      r.crypto.outgoing.mockResolvedValueOnce([upload]);
      await expect(r.binding.ingest.list(account, undefined, limits)).rejects.toThrow();
      expect(r.crypto.markSent).not.toHaveBeenCalled();
    }
    const pending = { ...event(), type: "m.room.encrypted" };
    const r = reader([sync([]), new Response(null, { status: 500 })]);
    r.crypto.decrypt.mockRejectedValueOnce(new Error("missing key"));
    r.crypto.outgoing.mockResolvedValueOnce([upload]);
    await expect(
      r.binding.ingest.list(account, cursor({ pending: [pending] }), limits),
    ).rejects.toBeInstanceOf(MatrixRoomError);
  });

  it.each([
    ["non-allowlisted type", { ...upload, type: "signature-upload" }],
    ["room message type", { ...upload, type: "room-message" }],
    ["blank id", { ...upload, id: "" }],
    ["id with whitespace", { ...upload, id: "a b" }],
    ["long id", { ...upload, id: "x".repeat(256) }],
    ["non-string body", { ...upload, body: {} }],
    ["non-JSON body", { ...upload, body: "{" }],
    ["array body", { ...upload, body: "[]" }],
    ["to-device without event type", { ...toDevice, eventType: undefined }],
    ["to-device verification event", { ...toDevice, eventType: "m.key.verification.request" }],
    ["to-device secret send", { ...toDevice, eventType: "m.secret.send" }],
    ["to-device without txn", { ...toDevice, txnId: undefined }],
    ["to-device with control txn", { ...toDevice, txnId: "a\u0000" }],
    ["null request", null],
  ])("refuses a %s before requesting credentials", async (_name, request) => {
    const r = reader([direct, sync([event()])]);
    r.crypto.outgoing.mockResolvedValueOnce([request as unknown as MatrixOutgoingRequest]);
    await expect(r.binding.ingest.list(account, undefined, limits)).rejects.toThrow(/Matrix/);
    expect(r.requests).toHaveLength(2);
    expect(r.tokens.calls).toHaveLength(2);
  });

  it("maps exactly the allowlisted to-device event types", () => {
    for (const eventType of [
      "m.room.encrypted",
      "m.room_key_request",
      "m.dummy",
      "m.room_key.withheld",
    ])
      expect(outgoingEndpoint({ ...toDevice, eventType }).path).toBe(
        `/sendToDevice/${encodeURIComponent(eventType)}/txn%2F1`,
      );
  });

  it("bounds one flush and refuses a non-array request list", async () => {
    const sent: string[] = [];
    const many = Array.from({ length: MATRIX_OUTGOING_CAP + 1 }, (_, i) => ({
      ...query,
      id: `q${i}`,
    }));
    const marked: string[] = [];
    await flushOutgoing(
      { outgoing: async () => many, markSent: async (id) => void marked.push(id) },
      async (request) => {
        sent.push(request.id);
        return "{}";
      },
    );
    expect(sent).toHaveLength(MATRIX_OUTGOING_CAP);
    expect(marked).toEqual(sent);
    await expect(
      flushOutgoing(
        {
          outgoing: async () => "nope" as unknown as MatrixOutgoingRequest[],
          markSent: async () => {},
        },
        async () => "{}",
      ),
    ).rejects.toThrow("key requests");
    expect(outgoingEndpoint(upload)).toEqual({
      path: "/keys/upload",
      method: "POST",
      body: upload.body,
    });
  });
});
