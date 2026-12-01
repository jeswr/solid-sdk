// AUTHORED-BY Claude Fable 5.2
"use client";

/**
 * The one React entry point of the suite apps (00-sdk-assumptions A-1): the provider, every
 * hook, and the pure helpers the routes and error states need.
 */
export type { Identity } from "@jeswr/pod-auth";
export type { PodAuthSession } from "@jeswr/pod-auth/react";
export { usePodAuth } from "@jeswr/pod-auth/react";
export type { ChangeEvent } from "@jeswr/pod-notifications";
export type { RegistrationOptions, TypeHint, TypeIndex, TypeLocation } from "@jeswr/pod-type-index";
export type { Feature, FeatureState, Features } from "@jeswr/storage-capabilities";
export { CapabilitiesError } from "@jeswr/storage-capabilities";
export type {
  Entry,
  Page,
  ReadResult,
  StorageClient,
  StorageErrorCode,
  WriteResult,
} from "@jeswr/storage-client";
export { displayNameOf, StorageError } from "@jeswr/storage-client";
export type { SuiteCaps, SuiteCapsContext } from "../caps.js";
export { deriveSuiteCaps } from "../caps.js";
export type { ErrorCategory } from "../errors.js";
export { classifyError, STORAGE_ERROR_CATEGORIES } from "../errors.js";
export * from "../index.js";
export type {
  ConflictRecord,
  Outbox,
  OutboxItem,
  QueueingWriteResult,
  UseOfflineStatusResult,
  UseOutboxResult,
} from "../offline.js";
export { useOfflineStatus } from "../offline.js";
export type {
  PreferencesHook,
  PreferencesSchema,
  UsePreferencesResult,
} from "../preferences/index.js";
export { createPreferences, PreferencesError } from "../preferences/index.js";
export {
  decodeIdentifierRef,
  decodeRef,
  encodeIdentifierRef,
  encodeRef,
  RefError,
} from "../refs.js";
export type {
  Search,
  SearchPage,
  SearchQuery,
  SearchResult,
  UseSearchResult,
} from "../search/index.js";
export type {
  OnlineOption,
  Profile,
  Provenance,
  SuiteClient,
  SuiteSdkAdapters,
  SuiteStorage,
} from "./connection.js";
export type {
  Listing,
  ReadState,
  UseCapabilitiesResult,
  UseContainerResult,
  UseProfileResult,
  UseResourceResult,
  UseStorageResult,
  UseSubscriptionOptions,
} from "./hooks.js";
export {
  useCapabilities,
  useClientId,
  useContainer,
  useOutbox,
  usePreferencesStore,
  useProfile,
  useResource,
  useSearch,
  useSession,
  useStorage,
  useSubscription,
  useTypeIndex,
} from "./hooks.js";
export type {
  Account,
  ClientId,
  Session,
  SuiteSdkConfigProps,
  SuiteSdkManagerProps,
  SuiteSdkProviderProps,
} from "./provider.js";
export { SuiteSdkProvider } from "./provider.js";
