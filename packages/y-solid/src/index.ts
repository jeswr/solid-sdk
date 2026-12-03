// AUTHORED-BY Claude Fable 5.2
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
 * v2 adds the ADR-006 D1 provider on `@jeswr/storage-client`: {@link YSolidProvider} runs
 * the same log with `JYU1`/`JYS1` headers on Solid and LWS, and switches to live sync with
 * awareness when the storage advertises a CRDT sync service.
 *
 * @packageDocumentation
 */

export {
  assertWithinPodScope,
  isContainerUrl,
  normalizePodBase,
  PodScopeError,
} from "@jeswr/guarded-fetch";
export { applyUntrusted } from "./apply.js";
export {
  frame as frameLogResource,
  HEADER_BYTES,
  type LogHeader,
  parseFramed as parseLogResource,
  SNAPSHOT_MAGIC,
  UPDATE_MAGIC,
} from "./header.js";
export {
  expandRoomTemplate,
  type LiveStatus,
  LiveUnavailableError,
  validateTicketEndpoint,
  type WebSocketLike,
  Y_PROTOCOL_V1,
} from "./live.js";
export {
  type CompactionOptions,
  type ProviderTimers,
  SolidPersistence,
  type SolidPersistenceEvents,
  type SolidPersistenceOptions,
} from "./provider.js";
export {
  type FetchStoreOptions,
  IncompleteLogError,
  type LogRecord,
  SolidUpdateStore,
  type SolidUpdateStoreOptions,
  type StorageStoreOptions,
  type StoredUpdate,
  UPDATE_CONTENT_TYPE,
} from "./store.js";
export {
  type YSolidEvents,
  type YSolidOptions,
  YSolidProvider,
  type YSolidStatus,
} from "./ysolid.js";
