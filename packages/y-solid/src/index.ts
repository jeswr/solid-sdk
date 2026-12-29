// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * `@jeswr/y-solid` — a Yjs persistence provider that stores and loads a Yjs CRDT
 * document in a Solid pod.
 *
 * Yjs is the dominant CRDT powering collaborative editors (TipTap, BlockNote,
 * Monaco-collab, Excalidraw, and many more). `@jeswr/y-solid` lets any Yjs app
 * store its collaborative document in the USER'S OWN pod, via an injectable
 * authenticated `fetch` (the auth seam — bring your own Solid auth library).
 *
 * P1 = persistence (this release): an append-only **binary update-log** under one
 * pod container — each Yjs update is a separate `application/octet-stream`
 * resource, merged on load (Yjs CRDT semantics make the merge order-independent +
 * idempotent). A fail-closed scope guard confines all writes to the container.
 * Live cross-client sync (Solid notifications / polling) is a documented seam via
 * {@link SolidPersistence.sync} — see the README.
 *
 * @packageDocumentation
 */

export {
  assertWithinPodScope,
  isContainerUrl,
  normalizePodBase,
  PodScopeError,
} from "@jeswr/guarded-fetch";
// AUTHORED-BY Claude Opus 5.5 (v2 exports below)
export {
  CorruptUpdateError,
  SolidStoreError,
  type SolidStoreErrorReason,
  type SolidStoreOperation,
} from "./errors.js";
export {
  type DecodedLogBody,
  decodeLogBody,
  encodeLogBody,
  HEADER_BYTES,
  type LogKind,
  type LogOrder,
  SNAPSHOT_MAGIC,
  UPDATE_MAGIC,
} from "./header.js";
export {
  CRDT_SYNC_SERVICE,
  LiveError,
  type LiveService,
  liveServiceFrom,
  requestTicket,
  type ServiceDescriptionLike,
  Y_PROTOCOL_V1,
  type YWebSocket,
  type YWebSocketConstructor,
} from "./live.js";
export {
  LOG_CONTENT_TYPE,
  type LogItem,
  type LogReadOutcome,
  type LogRemoveOutcome,
  SolidLogStore,
  type SolidLogStoreOptions,
} from "./log-store.js";
export {
  SolidPersistence,
  type SolidPersistenceEvents,
  type SolidPersistenceOptions,
} from "./provider.js";
export {
  SolidUpdateStore,
  type SolidUpdateStoreOptions,
  type StoredUpdate,
  UPDATE_CONTENT_TYPE,
} from "./store.js";
export {
  type YSolidEvents,
  type YSolidNotifications,
  type YSolidOptions,
  YSolidProvider,
  type YSolidStatus,
  type YSolidSubscription,
  type YSolidTimers,
} from "./y-solid-provider.js";
