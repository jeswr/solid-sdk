// AUTHORED-BY Claude Opus 5.5
// A real Olm/Megolm session (sst-dpn gap 3): two in-memory OlmMachines exchange keys
// through a fake homeserver; the reader uploads its keys, receives the room key and
// decrypts through createMatrixCrypto and parseMatrixMessage. Synthetic identities only.
import { afterAll, describe, expect, it } from "vitest";
import { createMatrixCrypto } from "../src/matrix/crypto.js";
import { createMatrixSend } from "../src/matrix/send.js";
import { createMatrixReader, parseMatrixMessage } from "../src/matrix.js";
import { MATRIX_CONTENT } from "../src/profiles.js";
import { RecordingTokenProvider } from "../src/testing.js";
import { homeserver } from "./fixtures/matrix.js";
import { fakeHomeserver } from "./fixtures/matrix-homeserver.js";
import { account, at, limits, message, signed, verifyMessage } from "./fixtures/signed.js";

// `.npmrc` sets ignore-scripts=true, so the SDK's postinstall never downloads its native
// library: this suite runs only where the operator provisioned it, and skips otherwise.
const sdk = await import("@matrix-org/matrix-sdk-crypto-nodejs").catch(() => undefined);

export const ALICE = "@alice:example.org";
export const BOB = "@bob:example.org";
export const ROOM = "!secret:example.org";

describe.skipIf(sdk === undefined)(
  "real Olm/Megolm session (skipped when the native matrix-sdk-crypto library is not installed, as with ignore-scripts)",
  () => {
    const machines: { close(): void }[] = [];
    afterAll(() => {
      for (const machine of machines) machine.close();
    });

    it("exchanges keys through the reader's upkeep requests and decrypts a Megolm message", async () => {
      const { OlmMachine, UserId, DeviceId, RoomId, EncryptionSettings } = sdk as NonNullable<
        typeof sdk
      >;
      const server = fakeHomeserver({ [ROOM]: { members: [ALICE, BOB], encrypted: true } });
      const alice = await OlmMachine.initialize(new UserId(ALICE), new DeviceId("ALICEDEV"));
      const bob = await OlmMachine.initialize(new UserId(BOB), new DeviceId("BOBDEV"));
      machines.push(alice, bob);
      const bobCrypto = await createMatrixCrypto(bob);
      const tokens = new RecordingTokenProvider();
      const reader = createMatrixReader({
        account,
        homeserver,
        userId: BOB,
        tokens,
        crypto: bobCrypto,
        transport: server.transport(BOB, "BOBDEV"),
      });

      // Bob's first poll publishes his device and one-time keys.
      const first = await reader.ingest.list(account, undefined, limits);
      expect(first.items).toEqual([]);
      const bobUpkeep = server.requests.filter((r) => r.user === BOB).map((r) => r.path);
      expect(bobUpkeep).toContain("/keys/upload");
      expect(
        JSON.parse(server.requests.find((r) => r.path === "/keys/upload")?.body ?? "{}"),
      ).toHaveProperty("one_time_keys");

      // Alice (the raw SDK) uploads, queries Bob, claims a key and shares a room key.
      async function flush(requests: { id: string; type: number; body: string }[]) {
        for (const request of requests) {
          const path =
            ["/keys/upload", "/keys/query", "/keys/claim"][request.type] ??
            `/sendToDevice/${encodeURIComponent((request as unknown as { eventType: string }).eventType)}/${(request as unknown as { txnId: string }).txnId}`;
          const method = request.type === 3 ? "PUT" : "POST";
          const response = server.handle(ALICE, "ALICEDEV", method, path, request.body);
          await alice.markRequestAsSent(request.id, request.type, JSON.stringify(response));
        }
      }
      await flush(await alice.outgoingRequests());
      await alice.updateTrackedUsers([new UserId(BOB)]);
      await flush(await alice.outgoingRequests());
      const claim = await alice.getMissingSessions([new UserId(BOB)]);
      expect(claim).not.toBeNull();
      await flush([claim as NonNullable<typeof claim>]);
      const room = new RoomId(ROOM);
      await flush(await alice.shareRoomKey(room, [new UserId(BOB)], new EncryptionSettings()));
      const content = JSON.parse(
        await alice.encryptRoomEvent(
          room,
          "m.room.message",
          JSON.stringify({ msgtype: "m.text", body: "Synthetic Megolm secret" }),
        ),
      );
      expect(content.algorithm).toBe("m.megolm.v1.aes-sha2");
      expect(JSON.stringify(content)).not.toContain("Synthetic Megolm secret");
      server.handle(
        ALICE,
        "ALICEDEV",
        "PUT",
        `/rooms/${ROOM}/send/m.room.encrypted/t1`,
        JSON.stringify(content),
      );

      // Bob's next poll applies the to-device room key, then decrypts the timeline.
      const second = await reader.ingest.list(account, first.next, limits);
      expect(second.items).toHaveLength(1);
      const item = second.items[0] as NonNullable<(typeof second.items)[0]>;
      expect(JSON.parse(item.raw as string)).toMatchObject({
        type: "m.room.encrypted",
        sender: ALICE,
      });
      expect(reader.ingest.parse(item)).toMatchObject({
        channel: "matrix",
        textBody: "Synthetic Megolm secret",
        threadId: ROOM,
        sender: { handle: ALICE },
      });
      expect(parseMatrixMessage(item).textBody).toBe("Synthetic Megolm secret");
      const decrypted = await bobCrypto.decrypt(JSON.parse(item.raw as string), ROOM);
      expect(decrypted).toMatchObject({ type: "m.room.message", room_id: ROOM });

      // The same ciphertext presented for another room has no key and fails.
      await expect(
        bobCrypto.decrypt(JSON.parse(item.raw as string), "!other:example.org"),
      ).rejects.toThrow();
      expect(tokens.calls.every((call) => call.access === "read")).toBe(true);
      const paths = new Set(server.requests.filter((r) => r.user === BOB).map((r) => r.path));
      for (const path of paths)
        expect(path).toMatch(
          /^(\/user\/[^/]+\/account_data\/m\.direct|\/sync|\/keys\/(upload|query|claim)|\/sendToDevice\/.+)$/,
        );
    });

    it("sends an approved message into an encrypted room that only the recipient's device can read", async () => {
      const { OlmMachine, UserId, DeviceId } = sdk as NonNullable<typeof sdk>;
      const server = fakeHomeserver({ [ROOM]: { members: [ALICE, BOB], encrypted: true } });
      const alice = await OlmMachine.initialize(new UserId(ALICE), new DeviceId("ALICEDEV2"));
      const bob = await OlmMachine.initialize(new UserId(BOB), new DeviceId("BOBDEV2"));
      machines.push(alice, bob);
      const reader = createMatrixReader({
        account,
        homeserver,
        userId: BOB,
        tokens: new RecordingTokenProvider(),
        crypto: await createMatrixCrypto(bob),
        transport: server.transport(BOB, "BOBDEV2"),
      });
      const first = await reader.ingest.list(account, undefined, limits);

      const sent: string[] = [];
      const aliceTokens = new RecordingTokenProvider();
      const send = createMatrixSend({
        account,
        homeserver,
        userId: ALICE,
        recipients: new Map([[message.to?.actor as string, ROOM]]),
        tokens: aliceTokens,
        transport: server.transport(ALICE, "ALICEDEV2"),
        verify: verifyMessage,
        verifyApproval: async () => true,
        eventIdFor: async () => sent[0],
        crypto: await createMatrixCrypto(alice),
        now: () => at,
      });
      const proposal = signed();
      const wire = await send.render(proposal, MATRIX_CONTENT);
      const content = JSON.parse(wire.bytes).content;
      const result = await send.transmit(wire, {
        assertAuthority: () => {},
        account,
        tokens: { send: aliceTokens.send.bind(aliceTokens) },
        dryRun: false,
      });
      expect(result).toMatchObject({ outcome: "accepted" });
      sent.push((result as { providerRef: string }).providerRef);

      const fromAlice = server.requests.filter((r) => r.user === ALICE);
      expect(
        fromAlice.map(
          (r) =>
            `${r.method} ${r.path.replace(/\/(sendToDevice\/[^/]+|send\/[^/]+)\/[^/]+$/, "/$1/*")}`,
        ),
      ).toEqual([
        `GET /rooms/${encodeURIComponent(ROOM)}/state`,
        "POST /keys/upload",
        "POST /keys/query",
        "POST /keys/claim",
        "PUT /sendToDevice/m.room.encrypted/*",
        `PUT /rooms/${encodeURIComponent(ROOM)}/send/m.room.encrypted/*`,
      ]);
      for (const request of fromAlice) {
        expect(request.body).not.toContain("Automated message");
        expect(request.body).not.toContain("org.jeswr.agent.envelope");
        expect(request.body).not.toContain(proposal.compactJws.slice(0, 64));
      }
      expect(fromAlice.at(-1)?.path).toBe(
        `/rooms/${encodeURIComponent(ROOM)}/send/m.room.encrypted/${encodeURIComponent(message.id)}`,
      );
      expect(aliceTokens.calls.every((call) => call.access === "send")).toBe(true);

      const second = await reader.ingest.list(account, first.next, limits);
      expect(second.items).toHaveLength(1);
      const parsed = reader.ingest.parse(second.items[0] as NonNullable<(typeof second.items)[0]>);
      expect(parsed.textBody).toBe(content.body);
      expect(parsed.jsonLdBlocks).toHaveLength(1);
      expect(parsed.sender).toEqual({ handle: ALICE });

      // Lookup decrypts Alice's own event and compares it with the reviewed plaintext.
      expect(await send.lookup?.(wire)).toEqual({ outcome: "found", providerRef: sent[0] });
    });
  },
);
