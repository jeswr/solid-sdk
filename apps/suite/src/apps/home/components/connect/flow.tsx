// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import {
  createSourceAuth,
  fileAdapterById,
  type ImportProgress,
  type ImportReport,
  PrivateDestinationError,
  runFileImport,
  runImport,
  type SourceAuth,
  type TokenSet,
} from "@jeswr/pod-connectors";
import { EmptyState, ErrorState, Progress } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useOnline } from "@/shell/lib/use-online";
import { ShellLink } from "@/shell/shell-link";
import { type ConnectorEntry, DEMO_CONNECTOR, destinationsFor } from "../../lib/connect/catalogue";
import type { ConnectionMode } from "../../lib/connect/connection-state";
import {
  addedCopy,
  connectorErrorCopy,
  progressCopy,
  scopeLabel,
  skippedCopy,
  stepCopy,
} from "../../lib/connect/copy";
import type { DataCategory } from "../../lib/model/domains";
import { useConnectors } from "../../state/connectors";
import { useHomeSession } from "../home-app";
import { domainHref } from "../home-sidebar";
import {
  BANK_PROBLEM_ID,
  BANK_STATEMENTS_ID,
  BankImportOptions,
  bankChoiceProblem,
  bankStatementsAdapter,
  DEFAULT_BANK_CHOICE,
} from "./bank-options";
import { domainForWrittenDocument } from "./completion";
import { entries, registry, spotifyAdapterFor } from "./config";
import {
  createImportWriter,
  fetchWithSignal,
  fileWithSignal,
  runSavedImport,
  SignInExpiredError,
  tokenStillUsable,
} from "./import-service";
import { login, sourceFetch } from "./oauth-login";
import { requiredScopesFor, withRequiredScopes, withSelectedScopes } from "./scopes";
import { ConnectorLogo, StatusBadge } from "./shared";
import { SpotifyClientSettings } from "./spotify-client";

/** Abort reason when the connection drops: the user did not cancel. */
class WentOffline extends Error {
  constructor() {
    super("The connection was lost.");
    this.name = "AbortError";
  }
}

export function ConnectFlow({ service }: { service: string }) {
  const session = useHomeSession();
  const [scope, setScope] = useState({ session, generation: 0 });
  if (scope.session !== session) setScope({ session, generation: scope.generation + 1 });
  // The server route has already validated the id against this same catalogue.
  const entry = entries.find((candidate) => candidate.id === service) as ConnectorEntry;
  return <ServiceFlow key={`${service}:${scope.generation}`} entry={entry} />;
}

function ServiceFlow({ entry }: { entry: ConnectorEntry }) {
  const session = useHomeSession();
  const [, update] = useConnectors(session.webId);
  const online = useOnline();
  const [personalClientId, setPersonalClientId] = useState("");
  const spotify = entry.id === "spotify";
  const [fileMode, setFileMode] = useState(
    entry.tier === "C" || (spotify && !registry.adapterById("spotify")?.oauth?.clientId),
  );
  const adapter = spotify ? spotifyAdapterFor(personalClientId) : registry.adapterById(entry.id);
  const fileAdapter = fileAdapterById(entry.id);
  const bank = entry.id === BANK_STATEMENTS_ID && !!fileAdapter;
  // The bank format and account label the user chose for the next file import.
  const [bankChoice, setBankChoice] = useState(DEFAULT_BANK_CHOICE);
  const bankProblem = bank ? bankChoiceProblem(bankChoice) : undefined;
  const metadata = fileMode ? fileAdapter?.metadata : adapter?.metadata;
  const scopes = fileMode ? [] : (metadata?.scopes ?? []);
  const [selected, setSelected] = useState<readonly string[]>(
    adapter?.metadata.scopes ?? metadata?.scopes ?? [],
  );
  const required = requiredScopesFor(entry.id);
  const selectedScopes = withRequiredScopes(entry.id, selected);
  const [step, setStep] = useState(1);
  const [phase, setPhase] = useState<
    "idle" | "waiting" | "running" | "done" | "error" | "cancelled"
  >("idle");
  const [progress, setProgress] = useState<ImportProgress>();
  const [written, setWritten] = useState(0);
  const [report, setReport] = useState<ImportReport>();
  const [importedDomains, setImportedDomains] = useState<readonly DataCategory[]>([]);
  const [failure, setFailure] = useState<unknown>();
  const [blockedHref, setBlockedHref] = useState<string>();
  const [popupClosed, setPopupClosed] = useState(false);
  const [notice, setNotice] = useState("");
  // Signed in (or no sign-in needed) but another sync of this connector holds the reservation.
  const [waitingForLock, setWaitingForLock] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // The heading of whichever step or result panel is showing; it takes focus when the
  // panel changes, because the control that changed it has just unmounted.
  const panelHeading = useRef<HTMLHeadingElement>(null);
  // Offline replaces the panels; this heading keeps a focus target mounted meanwhile.
  const offlineHeading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const wasOnline = useRef(online);
  const view = useRef(`${step}:${phase}`);
  const mode: ConnectionMode = fileMode
    ? "file"
    : spotify
      ? "live"
      : entry.status === "demo"
        ? "demo"
        : "live";
  const destinations = destinationsFor(entry.id);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  // Leaving stops an import part way.
  useEffect(() => (phase === "running" ? warnBeforeLeaving() : undefined), [phase]);
  useEffect(() => {
    if (!online) controller.current?.abort(new WentOffline());
    if (wasOnline.current === online) return;
    wasOnline.current = online;
    // The control that had focus was just replaced; never pull focus from elsewhere.
    const active = document.activeElement;
    if (active && active !== document.body && !page.current?.contains(active)) return;
    (online ? panelHeading : offlineHeading).current?.focus();
  }, [online]);
  useEffect(() => {
    // Compare views rather than counting effect runs, so a remount never steals focus.
    if (view.current === `${step}:${phase}`) return;
    view.current = `${step}:${phase}`;
    panelHeading.current?.focus();
  }, [step, phase]);

  async function start(file?: File) {
    if (running.current || !navigator.onLine || bankProblem) return;
    // Bank statements take the chosen format and label; Auto-detect is the default adapter.
    const importAdapter = bank && file ? bankStatementsAdapter(bankChoice) : fileAdapter;
    running.current = true;
    const abort = new AbortController();
    controller.current = abort;
    setFailure(undefined);
    setBlockedHref(undefined);
    setPopupClosed(false);
    setNotice("");
    setWritten(0);
    setImportedDomains([]);
    setProgress(undefined);
    setWaitingForLock(false);
    const oauth = mode === "live" ? adapter?.oauth : undefined;
    if (oauth) setPhase("waiting");
    else {
      // No sign-in: the sync itself starts now, on the Importing step.
      setStep(3);
      setPhase("running");
    }
    const domainsByResource = new Map<string, DataCategory>();
    let started = false;
    let signedIn = false;
    let token: TokenSet | undefined;
    try {
      const result = await runSavedImport(
        session.storageUrl,
        entry.id,
        mode,
        abort.signal,
        (action) => update(entry.id, action),
        async (cursor, connection, sourceAuth: SourceAuth | undefined) => {
          started = true;
          abort.signal.throwIfAborted();
          setWaitingForLock(false);
          setBlockedHref(undefined);
          setStep(3);
          setPhase("running");
          const writer = createImportWriter(
            session,
            entry.id,
            abort.signal,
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
          const onProgress = (value: ImportProgress) => {
            abort.signal.throwIfAborted();
            setProgress(value);
          };
          return mode === "file" && importAdapter && file
            ? await runFileImport({
                adapter: importAdapter,
                file: fileWithSignal(file, abort.signal),
                podWriter: writer,
                onProgress,
                ...(cursor ? { cursor } : {}),
                signal: abort.signal,
              })
            : await runImport({
                adapter: withSelectedScopes(adapter as NonNullable<typeof adapter>, selectedScopes),
                mode: mode === "demo" ? "demo" : "live",
                ...(mode === "demo" ? { demoAgent: DEMO_CONNECTOR } : {}),
                ...(sourceAuth ? { sourceAuth } : {}),
                podWriter: writer,
                // Demo replays complete fixtures; live resumes the successful checkpoint.
                ...(cursor ? { cursor } : {}),
                onProgress,
                // Cancel also ends waits between source requests (rate-limit backoff).
                signal: abort.signal,
              });
        },
        // Sign in before the run is recorded: abandoning sign-in is not a sync attempt.
        oauth && adapter
          ? async () => {
              const config = { ...oauth, scopes: selectedScopes };
              const signedInToken = await login(
                entry.id,
                config,
                abort.signal,
                setBlockedHref,
                () => setPopupClosed(true),
              );
              token = signedInToken;
              signedIn = true;
              abort.signal.throwIfAborted();
              // Signed in: what remains (waiting for another tab's sync, then importing) is
              // the sync itself, cancellable from the Importing panel.
              setBlockedHref(undefined);
              setPopupClosed(false);
              setStep(3);
              setPhase("running");
              const transport = fetchWithSignal(sourceFetch, abort.signal);
              return (
                adapter.createSourceAuth?.(config, signedInToken, transport) ??
                createSourceAuth(entry.id, adapter, signedInToken, transport)
              );
            }
          : undefined,
        {
          onWait: () => setWaitingForLock(true),
          // A token can expire while another sync holds the reservation; only adapters with
          // their own source auth refresh it.
          usable: () => !token || tokenStillUsable(token, !!adapter?.createSourceAuth),
        },
      );
      const completed = new Map<string, DataCategory>();
      for (const { url } of result.written) {
        const domain = domainsByResource.get(url);
        if (domain) completed.set(domain.id, domain);
      }
      setImportedDomains([...completed.values()]);
      setReport(result);
      setPhase("done");
    } catch (error) {
      const offline = abort.signal.reason instanceof WentOffline;
      if (error instanceof SignInExpiredError) {
        // Nothing was recorded; the sign-in panel offers a fresh sign-in.
        setStep(2);
        setPhase("idle");
        setNotice(
          `Your ${entry.name} sign-in expired while another sync finished. Sign in again to sync.`,
        );
      } else if (abort.signal.aborted && !started) {
        // Nothing was imported or recorded: return to the start panel.
        setStep(2);
        setPhase("idle");
        setNotice(
          oauth && !signedIn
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
        setPhase(abort.signal.aborted && !privacyRefused ? "cancelled" : "error");
      }
    } finally {
      running.current = false;
      controller.current = null;
    }
  }
  function retry() {
    setPhase("idle");
    setStep(1);
    setReport(undefined);
    setBlockedHref(undefined);
    setNotice("");
  }
  const total = progress?.total;
  // A popup can read as closed while still open (COOP), so this is a hint, not a verdict.
  const popupClosedCopy = "If you closed the sign-in window, choose Cancel.";
  const offlineCopy = "Connecting services needs a connection. Reconnect to connect services.";
  const offlinePrivacyWarning =
    phase === "error" &&
    failure instanceof PrivateDestinationError &&
    failure.phase === "after-write"
      ? connectorErrorCopy(failure, entry.name)
      : undefined;
  // One always-mounted live region; its text changes, so every outcome is announced.
  const announcement = !online
    ? [offlineCopy, offlinePrivacyWarning].filter(Boolean).join(" ")
    : phase === "waiting"
      ? popupClosed
        ? popupClosedCopy
        : `Waiting for ${entry.name}…`
      : phase === "running"
        ? waitingForLock
          ? `Waiting for another sync of ${entry.name} to finish`
          : !progress && !written
            ? "Starting sync…"
            : total !== undefined && progress
              ? stepCopy(progress.done, total)
              : progressCopy(written, undefined, "collections")
        : phase === "done" && report
          ? [
              addedCopy(
                report.state?.counts.items ?? report.written.length,
                importedDomains.map((domain) => domain.label).join(", ") || "your pod",
              ),
              skippedCopy(report.skipped ?? 0),
              ...(report.warnings ?? []),
            ]
              .filter(Boolean)
              .join(". ")
              .concat(".")
          : phase === "cancelled"
            ? "Last sync incomplete. Items already added are kept."
            : phase === "error"
              ? `${entry.name} sync didn't finish. ${connectorErrorCopy(failure, entry.name)}`
              : notice;
  return (
    <div className="hm-connect hm-connect-page" ref={page}>
      {/* Stays mounted across the offline swap so every change is announced. */}
      <p className="hm-connect-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {!online ? (
        <div className="hm-connect-offline">
          <AppHeading ref={offlineHeading} tabIndex={-1}>
            Connect {entry.name}
          </AppHeading>
          <EmptyState
            variant="not-available-offline"
            title="Connecting services needs a connection"
            body="Reconnect to connect services."
          />
          {offlinePrivacyWarning && <p>{offlinePrivacyWarning}</p>}
        </div>
      ) : (
        <>
          <ShellLink className="hm-connect-back" href="/connect">
            Connect services
          </ShellLink>
          <div className="hm-connect-flow-header">
            <ConnectorLogo entry={entry} />
            <div>
              <AppHeading>Synchronise your {entry.name} data</AppHeading>
              <StatusBadge status={fileMode ? "import" : spotify ? "connect" : entry.status} />
            </div>
          </div>
          <div className="hm-connect-columns">
            <section className="hm-connect-flow" aria-label={`Connect ${entry.name}`}>
              <ol className="hm-connect-stepper" aria-label="Connection steps">
                {[
                  "Choose what to sync",
                  mode === "file" ? "Import a file" : `Sign in to ${entry.name}`,
                  "Importing",
                ].map((label, index) => (
                  <li key={label} aria-current={step === index + 1 ? "step" : undefined}>
                    <span aria-hidden="true">{index + 1}</span>
                    {label}
                  </li>
                ))}
              </ol>
              {entry.status === "cli-only" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    CLI only
                  </h2>
                  <p>{entry.howTo}</p>
                </div>
              ) : entry.status === "soon" ? (
                <div className="hm-connect-result">
                  {/* A focus target for reconnecting, like every other panel. */}
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Coming soon
                  </h2>
                </div>
              ) : phase === "done" && report ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    {addedCopy(
                      report.state?.counts.items ?? report.written.length,
                      importedDomains.map((domain) => domain.label).join(", ") || "your pod",
                    )}
                  </h2>
                  {report.warnings?.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                  {!!report.skipped && <p>{skippedCopy(report.skipped)}</p>}
                  {report.unsupported?.length ? (
                    <p>Some parts of this export aren't supported yet.</p>
                  ) : null}
                  {/* Only when Auto-detect wrote nothing: other warnings come with written data. */}
                  {bank &&
                  bankChoice.format === "auto" &&
                  report.unsupported?.length &&
                  !(report.state?.counts.items ?? report.written.length) ? (
                    <p>
                      If this is an HSBC UK statement, choose HSBC UK as the bank format, add an
                      account label and sync again.
                    </p>
                  ) : null}
                  <div className="hm-connect-actions">
                    {importedDomains.map((domain) => (
                      <ShellLink
                        key={domain.id}
                        className="hm-connect-button"
                        href={domainHref(domain.id)}
                      >
                        See in {domain.label}
                      </ShellLink>
                    ))}
                    <button
                      type="button"
                      className="hm-connect-button hm-connect-secondary"
                      onClick={retry}
                    >
                      Sync again
                    </button>
                  </div>
                </div>
              ) : phase === "error" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    {entry.name} sync didn't finish
                  </h2>
                  <ErrorState error="unknown">
                    <p>{connectorErrorCopy(failure, entry.name)}</p>
                    <button type="button" className="hm-connect-button" onClick={retry}>
                      Try again
                    </button>
                  </ErrorState>
                </div>
              ) : phase === "cancelled" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Last sync incomplete
                  </h2>
                  <p>Items already added are kept. You can sync again to finish.</p>
                  <button type="button" className="hm-connect-button" onClick={retry}>
                    Sync again
                  </button>
                </div>
              ) : phase === "running" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Importing
                  </h2>
                  <Progress
                    aria-label="Import progress"
                    value={
                      progress?.total ? Math.min(100, (progress.done / progress.total) * 100) : null
                    }
                  />
                  <p>{progress?.label}</p>
                  <p>{announcement}</p>
                  <button
                    type="button"
                    className="hm-connect-button hm-connect-secondary"
                    onClick={() => controller.current?.abort()}
                  >
                    Cancel
                  </button>
                </div>
              ) : step === 1 ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Choose what to sync
                  </h2>
                  {spotify && (
                    <>
                      <fieldset className="hm-connect-scopes">
                        <legend>How to connect Spotify</legend>
                        <label>
                          <input
                            type="radio"
                            name="spotify-path"
                            checked={fileMode}
                            onChange={() => setFileMode(true)}
                          />
                          Import streaming history (no Spotify app needed)
                        </label>
                        <label>
                          <input
                            type="radio"
                            name="spotify-path"
                            checked={!fileMode}
                            onChange={() => setFileMode(false)}
                          />
                          Connect live with a Spotify app
                        </label>
                      </fieldset>
                      {!fileMode &&
                        (registry.adapterById("spotify")?.oauth?.clientId ? (
                          <p>
                            This deployment's Spotify Client ID is configured and takes precedence
                            over personal settings.
                          </p>
                        ) : (
                          <SpotifyClientSettings
                            session={session}
                            onClientId={setPersonalClientId}
                          />
                        ))}
                    </>
                  )}
                  {scopes.length ? (
                    <fieldset className="hm-connect-scopes">
                      <legend>Data to synchronise</legend>
                      {scopes.map((scope) => (
                        <label key={scope}>
                          <input
                            type="checkbox"
                            checked={selected.includes(scope)}
                            disabled={required.includes(scope)}
                            onChange={(event) =>
                              setSelected((current) =>
                                event.target.checked
                                  ? [...current, scope]
                                  : current.filter((value) => value !== scope),
                              )
                            }
                          />
                          {scopeLabel(scope)}
                          {required.includes(scope) && (
                            <span> — Required to identify your account before importing.</span>
                          )}
                        </label>
                      ))}
                    </fieldset>
                  ) : (
                    <p>{entry.whatYouGet}</p>
                  )}
                  <button
                    type="button"
                    className="hm-connect-button"
                    disabled={
                      (scopes.length > 0 && selected.length === 0) ||
                      (spotify && !fileMode && !adapter?.oauth?.clientId)
                    }
                    onClick={() => setStep(2)}
                  >
                    Continue
                  </button>
                </div>
              ) : mode === "file" && fileAdapter ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Import a file
                  </h2>
                  {notice && <p>{notice}</p>}
                  <p>{fileAdapter.fileHint}</p>
                  {(entry.tier === "A" || entry.tier === "B") && adapter && (
                    <button
                      type="button"
                      className="hm-connect-button"
                      onClick={() => {
                        setFileMode(false);
                        if (spotify) setStep(1);
                      }}
                    >
                      Use {entry.name} connection
                    </button>
                  )}
                  {bank && <BankImportOptions value={bankChoice} onChange={setBankChoice} />}
                  <label
                    className="hm-connect-drop"
                    htmlFor="connector-file"
                    aria-disabled={bankProblem ? true : undefined}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const file = event.dataTransfer.files[0];
                      if (file && !bankProblem) void start(file);
                    }}
                  >
                    Export file — drop it here or choose a file
                    <input
                      className="hm-connect-file"
                      ref={fileInput}
                      id="connector-file"
                      type="file"
                      accept={fileAdapter.accept}
                      disabled={!!bankProblem}
                      aria-describedby={bankProblem ? BANK_PROBLEM_ID : undefined}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void start(file);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="hm-connect-button"
                    disabled={!!bankProblem}
                    aria-describedby={bankProblem ? BANK_PROBLEM_ID : undefined}
                    onClick={() => fileInput.current?.click()}
                  >
                    Choose file
                  </button>
                  <details>
                    <summary>How to export from {entry.name}</summary>
                    <p>{fileAdapter.fileHint}</p>
                    {fileAdapter.exportUrl && (
                      <a href={fileAdapter.exportUrl} target="_blank" rel="noopener noreferrer">
                        Export your {entry.name} data
                      </a>
                    )}
                  </details>
                </div>
              ) : (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Sign in to {entry.name}
                  </h2>
                  {mode === "demo" && (
                    <p>
                      No sign-in is needed. This imports recorded demo data from {entry.name} into
                      your pod.
                    </p>
                  )}
                  {fileAdapter && (
                    <button
                      type="button"
                      className="hm-connect-button"
                      disabled={phase === "waiting"}
                      onClick={() => setFileMode(true)}
                    >
                      Import an export file
                    </button>
                  )}
                  {phase === "waiting" ? (
                    <>
                      <p>Waiting for {entry.name}…</p>
                      {blockedHref && (
                        <p>
                          Your browser blocked the sign-in window.{" "}
                          <a
                            className="hm-connect-button"
                            href={blockedHref}
                            target="suite-connector-auth"
                            rel="noopener"
                          >
                            Open {entry.name} sign-in
                          </a>
                        </p>
                      )}
                      {popupClosed && <p>{popupClosedCopy}</p>}
                      <button
                        type="button"
                        className="hm-connect-button hm-connect-secondary"
                        onClick={() => controller.current?.abort()}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {notice && <p>{notice}</p>}
                      <button
                        type="button"
                        className="hm-connect-button"
                        onClick={() => void start()}
                      >
                        Continue with {entry.name}
                      </button>
                    </>
                  )}
                </div>
              )}
            </section>
            <aside className="hm-connect-about" aria-label={`About ${entry.name}`}>
              <h2>About {entry.name}</h2>
              <h3>What you get</h3>
              <p>{metadata?.whatYouGet ?? entry.whatYouGet}</p>
              <h3>Requirements</h3>
              {mode !== "file" && metadata?.requirements.length ? (
                <ul>
                  {metadata.requirements.map((requirement) => (
                    <li key={requirement}>{requirement}</li>
                  ))}
                </ul>
              ) : (
                <p>Your exported file from {entry.name}.</p>
              )}
              <h3>Where it goes</h3>
              <ul>
                {destinations.map(({ label }) => (
                  <li key={label}>{label}</li>
                ))}
              </ul>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
