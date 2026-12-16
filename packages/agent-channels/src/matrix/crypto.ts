// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type {
  OlmMachine,
  RequestType,
  ToDeviceRequest,
} from "@matrix-org/matrix-sdk-crypto-nodejs";
import { ChannelParseError } from "../errors.js";
import {
  MATRIX_OUTGOING_TYPES,
  type MatrixOutgoingRequest,
  type MatrixOutgoingType,
} from "./keys.js";
import { json, record } from "./shared.js";

export type { MatrixOutgoingRequest, MatrixOutgoingType } from "./keys.js";

export interface MatrixCrypto {
  /** Apply the complete crypto portion of /sync BEFORE decrypting its timeline. */
  receiveSync(sync: Record<string, unknown>): Promise<void>;
  decrypt(event: Record<string, unknown>, roomId: string): Promise<Record<string, unknown>>;
  /**
   * Pending key-upkeep requests: keys upload, query, claim and to-device only. Other
   * machine requests (signature upload, room messages, backups) are withheld.
   */
  outgoing(): Promise<readonly MatrixOutgoingRequest[]>;
  /** Report the homeserver's JSON response to a request returned by `outgoing`. */
  markSent(id: string, type: MatrixOutgoingType, response: string): Promise<void>;
}
type Machine = Pick<
  OlmMachine,
  "receiveSyncChanges" | "decryptRoomEvent" | "outgoingRequests" | "markRequestAsSent"
>;
/**
 * No network I/O of its own: the reader sends `outgoing()` through the pinned homeserver.
 * The host owns the provisioned device's persistent machine.
 */
export async function createMatrixCrypto(machine: Machine): Promise<MatrixCrypto> {
  const { DeviceLists, RoomId, UserId } = await import("@matrix-org/matrix-sdk-crypto-nodejs");
  return {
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
        requests.push({
          id: request.id,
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
  };
}
