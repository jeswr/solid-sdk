// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  createSourceAuth,
  type ExportMatch,
  fileAdapterById,
  type ImportFile,
  type ImportProgress,
  type ImportReport,
  type IntegrationAdapter,
  openArchiveMember,
  PrivateDestinationError,
  runFileImport,
  runImport,
  type SourceAuth,
  type TokenSet,
} from "@jeswr/pod-connectors";
import { MAX_APPLE_HEALTH_BYTES } from "@jeswr/pod-connectors/adapters/apple-health";
import { useEffect, useRef, useState } from "react";
import type { PodSession } from "../../../../lib/session/pod-session";
import { type ConnectorEntry, DEMO_CONNECTOR } from "../../lib/connect/catalogue";
import type { ConnectionMode, ConnectorConnection } from "../../lib/connect/connection-state";
import type { SavedLinksResult } from "../../lib/connect/saved-links";
import type { StatementTarget } from "../../lib/connect/statement";
import type { DataCategory } from "../../lib/model/domains";
import type { useConnectors } from "../../state/connectors";
import { domainForWrittenDocument } from "./completion";
import {
  addedCount,
  createImportWriter,
  fetchWithSignal,
  fileWithSignal,
  runSavedImport,
  SignInExpiredError,
  tokenStillUsable,
} from "./import-service";
import { login, sourceFetch } from "./oauth-login";
import { withSelectedScopes } from "./scopes";

/** Abort reason when the connection drops: the user did not cancel. */
class WentOffline extends Error {
  constructor() {
    super("The connection was lost.");
    this.name = "AbortError";
  }
}

/** What the person asked for. */
export type ImportRequest =
  | { readonly kind: "file"; readonly file: File; readonly match: ExportMatch }
  | {
      readonly kind: "statement";
      readonly targets: readonly StatementTarget[];
      readonly skipped: number;
    }
  | {
      readonly kind: "live";
      readonly adapter: IntegrationAdapter;
      readonly scopes: readonly string[];
    }
  /** The key is held by the running import alone, and forgotten with it. */
  | { readonly kind: "token"; readonly adapter: IntegrationAdapter; readonly token: string }
  | { readonly kind: "sample"; readonly adapter: IntegrationAdapter };

export type ImportPhase = "idle" | "waiting" | "running" | "done" | "error" | "cancelled";

export interface ImportOutcome {
  readonly added: number;
  /** Items the pod already had. */
  readonly already: number;
  readonly skipped: number;
  readonly warnings: readonly string[];
  readonly unsupported: boolean;
  readonly domains: readonly DataCategory[];
}

const modeOf = (request: ImportRequest): ConnectionMode =>
  request.kind === "sample"
    ? "demo"
    : request.kind === "file" || request.kind === "statement"
      ? "file"
      : "live";

/** The file an adapter reads: the chosen one, or the recognised file inside a chosen ZIP. */
async function importedFile(file: File, match: ExportMatch, signal: AbortSignal) {
  const source: ImportFile = fileWithSignal(file, signal);
  return match.member
    ? openArchiveMember(
        source,
        match.member,
        ...(match.adapterId === "apple-health" ? [MAX_APPLE_HEALTH_BYTES] : []),
      )
    : source;
}

type RunReport =
  | ImportReport
  | {
      readonly added: number;
      readonly already: number;
      readonly skipped: number;
    };

/** One service's imports: runs one at a time, records each, and says how it is going. */
export function useImport(
  session: PodSession,
  entry: ConnectorEntry,
  online: boolean,
  update: ReturnType<typeof useConnectors>[1],
) {
  const [phase, setPhase] = useState<ImportPhase>("idle");
  const [progress, setProgress] = useState<ImportProgress>();
  const [written, setWritten] = useState(0);
  const [outcome, setOutcome] = useState<ImportOutcome>();
  const [failure, setFailure] = useState<unknown>();
  const [blockedHref, setBlockedHref] = useState<string>();
  const [popupClosed, setPopupClosed] = useState(false);
  const [notice, setNotice] = useState("");
  // Signed in (or no sign-in needed) but another sync of this connector holds the reservation.
  const [waitingForLock, setWaitingForLock] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!online) controller.current?.abort(new WentOffline());
  }, [online]);

  async function start(request: ImportRequest) {
    if (controller.current || !navigator.onLine) return;
    const abort = new AbortController();
    controller.current = abort;
    const { signal } = abort;
    const mode = modeOf(request);
    setFailure(undefined);
    setOutcome(undefined);
    setBlockedHref(undefined);
    setPopupClosed(false);
    setNotice("");
    setWritten(0);
    setProgress(undefined);
    setWaitingForLock(false);
    const signIn = request.kind === "live" ? request.adapter.oauth : undefined;
    setPhase(signIn ? "waiting" : "running");
    const domainsByResource = new Map<string, DataCategory>();
    let started = false;
    let signedIn = false;
    let token: TokenSet | undefined;
    const onProgress = (value: ImportProgress) => {
      signal.throwIfAborted();
      setProgress(value);
    };
    const writerFor = (connection: ConnectorConnection) =>
      createImportWriter(
        session,
        entry.id,
        signal,
        (url, doc) => {
          if (doc.slug === "_provenance.ttl") return;
          update(entry.id, { type: "written", url });
          const domain = domainForWrittenDocument(doc);
          if (domain) domainsByResource.set(url, domain);
          else domainsByResource.delete(url);
          // Progress counts successful documents until the runner supplies item counts.
          setWritten((count) => count + 1);
        },
        mode === "demo" ? [] : connection.demoResourceUrls,
      );
    const run = async (
      cursor: string | undefined,
      connection: ConnectorConnection,
      sourceAuth: SourceAuth | undefined,
    ): Promise<RunReport> => {
      if (request.kind === "statement") {
        const { importStatementParts } = await import("../../lib/connect/statement");
        const result = await importStatementParts(session, request.targets, signal, (done, total) =>
          onProgress({ label: "Saving your transactions…", done, total }),
        );
        return { ...result, skipped: request.skipped };
      }
      if (request.kind === "file") {
        const file = await importedFile(request.file, request.match, signal);
        if (entry.id === "pocket") return addSavedLinks(session, file, signal, onProgress);
        const adapter = fileAdapterById(entry.id);
        if (!adapter) throw new Error("This service has no file import.");
        return runFileImport({
          adapter,
          file,
          podWriter: writerFor(connection),
          onProgress,
          ...(cursor ? { cursor } : {}),
          signal,
        });
      }
      return runImport({
        adapter:
          request.kind === "live"
            ? withSelectedScopes(request.adapter, request.scopes)
            : request.adapter,
        mode: mode === "demo" ? "demo" : "live",
        ...(mode === "demo" ? { demoAgent: DEMO_CONNECTOR } : {}),
        ...(sourceAuth ? { sourceAuth } : {}),
        podWriter: writerFor(connection),
        // Demo replays complete fixtures; live resumes the successful checkpoint.
        ...(cursor ? { cursor } : {}),
        onProgress,
        // Cancel also ends waits between source requests (rate-limit backoff).
        signal,
      });
    };
    const transport = fetchWithSignal(sourceFetch, signal);
    // Sign in before the run is recorded: abandoning sign-in is not a sync attempt.
    const authorize = async (): Promise<SourceAuth | undefined> => {
      if (request.kind === "token")
        return createSourceAuth(
          entry.id,
          request.adapter,
          { accessToken: request.token, tokenType: "bearer" },
          transport,
        );
      if (request.kind !== "live" || !signIn) return undefined;
      const { adapter, scopes } = request;
      const config = { ...signIn, scopes };
      const signedInToken = await login(entry.id, config, signal, setBlockedHref, () =>
        setPopupClosed(true),
      );
      token = signedInToken;
      signedIn = true;
      signal.throwIfAborted();
      // Signed in: what remains (waiting for another tab's sync, then importing) is the sync
      // itself, cancellable from the Importing panel.
      setBlockedHref(undefined);
      setPopupClosed(false);
      setPhase("running");
      return (
        adapter.createSourceAuth?.(config, signedInToken, transport) ??
        createSourceAuth(entry.id, adapter, signedInToken, transport)
      );
    };
    try {
      const result = await runSavedImport<RunReport, SourceAuth | undefined>(
        session.storageUrl,
        entry.id,
        mode,
        signal,
        (action) => update(entry.id, action),
        (cursor, connection, sourceAuth) => {
          started = true;
          signal.throwIfAborted();
          setWaitingForLock(false);
          setBlockedHref(undefined);
          setPhase("running");
          return run(cursor, connection, sourceAuth);
        },
        authorize,
        {
          onWait: () => setWaitingForLock(true),
          // A token can expire while another sync holds the reservation; only adapters with
          // their own source auth refresh it.
          usable: () =>
            !token ||
            tokenStillUsable(token, request.kind === "live" && !!request.adapter.createSourceAuth),
        },
      );
      const domains = new Map<string, DataCategory>();
      if ("written" in result)
        for (const { url } of result.written) {
          const domain = domainsByResource.get(url);
          if (domain) domains.set(domain.id, domain);
        }
      setOutcome({
        added: addedCount(result),
        already: "already" in result ? result.already : 0,
        skipped: result.skipped ?? 0,
        warnings: "written" in result ? (result.warnings ?? []) : [],
        unsupported: "written" in result && !!result.unsupported?.length,
        domains: [...domains.values()],
      });
      setPhase("done");
    } catch (error) {
      const offline = signal.reason instanceof WentOffline;
      if (error instanceof SignInExpiredError) {
        // Nothing was recorded; the page offers a fresh sign-in.
        setPhase("idle");
        setNotice(
          `Your ${entry.name} sign-in expired while another sync finished. Sign in again to sync.`,
        );
      } else if (signal.aborted && !started) {
        // Nothing was imported or recorded: return to the start.
        setPhase("idle");
        setNotice(
          signIn && !signedIn
            ? offline
              ? `Sign-in to ${entry.name} stopped because you went offline.`
              : `Sign-in to ${entry.name} cancelled.`
            : offline
              ? "Sync stopped before it started because you went offline."
              : "Sync cancelled before it started.",
        );
      } else {
        setFailure(error);
        const privacyRefused =
          error instanceof PrivateDestinationError && error.phase === "after-write";
        setPhase(signal.aborted && !privacyRefused ? "cancelled" : "error");
      }
    } finally {
      controller.current = null;
    }
  }

  function reset() {
    setPhase("idle");
    setOutcome(undefined);
    setBlockedHref(undefined);
    setNotice("");
  }

  return {
    phase,
    progress,
    written,
    outcome,
    failure,
    blockedHref,
    popupClosed,
    notice,
    waitingForLock,
    start,
    reset,
    cancel: () => controller.current?.abort(),
  };
}

/** Pocket links become bookmarks in Bookmarks, opened the way that app opens it. */
async function addSavedLinks(
  session: PodSession,
  file: ImportFile,
  signal: AbortSignal,
  onProgress: (value: ImportProgress) => void,
): Promise<SavedLinksResult> {
  const [{ importSavedLinks }, { openBookmarks }] = await Promise.all([
    import("../../lib/connect/saved-links"),
    import("../../lib/connect/open-bookmarks"),
  ]);
  return importSavedLinks(await openBookmarks(session, signal), file, signal, (done, total) =>
    onProgress({ label: "Saving your links…", done, total }),
  );
}
