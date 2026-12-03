// AUTHORED-BY Claude Opus 5.5
// The single entry point apps import (00-sdk-assumptions A-1): every façade hook and helper.
// The narrower subpaths (`./search`, `./preferences`, `./offline`) stay for existing callers.
// No "use client" here: server routes call `decodeRef` and `classifyError`, and the hook
// modules re-exported below carry their own directive.

export type { ErrorCategory } from "./errors.js";
export { classifyError, SessionEndedError, SessionExpiredError } from "./errors.js";
export * from "./index.js";
export * from "./offline.js";
export * from "./preferences/index.js";
export type { SuiteAdapters } from "./react/connection.js";
export type {
  Account,
  ClientIdInfo,
  Session,
  SessionStatus,
} from "./react/context.js";
export type {
  FoundRegistration,
  Listing,
  ReadState,
  SuiteChangeEvent,
  SuiteQueueOptions,
  SuiteStorage,
  SuiteTypeIndex,
  UseCapabilitiesResult,
  UseProfileResult,
  UseSubscriptionOptions,
} from "./react/hooks.js";
export {
  SubscriptionClosedError,
  useCapabilities,
  useClientId,
  useContainer,
  useProfile,
  useResource,
  useSession,
  useStorage,
  useSubscription,
  useTypeIndex,
} from "./react/hooks.js";
export type { ProfileData } from "./react/profile.js";
export type { SuiteSdkProviderProps } from "./react/provider.js";
export { SuiteSdkProvider } from "./react/provider.js";
export type { DecodeRefOptions } from "./refs.js";
export {
  decodeIdentifierRef,
  decodeRef,
  encodeIdentifierRef,
  encodeRef,
  RefError,
} from "./refs.js";
export * from "./search/index.js";
export type { SuiteCaps, SuiteCapsContext } from "./suite-caps.js";
export { deriveSuiteCaps } from "./suite-caps.js";
