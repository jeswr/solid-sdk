// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * The Tier-C **file-import** runner — the second place integration data enters
 * the pod, beside the OAuth `import-runner`. It deliberately reuses the same
 * write stack (no parallel fork):
 *
 *   adapter.importFile(file, ctx) → ctx.write(doc) → pod-data.writeResource
 *   …then ensureTypeRegistrations so the data appears under "My data".
 *
 * Where the OAuth path pulls JSON from a platform API, a Tier-C adapter parses
 * a file the user uploaded from the platform's official data export (Netflix
 * viewing CSV, ChatGPT conversations.json, …). Everything after parsing —
 * deterministic slugs under `<podRoot>integrations/<id>/`, idempotent
 * overwrite, type-index registration, the WrittenDoc/category report — is
 * identical to the OAuth runner.
 *
 * Security: the uploaded file is fully untrusted. We only decode text
 * (the parser never `eval`s, never builds a URL to fetch with the user's auth);
 * parsed values become inert RDF literals. We cap the file size and the number
 * of rows so a hostile or accidental multi-GB export can't exhaust memory or
 * write an unbounded pod document. Writes are confined to the adapter's own
 * container under the user's pod root (the slug-escape guard below).
 */
import { abortablePodWriter, unlessAborted } from "./abort.js";
import { DamagedExportError, IntegrationSyncError, PrivateDestinationError } from "./errors.js";
import type { ImportReport } from "./import-runner.js";
import { createImportSession, type StoredRecordOptions } from "./import-session.js";
import { type PageSession, pagedContext } from "./paged.js";
import type {
  BinaryDoc,
  ConnectorStateOptions,
  ImportContext,
  ImportOutcome,
  ImportProgress,
  IntegrationMetadata,
  NormalisedDoc,
  PodWriter,
  VocabMap,
  WriteConditions,
  WrittenBinary,
  WrittenDoc,
} from "./types.js";

/**
 * Hard caps for untrusted uploads, including large Apple Health exports.
 * Streaming bounds input buffering; the row cap bounds RDF snapshot size.
 */
export const MAX_FILE_BYTES = 64 * 1024 * 1024; // 64 MiB
export const MAX_ROWS = 100_000;

/** A subset of the browser `File` API the parsers actually need (test-friendly). */
export interface ImportFile {
  readonly name: string;
  readonly size: number;
  /** The file type hint from the browser (may be empty / unreliable). */
  readonly type: string;
  /** Decode the file as UTF-8 text. */
  text(): Promise<string>;
  /** Streaming file bytes (native browser File/Blob API). Preferred when supplied. */
  stream?(): ReadableStream<Uint8Array>;
  /** Reopenable byte range [start, end), required for ZIP archives (native File/Blob). */
  slice?(start: number, end: number): { stream(): ReadableStream<Uint8Array> };
}

/** What a file-import adapter hands the runner to write (mirrors the OAuth ctx). */
export interface FileImportContext {
  /** Host-owned checkpoint for adapters that support bounded file batches. */
  readonly cursor?: string;
  /** Importing user's WebID, supplied by the host's PodWriter. */
  readonly webId?: string;
  /** Resolve a slug to the absolute pod URL it will be written at (for fragment IRIs). */
  resolve(slug: string): string;
  /** Read existing RDF, retaining write preconditions (as on ImportContext). */
  read: ImportContext["read"];
  releaseRead?: ImportContext["releaseRead"];
  /** Serialise + PUT a normalised document into the pod. */
  write(doc: NormalisedDoc, conditions?: WriteConditions): Promise<WrittenDoc>;
  /** Store a non-RDF resource (see `ImportContext.writeBinary`). */
  writeBinary(doc: BinaryDoc): Promise<WrittenBinary>;
  /** Delete a resource (see `ImportContext.remove`). */
  remove: ImportContext["remove"];
  /** Report progress to the UI. */
  progress(p: ImportProgress): void;
  /** Count a malformed or oversized source record omitted by the adapter. */
  skip(): void;
  /** Shared row cap so adapters bound their own loops consistently. */
  readonly maxRows: number;
  /** The run's cancellation signal (see `RunFileImportOptions.signal`). */
  readonly signal?: AbortSignal;
  /** For `pagedContext`, not for adapters. */
  readonly pages?: PageSession;
}

/**
 * A Tier-C adapter: catalog metadata, the file types it accepts, and a parser
 * that turns one uploaded export file into pod documents via `ctx.write`.
 */
export interface FileImportAdapter {
  readonly vocabMap?: VocabMap;
  readonly metadata: IntegrationMetadata;
  /**
   * The `accept` attribute for the file input (e.g. `".csv,text/csv"`). Honest
   * about the files the adapter actually reads, including supported archives.
   */
  readonly accept: string;
  /**
   * The adapter's documents are lists that can outgrow one document (years of messages or
   * viewings): `ctx` keeps each in as many pages as it needs. See `paged.ts`.
   */
  readonly paged?: boolean;
  /** Adapter enforces streaming byte caps itself; bypass the whole-upload cap. */
  readonly streaming?: boolean;
  /**
   * Human guidance shown above the picker — exactly which file to select,
   * including any "unzip first and choose X" step for archive exports.
   */
  readonly fileHint: string;
  /**
   * The platform's own "download your data" page, rendered as a prominent
   * external link on the connect screen. **Absent** when there is no single
   * web URL to send the user to (in-app exports like WhatsApp/Apple Health,
   * or bank-specific statement downloads) — the UI must handle absence.
   * The `fileHint` still carries the which-file guidance either way.
   */
  readonly exportUrl?: string;
  /** Parse the uploaded file and write normalised documents. */
  importFile(file: ImportFile, ctx: FileImportContext): Promise<void | FileImportOutcome>;
}

export interface FileImportOutcome extends Pick<ImportOutcome, "skipped" | "cursor" | "errors"> {
  readonly unsupported?: readonly string[];
  /** Fixed diagnostics for bounded or partial file imports. */
  readonly warnings?: readonly string[];
}

export interface RunFileImportOptions extends ConnectorStateOptions, StoredRecordOptions {
  adapter: FileImportAdapter;
  cursor?: string;
  file: ImportFile;
  podWriter: PodWriter;
  onProgress?: (p: ImportProgress) => void;
  /**
   * Cancels the run, exactly as `RunImportOptions.signal` does for OAuth imports: once it
   * aborts, the runner starts no further Pod read or write, progress report, Type Index
   * registration or provenance write, and rejects with its reason. The check runs at the
   * PodWriter boundary, immediately before each port call, so a cancel during a pending read
   * still stops the write that follows. Pass the same signal to `createFetchPodWriter`.
   * A cancelled run advances no state. Dispatched private writes finish and run confirmation
   * before observing cancellation. A refusal still gets independent cleanup and reports the
   * privacy error.
   */
  signal?: AbortSignal;
}

/**
 * Run one file import end-to-end: validate the upload, let the adapter parse +
 * write, then ensure type-index registrations. Returns the same
 * {@link ImportReport} shape the OAuth runner does, so the UI is shared.
 */
export async function runFileImport(opts: RunFileImportOptions): Promise<ImportReport> {
  const { adapter, file } = opts;
  const id = adapter.metadata.id;

  if (!adapter.streaming && file.size > MAX_FILE_BYTES) {
    throw new IntegrationSyncError(
      id,
      `That file is ${formatBytes(file.size)} — larger than the ${formatBytes(MAX_FILE_BYTES)} import limit. Please split the export.`,
    );
  }

  // Cancellation is enforced at the writer boundary, as in runImport: session-internal reads
  // and writes (including finalisation's provenance read and write) cannot slip past a cancel.
  const signal = opts.signal;
  const checked = <A extends unknown[], R>(step: (...args: A) => Promise<R>) =>
    unlessAborted(signal, step);
  const podWriter = abortablePodWriter(opts.podWriter, signal);
  signal?.throwIfAborted();
  const session = createImportSession(
    podWriter,
    id,
    `urn:solid:connector:${encodeURIComponent(id)}:export`,
    opts,
    adapter.vocabMap,
  );
  let skipped = 0;
  try {
    let removed = false;
    const context: FileImportContext = {
      webId: opts.podWriter.webId,
      maxRows: MAX_ROWS,
      cursor: opts.cursor ?? opts.state?.cursor,
      resolve: (slug) => opts.podWriter.resolve(slug),
      progress: (p) => {
        signal?.throwIfAborted();
        opts.onProgress?.(p);
      },
      read: checked(session.read),
      releaseRead: session.releaseRead,
      skip: () => skipped++,
      write: checked(session.write),
      writeBinary: checked(session.writeBinary),
      remove: checked(async (...args: Parameters<ImportContext["remove"]>) => {
        await session.remove(...args);
        removed = true;
      }),
      signal,
      pages: session.pages,
    };
    const outcome = await adapter.importFile(file, adapter.paged ? pagedContext(context) : context);
    await session.waitForPrivateWrites();
    signal?.throwIfAborted();
    skipped += outcome?.skipped ?? 0;
    if (
      session.written.length === 0 &&
      !removed &&
      !outcome?.skipped &&
      !outcome?.unsupported?.length &&
      !outcome?.warnings?.length &&
      !outcome?.cursor
    ) {
      throw new IntegrationSyncError(
        id,
        "No importable records were found in that file. Double-check you selected the right export file.",
      );
    }
    const { indexUrl } = await session.registerTypes();
    signal?.throwIfAborted();
    await session.finish();
    // A cancel during the final provenance write is still a cancel: never report success.
    signal?.throwIfAborted();
    const state = session.state({ skipped, cursor: outcome?.cursor });
    opts.onState?.(state);
    return {
      adapterId: id,
      mode: "live",
      written: session.written,
      records: session.records(),
      categories: [...new Set(session.written.map((w) => w.category))],
      indexUrl,
      skipped: skipped || undefined,
      state,
      unsupported: outcome?.unsupported,
      warnings: outcome?.warnings,
      cursor: state.cursor,
      errors: outcome?.errors,
    };
  } catch (error) {
    try {
      await session.waitForPrivateWrites();
    } catch (refusal) {
      session.release();
      throw refusal;
    }
    // Partial writes already link to this run. Record it when storage is available and the
    // run was not cancelled, preserving the original failure if the provenance write fails.
    // A cancelled run starts no further Pod I/O (documented on RunImportOptions.signal).
    if (signal?.aborted) session.release();
    else
      try {
        await session.finish();
      } catch (provenanceError) {
        // A refused provenance write can expose data even when the adapter already failed.
        if (
          provenanceError instanceof PrivateDestinationError &&
          provenanceError.phase === "after-write"
        )
          throw provenanceError;
      }
    if (error instanceof PrivateDestinationError && error.phase === "after-write") throw error;
    opts.onState?.(session.state());
    // A cancel can surface as an adapter or write error; callers match the abort reason.
    if (signal?.aborted) throw signal.reason;
    if (error instanceof DamagedExportError)
      throw new IntegrationSyncError(
        id,
        "This file is damaged, or it didn't finish downloading. Get it again, then add the new one.",
        { cause: error },
      );
    throw error;
  }
}

/** Only ever given the 64 MiB limit or a larger upload size. */
function formatBytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}
