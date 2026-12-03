// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter)
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import {
  createPodClient,
  isAuxiliaryResource,
  type StorageClient,
  StorageError,
} from "@jeswr/storage-client";
import { entities } from "./generated/model.js";

const CONTENT_TYPE = "text/turtle";
const MAX_DOCUMENT_BYTES = 16 * 1024;
const MAX_TEXT_LENGTH = 1024;
const TIMEOUT_MS = 10_000;

export interface LocalCheckpoint {
  readonly value: number;
  readonly commitment: string;
}

export interface ExpectedCounter {
  readonly value: number;
  readonly etag: string | null;
}

export interface CounterSnapshot extends LocalCheckpoint {
  readonly etag: string;
  readonly writer: string;
  readonly updatedAt: Date;
}

export interface CounterVerificationOptions {
  readonly expectedWriter?: string;
}

export type CounterCheck =
  | {
      readonly status: "in-sync" | "local-behind" | "local-ahead";
      readonly remote: CounterSnapshot;
    }
  | { readonly status: "missing" | "unverifiable" };

export interface PodMonotonicCounter {
  read(): Promise<CounterSnapshot | null>;
  check(local: LocalCheckpoint, options?: CounterVerificationOptions): Promise<CounterCheck>;
  probeConditionalWrites(): Promise<void>;
  advance(
    expected: ExpectedCounter,
    next: LocalCheckpoint,
    options?: CounterVerificationOptions,
  ): Promise<void>;
}

export type PodMonotonicCounterOptions = {
  readonly url: string;
  readonly writer: string;
  readonly clock?: () => Date;
} & (
  | { readonly storage: StorageClient }
  | { readonly fetch: typeof fetch; readonly storageRoot: string }
);

export class CounterConflictError extends Error {
  constructor() {
    super("The pod counter changed. Re-read before deciding how to proceed.");
    this.name = "CounterConflictError";
  }
}

export class CounterUnverifiableError extends Error {
  constructor() {
    super("Could not verify the pod counter");
    this.name = "CounterUnverifiableError";
  }
}

function isCounterValue(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function isCommitment(commitment: string): boolean {
  return (
    typeof commitment === "string" &&
    commitment.length <= MAX_TEXT_LENGTH &&
    commitment.isWellFormed() &&
    /\S/u.test(commitment)
  );
}

function isWriter(writer: string): boolean {
  if (!isSafeAbsoluteIri(writer) || writer.length > MAX_TEXT_LENGTH || !writer.isWellFormed()) {
    return false;
  }
  const { username, password } = new URL(writer);
  return username === "" && password === "";
}

function isStrongEtag(etag: string | null): etag is string {
  return typeof etag === "string" && /^"[!#-~\u0080-\u00ff]*"$/u.exec(etag)?.[0] === etag;
}

function isPreconditionFailure(error: unknown): boolean {
  return error instanceof StorageError && error.status === 412;
}

async function requirePreconditionFailure(write: Promise<unknown>): Promise<void> {
  try {
    await write;
  } catch (error) {
    if (isPreconditionFailure(error)) return;
    throw error;
  }
  throw new CounterUnverifiableError();
}

function counterUrl(input: string): URL {
  const url = URL.parse(input);
  if (
    !url ||
    url.href !== input ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    /[?#]/u.test(input) ||
    url.pathname.endsWith("/") ||
    isAuxiliaryResource(input)
  ) {
    throw new TypeError("The counter must have a canonical Solid resource URL");
  }
  return url;
}

async function readSnapshot(
  storage: StorageClient,
  url: string,
  signal: AbortSignal,
): Promise<CounterSnapshot | null> {
  const response = await storage
    .read(url, {
      accept: CONTENT_TYPE,
      headers: { "Cache-Control": "no-cache, no-store" },
      maxBytes: MAX_DOCUMENT_BYTES,
      signal,
    })
    .catch((error: unknown) => {
      if (error instanceof StorageError && error.status === 404) return null;
      throw error;
    });
  if (!response) return null;
  const { etag, contentType } = response;
  if (
    response.status !== 200 ||
    response.url !== url ||
    response.kind !== "resource" ||
    isAuxiliaryResource(url, response) ||
    !isStrongEtag(etag) ||
    contentType?.split(";", 1)[0]?.trim().toLowerCase() !== CONTENT_TYPE
  ) {
    void response.body?.cancel().catch(() => {});
    throw new CounterUnverifiableError();
  }
  const data = await entities.Counter.parseDocument(url, await response.text(), contentType);
  signal.throwIfAborted();
  if (!data || !isCommitment(data.commitment) || !isWriter(data.writer)) {
    throw new CounterUnverifiableError();
  }
  const { position: value, writer, updatedAt, commitment } = data;
  return { value, writer, updatedAt, commitment, etag };
}

export async function createPodMonotonicCounter(
  options: PodMonotonicCounterOptions,
): Promise<PodMonotonicCounter> {
  const target = counterUrl(options.url);
  const { writer, clock = () => new Date() } = options;
  if (!isWriter(writer)) throw new TypeError("The counter writer must be a safe absolute IRI");
  const url = target.href;
  const parent = new URL(".", target).href;
  let storage: StorageClient;
  try {
    storage =
      "storage" in options
        ? options.storage
        : (
            await createPodClient({
              storage: options.storageRoot,
              fetch: options.fetch,
              signal: AbortSignal.timeout(TIMEOUT_MS),
            })
          ).storage;
    if (storage.protocol !== "solid") throw new CounterUnverifiableError();
  } catch {
    throw new CounterUnverifiableError();
  }

  let verified: boolean | undefined;
  let activeProbe: Promise<void> | undefined;

  const create = (targetUrl: string, body: string, signal: AbortSignal) =>
    storage.create(parent, body, { exactUrl: targetUrl, contentType: CONTENT_TYPE, signal });
  const write = (targetUrl: string, body: string, ifMatch: string, signal: AbortSignal) =>
    storage.write(targetUrl, body, { contentType: CONTENT_TYPE, ifMatch, signal });
  const serialize = (targetUrl: string, value: number, commitment: string, updatedAt: Date) =>
    entities.Counter.serialize(targetUrl, { position: value, commitment, writer, updatedAt });

  async function read(): Promise<CounterSnapshot | null> {
    try {
      return await readSnapshot(storage, url, AbortSignal.timeout(TIMEOUT_MS));
    } catch {
      throw new CounterUnverifiableError();
    }
  }

  async function probe(): Promise<void> {
    const marker = crypto.randomUUID();
    const scratch = new URL(`counter-probe-${marker}.ttl`, parent).href;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const at = new Date();
    const first = await serialize(scratch, 1, marker, at);
    const second = await serialize(scratch, 2, marker, at);
    const result = await create(scratch, first, signal);
    if (result.url !== scratch || !result.created) throw new CounterUnverifiableError();
    try {
      const initial = await readSnapshot(storage, scratch, signal);
      if (initial?.value !== 1 || initial.commitment !== marker)
        throw new CounterUnverifiableError();
      await requirePreconditionFailure(create(scratch, second, signal));
      await write(scratch, second, initial.etag, signal);
      const updated = await readSnapshot(storage, scratch, signal);
      if (updated?.value !== 2 || updated.commitment !== marker || updated.etag === initial.etag) {
        throw new CounterUnverifiableError();
      }
      await requirePreconditionFailure(write(scratch, first, initial.etag, signal));
      const final = await readSnapshot(storage, scratch, signal);
      if (final?.value !== 2 || final.commitment !== marker || final.etag !== updated.etag) {
        throw new CounterUnverifiableError();
      }
    } finally {
      // Delete only this probe's scratch data, with an observed validator. Cleanup is best effort.
      try {
        const cleanupSignal = AbortSignal.timeout(TIMEOUT_MS);
        const current = await readSnapshot(storage, scratch, cleanupSignal);
        if (current?.commitment === marker) {
          await storage.delete(scratch, { ifMatch: current.etag, signal: cleanupSignal });
        }
      } catch {
        // A failed cleanup can leave the isolated scratch resource behind.
      }
    }
  }

  return {
    read,
    async check({ value, commitment }, { expectedWriter } = {}) {
      if (
        !isCounterValue(value) ||
        (!isCommitment(commitment) && !(value === 0 && commitment === ""))
      ) {
        return { status: "unverifiable" };
      }
      try {
        const remote = await read();
        if (verified === false) return { status: "unverifiable" };
        if (remote === null) return { status: value === 0 ? "missing" : "unverifiable" };
        if (expectedWriter !== undefined && remote.writer !== expectedWriter)
          return { status: "unverifiable" };
        if (value > remote.value) return { status: "local-ahead", remote };
        if (value < remote.value || commitment !== remote.commitment) {
          return { status: "local-behind", remote };
        }
        return { status: "in-sync", remote };
      } catch {
        return { status: "unverifiable" };
      }
    },
    probeConditionalWrites() {
      if (activeProbe === undefined) {
        verified = false;
        activeProbe = probe()
          .then(
            () => {
              verified = true;
            },
            () => {
              throw new CounterUnverifiableError();
            },
          )
          .finally(() => {
            activeProbe = undefined;
          });
      }
      return activeProbe;
    },
    async advance({ value: expectedValue, etag }, { value, commitment }, { expectedWriter } = {}) {
      if (!isCounterValue(expectedValue) || !isCounterValue(value) || value !== expectedValue + 1) {
        throw new RangeError("A counter advance must be exactly one safe integer step");
      }
      if (!isCommitment(commitment)) throw new TypeError("Invalid checkpoint commitment");
      if (!verified || (etag === null ? expectedValue !== 0 : !isStrongEtag(etag))) {
        throw new CounterUnverifiableError();
      }
      const current = await read();
      if (expectedWriter !== undefined && current && current.writer !== expectedWriter)
        throw new CounterUnverifiableError();
      if (
        current === null ? etag !== null : current.value !== expectedValue || current.etag !== etag
      ) {
        throw new CounterConflictError();
      }
      try {
        const updatedAt = clock();
        if (!Number.isFinite(updatedAt.getTime())) throw new CounterUnverifiableError();
        const body = await serialize(url, value, commitment, updatedAt);
        if (!verified) throw new CounterUnverifiableError();
        const signal = AbortSignal.timeout(TIMEOUT_MS);
        if (etag === null) {
          const result = await create(url, body, signal);
          if (result.url !== url || !result.created) throw new CounterUnverifiableError();
        } else {
          await write(url, body, etag, signal);
        }
      } catch (error) {
        if (
          isPreconditionFailure(error) ||
          (error instanceof StorageError && error.code === "conflict")
        ) {
          throw new CounterConflictError();
        }
        throw new CounterUnverifiableError();
      }
    },
  };
}
