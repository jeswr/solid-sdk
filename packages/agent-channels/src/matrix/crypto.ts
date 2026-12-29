// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type {
  CollectStrategy,
  KeysClaimRequest,
  OlmMachine,
  RequestType,
  ToDeviceRequest,
} from "@matrix-org/matrix-sdk-crypto-nodejs";
import { ChannelParseError } from "../errors.js";
import {
  flushOutgoing,
  MATRIX_OUTGOING_TYPES,
  MATRIX_TO_DEVICE_TYPES,
  type MatrixOutgoingRequest,
  type MatrixOutgoingType,
} from "./keys.js";
import { json, record } from "./shared.js";

export type { MatrixOutgoingRequest, MatrixOutgoingType } from "./keys.js";

export interface MatrixCrypto {
  /** Apply the complete crypto portion of /sync BEFORE decrypting its timeline. */
  receiveSync(sync: Record<string, unknown>): Promise<void>;
  /** Return bounded plaintext; ChannelParseError means decrypted content exceeded its bounds. */
  decrypt(event: Record<string, unknown>, roomId: string): Promise<Record<string, unknown>>;
  /**
   * Pending key-upkeep requests: keys upload, query, claim and to-device only. Other
   * machine requests (signature upload, room messages, backups) are withheld.
   */
  outgoing(): Promise<readonly MatrixOutgoingRequest[]>;
  /** Report the homeserver's JSON response to a request returned by `outgoing`. */
  markSent(id: string, type: MatrixOutgoingType, response: string): Promise<void>;
  /**
   * Make sure every device of the joined `members` holds the room's current Megolm key:
   * track them, send the resulting key query, claim one-time keys for missing Olm
   * sessions, then send the room key to-device. `send` delivers one request on the
   * pinned homeserver and returns its JSON response; nothing here carries message content.
   */
  shareRoomKey(
    roomId: string,
    members: readonly string[],
    send: (request: MatrixOutgoingRequest) => Promise<string>,
  ): Promise<void>;
  /** Megolm-encrypt one event's content for the room; returns the m.room.encrypted content. */
  encrypt(
    roomId: string,
    type: string,
    content: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
}
export interface MatrixCryptoOptions {
  /**
   * Which member devices receive room keys. `all-devices` (default) matches the legacy
   * Element behaviour and reaches devices without cross-signing (bridge bots usually have
   * none). `identity-based` shares only with devices their owner signed (MSC4153).
   */
  readonly roomKeySharing?: "all-devices" | "identity-based";
}
type Machine = Pick<
  OlmMachine,
  | "receiveSyncChanges"
  | "decryptRoomEvent"
  | "outgoingRequests"
  | "markRequestAsSent"
  | "updateTrackedUsers"
  | "getMissingSessions"
  | "shareRoomKey"
  | "encryptRoomEvent"
>;
/**
 * No network I/O of its own: the reader and sender send its requests through the pinned
 * homeserver. The host owns the provisioned device's persistent machine.
 */
export async function createMatrixCrypto(
  machine: Machine,
  options: MatrixCryptoOptions = {},
): Promise<MatrixCrypto> {
  const { DeviceLists, EncryptionSettings, RoomId, UserId } = await import(
    "@matrix-org/matrix-sdk-crypto-nodejs"
  );
  // CollectStrategy: AllDevices 0, IdentityBasedStrategy 2 (index.d.ts 0.6.6).
  const strategy = (options.roomKeySharing === "identity-based" ? 2 : 0) as CollectStrategy;
  const crypto: MatrixCrypto = {
    async receiveSync(sync) {
      const lists = record(sync.device_lists ?? {});
      await machine.receiveSyncChanges(
        JSON.stringify(record(sync.to_device ?? {}).events ?? []),
        new DeviceLists(
          (lists.changed as string[] | undefined)?.map((id) => new UserId(id)),
          (lists.left as string[] | undefined)?.map((id) => new UserId(id)),
        ),
        record(sync.device_one_time_keys_count ?? {}) as Record<string, number>,
        (sync.device_unused_fallback_key_types ?? []) as string[],
      );
    },
    async decrypt(event, roomId) {
      return json(
        (await machine.decryptRoomEvent(JSON.stringify(event), new RoomId(roomId))).event,
        65536,
      );
    },
    async outgoing() {
      const requests: MatrixOutgoingRequest[] = [];
      for (const request of await machine.outgoingRequests()) {
        // RequestType: KeysUpload 0, KeysQuery 1, KeysClaim 2, ToDevice 3 (index.d.ts 0.6.6).
        const type = MATRIX_OUTGOING_TYPES[request.type as number];
        if (type === undefined) continue;
        // Other to-device types (verification, secret sharing) are withheld, not failed.
        if (
          type === "to-device" &&
          !MATRIX_TO_DEVICE_TYPES.has((request as ToDeviceRequest).eventType)
        )
          continue;
        requests.push({
          // Room-key to-device requests carry an empty ID; the SDK marks them by txnId.
          id: request.id || (request as ToDeviceRequest).txnId,
          type,
          body: request.body,
          ...(type === "to-device"
            ? {
                eventType: (request as ToDeviceRequest).eventType,
                txnId: (request as ToDeviceRequest).txnId,
              }
            : {}),
        });
      }
      return requests;
    },
    async markSent(id, type, response) {
      const index = MATRIX_OUTGOING_TYPES.indexOf(type);
      if (index < 0) throw new ChannelParseError("Matrix key request type is not allowlisted");
      json(response);
      await machine.markRequestAsSent(id, index as RequestType, response);
    },
    async shareRoomKey(roomId, members, send) {
      const room = new RoomId(roomId);
      const users = members.map((id) => new UserId(id));
      async function deliver(request: MatrixOutgoingRequest) {
        await crypto.markSent(request.id, request.type, await send(request));
      }
      await machine.updateTrackedUsers(users);
      await flushOutgoing(crypto, send);
      const claim: KeysClaimRequest | null = await machine.getMissingSessions(users);
      if (claim) await deliver({ id: claim.id, type: "keys-claim", body: claim.body });
      const settings = new EncryptionSettings();
      settings.sharingStrategy = strategy;
      for (const request of await machine.shareRoomKey(room, users, settings))
        await deliver({
          id: request.id || request.txnId,
          type: "to-device",
          body: request.body,
          eventType: request.eventType,
          txnId: request.txnId,
        });
    },
    async encrypt(roomId, type, content) {
      return json(
        await machine.encryptRoomEvent(new RoomId(roomId), type, JSON.stringify(content)),
      );
    },
  };
  return crypto;
}
