// AUTHORED-BY Claude Opus 5.5
// Encrypted sends (sst-dpn part C): m.room.encryption rooms get m.room.encrypted with the
// same txnId; the approved wire stays plaintext and no plaintext leaves on any path.
import { canonicalJson } from "@jeswr/agent-model";
import { describe, expect, it, vi } from "vitest";
import type { MatrixOutgoingRequest } from "../src/matrix/keys.js";
import { createMatrixSend, type MatrixSendOptions } from "../src/matrix/send.js";
import { describeMatrixBridge } from "../src/matrix.js";
import { CARRIAGE_PROFILES, MATRIX_CONTENT } from "../src/profiles.js";
import { RecordingTokenProvider } from "../src/testing.js";
import {
  fixtureTransport,
  homeserver,
  reader,
  required,
  roomId,
  userId,
} from "./fixtures/matrix.js";
import { bridgeState } from "./fixtures/matrix-bridges.js";
import { account, at, message, signed, verifyMessage } from "./fixtures/signed.js";

const peer = "@peer:example.org";
const member = (id: string, membership = "join") => ({
  type: "m.room.member",
  state_key: id,
  content: { membership },
});
const encryption = (algorithm = "m.megolm.v1.aes-sha2") => ({
  type: "m.room.encryption",
  state_key: "",
  content: { algorithm },
});
const encryptedRoom = (...extra: unknown[]) => [
  member(userId),
  member(peer),
  member("@gone:example.org", "leave"),
  encryption(),
  ...extra,
];
const toDevice: MatrixOutgoingRequest = {
  id: "share-1",
  type: "to-device",
  eventType: "m.room.encrypted",
  txnId: "share-txn",
  body: JSON.stringify({ messages: { [peer]: { PEERDEV: { ciphertext: "olm" } } } }),
};

function sender(replies: unknown[], patch: Partial<MatrixSendOptions> = {}) {
  const fake = fixtureTransport(replies);
  const tokens = new RecordingTokenProvider();
  const { crypto } = reader([]);
  crypto.shareRoomKey.mockImplementation(async (_room, _members, send) => {
    const response = await send(toDevice);
    await crypto.markSent(toDevice.id, toDevice.type, response);
  });
  const verifyApproval = vi.fn(async () => true);
  const options: MatrixSendOptions = {
    account,
    homeserver,
    userId,
    recipients: new Map([[message.to?.actor as string, roomId]]),
    tokens,
    transport: fake.options,
    verify: verifyMessage,
    verifyApproval,
    eventIdFor: async () => "$sent",
    crypto,
    now: () => at,
    ...patch,
  };
  return { ...fake, tokens, crypto, verifyApproval, options, send: createMatrixSend(options) };
}
const live = (s: ReturnType<typeof sender>, assertAuthority = vi.fn()) => ({
  assertAuthority,
  account,
  tokens: { send: s.tokens.send.bind(s.tokens) },
  dryRun: false,
});
/** Nothing that leaves may carry the human body or the envelope in clear. */
function assertNoPlaintext(s: ReturnType<typeof sender>, content: Record<string, unknown>) {
  for (const request of s.requests) {
    expect(request.body).not.toContain("Automated message");
    expect(request.body).not.toContain(String(content.body).slice(0, 40));
    expect(request.body).not.toContain("org.jeswr.agent.envelope");
    expect(request.url.pathname).not.toContain("/send/m.room.message/");
  }
}

describe("Matrix encrypted sends", () => {
  it("shares the room key, encrypts the reviewed content and PUTs m.room.encrypted with the same txnId", async () => {
    const s = sender([
      encryptedRoom(),
      {},
      { event_id: "$sent" },
      encryptedRoom(),
      {},
      { event_id: "$sent" },
    ]);
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    const content = JSON.parse(wire.bytes).content;
    for (let attempt = 0; attempt < 2; attempt++)
      expect(await s.send.transmit(wire, live(s))).toEqual({
        outcome: "accepted",
        providerRef: "$sent",
      });
    const sends = s.requests.filter((r) => r.url.pathname.includes("/send/"));
    expect(sends.map((r) => [r.method, r.url.pathname])).toEqual([
      [
        "PUT",
        `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.encrypted/${encodeURIComponent(message.id)}`,
      ],
      [
        "PUT",
        `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.encrypted/${encodeURIComponent(message.id)}`,
      ],
    ]);
    expect(JSON.parse(required(sends[0]).body)).toEqual(
      await s.crypto.encrypt.mock.results[0]?.value,
    );
    expect(s.crypto.encrypt).toHaveBeenCalledWith(roomId, "m.room.message", content);
    expect(s.crypto.shareRoomKey).toHaveBeenCalledWith(
      roomId,
      [userId, peer],
      expect.any(Function),
    );
    const share = required(s.requests[1]);
    expect([share.method, share.url.pathname]).toEqual([
      "PUT",
      "/_matrix/client/v3/sendToDevice/m.room.encrypted/share-txn",
    ]);
    expect(s.crypto.markSent).toHaveBeenCalledWith("share-1", "to-device", "{}");
    expect(s.tokens.calls.every((c) => c.access === "send")).toBe(true);
    expect(s.verifyApproval).toHaveBeenCalledWith(wire, account);
    // Once before any key request and once before the send, per attempt.
    expect(s.verifyApproval).toHaveBeenCalledTimes(4);
    // The reviewed wire is unchanged plaintext; only its ciphertext left.
    expect(JSON.parse(wire.bytes).content).toEqual(content);
    assertNoPlaintext(s, content);
  });

  it("encrypts footer-only content for a bridged encrypted portal", async () => {
    const s = sender([encryptedRoom(bridgeState("signal")), {}, { event_id: "$sent" }], {
      bridgeRooms: new Map([[roomId, "signal"]]),
    });
    const proposal = signed();
    const wire = await s.send.render(proposal, CARRIAGE_PROFILES.signal);
    const content = JSON.parse(wire.bytes).content;
    expect(Object.keys(content).sort()).toEqual(["body", "msgtype"]);
    expect(await s.send.transmit(wire, live(s))).toMatchObject({ outcome: "accepted" });
    expect(s.crypto.encrypt).toHaveBeenCalledWith(roomId, "m.room.message", content);
    const put = required(s.requests.at(-1));
    expect(put.url.pathname).toContain("/send/m.room.encrypted/");
    expect(put.body).not.toContain(proposal.compactJws);
    assertNoPlaintext(s, content);
  });

  it("keeps unencrypted rooms on m.room.message without touching crypto", async () => {
    const s = sender([[member(userId), member(peer)], { event_id: "$sent" }]);
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    expect(await s.send.transmit(wire, live(s))).toMatchObject({ outcome: "accepted" });
    expect(required(s.requests[1]).url.pathname).toContain("/send/m.room.message/");
    expect(required(s.requests[1]).body).toBe(canonicalJson(JSON.parse(wire.bytes).content));
    expect(s.crypto.shareRoomKey).not.toHaveBeenCalled();
    expect(s.crypto.encrypt).not.toHaveBeenCalled();
  });

  it("refuses an encrypted room without crypto, before any key or message request", async () => {
    const s = sender([encryptedRoom()], { crypto: undefined });
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    await expect(s.send.transmit(wire, live(s))).rejects.toThrow("unencrypted");
    expect(s.requests).toHaveLength(1);
  });

  const bogus = [
    ["the plaintext content itself", (content: Record<string, unknown>) => content],
    [
      "another algorithm",
      () => ({ algorithm: "m.olm.v1.curve25519-aes-sha2", ciphertext: "QUJD" }),
    ],
    ["non-base64 ciphertext", () => ({ algorithm: "m.megolm.v1.aes-sha2", ciphertext: "a b" })],
    ["missing ciphertext", () => ({ algorithm: "m.megolm.v1.aes-sha2" })],
    [
      "an extra clear field",
      (content: Record<string, unknown>) => ({
        algorithm: "m.megolm.v1.aes-sha2",
        ciphertext: "QUJD",
        body: content.body,
      }),
    ],
    ["a non-object", () => null],
  ] as const;
  it.each(bogus)("never sends when encryption returns %s", async (_name, result) => {
    const s = sender([encryptedRoom(), {}]);
    s.crypto.encrypt.mockImplementation(
      async (_room, _type, content) => result(content) as Record<string, unknown>,
    );
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    await expect(s.send.transmit(wire, live(s))).rejects.toThrow();
    expect(s.requests.some((r) => r.url.pathname.includes("/rooms/") && r.method === "PUT")).toBe(
      false,
    );
    // Only the pre-key-request approval ran; the dispatch check was never reached.
    expect(s.verifyApproval).toHaveBeenCalledTimes(1);
    assertNoPlaintext(s, JSON.parse(wire.bytes).content);
  });

  it.each([
    ["an unsupported algorithm", [member(userId), member(peer), encryption("m.unknown")]],
    ["the sender not joined", [member(peer), encryption()]],
    ["a malformed member", [member(userId), member("not-a-user"), encryption()]],
    [
      "too many members",
      [
        member(userId),
        ...Array.from({ length: 512 }, (_, i) => member(`@m${i}:example.org`)),
        encryption(),
      ],
    ],
  ])("refuses an encrypted room with %s before sharing keys", async (_name, state) => {
    const s = sender([state]);
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    await expect(s.send.transmit(wire, live(s))).rejects.toThrow();
    expect(s.requests).toHaveLength(1);
    expect(s.crypto.shareRoomKey).not.toHaveBeenCalled();
  });

  it("refuses when key sharing or encryption fails, as not dispatched", async () => {
    for (const fail of ["share", "encrypt", "http"] as const) {
      const s = sender([
        encryptedRoom(),
        fail === "http" ? new Response(null, { status: 500 }) : {},
      ]);
      if (fail === "share") s.crypto.shareRoomKey.mockRejectedValue(new Error("no olm session"));
      if (fail === "encrypt") s.crypto.encrypt.mockRejectedValue(new Error("no outbound session"));
      const wire = await s.send.render(signed(), MATRIX_CONTENT);
      const error = await s.send.transmit(wire, live(s)).catch((e) => e);
      expect(error.name).toBe("SendNotDispatchedError");
      expect(s.requests.some((r) => r.url.pathname.includes("/send/"))).toBe(false);
    }
  });

  it("checks authority and validity before every key request", async () => {
    const assertAuthority = vi.fn();
    const s = sender([encryptedRoom()]);
    assertAuthority
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error("halted");
      });
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    await expect(s.send.transmit(wire, live(s, assertAuthority))).rejects.toThrow("halted");
    expect(s.requests).toHaveLength(1);
    let time = at;
    const t = sender([encryptedRoom()], { now: () => time });
    t.crypto.shareRoomKey.mockImplementation(async (_room, _members, send) => {
      time = at + 7200000;
      await send(toDevice);
    });
    await expect(
      t.send.transmit(await t.send.render(signed(), MATRIX_CONTENT), live(t)),
    ).rejects.toThrow("expired");
    expect(t.requests).toHaveLength(1);
  });

  it("never sends plaintext to a pinned encrypted room whose state omits m.room.encryption", async () => {
    const unencrypted = [member(userId), member(peer)];
    for (const patch of [
      { encryptedRooms: new Set([roomId]) },
      { encryptedRooms: new Set([roomId]), crypto: undefined },
    ]) {
      const s = sender([unencrypted], patch);
      const wire = await s.send.render(signed(), MATRIX_CONTENT);
      await expect(s.send.transmit(wire, live(s))).rejects.toThrow("pinned encrypted");
      expect(s.requests).toHaveLength(1);
      expect(s.requests.some((r) => r.url.pathname.includes("/send/"))).toBe(false);
      expect(s.crypto.shareRoomKey).not.toHaveBeenCalled();
      expect(s.verifyApproval).not.toHaveBeenCalled();
    }
    expect(() => sender([], { encryptedRooms: new Set(["bad"]) })).toThrow();
  });

  it("pins bridge portals encrypted by default, and an explicit set replaces that default", async () => {
    const bridgeRooms = new Map([[roomId, "signal" as const]]);
    const portal = [member(userId), member(peer), bridgeState("signal")];
    const s = sender([portal], { bridgeRooms });
    const wire = await s.send.render(signed(), CARRIAGE_PROFILES.signal);
    await expect(s.send.transmit(wire, live(s))).rejects.toThrow("pinned encrypted");
    expect(s.requests).toHaveLength(1);
    const opted = sender([portal, { event_id: "$sent" }], {
      bridgeRooms,
      encryptedRooms: new Set(),
    });
    expect(
      await opted.send.transmit(
        await opted.send.render(signed(), CARRIAGE_PROFILES.signal),
        live(opted),
      ),
    ).toMatchObject({ outcome: "accepted" });
  });

  it("keeps a room pinned once it has encrypted for it, refusing a later downgrade", async () => {
    const s = sender([encryptedRoom(), {}, { event_id: "$sent" }, [member(userId), member(peer)]]);
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    expect(await s.send.transmit(wire, live(s))).toMatchObject({ outcome: "accepted" });
    await expect(s.send.transmit(wire, live(s))).rejects.toThrow("pinned encrypted");
    expect(s.requests.filter((r) => r.url.pathname.includes("/send/m.room.message/"))).toEqual([]);
  });

  it("sends no key request before the approval check passes", async () => {
    const s = sender([encryptedRoom()]);
    s.verifyApproval.mockResolvedValue(false);
    const wire = await s.send.render(signed(), MATRIX_CONTENT);
    await expect(s.send.transmit(wire, live(s))).rejects.toThrow("approval");
    expect(s.requests).toHaveLength(1);
    expect(s.crypto.shareRoomKey).not.toHaveBeenCalled();
    expect(s.crypto.encrypt).not.toHaveBeenCalled();
  });

  it("describes encrypted sends honestly", () => {
    expect(reader([]).binding.describe("connected")).toMatchObject({
      sendSupported: true,
      description: expect.stringContaining("encrypted"),
    });
    expect(describeMatrixBridge("signal", "connected").description).toMatch(/encrypted/);
  });
});
