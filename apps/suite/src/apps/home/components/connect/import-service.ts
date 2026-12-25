// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  createFetchPodWriter,
  createSessionPrivateDestinationChecks,
  type ExportMatch,
  type ImportFile,
  type ImportReport,
  type NormalisedDoc,
  openArchiveMember,
  type PodWriter,
  PrivateDestinationError,
  type RecordCounts,
  type TokenSet,
} from "@jeswr/pod-connectors";
import { MAX_APPLE_HEALTH_BYTES } from "@jeswr/pod-connectors/adapters/apple-health";
import type { PodSession } from "../../../../lib/session/pod-session";
import type {
  ConnectionAction,
  ConnectionMode,
  ConnectorConnection,
} from "../../lib/connect/connection-state";
import { withConnectorLock } from "../../lib/connect/import-lock";

/** A sign-in that expired while waiting for another sync; nothing was recorded. */
export class SignInExpiredError extends Error {
  constructor() {
    super("Sign in again.");
    this.name = "SignInExpiredError";
  }
}

/** Tokens within this margin of expiry are treated as expired. */
export const TOKEN_EXPIRY_MARGIN_MS = 60_000;

/** Whether a run can start with this token: unexpired (with margin) or refreshable. */
export function tokenStillUsable(token: TokenSet, canRefresh: boolean, now = Date.now()): boolean {
  return (
    token.expiresAt === undefined ||
    token.expiresAt - now > TOKEN_EXPIRY_MARGIN_MS ||
    (canRefresh && !!token.refreshToken)
  );
}

export interface SavedImportHooks<Auth> {
  /** Another sync of this connector holds the reservation; this one is waiting. */
  readonly onWait?: () => void;
  /** Checked inside the reservation; false stops with SignInExpiredError before recording. */
  readonly usable?: (auth: Auth) => boolean;
}

/** What a run reports. Runs that write through another app's importer count for themselves. */
export type SavedImportReport = Pick<ImportReport, "cursor" | "skipped"> &
  (
    | Pick<ImportReport, "written" | "records">
    | { readonly added: number; readonly already?: number }
  );
/** What a run did with the films, trips or messages in it, whoever wrote them. */
export const recordsOf = (report: SavedImportReport): RecordCounts =>
  "written" in report
    ? (report.records ?? { added: report.written.length, updated: 0, unchanged: 0 })
    : { added: report.added, updated: 0, unchanged: report.already ?? 0 };

/** Read the current checkpoint only after acquiring the reservation, and persist
 * every outcome before releasing it. update must read durable state, not React state.
 * authorize (source sign-in) runs first, outside the reservation: it has no deadline,
 * so an unfinished sign-in never blocks another tab's import of this connector, and an
 * abandoned sign-in never marks a service as incompletely synced. A sign-in that is no
 * longer usable once the reservation is held (it expired while waiting) records nothing. */
export async function runSavedImport<Report extends SavedImportReport, Auth = undefined>(
  storage: string,
  id: string,
  mode: ConnectionMode,
  signal: AbortSignal,
  update: (action: ConnectionAction) => ConnectorConnection,
  run: (cursor: string | undefined, connection: ConnectorConnection, auth: Auth) => Promise<Report>,
  authorize?: () => Promise<Auth>,
  hooks: SavedImportHooks<Auth> = {},
): Promise<Report> {
  signal.throwIfAborted();
  const auth = authorize ? await authorize() : (undefined as Auth);
  signal.throwIfAborted();
  // Only checkpoint -> run -> persist holds the reservation.
  return withConnectorLock(
    storage,
    id,
    signal,
    async () => {
      if (hooks.usable && !hooks.usable(auth)) throw new SignInExpiredError();
      const connection = update({ type: "start", at: new Date().toISOString(), mode });
      try {
        const result = await run(mode !== "demo" ? connection.cursor : undefined, connection, auth);
        signal.throwIfAborted();
        update({
          type: "success",
          at: new Date().toISOString(),
          added: recordsOf(result).added,
          skipped: result.skipped ?? 0,
          cursor: result.cursor,
        });
        return result;
      } catch (error) {
        const privacyRefused =
          error instanceof PrivateDestinationError && error.phase === "after-write";
        update({ type: signal.aborted && !privacyRefused ? "incomplete" : "error" });
        throw error;
      }
    },
    hooks.onWait,
  );
}

export function fetchWithSignal(transport: typeof fetch, signal: AbortSignal): typeof fetch {
  return (input, init) => {
    signal.throwIfAborted();
    const signals = [signal];
    if (input instanceof Request) signals.push(input.signal);
    if (init?.signal) signals.push(init.signal);
    return transport(input, { ...init, signal: AbortSignal.any(signals) });
  };
}

function streamWithSignal(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  let stop: () => void;
  const cleanup = () => signal.removeEventListener("abort", stop);
  return new ReadableStream({
    start(controller) {
      stop = () => {
        controller.error(signal.reason);
        void reader.cancel(signal.reason).catch(() => {});
        cleanup();
      };
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    },
    async pull(controller) {
      try {
        signal.throwIfAborted();
        const next = await reader.read();
        signal.throwIfAborted();
        if (next.done) {
          cleanup();
          controller.close();
        } else controller.enqueue(next.value);
      } catch (error) {
        cleanup();
        controller.error(error);
      }
    },
    cancel(reason) {
      cleanup();
      return reader.cancel(reason);
    },
  });
}

/** Native file/range streams also abort, including a reader waiting for bytes. */
export function fileWithSignal(file: File, signal: AbortSignal): ImportFile {
  return {
    name: file.name,
    size: file.size,
    type: file.type,
    text: async () => {
      signal.throwIfAborted();
      const text = await file.text();
      signal.throwIfAborted();
      return text;
    },
    stream: () => streamWithSignal(file.stream(), signal),
    slice: (start, end) => ({
      stream: () => streamWithSignal(file.slice(start, end).stream(), signal),
    }),
  };
}

export interface OpenedFile {
  /** The file's own name, without its folders. */
  readonly name: string;
  readonly file: ImportFile;
}
/** What to read: the chosen file, or each recognised file inside a chosen ZIP. */
export async function openMatched(
  file: File,
  match: ExportMatch,
  signal: AbortSignal,
): Promise<OpenedFile[]> {
  const source = fileWithSignal(file, signal);
  const members = match.members ?? (match.member === undefined ? [] : [match.member]);
  if (!members.length) return [{ name: file.name, file: source }];
  return Promise.all(
    members.map(async (member) => {
      const opened = await openArchiveMember(
        source,
        member,
        ...(match.adapterId === "apple-health" ? [MAX_APPLE_HEALTH_BYTES] : []),
      );
      return { name: opened.name, file: opened };
    }),
  );
}

/** The same package writer is used by the UI and demo-pod integration tests.
 * Cancellation stops new writes. A dispatched private write still gets confirmed. */
export function createImportWriter(
  session: Pick<PodSession, "webId" | "storageUrl" | "fetch">,
  adapterId: string,
  signal: AbortSignal,
  onWrite: (url: string, doc: NormalisedDoc, etag?: string) => void = () => {},
): PodWriter {
  const profile = new URL(session.webId);
  profile.hash = "";
  return {
    ...createFetchPodWriter({
      adapterId,
      webId: session.webId,
      profileDocumentUrl: profile.href,
      podRoot: session.storageUrl,
      fetch: session.fetch,
      ...createSessionPrivateDestinationChecks({
        ...session,
        signal,
      }),
      signal,
    }),
    onWriteAccepted: onWrite,
  };
}

/** Whether a stored file is exactly the sample that this browser wrote. */
export const untouchedSample =
  ({ demoVersions = {} }: Pick<ConnectorConnection, "demoVersions">) =>
  (url: string, etag: string | null): boolean =>
    etag !== null && Object.hasOwn(demoVersions, url) && demoVersions[url] === etag;

/**
 * Many pods give a file's version only when it is read. Ask straight after a sample run, and only
 * for the files that run wrote: an older one may have been edited since.
 */
export async function readVersions(
  writer: Pick<PodWriter, "read">,
  written: ReadonlyMap<string, string>,
): Promise<Record<string, string>> {
  const versions: Record<string, string> = {};
  for (const [url, slug] of written) {
    const etag = (await writer.read(slug))?.etag;
    if (etag) versions[url] = etag;
  }
  return versions;
}
