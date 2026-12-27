// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { ErrorBoundary, ThemeProvider, ThemeToggle } from "@jeswr/app-shell";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  addRegistrations,
  addToProfile,
  arrivalCheck,
  missingFromProfile,
  movedRegistrations,
  newAddress,
  type OldAccount,
  readOldAccount,
} from "./auth/account.js";
import type { PodConnection } from "./auth/connections.js";
import { deadline } from "./browser.js";
import { PlanBlock } from "./engine/blocked.js";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  finalizePlanInSteps,
  type MigrationPlan,
  type MigrationResult,
  type OptionId,
  type PodSide,
  type Progress,
  planMigration,
  type Resolutions,
} from "./engine/index.js";
import { InventoryLimitError, MAX_ITEMS } from "./engine/inventory-limit.js";
import {
  isLeftOut,
  leftUnshared,
  omissions,
  RAN_OUT,
  RUN_RECORD,
  reasons,
  withPlaces,
} from "./engine/places.js";
import { type PauseReason, pauseFor } from "./engine/retry.js";
import { assertDisjoint, checkedDestination } from "./engine/target-url.js";
import {
  accountPair,
  listMoves,
  MissingChoices,
  openMove,
  type PreparedMove,
  RecordConflict,
  removeMove,
  type SavedMove,
} from "./history.js";
import {
  type AccountOutcome,
  AccountResult,
  NextSteps,
  OldLinks,
  PodFull,
  StillPrivate,
  TooBig,
} from "./ui/AfterMove.js";
import { ConnectionCard } from "./ui/ConnectionCard.js";
import { files, onPodSpaces, peopleLeftBehind, staysBehind } from "./ui/leaving.js";
import { type AccountOffer, NewAccountChoices } from "./ui/NewAccount.js";
import { OldPodChoice } from "./ui/OldPod.js";
import { PlanReport } from "./ui/Report.js";
import { blockedStart, copyName, podPath } from "./ui/report-words.js";
import { WhatMoves } from "./ui/WhatMoves.js";
import { keepAwake } from "./ui/wake.js";

export type { MigrationPlan, OptionId, ReportKind, Resolutions } from "./engine/index.js";

const steps = ["Your old pod", "Your new pod", "Options", "Check the plan", "Moving", "Result"];
const pauseWords: Record<PauseReason, string> = {
  storage: "This browser couldn’t save the move. Make room for site data, then continue.",
  network: "The connection was lost. Check your internet connection, then continue.",
  signin: "Sign in again to the same accounts, then continue.",
  busy: "The pod asked us to wait. Try again in a little while.",
  quota: "The new pod is full. Make room, then continue.",
};
const phaseLabels: Record<Progress["phase"], string> = {
  crawl: "Finding your files",
  "read-access": "Reading who can open what",
  inventory: "Finding files in your new pod",
  "check-target": "Checking your new pod",
  compare: "Comparing files in both pods",
  preflight: "Checking who can still open your files",
  plan: "Preparing your plan",
  review: "Checking your choices",
  prove: "Checking who can open each copy",
  read: "Reading your files",
  lock: "Making your new folders, private at first",
  copy: "Copying your files",
  grant: "Setting who can open what",
  verify: "Checking the copies",
};
const journalKey = "pod-migrator:run-report:v1";
const orderKey = "pod-migrator:swapped:v1";

interface RunReport {
  version: 1;
  recorded?: true;
  status: "running" | "finished" | "interrupted";
  source: { root: string; webId: string };
  target: { root: string; webId: string };
  startedAt: string;
  plan: MigrationPlan;
  resolutions: Resolutions;
  progress: Progress | null;
  result: MigrationResult | null;
  /** The person is leaving the old pod's service. */
  leaving?: boolean;
  /** People with access whose accounts are with that same service. */
  people?: string[];
  account?: AccountOutcome;
  log: { at: string; message: string }[];
}

function readPreviousRun(): RunReport | null {
  try {
    const raw = sessionStorage.getItem(journalKey);
    if (!raw) return null;
    const data = JSON.parse(raw) as RunReport;
    if (
      data?.version !== 1 ||
      !["running", "finished", "interrupted"].includes(data.status) ||
      typeof data.source?.root !== "string" ||
      typeof data.target?.root !== "string" ||
      !Array.isArray(data.log) ||
      !data.log.every((entry) => typeof entry?.at === "string" && typeof entry.message === "string")
    )
      return null;
    const result = data.result;
    if (
      result !== null &&
      (!Array.isArray(result?.copied) ||
        !result.copied.every((url) => typeof url === "string") ||
        !Array.isArray(result.aclWritten) ||
        !result.aclWritten.every((url) => typeof url === "string") ||
        !Array.isArray(result.failed) ||
        !result.failed.every(
          (entry) => typeof entry?.url === "string" && typeof entry.error === "string",
        ) ||
        !Array.isArray(result.skipped) ||
        !result.skipped.every(
          (entry) => typeof entry?.url === "string" && typeof entry.reason === "string",
        ) ||
        ![
          result.oldLinks,
          result.stillPrivate,
          result.foldersWithKeptItems,
          result.sharingLeft,
          result.folders,
          result.cleanup,
          result.unshared,
        ].every(
          (urls) =>
            urls === undefined ||
            (Array.isArray(urls) && urls.every((url) => typeof url === "string")),
        ) ||
        !Array.isArray(result.log) ||
        !result.log.every(
          (entry) =>
            typeof entry?.at === "string" &&
            typeof entry.message === "string" &&
            ["info", "warn", "error"].includes(entry.level),
        ) ||
        typeof result.verified !== "boolean" ||
        typeof result.cancelled !== "boolean")
    )
      return null;
    return { ...data, status: data.status === "running" ? "interrupted" : data.status };
  } catch {
    return null;
  }
}

function saveReport(report: RunReport): boolean {
  try {
    // A short tab summary for the previous-report panel. Durable resumption
    // never depends on this cache. Never put rule bodies or a large plan here.
    const { plan, result } = report;
    if (
      plan.resources.length > 100 ||
      (result && result.skipped.length + result.copied.length > 100)
    ) {
      sessionStorage.removeItem(journalKey);
      return true;
    }
    const summary = JSON.stringify({
      ...report,
      plan: { ...plan, report: [], agents: [] },
      resolutions: {},
      result: result && { ...result, log: [] },
    });
    if (summary.length <= 64 * 1024) sessionStorage.setItem(journalKey, summary);
    else sessionStorage.removeItem(journalKey);
    return true;
  } catch {
    return false;
  }
}

function downloadReport(report: RunReport): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "pod-migration-report.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ProgressView({
  progress,
  cancelling,
  settingUp = null,
}: {
  progress: Progress | null;
  cancelling: boolean;
  /** The files are done; the new account's own lists and profile are next. */
  settingUp?: { done: number; total: number } | null;
}) {
  if (settingUp && !cancelling)
    return (
      <div className="progress-block" aria-live="polite" aria-atomic="true">
        <p className="progress-heading">Setting up your new account</p>
        <progress
          aria-label="Setting up your new account"
          max={settingUp.total || 1}
          value={settingUp.done}
        />
      </div>
    );
  return (
    <div className="progress-block" aria-live="polite" aria-atomic="true">
      <p className="progress-heading">
        {cancelling
          ? "Stopping after the current step…"
          : progress
            ? phaseLabels[progress.phase]
            : "Getting ready…"}
      </p>
      <progress
        aria-label={progress ? phaseLabels[progress.phase] : "Progress"}
        max={progress?.total || 1}
        value={progress && progress.total > 0 ? Math.min(progress.done, progress.total) : undefined}
      />
      {progress && (
        <p className="muted">
          {progress.done} of {progress.total}
          {progress.current && <span className="progress-current">{progress.current}</span>}
        </p>
      )}
    </div>
  );
}

// A file left out of the count can still be in the new pod, for example
// when a post-upload check failed or the old file changed in the meantime.
const uncertainCopies = new Set<string>([
  reasons.finish,
  reasons.unchecked,
  reasons.changed,
  reasons.targetChanged,
  reasons.links,
  reasons.missing,
  reasons.ruleChanged,
  reasons.refused,
  reasons.unreviewed,
]);

/** What became of every file, whichever way the run ended. */
function outcome({ plan, target }: RunReport, result: MigrationResult) {
  const first = result.paused && !result.stopped ? undefined : result.failed[0]?.url;
  const affected = plan?.resources?.find(
    ({ sourceUrl, targetUrl }) => first === targetUrl || first === sourceUrl,
  );
  // If no file made it, the detailed report also includes the first read error.
  // It still counts as a file left out, once, with its own reason.
  const failed = result.skipped.some(
    ({ url, reason }) =>
      url === affected?.sourceUrl && !RAN_OUT.includes(reason) && reason !== reasons.already,
  )
    ? undefined
    : first;
  const stoppedAt = plan?.resources?.find(
    ({ sourceUrl, targetUrl }) => failed === targetUrl || failed === sourceUrl,
  )?.sourceUrl;
  const rest = result.skipped.filter(({ url }) => url !== stoppedAt && !url.endsWith("/"));
  const there = new Set(result.copied);
  const halted = plan?.resources?.find(({ sourceUrl }) => sourceUrl === stoppedAt);
  return {
    deferred: result.skipped.some(({ reason }) => reason === reasons.finish),
    uncertain:
      !!result.foldersWithKeptItems?.length ||
      result.skipped.some(({ reason }) => uncertainCopies.has(reason)),
    /** One when the run stopped at a file, which then did not arrive. */
    unfinished: Number(halted?.kind === "resource" && !there.has(halted.targetUrl)),
    /** Copies that could not keep their name, so that they can be found. */
    renamed: (plan?.resources ?? []).filter(
      ({ kind, sourceUrl, targetUrl }, index) =>
        index > 0 &&
        copyName(sourceUrl, targetUrl) !== undefined &&
        (kind === "container"
          ? result.copied.some((url) => url.startsWith(targetUrl))
          : there.has(targetUrl)),
    ),
    failed: failed && podPath(podPath(failed, target.root), plan?.resources?.[0]?.sourceUrl ?? ""),
    tooBig: rest.filter(({ reason }) => reason === reasons.tooBig),
    notTried: rest.filter(({ reason }) => RAN_OUT.includes(reason)),
    already: rest.filter(({ reason }) => reason === reasons.already),
    leftOut: result.skipped.filter(
      ({ url, reason }) =>
        reason === reasons.name ||
        (!url.endsWith("/") &&
          reason !== reasons.already &&
          reason !== reasons.tooBig &&
          !RAN_OUT.includes(reason)),
    ),
  };
}

function resultTitle(
  result: MigrationResult | null,
  after: ReturnType<typeof outcome> | null,
): string {
  if (!result || !after) return "The move was interrupted";
  if (result.cancelled) return "You stopped the move";
  if (result.stopped === "quota") return "Your new pod is full";
  if (result.paused) return "The move is paused";
  if (after.failed) return "The move stopped before the end";
  if (result.cleanup) return "Check your new pod";
  if (after.deferred) return "Some items are unfinished";
  if (result.unshared?.length) return "Sharing is not finished";
  if (!result.verified && (after.uncertain || result.copied.length || after.already.length))
    return "Some copies need checking";
  if (result.foldersWithKeptItems?.length) return "Some folders stayed private";
  const behind = after.leftOut.length + after.tooBig.length;
  if (result.copied.length)
    return behind ? `Copied, except ${files(behind)}` : "Your move is finished";
  if (after.already.length)
    return behind ? `${files(behind)} left out` : "Everything is in your new pod already";
  if (result.verified && result.folders?.length && !behind)
    return `${result.folders.length.toLocaleString()} ${result.folders.length === 1 ? "folder" : "folders"} checked`;
  return "No files were copied";
}

function canContinue({ result, status }: RunReport) {
  return (
    status === "interrupted" ||
    !result?.verified ||
    result.cancelled ||
    !!result.paused ||
    !!result.stopped ||
    !!result.unshared?.length
  );
}

function ResultView({ report }: { report: RunReport }) {
  const { result, source } = report;
  const after = result && outcome(report, result);
  const behind = after
    ? after.leftOut.length + after.tooBig.length + after.notTried.length + after.unfinished
    : 0;
  const inPlace = Boolean(result && after && result.copied.length + after.already.length);
  const were = (count: number) => `${files(count)} ${count === 1 ? "was" : "were"}`;
  return (
    <div className="result-view">
      <h2>{resultTitle(result, after)}</h2>
      {!result || !after ? (
        <p>
          The last step may still have been done, so some files may be in the new pod already. Your
          old pod still has everything. Make a new plan to go on: it finds the files that arrived.
        </p>
      ) : result.stopped === "quota" ? null : result.paused ? (
        <p role="status">
          {pauseWords[result.paused]} Your old pod is unchanged. We’ll check what arrived before
          continuing.
        </p>
      ) : result.cancelled || after.failed ? (
        <p>
          <strong>{files(result.copied.length)} arrived.</strong>{" "}
          {after.notTried.length > 0
            ? `${were(after.notTried.length)} not tried.`
            : "Every file was reached."}{" "}
          Your old pod still has everything.{" "}
          {result.stopped === "unconfirmed"
            ? "Choose Continue to review the saved move. If you don’t recognise the empty item below, leave it out. If this keeps happening, ask your new pod’s service for help."
            : "Make a new plan to go on: it finds the files that arrived and copies the rest."}
        </p>
      ) : (
        <p>
          {after.uncertain || result.cleanup
            ? "We left your old pod unchanged. Check the files listed below."
            : inPlace || result.folders?.length
              ? "Your old pod still has everything. Here is what is in the new one."
              : "Everything was left out, so your files are in the old pod only. Do not delete the old pod."}
        </p>
      )}
      {result && after && (
        <>
          {after.deferred && (
            <p>
              Choose Continue to review the empty items. Choose “Finish the move here” only if
              you’re sure the earlier move made them. To leave them out of the move, untick them
              under “Choose what to move”.
            </p>
          )}
          {behind > 0 && (
            <section className="notice error" aria-label="What stayed behind">
              <p>
                <strong>
                  {files(behind)}{" "}
                  {after.uncertain || result.cleanup
                    ? "left out of the count."
                    : "stayed only in your old pod."}
                </strong>{" "}
                The list is below. Keep your old pod until you have everything you need.
              </p>
            </section>
          )}
          {after.failed && result.stopped !== "quota" && (
            <section className="notice error" aria-label="What stopped the move">
              <p>
                <strong>The move stopped at </strong>
                <span className="report-path">{after.failed}</span>
              </p>
              {result.stopped === "unconfirmed" ? (
                <p>{reasons.unconfirmed} We stopped to protect your files.</p>
              ) : (
                <details>
                  <summary>Details</summary>
                  <ul>
                    {result.failed.map((failure) => (
                      <li key={failure.url}>
                        <span className="resource-url">{failure.url}</span>: {failure.error}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
          <dl className="stats">
            {(
              [
                ["Arrived", result.copied.length, true],
                ["There already", after.already.length, false],
                ["Did not fit", after.tooBig.length, false],
                ["Not tried", after.notTried.length, false],
                ["Left out", after.leftOut.length, true],
              ] as const
            )
              .filter(([, count, always]) => always || count > 0)
              .map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{count.toLocaleString()}</dd>
                </div>
              ))}
          </dl>
          {result.stopped === "quota" && (
            <PodFull
              result={result}
              notTried={after.notTried.length}
              tooBig={after.tooBig.length}
            />
          )}
          {result.stopped !== "quota" && after.tooBig.length > 0 && (
            <TooBig count={after.tooBig.length} />
          )}
          {(inPlace || !result.verified) &&
            !(result.stopped === "quota" && result.failed.length === 1) && (
              <p className={`notice ${result.verified ? "success" : "error"}`}>
                <strong>
                  {result.verified ? "The copies are checked" : "The copies are not checked"}
                </strong>
                <br />
                {result.verified
                  ? "Each copy matches the old file with any link changes you chose."
                  : result.skipped.some(({ reason }) => reason === reasons.links)
                    ? "Some links still point to the earlier copies. See the files left out below."
                    : result.skipped.some(({ reason }) => reason === reasons.changed)
                      ? "An old file changed during the move. Its copy may be out of date. Keep your old pod and check the files listed below."
                      : after.uncertain
                        ? "We couldn’t check every copy. Keep your old pod and check the files listed below."
                        : "The check at the end did not run or did not finish. Keep your old pod until a new move has finished."}
              </p>
            )}
          {report.leaving && result.verified && inPlace && (
            <NextSteps
              oldWebId={report.source.webId}
              newWebId={report.target.webId}
              people={report.people ?? []}
            />
          )}
          {report.account && <AccountResult outcome={report.account} root={report.target.root} />}
          {after.renamed.length > 0 && (
            <details open>
              <summary>Copies with a new name ({after.renamed.length.toLocaleString()})</summary>
              <ul>
                {after.renamed.slice(0, 200).map(({ sourceUrl, targetUrl }) => (
                  <li key={sourceUrl}>
                    {podPath(sourceUrl, source.root)} is now{" "}
                    {podPath(targetUrl, report.target.root)}
                  </li>
                ))}
              </ul>
              {after.renamed.length > 200 && (
                <p className="muted">All of them are in the report you can save.</p>
              )}
            </details>
          )}
          {result.stillPrivate && (
            <StillPrivate
              urls={result.stillPrivate}
              root={report.target.root}
              foldersWithKeptItems={result.foldersWithKeptItems}
            />
          )}
          {result.oldLinks && <OldLinks urls={result.oldLinks} />}
          {result.cleanup && (
            <FileList
              open
              title="Check these names in your new pod"
              entries={result.cleanup.map((url) => ({
                url,
                reason: url.endsWith("/")
                  ? "An empty folder may still be here"
                  : "An empty file may still be here",
              }))}
              root={report.target.root}
            />
          )}
          <FileList
            open
            title="Files that were left out"
            entries={after.leftOut}
            root={source.root}
          />
          <FileList open title="Files that did not fit" entries={after.tooBig} root={source.root} />
          <FileList title="Files that were not tried" entries={after.notTried} root={source.root} />
        </>
      )}
      <details>
        <summary>Details</summary>
        {result && (
          <p className="muted">Permission documents written: {result.aclWritten.length}</p>
        )}
        <ul className="run-log">
          {report.log.map((entry) => (
            <li key={`${entry.at}-${entry.message}`}>
              <time>{entry.at}</time> {entry.message}
            </li>
          ))}
          {result?.log.slice(-100).map((entry) => (
            <li key={`engine-${entry.at}-${entry.level}-${entry.message}`}>
              <time>{entry.at}</time> [{entry.level}] {entry.message}
            </li>
          ))}
        </ul>
        {result && result.log.length > 100 && <p>The saved report has the full list.</p>}
      </details>
      <button type="button" className="primary" onClick={() => downloadReport(report)}>
        Save this report
      </button>
    </div>
  );
}

function FileList({
  title,
  entries,
  root,
  open = false,
}: {
  open?: boolean;
  title: string;
  entries: MigrationResult["skipped"];
  root: string;
}) {
  if (entries.length === 0) return null;
  return (
    <details open={open}>
      <summary>
        {title} ({entries.length.toLocaleString()})
      </summary>
      <ul>
        {entries.slice(0, 200).map(({ url, reason }) => (
          <li key={url}>
            {podPath(url, root)}: {reason}
          </li>
        ))}
      </ul>
      {entries.length > 200 && <p className="muted">All of them are in the report you can save.</p>}
    </details>
  );
}

/** What the answers mean for the files, said right before the start. */
function BeforeStart({
  plan,
  behind,
  root,
  leaving,
}: {
  plan: MigrationPlan;
  behind: readonly string[];
  root: string;
  leaving: boolean;
}) {
  const total = plan.resources.filter((resource) => resource.kind === "resource").length;
  const already = plan.resources.filter((resource) => resource.already).length;
  if (behind.length === 0)
    return (
      <p>
        <strong>No file is left out.</strong> {files(total - already)} will be copied.
        {already > 0 && ` ${files(already)} ${already === 1 ? "is" : "are"} there already.`}
      </p>
    );
  return (
    <>
      <p>
        <strong>{files(behind.length)} will not be copied.</strong>{" "}
        {leaving
          ? "They stay in your old pod only, and are gone if its service closes."
          : "They stay in your old pod only."}
      </p>
      <details>
        <summary>Show {behind.length === 1 ? "it" : "them"}</summary>
        <ul>
          {behind.slice(0, 200).map((url) => (
            <li key={url} className="report-path">
              {podPath(url, root)}
            </li>
          ))}
          {behind.length > 200 && <li>and {(behind.length - 200).toLocaleString()} more</li>}
        </ul>
      </details>
    </>
  );
}

export function App({ connections }: { connections: readonly [PodConnection, PodConnection] }) {
  return (
    <ThemeProvider storageKey="pod-migrator:app-shell-theme">
      <ErrorBoundary>
        <MigrationApp connections={connections} />
      </ErrorBoundary>
    </ThemeProvider>
  );
}

function MigrationApp({ connections }: { connections: readonly [PodConnection, PodConnection] }) {
  const first = useSyncExternalStore(connections[0].subscribe, connections[0].snapshot);
  const second = useSyncExternalStore(connections[1].subscribe, connections[1].snapshot);
  const [swapped, setSwapped] = useState(() => {
    try {
      return sessionStorage.getItem(orderKey) === "true";
    } catch {
      return false;
    }
  });
  const sourceConnection = connections[swapped ? 1 : 0];
  const targetConnection = connections[swapped ? 0 : 1];
  const sourceState = swapped ? second : first;
  const targetState = swapped ? first : second;
  const [step, setStep] = useState(0);
  const [targetContainer, setTargetContainer] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [rewriteIris, setRewriteIris] = useState(false);
  const [rewriteWebId, setRewriteWebId] = useState(false);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [oldAccount, setOldAccount] = useState<OldAccount | null>(null);
  const [accountChoice, setAccountChoice] = useState({ registrations: true, profile: false });
  const [settingUp, setSettingUp] = useState<{ done: number; total: number } | null>(null);
  const [plan, setPlan] = useState<MigrationPlan | null>(null);
  const [resolutions, setResolutions] = useState<Resolutions>({});
  const [busy, setBusy] = useState<"planning" | "running" | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pausedPlan, setPausedPlan] = useState(false);
  const [report, setReport] = useState<RunReport | null>(null);
  const [previous, setPrevious] = useState(readPreviousRun);
  const [moves, setMoves] = useState<SavedMove[]>([]);
  const [saved, setSaved] = useState<SavedMove | null>(null);
  const prepared = useRef<PreparedMove | null>(null);
  const continuing = useRef<Pick<SavedMove, "id" | "options" | "pair"> | undefined>(undefined);
  const retryReview = useRef(false);
  const [priorAnswers, setPriorAnswers] = useState<Resolutions>({});
  const [accepted, setAccepted] = useState(false);
  // A run that an account change ended, until its last request has settled.
  const [stopping, setStopping] = useState(false);
  const running = useRef(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (steps[step]) heading.current?.focus();
  }, [step]);
  useEffect(
    () => () => {
      generation.current++;
      operation.current?.abort();
    },
    [],
  );

  // Leaving stops a run after the current request, so the browser asks first.
  useEffect(() => {
    if (busy !== "running" && !stopping) return;
    const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", confirmLeave);
    return () => window.removeEventListener("beforeunload", confirmLeave);
  }, [busy, stopping]);

  const source = useMemo<PodSide | null>(
    () =>
      sourceState.root && sourceState.webId
        ? {
            root: sourceState.root,
            ownerWebId: sourceState.webId,
            implementation: sourceState.implementation,
            publicHttp: createPodHttp({
              root: sourceState.root,
              fetch: sourceConnection.publicFetch,
            }),
            http: createPodHttp({
              root: sourceState.root,
              fetch: sourceConnection.fetch,
            }),
          }
        : null,
    [sourceState.root, sourceState.webId, sourceState.implementation, sourceConnection],
  );
  const target = useMemo<PodSide | null>(
    () =>
      targetState.root && targetState.webId
        ? {
            root: targetState.root,
            ownerWebId: targetState.webId,
            implementation: targetState.implementation,
            http: createPodHttp({
              root: targetState.root,
              fetch: targetConnection.fetch,
            }),
          }
        : null,
    [targetState.root, targetState.webId, targetState.implementation, targetConnection],
  );

  const resetChoices = useCallback((side: PodSide | null) => {
    const likely = side !== null && onPodSpaces(side.root, side.ownerWebId);
    setLeaving(likely);
    setRewriteIris(likely);
    setRewriteWebId(false);
    setLeftOut([]);
    setOldAccount(null);
    setAccountChoice({ registrations: true, profile: false });
  }, []);

  const pair = useMemo(
    () => (source && target ? accountPair(source, target) : null),
    [source, target],
  );
  useEffect(() => {
    if (!pair || busy || stopping || step >= 3) return;
    let watching = true;
    void listMoves(pair).then(
      (found) => {
        if (watching) setMoves(found);
      },
      () => {
        if (watching) setMoves([]);
      },
    );
    return () => {
      watching = false;
    };
  }, [pair, busy, stopping, step]);

  async function forget(move: SavedMove) {
    if (!pair || pair.key !== move.pair) return;
    try {
      await removeMove(pair, move);
      setMoves((last) => last.filter((item) => item.id !== move.id));
      setSaved(null);
      setPrevious(null);
      sessionStorage.removeItem(journalKey);
      sessionStorage.removeItem(RUN_RECORD);
    } catch (error) {
      setError(
        error instanceof RecordConflict
          ? error.message
          : "The move record couldn’t be removed. Try again.",
      );
    }
  }

  // Invalidate reviewed decisions whenever credentials, storage, or direction change.
  useEffect(() => {
    generation.current++;
    operation.current?.abort();
    operation.current = null;
    prepared.current = null;
    // The report stays on screen through another sign-in. Keep its move
    // identity too. Only the same account pair can reopen its saved choices.
    retryReview.current = false;
    setPriorAnswers({});
    setSaved(null);
    setMoves([]);
    setPlan(null);
    setPausedPlan(false);
    setResolutions({});
    setAccepted(false);
    setStopping(running.current);
    setError(
      running.current
        ? "The move stopped because an account signed out or changed. Files that arrived stay in the new pod. The report is at the bottom of this page once the last step has finished."
        : null,
    );
    setBusy(null);
    setCancelling(false);
    setTargetContainer("");
    resetChoices(source);
    setStep((current) =>
      current === 5 ? current : source ? (target ? Math.min(current, 2) : Math.min(current, 1)) : 0,
    );
  }, [source, target, resetChoices]);

  const { destination, destinationError } = useMemo(() => {
    if (!target) return { destination: null };
    try {
      if (source) assertDisjoint(source.root, target.root);
    } catch {
      return { destination: null, destinationError: "Choose two separate pods." };
    }
    try {
      const name = targetContainer.trim();
      // Accept a pasted address from a previous move. A typed name is always one path segment.
      let address = name || target.root;
      if (name && !/^https?:\/\//i.test(name)) {
        if (/[\\/?#]|%[a-f\d]{2}/i.test(name)) throw new TypeError("Use one folder name");
        address = `${target.root}${encodeURIComponent(name)}/`;
      }
      return { destination: checkedDestination(target.root, address) };
    } catch {
      return {
        destination: null,
        destinationError: "Choose another folder name. Try a short name without slashes.",
      };
    }
  }, [target, source, targetContainer]);
  const questions = useMemo(() => {
    const exclusions = new Set(leftOut);
    return plan?.report.filter((item) => !isLeftOut(item, exclusions)) ?? [];
  }, [plan, leftOut]);
  const { unresolved, aborted } = useMemo(
    () => ({
      unresolved: questions.filter(
        (item) =>
          item.severity === "needs-decision" &&
          !item.options.some((option) => option.id === resolutions[item.id]),
      ).length,
      aborted: questions.some((item) => resolutions[item.id] === "abort"),
    }),
    [questions, resolutions],
  );
  const behind = useMemo(
    () => (plan && target ? staysBehind(plan, resolutions, leftOut, target.root) : []),
    [plan, resolutions, leftOut, target],
  );
  const { now: excluded, saved: exclusionsToSave } = useMemo(
    () =>
      plan && target
        ? omissions(plan, resolutions, leftOut, target.root)
        : { now: new Set<string>(), saved: new Set<string>() },
    [plan, target, resolutions, leftOut],
  );
  const nothingLeft = useMemo(
    () =>
      plan !== null &&
      plan.resources.length > 0 &&
      !plan.resources.some(
        (resource) => resource.targetUrl !== target?.root && !excluded.has(resource.sourceUrl),
      ),
    [plan, excluded, target],
  );
  const ready = Boolean(
    plan &&
      source &&
      target &&
      destination &&
      !unresolved &&
      !aborted &&
      !nothingLeft &&
      !busy &&
      !stopping &&
      accepted,
  );

  /** People have to be told only when the old pod, and with it their way in, goes away. */
  const people = useMemo(
    () => (plan && source && leaving ? peopleLeftBehind(plan, source.ownerWebId) : []),
    [plan, source, leaving],
  );
  const offer = useMemo<AccountOffer | null>(() => {
    if (!plan || !oldAccount) return null;
    const { name, photo, registrations } = oldAccount;
    const placed = withPlaces(plan, resolutions);
    const omitted = (url: string) => excluded.has(url.split("#", 1)[0] as string);
    const newPhoto = photo && !omitted(photo) ? newAddress(placed, photo) : undefined;
    return {
      registrations: movedRegistrations(placed, registrations, omitted),
      profile: { ...(name ? { name } : {}), ...(newPhoto ? { photo: newPhoto } : {}) },
    };
  }, [plan, oldAccount, excluded, resolutions]);

  function invalidateOptions(): void {
    setPlan(null);
    setResolutions({});
    setAccepted(false);
    setError(null);
  }

  async function prepare(resuming = false, selected?: SavedMove): Promise<void> {
    const resume = resuming ? (selected ?? continuing.current) : undefined;
    if (!source || !target || !pair || operation.current || (resume && resume.pair !== pair.key))
      return;
    if (!resuming || selected) retryReview.current = false;
    continuing.current = resume;
    const place = resume?.options.destination ?? destination;
    if (!place) return;
    const settings = resume?.options ?? {
      destination: place,
      leaving,
      rewriteIris,
      rewriteWebId: leaving && rewriteWebId,
    };
    if (resume) {
      setLeaving(settings.leaving);
      setRewriteIris(settings.rewriteIris);
      setRewriteWebId(settings.rewriteWebId);
      setTargetContainer(place === target.root ? "" : place);
    }
    prepared.current = null;
    const controller = new AbortController();
    const current = ++generation.current;
    operation.current = controller;
    setBusy("planning");
    setPausedPlan(false);
    setAccepted(false);
    setStep(3);
    setPlan(null);
    if (!resuming) setLeftOut([]);
    setOldAccount(null);
    setProgress(null);
    setError(null);
    setCancelling(false);
    const last = readPreviousRun();
    const release = keepAwake();
    const goesOn =
      !last?.recorded &&
      last?.source.root === source.root &&
      last.source.webId === source.ownerWebId &&
      last.target.root === target.root &&
      last.target.webId === target.ownerWebId;
    try {
      const move = await openMove(pair, settings, resume?.id);
      controller.signal.throwIfAborted();
      const restoring = move.prior && !move.prior.done;
      if (restoring) {
        continuing.current = move.prior;
        setLeftOut([...new Set([...move.excluded, ...(resuming && !selected ? leftOut : [])])]);
        if (!retryReview.current) setAccountChoice(move.choices.account);
      } else if (move.prior?.done && !retryReview.current) {
        // Repeating a finished move starts with the last selection. Keep
        // edits to it on a retry, and ask about sharing and replacements anew.
        setLeftOut(move.excluded);
      }
      let painted: Progress["phase"] | undefined;
      let paint = 0;
      const next = await planMigration({
        source,
        target,
        targetContainer: place,
        rewriteIris: settings.rewriteIris,
        rewriteWebId: settings.rewriteWebId,
        leaving: settings.leaving,
        journal: move.journal,
        unshared: goesOn ? leftUnshared() : [],
        signal: controller.signal,
        onProgress: (value) => {
          if (generation.current !== current) return;
          if (painted !== value.phase || performance.now() >= paint || value.done === value.total) {
            setProgress(value);
            painted = value.phase;
            paint = performance.now() + 80;
          }
        },
      });
      if (generation.current !== current) return;
      if (controller.signal.aborted) {
        setStep(2);
        return;
      }
      const account = await readAccounts(source, target, controller.signal);
      if (generation.current !== current) return;
      if (controller.signal.aborted) {
        setStep(2);
        return;
      }
      setOldAccount(account);
      prepared.current = move;
      setPlan(next);
      const answers: Record<string, OptionId> = {},
        prior: Record<string, OptionId> = {};
      for (const item of next.report) {
        if (item.severity === "info") {
          if (item.options.some((o) => o.id === item.recommended))
            answers[item.id] = item.recommended;
          continue;
        }
        const draft = retryReview.current ? resolutions[item.id] : undefined;
        const choice =
          draft ?? (restoring ? move.choices.answers.get(item.resourceUrl)?.[item.id] : undefined);
        if (!choice || !item.options.some((o) => o.id === choice)) continue;
        // Never apply a past replacement or permission grant to a fresh
        // version. Show the earlier answer and ask the person again.
        if (
          item.kind === "protected-target" ||
          item.kind === "finish" ||
          choice === "overwrite" ||
          choice === "expand" ||
          (item.kind === "not-shared" && choice === "per-resource")
        )
          prior[item.id] = choice;
        else answers[item.id] = choice;
      }
      setPriorAnswers(prior);
      setResolutions(answers);
      retryReview.current = false;
    } catch (error) {
      if (generation.current === current) {
        const pause = pauseFor(error);
        if (controller.signal.aborted) setStep(2);
        else if (error instanceof MissingChoices || (resume && pause?.reason === "storage")) {
          setError(new MissingChoices().message);
        } else if (pause || error instanceof RecordConflict) {
          setPausedPlan(true);
          setError(pause ? pauseWords[pause.reason] : (error as RecordConflict).message);
        } else
          setError(
            error instanceof InventoryLimitError
              ? error.message
              : error instanceof PlanBlock
                ? blockedStart(error, source.root, target.root)
                : "The plan could not be made. Check that both accounts are still signed in, then try again.",
          );
      }
    } finally {
      release();
      if (generation.current === current) {
        operation.current = null;
        setBusy(null);
        setCancelling(false);
      }
    }
  }

  /** Extras for the new account. The move works without them, so a refused read offers nothing. */
  async function readAccounts(
    from: PodSide,
    to: PodSide,
    signal: AbortSignal,
  ): Promise<OldAccount | null> {
    const { signal: limited, dispose } = deadline(20_000, signal);
    try {
      const old = await readOldAccount(sourceConnection, from, limited);
      const missing = await missingFromProfile(targetConnection, to, limited).catch(() => ({
        name: false,
        photo: false,
      }));
      return {
        registrations: old.registrations,
        ...(old.name && missing.name ? { name: old.name } : {}),
        ...(old.photo && missing.photo ? { photo: old.photo } : {}),
      };
    } catch {
      return null;
    } finally {
      dispose();
    }
  }

  /** Runs after the files arrived; whatever cannot be done is reported, never thrown. */
  async function setUpAccount(
    reviewed: MigrationPlan,
    result: MigrationResult,
    to: PodSide,
    signal: AbortSignal,
  ): Promise<AccountOutcome | undefined> {
    if (!offer || result.cancelled || !result.verified) return undefined;
    const arrived = arrivalCheck(reviewed, result);
    const entries = accountChoice.registrations
      ? offer.registrations.filter((entry) => arrived(entry.location))
      : [];
    const { name, photo } = offer.profile;
    const profile = {
      ...(name ? { name } : {}),
      ...(photo && arrived(photo) ? { photo } : {}),
    };
    const changeProfile = accountChoice.profile && Object.keys(profile).length > 0;
    if (!entries.length && !changeProfile) return undefined;
    const account = {
      root: to.root,
      webId: to.ownerWebId,
      fetch: targetConnection.fetch,
      publicFetch: targetConnection.publicFetch,
    };
    const total = entries.length + Number(changeProfile);
    setSettingUp({ done: 0, total });
    const outcome: AccountOutcome = { added: [], failed: [...entries] };
    try {
      if (entries.length)
        Object.assign(
          outcome,
          await addRegistrations(account, entries, {
            signal,
            onProgress: (done) => setSettingUp({ done, total }),
          }),
        );
      if (changeProfile) outcome.profile = await addToProfile(account, profile, signal);
    } catch {
      // Cancelled: what was not confirmed counts as not added.
      if (changeProfile) outcome.profile ??= false;
    } finally {
      setSettingUp(null);
    }
    return outcome;
  }

  async function start(): Promise<void> {
    const move = prepared.current;
    if (!ready || !plan || !source || !target || !pair || !move || operation.current) return;
    const controller = new AbortController();
    const current = ++generation.current;
    operation.current = controller;
    running.current = true;
    const release = keepAwake();
    setBusy("running");
    setStep(4);
    setProgress({ phase: "review", done: 0, total: plan.resources.length });
    setError(null);
    setCancelling(false);
    let executable: ReturnType<typeof finalizePlan>;
    try {
      executable =
        plan.resources.length < 32 && plan.report.length < 32
          ? finalizePlan(plan, resolutions, leftOut)
          : await finalizePlanInSteps(plan, resolutions, leftOut, {
              signal: controller.signal,
              onProgress: (value) => {
                if (generation.current === current) setProgress(value);
              },
            });
      controller.signal.throwIfAborted();
    } catch (error) {
      release();
      running.current = false;
      setStopping(false);
      if (generation.current === current) {
        operation.current = null;
        setBusy(null);
        setStep(3);
        setCancelling(false);
        if (!controller.signal.aborted)
          setError(
            error instanceof InventoryLimitError
              ? error.message
              : blockedStart(error, source.root, target.root),
          );
      }
      return;
    }
    let journal: RunReport = {
      version: 1,
      recorded: true,
      status: "running",
      source: { root: source.root, webId: source.ownerWebId },
      target: { root: target.root, webId: target.ownerWebId },
      startedAt: new Date().toISOString(),
      plan: executable.plan,
      resolutions,
      progress: null,
      result: null,
      leaving,
      people,
      log: [{ at: new Date().toISOString(), message: "The move started." }],
    };
    const persist = () => {
      if (!saveReport(journal)) setStorageWarning(true);
    };
    let entered = false;
    const omitted = new Set(leftOut);
    try {
      const answers = new Map<string, Record<string, OptionId>>();
      for (const item of questions) {
        const choice = resolutions[item.id];
        if (item.severity !== "needs-decision" || !choice) continue;
        const values = answers.get(item.resourceUrl) ?? {};
        values[item.id] = choice;
        answers.set(item.resourceUrl, values);
      }
      // A temporarily missing file or rule may return on the next Continue.
      if (move.prior && !move.prior.done)
        for (const [url, before] of move.choices.answers)
          answers.set(url, { ...before, ...answers.get(url) });
      // A file deliberately skipped in a clash stays excluded even if the
      // clash disappears and there is no longer a question to answer.
      for (const resource of plan.resources)
        if (resource.targetUrl !== target.root && exclusionsToSave.has(resource.sourceUrl))
          omitted.add(resource.sourceUrl);
      const finished = await move.run(
        [...omitted],
        async () => {
          controller.signal.throwIfAborted();
          entered = true;
          continuing.current = { id: move.id, options: move.options, pair: pair.key };
          setPrevious(null);
          setSaved(null);
          persist();
          const phases = new Set<Progress["phase"]>();
          let paint = 0;
          const result = await executeMigration(executable, {
            source,
            target,
            signal: controller.signal,
            onProgress: (value) => {
              if (generation.current !== current) return;
              journal.progress = value;
              const first = !phases.has(value.phase);
              if (first) {
                phases.add(value.phase);
                journal.log.push({
                  at: new Date().toISOString(),
                  message: phaseLabels[value.phase],
                });
                persist();
              }
              if (first || performance.now() >= paint || value.done === value.total) {
                setProgress(value);
                paint = performance.now() + 80;
              }
            },
          });
          journal = { ...journal, status: "finished", result };
          if (generation.current === current) {
            const account = await setUpAccount(executable.plan, result, target, controller.signal);
            if (account) journal = { ...journal, account };
          }
          return result.verified && !result.unshared?.length;
        },
        { answers, account: accountChoice },
      );
      if (generation.current === current) setSaved(finished);
    } catch (error) {
      if (!entered) {
        if (generation.current === current && !controller.signal.aborted) {
          retryReview.current = true;
          setLeftOut([...omitted]);
          setError(error instanceof RecordConflict ? error.message : pauseWords.storage);
          setPlan(null);
          setPausedPlan(true);
        }
        return;
      }
      if (pauseFor(error)?.reason === "storage") setError(pauseWords.storage);
      journal = {
        ...journal,
        status: "interrupted",
        log: [
          ...journal.log,
          {
            at: new Date().toISOString(),
            message: controller.signal.aborted
              ? "The person asked to stop. There is no complete report."
              : "The move stopped unexpectedly. Some of the last writes may have been done.",
          },
        ],
      };
    } finally {
      // Keep the record even when an account change ended the run: it lists what was written.
      release();
      if (entered) persist();
      running.current = false;
      setStopping(false);
      if (generation.current !== current) {
        if (entered) setPrevious(journal);
      } else {
        if (entered) setReport(journal);
        setStep(entered ? 5 : 3);
        setBusy(null);
        setCancelling(false);
        operation.current = null;
      }
    }
  }

  function cancel(): void {
    setCancelling(true);
    operation.current?.abort();
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to the move
      </a>
      <header className="app-header">
        <a href={import.meta.env.BASE_URL} className="brand">
          <span className="brand-mark" aria-hidden="true">
            ↗
          </span>
          <span>Pod Migrator</span>
        </a>
        <div className="header-actions">
          <span className="badge experimental">Experimental</span>
          <ThemeToggle />
        </div>
      </header>
      <main id="main">
        <section className={step === 0 ? "intro" : "intro compact"}>
          <h1>Your pod. A new home.</h1>
          {step === 0 && (
            <>
              <p>Copy your files between Solid pods, with a clear plan for who can access them.</p>
              <div className="safety-note">
                <span aria-hidden="true">◇</span> You see the plan first. Your old pod stays as it
                is.
              </div>
            </>
          )}
        </section>
        <nav aria-label="Steps">
          <ol className="stepper">
            {steps.map((label, index) => (
              <li
                key={label}
                aria-current={step === index ? "step" : undefined}
                className={step === index ? "active" : step > index ? "complete" : ""}
              >
                <span className="step-number" aria-hidden="true">
                  {step > index ? "✓" : index + 1}
                </span>
                <span>{label}</span>
              </li>
            ))}
          </ol>
        </nav>
        <div className="workspace">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Step {step + 1} of 6</span>
              <h2 ref={heading} tabIndex={-1}>
                {steps[step]}
              </h2>
            </div>
            {step < 3 && (
              <button
                type="button"
                className="swap-button"
                disabled={Boolean(busy) || !source || !target}
                onClick={() => {
                  const next = !swapped;
                  try {
                    sessionStorage.setItem(orderKey, String(next));
                  } catch {
                    /* The role order still works for this page. */
                  }
                  setSwapped(next);
                }}
              >
                {" "}
                <span aria-hidden="true">⇄</span> Swap old and new pod
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          {stopping && (
            <p role="status" className="muted">
              Waiting for the last step to finish…
            </p>
          )}
          {step < 3 &&
            pair &&
            !stopping &&
            moves
              .filter((move) => move.pair === pair.key)
              .map((move) => (
                <section className="notice" key={move.id} aria-label="Saved move">
                  <p>
                    {move.unavailable
                      ? new MissingChoices().message
                      : move.done
                        ? "This browser remembers the files you moved."
                        : "You have a move to finish."}{" "}
                    {move.options.destination}
                  </p>
                  {move.done || move.unavailable ? (
                    <button type="button" onClick={() => void forget(move)}>
                      Remove move record
                    </button>
                  ) : (
                    <>
                      <p>We’ll check what arrived and show a new plan first.</p>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => void prepare(true, move)}
                      >
                        Continue
                      </button>
                    </>
                  )}
                </section>
              ))}
          {step < 3 && (
            <p className="section-description">
              {step === 0
                ? "Start with the account that holds the files you want to copy."
                : step === 1
                  ? "Sign in to the account that will receive your files. You can use a different provider."
                  : "Choose where your files will go and how links should be handled."}
            </p>
          )}
          <div className={step < 3 ? "connections-grid" : "connections-grid is-away"}>
            <ConnectionCard
              key={sourceConnection.id}
              connection={sourceConnection}
              state={sourceState}
              side="source"
              disabled={Boolean(busy) || stopping || !!targetState.signingIn}
              hidden={step >= 3}
            />
            <div key="direction" className="direction" aria-hidden="true" hidden={step >= 3}>
              →
            </div>
            <ConnectionCard
              key={targetConnection.id}
              connection={targetConnection}
              state={targetState}
              side="target"
              later={step === 0}
              disabled={Boolean(busy) || stopping || !!sourceState.signingIn}
              hidden={step >= 3}
            />
          </div>
          {step === 0 && (
            <div className="actions">
              <button
                type="button"
                className="primary"
                disabled={!source}
                onClick={() => setStep(1)}
              >
                Continue to your new pod <span aria-hidden="true">→</span>
              </button>
            </div>
          )}
          {step === 1 && (
            <div className="actions">
              <button type="button" onClick={() => setStep(0)}>
                Back
              </button>
              <button
                type="button"
                className="primary"
                disabled={!source || !target}
                onClick={() => setStep(2)}
              >
                Continue to options <span aria-hidden="true">→</span>
              </button>
            </div>
          )}
          {step === 2 && (
            <>
              <section className="options-panel" aria-label="Options">
                <p className="muted">
                  This app can check up to {MAX_ITEMS.toLocaleString()} files and folders in each
                  pod, including the new copies.
                </p>
                <OldPodChoice
                  leaving={leaving}
                  suggested={source !== null && onPodSpaces(source.root, source.ownerWebId)}
                  onChange={(next) => {
                    invalidateOptions();
                    setLeaving(next);
                    setRewriteIris(next);
                    setRewriteWebId(false);
                  }}
                />
                <label className="field">
                  Folder in your new pod{" "}
                  <input
                    type="text"
                    placeholder="For example, Family photos"
                    value={targetContainer}
                    aria-describedby="destination-help"
                    onChange={(event) => {
                      invalidateOptions();
                      setTargetContainer(event.target.value);
                    }}
                  />
                </label>
                <p className="muted" id="destination-help">
                  Leave this blank for the top of your new pod. Or type a folder name. We’ll make
                  the folder if it’s missing.
                  {destination && (
                    <output aria-label="Where your files will go">{destination}</output>
                  )}
                </p>
                {destinationError && (
                  <p className="notice error" role="alert">
                    {destinationError}
                  </p>
                )}
                <label className="toggle-option">
                  <input
                    type="checkbox"
                    checked={rewriteIris}
                    onChange={(event) => {
                      invalidateOptions();
                      setRewriteIris(event.target.checked);
                    }}
                  />
                  <span>
                    <strong>Update links inside your data</strong>
                    <small>
                      Solid apps use links between records. This is called linked data. Links to the
                      old pod will point to the copies in your new pod. Other files, such as photos,
                      PDFs and web pages, and signed files are copied exactly as they are. Where a
                      link changes, comments that a file’s author typed between the data are lost.
                    </small>
                  </span>
                </label>
                {leaving && (
                  <label className="toggle-option">
                    <input
                      type="checkbox"
                      checked={rewriteWebId}
                      onChange={(event) => {
                        invalidateOptions();
                        setRewriteWebId(event.target.checked);
                      }}
                    />
                    <span>
                      <strong>Put your new account in place of your old one in your data</strong>
                      <small>
                        Tasks given to you and messages you wrote then show as yours in the new
                        account. Permissions, group lists and signed files don’t change. Leave this
                        off if the data has to keep showing who wrote it at the time.
                      </small>
                    </span>
                  </label>
                )}
              </section>
              <div className="notice">
                <strong>Planning only reads your pods.</strong> Nothing is written until you review
                the plan and select Start the move.
              </div>
              <div className="actions">
                <button type="button" onClick={() => setStep(1)}>
                  Back
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!source || !target || !destination}
                  onClick={() => {
                    void prepare();
                  }}
                >
                  Make the plan <span aria-hidden="true">→</span>
                </button>
              </div>
            </>
          )}
          {step === 3 && (
            <>
              {pausedPlan && !busy && (
                <button type="button" className="primary" onClick={() => void prepare(true)}>
                  Continue
                </button>
              )}
              {busy === "planning" && (
                <>
                  <ProgressView progress={progress} cancelling={cancelling} />
                  <button type="button" disabled={cancelling} onClick={cancel}>
                    Cancel planning
                  </button>
                </>
              )}
              {plan && !busy && (
                <>
                  <p className="section-description">
                    Check where your files go and answer the questions below. Nothing has been
                    written yet.
                  </p>
                  <div className="route-summary">
                    <div>
                      <span className="muted">From</span>
                      <p>{source?.root}</p>
                    </div>
                    <span aria-hidden="true">→</span>
                    <div>
                      <span className="muted">To</span>
                      <p>{destination}</p>
                    </div>
                  </div>
                  {source && (
                    <WhatMoves
                      plan={plan}
                      root={source.root}
                      leftOut={leftOut}
                      updatesLinks={rewriteIris}
                      onChange={(next) => {
                        setAccepted(false);
                        setLeftOut(next);
                      }}
                    />
                  )}
                  <PlanReport
                    plan={{ ...plan, report: questions }}
                    priorAnswers={priorAnswers}
                    people={people}
                    sourceRoot={source?.root ?? ""}
                    targetRoot={target?.root}
                    leftOut={leftOut}
                    resolutions={resolutions}
                    onChange={(next) => {
                      setAccepted(false);
                      setResolutions(next);
                    }}
                  />
                  {offer && target && (
                    <NewAccountChoices
                      offer={offer}
                      choice={accountChoice}
                      root={target.root}
                      onChange={(next) => {
                        setAccepted(false);
                        setAccountChoice(next);
                      }}
                    />
                  )}
                  <details>
                    <summary>Details</summary>
                    <p className="muted">
                      How the pods protect files: {plan.sourceSystem.toUpperCase()} in the old pod,{" "}
                      {plan.targetSystem.toUpperCase()} in the new one (WAC is Web Access Control,
                      ACP is Access Control Policies). Permission documents in the old pod:{" "}
                      {plan.stats.aclDocuments}.
                    </p>
                  </details>
                  <div
                    aria-live="polite"
                    className={`notice before-start ${aborted || behind.length ? "error" : ""}`}
                  >
                    {aborted ? (
                      <p>
                        <strong>Nothing will be moved.</strong> You chose to stop. Change that
                        answer, or go back.
                      </p>
                    ) : nothingLeft ? (
                      <p>
                        There are no files to move. Tick at least one under “Choose what to move”,
                        or change your answers.
                      </p>
                    ) : (
                      <>
                        {(behind.length > 0 || !unresolved) && (
                          <BeforeStart
                            plan={withPlaces(plan, resolutions)}
                            {...{ behind, leaving }}
                            root={source?.root ?? ""}
                          />
                        )}
                        <p>
                          {unresolved
                            ? `${unresolved.toLocaleString()} ${unresolved === 1 ? "question still needs" : "questions still need"} your answer.`
                            : "Every question has an answer. Confirm below, then start when you are ready."}
                        </p>
                      </>
                    )}
                  </div>
                  <label className="toggle-option acceptance">
                    <input
                      type="checkbox"
                      checked={accepted}
                      disabled={unresolved > 0 || aborted}
                      onChange={(event) => setAccepted(event.target.checked)}
                    />
                    <span>
                      I have checked where my files go
                      {behind.length > 0 &&
                        `, and I know that ${files(behind.length)} will not be copied`}
                      .
                    </span>
                  </label>
                  <div className="actions">
                    <button type="button" onClick={() => setStep(2)}>
                      Back to options
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={!ready}
                      onClick={() => {
                        void start();
                      }}
                    >
                      Start the move
                    </button>
                  </div>
                </>
              )}
              {!busy && !plan && (
                <button type="button" onClick={() => setStep(2)}>
                  Back to options
                </button>
              )}
            </>
          )}
          {step === 4 && (
            <>
              <p>Keep this tab open until the move is finished.</p>
              <ProgressView progress={progress} cancelling={cancelling} settingUp={settingUp} />
              <ol className="run-phases">
                {(["read", "lock", "copy", "grant", "verify"] as const).map((phase) => (
                  <li key={phase} aria-current={progress?.phase === phase ? "step" : undefined}>
                    {phaseLabels[phase]}
                  </li>
                ))}
              </ol>
              <p className="muted">
                If you stop, files that arrived stay in the new pod. Your old pod keeps everything.
              </p>
              <button type="button" className="danger" disabled={cancelling} onClick={cancel}>
                Stop the move
              </button>
            </>
          )}
          {step === 5 && report && (
            <>
              <ResultView report={report} />
              <div className="actions">
                {canContinue(report) && (
                  <button
                    type="button"
                    className="primary"
                    disabled={!!busy || stopping}
                    onClick={() => {
                      if (
                        !source ||
                        !target ||
                        report.source.root !== source.root ||
                        report.source.webId !== source.ownerWebId ||
                        report.target.root !== target.root ||
                        report.target.webId !== target.ownerWebId
                      ) {
                        setStep(0);
                        return;
                      }
                      void prepare(true, saved ?? undefined);
                    }}
                  >
                    Continue
                  </button>
                )}
                {saved?.done && (
                  <button type="button" onClick={() => void forget(saved)}>
                    Remove move record
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPlan(null);
                    setReport(null);
                    setResolutions({});
                    setTargetContainer("");
                    resetChoices(source);
                    setStep(0);
                  }}
                >
                  Move something else
                </button>
              </div>
            </>
          )}
          {storageWarning && (
            <p role="status" className="notice">
              This browser can’t keep the report for later. Save it before you leave this page.
            </p>
          )}
        </div>
        {previous && (
          <details className="previous-run">
            <summary>
              Report of your last move{" "}
              {previous.result?.cancelled
                ? "(stopped)"
                : previous.status === "interrupted"
                  ? "(interrupted)"
                  : ""}
            </summary>
            <ResultView report={previous} />
            <button
              type="button"
              onClick={() => {
                try {
                  sessionStorage.removeItem(journalKey);
                } catch {
                  /* Storage may be blocked. */
                }
                setPrevious(null);
              }}
            >
              Remove this report
            </button>
          </details>
        )}
      </main>
      <footer>
        <span>Made for your Solid data.</span>
        <span>Experimental software · Check your plan carefully.</span>
      </footer>
    </div>
  );
}
