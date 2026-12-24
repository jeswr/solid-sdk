// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ExportMatch,
  fileAdapterById,
  PrivateDestinationError,
  SampleRefusedError,
} from "@jeswr/pod-connectors";
import { EmptyState, ErrorState, Progress } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import type { UndoneImport } from "@/apps/money/lib/data/undo-import";
import type { PodSession } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useOnline } from "@/shell/lib/use-online";
import { ShellLink } from "@/shell/shell-link";
import { appLinkFor, resultLinks } from "../../lib/connect/app-links";
import type { ConnectorEntry } from "../../lib/connect/catalogue";
import { demoResources, isConnected } from "../../lib/connect/connection-state";
import {
  addedCopy,
  connectorErrorCopy,
  listCopy,
  progressCopy,
  relativeSync,
  scopeLabel,
  skippedCopy,
  stepCopy,
  warningCopy,
} from "../../lib/connect/copy";
import { setPendingFile, takePendingFile } from "../../lib/connect/pending-file";
import { useConnectors } from "../../state/connectors";
import { useHomeSession } from "../home-app";
import { entries, registry, spotifyAdapterFor, withAccessKey } from "./config";
import { DropFile } from "./drop-file";
import { GithubTokenPanel } from "./github-token";
import { chooseFileHint, GuideSteps } from "./guide";
import { needsAnswer, placesFor, Recognised } from "./recognised";
import { ReplaceQuestion } from "./replace-question";
import { AddSampleData, RemoveSampleData } from "./sample-panel";
import { requiredScopesFor, withRequiredScopes } from "./scopes";
import { ConnectorLogo } from "./shared";
import { SpotifyClientSettings } from "./spotify-client";
import { BANK_STATEMENTS_ID, StatementPanel } from "./statement-panel";
import { useFileCheck } from "./use-file-check";
import { type ImportOutcome, useImport } from "./use-import";

export function ConnectFlow({ service }: { service: string }) {
  const session = useHomeSession();
  const [scope, setScope] = useState({ session, generation: 0 });
  if (scope.session !== session) setScope({ session, generation: scope.generation + 1 });
  // The server route has already validated the id against this same catalogue.
  const entry = entries.find((candidate) => candidate.id === service) as ConnectorEntry;
  return <ServiceFlow key={`${service}:${scope.generation}`} entry={entry} />;
}

const placeOf = (entry: ConnectorEntry, { domains }: ImportOutcome) =>
  appLinkFor(entry.id)?.label ?? (listCopy(domains.map(({ label }) => label)) || "your pod");

function outcomeHeading(entry: ConnectorEntry, outcome: ImportOutcome): string {
  if (!outcome.added && outcome.already) return "You already have everything in this file";
  return addedCopy(outcome.added, placeOf(entry, outcome));
}
/** Everything else worth saying about a finished run. */
function outcomeDetails(outcome: ImportOutcome): string[] {
  return [
    outcome.added && outcome.already
      ? `${outcome.already} ${outcome.already === 1 ? "was" : "were"} already there`
      : "",
    skippedCopy(outcome.skipped),
    ...outcome.warnings.map(warningCopy),
    outcome.unsupported ? "Some parts of this file can't be added yet" : "",
  ]
    .filter(Boolean)
    .map((text) => text.replace(/\.$/, ""));
}

function ServiceFlow({ entry }: { entry: ConnectorEntry }) {
  const session = useHomeSession();
  const [connections, update] = useConnectors(session.webId);
  const connection = connections[entry.id];
  const online = useOnline();
  const router = useRouter();
  const [personalClientId, setPersonalClientId] = useState("");
  const spotify = entry.id === "spotify";
  const bank = entry.id === BANK_STATEMENTS_ID;
  const adapter = spotify ? spotifyAdapterFor(personalClientId) : registry.adapterById(entry.id);
  const run = useImport(session, entry, online, update);
  const { phase, outcome, failure, progress, written, notice } = run;
  const { check, look, clear } = useFileCheck();
  const [statement, setStatement] = useState<{ file: File; match: ExportMatch }>();
  // The heading of whichever panel is showing; it takes focus when the panel changes, because
  // the control that changed it has just unmounted.
  const panelHeading = useRef<HTMLHeadingElement>(null);
  // Offline replaces the panels; this heading keeps a focus target mounted meanwhile.
  const offlineHeading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const wasOnline = useRef(online);
  const panel =
    phase !== "idle"
      ? `${phase}${run.question?.url ?? ""}`
      : statement
        ? "statement"
        : check.state === "none"
          ? ""
          : check.state;
  const view = useRef(panel);

  // Leaving stops an import part way.
  useEffect(() => (phase === "running" ? warnBeforeLeaving() : undefined), [phase]);
  useEffect(() => {
    if (wasOnline.current === online) return;
    wasOnline.current = online;
    // The control that had focus was just replaced; never pull focus from elsewhere.
    const active = document.activeElement;
    if (active && active !== document.body && !page.current?.contains(active)) return;
    (online ? panelHeading : offlineHeading).current?.focus();
  }, [online]);
  useEffect(() => {
    // Compare views rather than counting effect runs, so a remount never steals focus.
    if (view.current === panel) return;
    view.current = panel;
    panelHeading.current?.focus();
  }, [panel]);

  function addFile(file: File, match: ExportMatch) {
    clear();
    // A statement needs an account first; every other file is ready to add.
    if (bank) setStatement({ file, match });
    else void run.start({ kind: "file", file, match });
  }
  async function choose(files: readonly File[]) {
    const checked = await look(files);
    if (checked?.state !== "checked" || checked.detection.kind !== "recognised") return;
    const { match } = checked.detection;
    // This is the page for that service: there is nothing left to ask, unless we only guessed.
    if (match.adapterId === entry.id && !needsAnswer(match)) addFile(checked.file, match);
  }
  // The page the file was dropped on already asked; carry on from there.
  const addFileRef = useRef(addFile);
  addFileRef.current = addFile;
  useEffect(() => {
    // Deferred, so that an effect that is set up twice takes the file only once.
    const timer = setTimeout(() => {
      const pending = takePendingFile(entry.id);
      if (pending) addFileRef.current(pending.file, pending.match);
    });
    return () => clearTimeout(timer);
  }, [entry.id]);
  function startOver() {
    run.reset();
    clear();
    setStatement(undefined);
  }

  const total = progress?.total;
  // A popup can read as closed while still open (COOP), so this is a hint, not a verdict.
  const popupClosedCopy = "If you closed the sign-in window, choose Cancel.";
  const offlineCopy = "Connecting services needs a connection. Reconnect to connect services.";
  const failedHeading =
    failure instanceof SampleRefusedError
      ? "Sample data wasn't added"
      : `${entry.name} sync didn't finish`;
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
      ? run.popupClosed
        ? popupClosedCopy
        : `Waiting for ${entry.name}…`
      : phase === "running"
        ? run.question
          ? ""
          : run.waitingForLock
            ? `Waiting for another sync of ${entry.name} to finish`
            : !progress && !written
              ? "Starting…"
              : total !== undefined && progress
                ? stepCopy(progress.done, total)
                : progressCopy(written, undefined, "collections")
        : phase === "done" && outcome
          ? `${[outcomeHeading(entry, outcome), ...outcomeDetails(outcome)].join(". ")}.`
          : phase === "cancelled"
            ? "Last sync incomplete. Items already added are kept."
            : phase === "error"
              ? `${failedHeading}. ${connectorErrorCopy(failure, entry.name)}`
              : notice;
  const samples = connection ? demoResources(connection) : [];
  const idle = phase === "idle" && !statement;
  return (
    <div className="hm-connect hm-connect-page" ref={page}>
      {/* Stays mounted across the offline swap so every change is announced. */}
      <p className="hm-connect-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {!online ? (
        <div className="hm-connect-offline">
          <AppHeading ref={offlineHeading} tabIndex={-1}>
            {entry.name}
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
              <AppHeading>{entry.name}</AppHeading>
              <p>{entry.whatYouGet}</p>
              {connection?.lastSync && idle && (
                <p className="hm-connect-sync">
                  <span aria-hidden="true" className="hm-connect-dot" />
                  {relativeSync(connection.lastSync, Date.now())}
                  {connection.mode === "demo" && samples.length > 0 && " with sample data"}
                </p>
              )}
            </div>
          </div>
          <div className="hm-connect-columns">
            <section className="hm-connect-flow" aria-label={`Add data from ${entry.name}`}>
              {phase === "done" && outcome ? (
                <Finished
                  session={session}
                  entry={entry}
                  outcome={outcome}
                  headingRef={panelHeading}
                  onAgain={startOver}
                />
              ) : phase === "error" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    {failedHeading}
                  </h2>
                  <ErrorState error="unknown">
                    <p>{connectorErrorCopy(failure, entry.name)}</p>
                    <button type="button" className="hm-connect-button" onClick={startOver}>
                      Try again
                    </button>
                  </ErrorState>
                </div>
              ) : phase === "cancelled" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Last sync incomplete
                  </h2>
                  <p>Items already added are kept. You can start again to finish.</p>
                  <button type="button" className="hm-connect-button" onClick={startOver}>
                    Start again
                  </button>
                </div>
              ) : phase === "running" && run.question ? (
                <ReplaceQuestion
                  loss={run.question}
                  service={entry.name}
                  headingRef={panelHeading}
                  onAnswer={run.answer}
                  onCancel={run.cancel}
                />
              ) : phase === "running" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Adding your data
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
                    onClick={run.cancel}
                  >
                    Cancel
                  </button>
                </div>
              ) : phase === "waiting" ? (
                <div className="hm-connect-result">
                  <h2 ref={panelHeading} tabIndex={-1}>
                    Sign in to {entry.name}
                  </h2>
                  <p>Waiting for {entry.name}…</p>
                  {run.blockedHref && (
                    <p>
                      Your browser blocked the sign-in window.{" "}
                      <a
                        className="hm-connect-button"
                        href={run.blockedHref}
                        target="suite-connector-auth"
                        rel="noopener"
                      >
                        Open {entry.name} sign-in
                      </a>
                    </p>
                  )}
                  {run.popupClosed && <p>{popupClosedCopy}</p>}
                  <button
                    type="button"
                    className="hm-connect-button hm-connect-secondary"
                    onClick={run.cancel}
                  >
                    Cancel
                  </button>
                </div>
              ) : statement ? (
                <StatementPanel
                  session={session}
                  file={statement.file}
                  match={statement.match}
                  disabled={!online}
                  headingRef={panelHeading}
                  onAdd={(targets, skipped) =>
                    void run.start({ kind: "statement", targets, skipped })
                  }
                  onCancel={startOver}
                />
              ) : check.state !== "none" ? (
                <Recognised
                  check={check}
                  headingRef={panelHeading}
                  current={entry.id}
                  onAdd={(file, match) => {
                    if (match.adapterId === entry.id) return addFile(file, match);
                    setPendingFile({ file, match });
                    router.push(`/connect/${match.adapterId}`);
                  }}
                  onCancel={clear}
                />
              ) : (
                <Start
                  entry={entry}
                  notice={notice}
                  headingRef={panelHeading}
                  onFiles={(files) => void choose(files)}
                >
                  {entry.status === "connect" && adapter && (
                    <SignIn
                      entry={entry}
                      headingRef={panelHeading}
                      scopes={adapter.metadata.scopes}
                      onContinue={(scopes) => void run.start({ kind: "live", adapter, scopes })}
                    />
                  )}
                  {entry.status === "token" && adapter && (
                    <GithubTokenPanel
                      headingRef={panelHeading}
                      disabled={!online}
                      onToken={(token) =>
                        void run.start({ kind: "token", adapter: withAccessKey(adapter), token })
                      }
                    />
                  )}
                </Start>
              )}
              {idle && check.state === "none" && (
                <>
                  {spotify && entry.status !== "connect" && (
                    <details>
                      <summary>Sync with your own Spotify app (advanced)</summary>
                      <SpotifyClientSettings session={session} onClientId={setPersonalClientId} />
                      {adapter?.oauth?.clientId && (
                        <SignIn
                          entry={entry}
                          scopes={adapter.metadata.scopes}
                          onContinue={(scopes) => void run.start({ kind: "live", adapter, scopes })}
                        />
                      )}
                    </details>
                  )}
                  {/* Invented examples never go beside, or over, what is the person's own. */}
                  {entry.hasSample && adapter && !(connection && isConnected(connection)) && (
                    <AddSampleData
                      entry={entry}
                      demo={session.mode === "demo"}
                      disabled={!online}
                      onAdd={() => void run.start({ kind: "sample", adapter })}
                    />
                  )}
                </>
              )}
              <RemoveSampleData
                session={session}
                entry={entry}
                documents={
                  idle ? samples.map((url) => ({ url, etag: connection?.demoVersions?.[url] })) : []
                }
                disabled={!online}
                update={update}
              />
            </section>
            <aside className="hm-connect-about" aria-label={`About ${entry.name}`}>
              <h2>Where it goes</h2>
              <p>{placesFor(entry.id)}, in your own pod.</p>
              <h2>Who can see it</h2>
              <p>
                Only you, until you share it. Files are read on this device and saved only to your
                pod.
              </p>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

const transactionsCopy = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "transaction" : "transactions"}`;

function Finished({
  session,
  entry,
  outcome,
  headingRef,
  onAgain,
}: {
  session: PodSession;
  entry: ConnectorEntry;
  outcome: ImportOutcome;
  headingRef: Ref<HTMLHeadingElement>;
  onAgain: () => void;
}) {
  const links = resultLinks(entry.id, outcome.domains);
  const [undo, setUndo] = useState<"offered" | "busy" | "failed" | UndoneImport>("offered");
  const undoneHeading = useRef<HTMLHeadingElement>(null);
  const undone = typeof undo === "object" ? undo : undefined;
  // The button that was pressed has gone.
  useEffect(() => {
    if (undone) undoneHeading.current?.focus();
  }, [undone]);
  const { imports } = outcome;
  async function takeBack(made: NonNullable<ImportOutcome["imports"]>) {
    setUndo("busy");
    try {
      const { undoStatements } = await import("../../lib/connect/statement");
      setUndo(await undoStatements(session, made));
    } catch {
      setUndo("failed");
    }
  }
  if (undone)
    return (
      <div className="hm-connect-result">
        <h2 ref={undoneHeading} tabIndex={-1}>
          {undone.kept ? "Import partly undone" : "Import undone"}
        </h2>
        <p>
          {transactionsCopy(undone.removed)} removed from Money. If you made an account for them, it
          is still there.
        </p>
        {undone.kept > 0 && (
          <p>
            {transactionsCopy(undone.kept)} changed since then, so{" "}
            {undone.kept === 1 ? "it is" : "they are"} still there.
          </p>
        )}
        <div className="hm-connect-actions">
          <button type="button" className="hm-connect-button" onClick={onAgain}>
            Add another file
          </button>
        </div>
      </div>
    );
  return (
    <div className="hm-connect-result">
      <h2 ref={headingRef} tabIndex={-1}>
        {outcomeHeading(entry, outcome)}
      </h2>
      {outcomeDetails(outcome).map((detail) => (
        <p key={detail}>{detail}.</p>
      ))}
      <div className="hm-connect-actions">
        {links.map((link, index) => (
          <ShellLink
            key={link.href}
            className={index ? "hm-connect-button hm-connect-secondary" : "hm-connect-button"}
            href={link.href}
          >
            {link.href.startsWith("/home") ? `See in ${link.label}` : `Open ${link.label}`}
          </ShellLink>
        ))}
        <button type="button" className="hm-connect-button hm-connect-secondary" onClick={onAgain}>
          {entry.status === "import" ? "Add another file" : "Sync again"}
        </button>
        {!!imports?.length && (
          <button
            type="button"
            className="hm-connect-button hm-connect-quiet"
            disabled={undo === "busy"}
            onClick={() => void takeBack(imports)}
          >
            {undo === "busy" ? "Undoing…" : "Undo this import"}
          </button>
        )}
      </div>
      {undo === "failed" && (
        <p role="alert">
          Couldn't undo all of this import. Check your connection, then choose Undo this import
          again.
        </p>
      )}
    </div>
  );
}

/** What a person can do first. Only a service with nothing to offer here gets a bare sentence. */
function Start({
  entry,
  notice,
  headingRef,
  onFiles,
  children,
}: {
  entry: ConnectorEntry;
  notice: string;
  headingRef: Ref<HTMLHeadingElement>;
  onFiles: (files: readonly File[]) => void;
  children: ReactNode;
}) {
  const hint = chooseFileHint(entry.id);
  const picker = entry.acceptsFile && (
    <>
      <GuideSteps entry={entry} />
      <DropFile
        title={`Drop your ${entry.name} file here`}
        {...(hint && { hint })}
        accept={acceptedFiles(entry.id)}
        onFiles={onFiles}
      />
    </>
  );
  const unavailable = UNAVAILABLE[entry.status]?.(entry.name);
  return (
    <div className="hm-connect-result">
      {(entry.status === "import" || unavailable) && (
        <h2 ref={headingRef} tabIndex={-1}>
          {unavailable?.heading ?? "Add your file"}
        </h2>
      )}
      {notice && <p>{notice}</p>}
      {children}
      {entry.status === "import" ? (
        picker
      ) : picker ? (
        <details>
          <summary>Add a file you downloaded instead</summary>
          {picker}
        </details>
      ) : null}
      {unavailable && <p>{unavailable.body}</p>}
    </div>
  );
}

/** The adapter's own types, and ZIP: most services wrap the file they read in one. */
const acceptedFiles = (id: string) =>
  [...new Set([...(fileAdapterById(id)?.accept.split(",") ?? []), ".zip", "application/zip"])].join(
    ",",
  );

const UNAVAILABLE: Partial<
  Record<ConnectorEntry["status"], (name: string) => { heading: string; body: string }>
> = {
  setup: (name) => ({
    heading: "Not available here yet",
    body: `This site has not been set up to sign in to ${name}, so your own data can't be added yet.`,
  }),
  soon: (name) => ({
    heading: "Coming soon",
    body: `${name} has to approve this before anyone can use it.`,
  }),
  elsewhere: (name) => ({
    heading: "Not available in a browser",
    body: `${name} can only be read by a separate program that you run on your own computer.`,
  }),
};

function SignIn({
  entry,
  headingRef,
  scopes,
  onContinue,
}: {
  entry: ConnectorEntry;
  headingRef?: Ref<HTMLHeadingElement>;
  scopes: readonly string[];
  onContinue: (scopes: readonly string[]) => void;
}) {
  const required = requiredScopesFor(entry.id);
  const [selected, setSelected] = useState<readonly string[]>(scopes);
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>
        Sign in to {entry.name}
      </h2>
      {scopes.length > 0 && (
        <fieldset className="hm-connect-scopes">
          <legend>Choose what to add</legend>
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
              {required.includes(scope) && <span> (needed to know which account is yours)</span>}
            </label>
          ))}
        </fieldset>
      )}
      <button
        type="button"
        className="hm-connect-button"
        disabled={scopes.length > 0 && selected.length === 0}
        onClick={() => onContinue(withRequiredScopes(entry.id, selected))}
      >
        Continue with {entry.name}
      </button>
    </>
  );
}
