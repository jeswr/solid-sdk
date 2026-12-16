// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare builtins
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { readdirSync } from "fs";
import { dirname } from "path";
import { fileURLToPath } from "url";
import { expect, it } from "vitest";
import { createMatrixCrypto } from "../src/matrix/crypto.js";
import { createMatrixReader } from "../src/matrix.js";
import { RecordingTokenProvider } from "../src/testing.js";
import {
  direct,
  event,
  fixtureTransport,
  homeserver,
  roomId,
  sync,
  userId,
} from "./fixtures/matrix.js";
import { account, limits } from "./fixtures/signed.js";

// Supply-chain policy disables postinstall downloads. Native integration is available
// only when the operator has independently provisioned the SDK's native library.
const nativeAvailable = readdirSync(
  dirname(fileURLToPath(import.meta.resolve("@matrix-org/matrix-sdk-crypto-nodejs"))),
).some((file) => file.endsWith(".node"));
it.skipIf(!nativeAvailable)(
  "decrypts a synthetic fixture session using the real Rust SDK, then ingests it",
  async () => {
    const { OlmMachine, UserId, DeviceId, RoomId, EncryptionSettings } = await import(
      "@matrix-org/matrix-sdk-crypto-nodejs"
    );
    const machine = await OlmMachine.initialize(new UserId(userId), new DeviceId("SYNTHETIC"));
    try {
      const room = new RoomId(roomId);
      await machine.shareRoomKey(room, [], new EncryptionSettings());
      const content = JSON.parse(
        await machine.encryptRoomEvent(
          room,
          "m.room.message",
          JSON.stringify({ msgtype: "m.text", body: "Synthetic encrypted fixture" }),
        ),
      );
      const encrypted = { ...event(), type: "m.room.encrypted", content };
      // After receiveSync the reader drives the machine's own key upload and self-query.
      const fake = fixtureTransport([
        direct,
        sync([encrypted]),
        { one_time_key_counts: { signed_curve25519: 50 } },
        { device_keys: {}, failures: {} },
      ]);
      const crypto = await createMatrixCrypto(machine);
      const binding = createMatrixReader({
        account,
        homeserver,
        userId,
        tokens: new RecordingTokenProvider(),
        crypto,
        transport: fake.options,
      });
      const page = await binding.ingest.list(account, undefined, limits);
      expect(page.items).toHaveLength(1);
      expect(
        binding.ingest.parse(page.items[0] as NonNullable<(typeof page.items)[0]>),
      ).toMatchObject({ channel: "matrix", textBody: "Synthetic encrypted fixture" });
      expect(fake.requests.map((r) => `${r.method} ${r.url.pathname}`)).toEqual([
        "GET /_matrix/client/v3/user/%40owner%3Aexample.org/account_data/m.direct",
        "GET /_matrix/client/v3/sync",
        "POST /_matrix/client/v3/keys/upload",
        "POST /_matrix/client/v3/keys/query",
      ]);
    } finally {
      machine.close();
    }
  },
);
