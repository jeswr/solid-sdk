// AUTHORED-BY Codex GPT-6.1-Sol
import { assertJsonBounds, digestBytes, digestOf } from "@jeswr/agent-model";
import { matrixEventToCanonical } from "@jeswr/matrix-chat-to-pod/transform";
import type { ChannelBinding, InboundRefusal } from "./binding.js";
import type { InboundRawMessage } from "./channel.js";
import { accountId } from "./direct/shared.js";
import { decodeEventContent, ENVELOPE_KEY, encodeEnvelope } from "./envelope.js";
import { ChannelParseError } from "./errors.js";
import {
  bridgeChannel,
  detectMatrixBridge,
  MATRIX_BRIDGE_STATE,
  MATRIX_SEND_SCOPE,
  type MatrixBridgeChannel,
} from "./matrix/bridge.js";
import type { MatrixCrypto } from "./matrix/crypto.js";
import { flushOutgoing, type MatrixOutgoingRequest, sendOutgoing } from "./matrix/keys.js";
import {
  identifier,
  json,
  MATRIX_CURSOR_LIMITS,
  MATRIX_LIMITS,
  MATRIX_RESPONSE_LIMITS,
  matrixOrigins,
  matrixRest,
  record,
  responseBody,
  syncToken,
} from "./matrix/shared.js";
import type { OriginFetchOptions } from "./origins.js";
import { MATRIX_CONTENT } from "./profiles.js";
import type { AccountRef, TokenProvider } from "./types.js";

export {
  describeMatrixBridge,
  detectMatrixBridge,
  type MatrixBridgeChannel,
} from "./matrix/bridge.js";
export {
  createMatrixCrypto,
  type MatrixCrypto,
  type MatrixOutgoingRequest,
  type MatrixOutgoingType,
} from "./matrix/crypto.js";
export { matrixOrigins } from "./matrix/shared.js";

export interface MatrixReaderOptions {
  readonly account: AccountRef;
  readonly homeserver: string;
  readonly userId: string;
  readonly tokens: TokenProvider;
  readonly crypto: MatrixCrypto;
  readonly transport?: OriginFetchOptions;
  /**
   * Operator decision to skip one room's unrecoverable incremental gap (backfill over its
   * bound, or `/messages` failed). Called with the room ID; only `true` skips, and only
   * that room. Default: refuse with `MatrixRoomError` (reason `gap-too-large`).
   */
  readonly acceptGap?: (roomId: string) => boolean;
}
/** An event whose bridge hints conflict or name no supported bridge: `parse` refuses it. */
const UNRESOLVED_BRIDGE = "unresolved";
type BridgeHint = MatrixBridgeChannel | typeof UNRESOLVED_BRIDGE;
interface State {
  account: string;
  homeserver: string;
  userId: string;
  since: string;
  pending: Record<string, unknown>[];
  refusals?: InboundRefusal[];
  bridges?: Record<string, BridgeHint>;
}
/** Room and key failures never advance the caller's checkpoint or hide a gap. */
export class MatrixRoomError extends ChannelParseError {
  constructor(
    readonly roomId: string,
    /**
     * `gap-too-large`: a limited incremental timeline could not be backfilled within its
     * bounds, or `/messages` failed (the inherited `reason` is then `bounds-exceeded`).
     */
    readonly failure?: "gap-too-large",
  ) {
    super(
      failure === undefined
        ? "Matrix room failed; retain the previous cursor"
        : "Matrix room timeline gap could not be backfilled; retain the previous cursor",
      failure === undefined ? "malformed" : "bounds-exceeded",
    );
  }
}
/** Backfill bounds for one room's limited incremental timeline (`/messages`, dir=b). */
const BACKFILL_PAGES = 20;
const BACKFILL_PAGE_SIZE = 100;
const MAX_PENDING = 512;
const TIMELINE_TYPES = Object.freeze([
  "m.room.message",
  "m.room.encrypted",
  ...MATRIX_BRIDGE_STATE,
]);
function cursorState(cursor: string, account: string, homeserver: string, userId: string): State {
  const state = json(cursor, undefined, MATRIX_CURSOR_LIMITS);
  if (
    Object.keys(state)
      .filter((key) => key !== "bridges" && key !== "refusals")
      .sort()
      .join() !== "account,homeserver,pending,since,userId" ||
    state.account !== account ||
    state.homeserver !== homeserver ||
    state.userId !== userId ||
    !Array.isArray(state.pending) ||
    state.pending.length > MAX_PENDING
  )
    throw new ChannelParseError("invalid Matrix account cursor");
  syncToken(state.since);
  state.pending.forEach((value) => {
    const event = record(value);
    identifier(event.room_id, "!");
    identifier(event.event_id, "$");
  });
  if (state.refusals !== undefined) {
    if (
      !Array.isArray(state.refusals) ||
      state.pending.length + state.refusals.length > MAX_PENDING
    )
      throw new ChannelParseError("invalid Matrix cursor refusals");
    for (const value of state.refusals) {
      const refusal = record(value);
      identifier(refusal.id, "$");
      if (
        Object.keys(refusal).sort().join() !== "digest,id,reason" ||
        refusal.reason !== "bounds-exceeded" ||
        typeof refusal.digest !== "string" ||
        !/^sha-256:[0-9a-f]{64}$/.test(refusal.digest)
      )
        throw new ChannelParseError("invalid Matrix cursor refusal");
    }
  }
  if (state.bridges !== undefined) {
    const bridges = record(state.bridges);
    for (const [id, channel] of Object.entries(bridges)) {
      identifier(id, "$");
      if (channel !== UNRESOLVED_BRIDGE) bridgeChannel(channel);
      if (!state.pending.some((event) => record(event).event_id === id))
        throw new ChannelParseError("orphaned Matrix bridge hint");
    }
  }
  return state as unknown as State;
}
function boundedEvent(event: Record<string, unknown>): string {
  // Check depth before recursive serialization can exhaust the stack.
  assertJsonBounds(event, MATRIX_LIMITS);
  const raw = JSON.stringify(event);
  if (Buffer.byteLength(raw) > MATRIX_CONTENT.maxBytes)
    throw new ChannelParseError("Matrix event exceeds byte bound", "bounds-exceeded");
  return raw;
}
function boundsRefusal(event: Record<string, unknown>, raw?: string): InboundRefusal {
  let digest: string;
  try {
    digest = digestBytes(raw ?? JSON.stringify(event));
  } catch {
    digest = digestOf([event.room_id, event.event_id]);
  }
  return { id: event.event_id as string, digest, reason: "bounds-exceeded" };
}
function cryptoSync(sync: Record<string, unknown>): Record<string, unknown> {
  if (sync.to_device === undefined || sync.to_device === null) return sync;
  const device = record(sync.to_device);
  const events = device.events ?? [];
  if (!Array.isArray(events)) throw new ChannelParseError("invalid Matrix to-device events");
  return {
    ...sync,
    to_device: {
      ...device,
      events: events.filter((event) => {
        try {
          // Real key events are shallow, so this drops no usable keys.
          assertJsonBounds(event, {
            ...MATRIX_RESPONSE_LIMITS,
            maxJsonDepth: MATRIX_LIMITS.maxJsonDepth,
          });
          return true;
        } catch {
          return false;
        }
      }),
    },
  };
}
function hasCleartextCarrier(event: Record<string, unknown>): boolean {
  const content = event.content;
  return (
    event.type === "m.room.message" &&
    content !== null &&
    typeof content === "object" &&
    Object.hasOwn(content, ENVELOPE_KEY)
  );
}
/** Pure parser: decrypted content is still untrusted, and never authenticates an agent. */
export function parseMatrixMessage(item: InboundRawMessage): import("./message.js").BridgeMessage {
  const raw = json(item.raw, MATRIX_CONTENT.maxBytes);
  if (raw.type === "m.room.encrypted" && typeof item.native !== "string")
    throw new ChannelParseError("Matrix encrypted event requires bounded decrypted JSON");
  const native =
    typeof item.native === "string" && !hasCleartextCarrier(raw) ? json(item.native) : undefined;
  const wrapped = native && Object.hasOwn(native, "bridge");
  const decoded =
    native === undefined
      ? raw
      : json(
          wrapped ? JSON.stringify(record(native.event)) : (item.native as string),
          MATRIX_CONTENT.maxBytes,
        );
  const event = raw.type === "m.room.encrypted" ? decoded : raw;
  // The wrapper carries reader-side state without changing the raw provenance bytes.
  if (
    wrapped &&
    (decoded.event_id !== raw.event_id ||
      decoded.room_id !== raw.room_id ||
      decoded.sender !== raw.sender)
  )
    throw new ChannelParseError("Matrix bridge event identity mismatch");
  const roomId = identifier(raw.room_id, "!");
  const eventId = identifier(raw.event_id, "$");
  if (
    item.id !== eventId ||
    event.event_id !== eventId ||
    event.room_id !== roomId ||
    event.sender !== raw.sender
  )
    throw new ChannelParseError("Matrix decrypted event identity mismatch");
  const canonical = matrixEventToCanonical(event, {
    messageIriFor: (id) =>
      `https://matrix.to/#/${encodeURIComponent(roomId)}/${encodeURIComponent(id)}`,
  });
  // Edits and redactions cannot masquerade as new statements or reuse signed carriers.
  if (canonical.kind !== "message")
    throw new ChannelParseError("Matrix event is not a new text message");
  const content = record(event.content);
  const blocks = Object.hasOwn(content, ENVELOPE_KEY)
    ? [encodeEnvelope(decodeEventContent(content))]
    : undefined;
  const hint = wrapped && blocks === undefined ? bridgeChannel(native.bridge) : undefined;
  const ghost = blocks === undefined ? detectMatrixBridge(event.sender) : undefined;
  if (hint !== undefined && ghost !== undefined && hint !== ghost)
    throw new ChannelParseError("conflicting Matrix bridge hints");
  const channel = hint ?? ghost;
  const bytes = typeof item.raw === "string" ? new TextEncoder().encode(item.raw) : item.raw;
  return {
    channel: channel ?? "matrix",
    ...(canonical.matrixSender === undefined
      ? {}
      : { sender: { handle: identifier(canonical.matrixSender, "@") } }),
    textBody: canonical.message.content,
    ...(canonical.message.published === undefined ? {} : { date: canonical.message.published }),
    messageId: eventId,
    threadId: roomId,
    signals: Object.freeze(Object.create(null)) as Readonly<Record<string, string>>,
    rawSha256: digestBytes(bytes).slice(8),
    rawByteLength: bytes.byteLength,
    rawMediaType: "application/json",
    warnings: blocks === undefined ? [] : ["signature-unverified"],
    ...(blocks === undefined ? {} : { jsonLdBlocks: blocks }),
  };
}
function directRooms(value: unknown): Set<string> {
  const rooms = new Set<string>();
  for (const ids of Object.values(record(value))) {
    if (!Array.isArray(ids)) throw new ChannelParseError("invalid Matrix m.direct rooms");
    for (const id of ids) rooms.add(identifier(id, "!"));
  }
  if (rooms.size > 512) throw new ChannelParseError("Matrix direct room cap exceeded");
  return rooms;
}
/** Read-only, account-pinned /sync binding, restricted to m.direct rooms. */
export function createMatrixReader(options: MatrixReaderOptions): ChannelBinding {
  const account = Object.freeze({ id: accountId(options.account) });
  const homeserver = options.homeserver;
  const userId = identifier(options.userId, "@");
  const tokens = options.tokens;
  const crypto = options.crypto;
  const acceptGap = options.acceptGap;
  const rest = matrixRest(homeserver, options.transport);
  // Key upload/query/claim and to-device requests go out under the read grant's device.
  const upkeep = (request: MatrixOutgoingRequest) =>
    sendOutgoing(rest, request, account, tokens, "read");
  async function decrypt(event: Record<string, unknown>): Promise<string | undefined> {
    try {
      return JSON.stringify(await crypto.decrypt(event, event.room_id as string));
    } catch (error) {
      if (error instanceof ChannelParseError) return undefined;
      throw error;
    }
  }
  /**
   * Recover the events a limited incremental timeline omitted: `/messages` backwards from
   * the timeline's `prev_batch` to the previous sync token, following `end` until `end` is
   * absent (or repeats `from`); an empty chunk with a new `end` continues. Bounded by pages and by the remaining pending budget; any
   * failure throws. Returns the events in chronological order.
   */
  async function backfill(roomId: string, prevBatch: unknown, since: string, budget: number) {
    const collected: Record<string, unknown>[] = [];
    let from = syncToken(prevBatch);
    for (let page = 0; page < BACKFILL_PAGES; page++) {
      const params = new URLSearchParams({
        dir: "b",
        from,
        to: since,
        limit: String(BACKFILL_PAGE_SIZE),
        filter: JSON.stringify({ types: TIMELINE_TYPES }),
      });
      const body = await responseBody(
        await rest(
          `/rooms/${encodeURIComponent(roomId)}/messages?${params}`,
          account,
          tokens,
          "read",
        ),
      );
      const chunk = body.chunk;
      if (!Array.isArray(chunk) || chunk.length > BACKFILL_PAGE_SIZE) throw new Error();
      for (const value of chunk) collected.push(record(value));
      if (collected.length > budget) throw new Error();
      // Spec (GET /messages): an empty chunk does not mean no more events; only an absent
      // `end` does. An `end` equal to `from` would repeat the same page, so it ends too.
      if (body.end === undefined) return collected.reverse();
      const end = syncToken(body.end);
      if (end === from) return collected.reverse();
      from = end;
    }
    throw new Error();
  }
  // Crypto can advance while delivery retries the same buffered page. Keep this
  // progress with the device's live crypto machine, scoped to that delivery batch.
  let cryptoProgress: { deliverySince: string; since: string } | undefined;
  return {
    id: "matrix",
    carriage: MATRIX_CONTENT,
    origins: matrixOrigins(homeserver),
    describe(state) {
      return {
        type: "channel-capability",
        id: "urn:agent:binding:matrix",
        channel: "matrix",
        binding: "matrix",
        carriage: MATRIX_CONTENT.id,
        description: `Reads m.direct rooms, encrypted or not. ${MATRIX_SEND_SCOPE}`,
        structuredPayload: true,
        endToEndEncrypted: false,
        deliveryReceipts: false,
        historyWindow: "P0D",
        maxMessageBytes: MATRIX_CONTENT.maxBytes,
        sendSupported: true,
        costPerMessage: 0,
        rateLimit: { perRecipient: 0, perDay: 0 },
        credentialState: state,
      };
    },
    ingest: {
      async list(ref, cursor, { maxItems, maxBytes }) {
        if (accountId(ref) !== account.id)
          throw new ChannelParseError("Matrix account differs from configured device");
        if (
          !Number.isSafeInteger(maxItems) ||
          maxItems <= 0 ||
          !Number.isSafeInteger(maxBytes) ||
          maxBytes <= 0
        )
          throw new RangeError("list bounds must be positive safe integers");
        let state: State =
          cursor === undefined
            ? { account: account.id, homeserver, userId, since: "", pending: [] }
            : cursorState(cursor, account.id, homeserver, userId);
        if (!state.pending.length && !state.refusals?.length) {
          const response = await rest(
            `/user/${encodeURIComponent(userId)}/account_data/m.direct`,
            account,
            tokens,
            "read",
          );
          let rooms = directRooms(response.status === 404 ? {} : await responseBody(response));
          const requestedRooms = rooms;
          const filter = {
            room: {
              rooms: [...rooms],
              include_leave: true,
              timeline: {
                limit: 512,
                types: TIMELINE_TYPES,
              },
              state: { types: MATRIX_BRIDGE_STATE },
              ephemeral: { types: [] },
            },
            presence: { types: [] },
          };
          const params = new URLSearchParams({
            filter: JSON.stringify(filter),
            timeout: "0",
            full_state: "true",
          });
          if (state.since) params.set("since", state.since);
          const sync = await responseBody(await rest(`/sync?${params}`, account, tokens, "read"));
          const since = syncToken(sync.next_batch);
          // This sync's account data supersedes the earlier snapshot, including removals.
          const updates = record(sync.account_data ?? {}).events;
          if (updates !== undefined) {
            if (!Array.isArray(updates)) throw new ChannelParseError("invalid Matrix account data");
            for (const update of updates)
              if (record(update).type === "m.direct") rooms = directRooms(record(update).content);
          }
          // A newly direct room was excluded from this request's filter. Retry from
          // the previous checkpoint with fresh m.direct data instead of losing its timeline.
          for (const room of rooms) if (!requestedRooms.has(room)) throw new MatrixRoomError(room);
          await crypto.receiveSync(cryptoSync(sync));
          await flushOutgoing(crypto, upkeep);
          const pending: Record<string, unknown>[] = [];
          const refusals: InboundRefusal[] = [];
          const bridges: Record<string, BridgeHint> = Object.create(null);
          const roomUpdates = record(sync.rooms ?? {});
          for (const membership of ["join", "leave"]) {
            for (const [roomId, data] of Object.entries(record(roomUpdates[membership] ?? {}))) {
              if (!rooms.has(roomId)) continue;
              let room: Record<string, unknown>;
              let timeline: Record<string, unknown>;
              let events: unknown[];
              try {
                room = record(data);
                if (!Object.hasOwn(room, "timeline")) continue;
                timeline = record(room.timeline);
                if (!Array.isArray(timeline.events)) throw new Error();
                events = timeline.events;
              } catch {
                throw new MatrixRoomError(roomId);
              }
              // A limited first sync is the baseline (historyWindow P0D): deliver what it
              // returned. A limited incremental sync must recover the omitted events.
              let gap: unknown[] = [];
              if (timeline.limited === true && state.since) {
                try {
                  gap = await backfill(
                    roomId,
                    timeline.prev_batch,
                    state.since,
                    MAX_PENDING - pending.length - refusals.length - events.length,
                  );
                } catch {
                  let accepted = false;
                  try {
                    accepted = acceptGap?.(roomId) === true;
                  } catch {
                    accepted = false;
                  }
                  if (!accepted) throw new MatrixRoomError(roomId, "gap-too-large");
                }
              }
              try {
                const bridgeState = new Map<string, Record<string, unknown>>();
                function updateBridge(value: unknown): boolean {
                  const event = record(value);
                  if (!MATRIX_BRIDGE_STATE.includes(event.type as string)) return false;
                  if (typeof event.state_key !== "string") throw new Error();
                  let bounded: Record<string, unknown>;
                  try {
                    boundedEvent(event);
                    bounded = event;
                  } catch {
                    // Keep unreadable state unresolved instead of trusting its visible protocol.
                    bounded = { type: event.type, state_key: event.state_key };
                  }
                  bridgeState.set(`${event.type}:${event.state_key}`, bounded);
                  return true;
                }
                const stateEvents = record(room.state ?? {}).events ?? [];
                if (!Array.isArray(stateEvents)) throw new Error();
                // The state block describes the room at the start of the sync timeline, after
                // the gap. When the gap itself changes bridge state, that block is not the
                // state its earlier events saw: classify the gap from its own state changes
                // only, then apply the block before the sync timeline.
                const gapChangesBridge = gap.some((value) =>
                  MATRIX_BRIDGE_STATE.includes(record(value).type as string),
                );
                const seen = new Set<string>();
                function take(value: unknown) {
                  const event = record(value);
                  if (updateBridge(event)) return;
                  const id = identifier(event.event_id, "$");
                  if (event.room_id !== undefined && event.room_id !== roomId) throw new Error();
                  if (seen.has(id)) return;
                  seen.add(id);
                  const item = { ...event, room_id: roomId };
                  try {
                    boundedEvent(item);
                  } catch {
                    refusals.push(boundsRefusal(item));
                    return;
                  }
                  if (!hasCleartextCarrier(event)) {
                    let bridge: BridgeHint | undefined;
                    try {
                      bridge = detectMatrixBridge(event.sender, [...bridgeState.values()]);
                    } catch {
                      // Refuse this event alone, and only in `parse`: an encrypted event may
                      // still turn out to have a carrier, which needs no bridge hint.
                      bridge = UNRESOLVED_BRIDGE;
                    }
                    if (bridge !== undefined) bridges[id] = bridge;
                  }
                  pending.push(item);
                }
                // Backfilled events precede the sync timeline; both apply bridge state in order.
                if (!gapChangesBridge) stateEvents.forEach(updateBridge);
                gap.forEach(take);
                if (gapChangesBridge) stateEvents.forEach(updateBridge);
                events.forEach(take);
              } catch {
                throw new MatrixRoomError(roomId);
              }
            }
          }
          if (pending.length + refusals.length > MAX_PENDING)
            throw new ChannelParseError("Matrix sync item cap exceeded");
          state = { ...state, since, pending };
          delete state.refusals;
          if (refusals.length) state.refusals = refusals;
          delete state.bridges;
          if (Object.keys(bridges).length) state.bridges = bridges;
          json(JSON.stringify(state), undefined, MATRIX_CURSOR_LIMITS);
        }
        const items: InboundRawMessage[] = [];
        const refusals = state.refusals?.splice(0, maxItems) ?? [];
        let bytes = 0;
        while (state.pending.length && items.length + refusals.length < maxItems) {
          const event = state.pending[0] as Record<string, unknown>;
          const unsigned = event.unsigned;
          if (
            event.type === "m.room.encrypted" &&
            unsigned !== null &&
            typeof unsigned === "object" &&
            Object.hasOwn(unsigned, "redacted_because")
          ) {
            // Redaction permanently removes ciphertext; key synchronization cannot recover it.
            state.pending.shift();
            if (state.bridges) delete state.bridges[event.event_id as string];
            continue;
          }
          let raw: string;
          try {
            raw = boundedEvent(event);
          } catch {
            // Older cursors could retain an event before reaching its bounds check.
            refusals.push(boundsRefusal(event));
            state.pending.shift();
            if (state.bridges) delete state.bridges[event.event_id as string];
            continue;
          }
          const size = Buffer.byteLength(raw);
          if (bytes + size > maxBytes) {
            if (!items.length && !refusals.length)
              throw new RangeError("next Matrix item exceeds byte bound");
            break;
          }
          let native: unknown = event;
          if (event.type === "m.room.encrypted") {
            let plaintext: string | undefined;
            try {
              plaintext = await decrypt(event);
            } catch {
              try {
                // A later to-device key can unblock buffered ciphertext. Apply only
                // crypto changes: room timelines must still be read from state.since
                // once pending delivery drains, even if the server ignores this filter.
                const params = new URLSearchParams({
                  since:
                    cryptoProgress?.deliverySince === state.since
                      ? cryptoProgress.since
                      : state.since,
                  timeout: "0",
                  filter: JSON.stringify({ room: { rooms: [] }, presence: { types: [] } }),
                });
                const sync = await responseBody(
                  await rest(`/sync?${params}`, account, tokens, "read"),
                );
                const since = syncToken(sync.next_batch);
                await crypto.receiveSync(cryptoSync(sync));
                await flushOutgoing(crypto, upkeep);
                cryptoProgress = { deliverySince: state.since, since };
                plaintext = await decrypt(event);
              } catch {
                throw new MatrixRoomError(event.room_id as string);
              }
            }
            if (plaintext === undefined) {
              refusals.push(boundsRefusal(event, raw));
              state.pending.shift();
              if (state.bridges) delete state.bridges[event.event_id as string];
              continue;
            }
            native = plaintext;
          }
          const bridge = state.bridges?.[event.event_id as string];
          if (bridge !== undefined) {
            try {
              const wrapped = JSON.stringify({
                bridge,
                event: typeof native === "string" ? json(native, MATRIX_CONTENT.maxBytes) : native,
              });
              json(wrapped);
              native = wrapped;
            } catch {
              // Too large or deep to carry its hint: `parse` refuses this event alone. Without
              // the hint it could pass for a native Matrix message.
              native = JSON.stringify({ bridge: UNRESOLVED_BRIDGE });
            }
            delete state.bridges?.[event.event_id as string];
          }
          items.push({ id: event.event_id as string, raw, native });
          bytes += size;
          state.pending.shift();
        }
        return { items, ...(refusals.length ? { refusals } : {}), next: JSON.stringify(state) };
      },
      parse: parseMatrixMessage,
      threadKey: (message) => message.threadId,
    },
  };
}
