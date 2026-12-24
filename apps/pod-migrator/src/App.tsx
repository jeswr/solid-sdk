// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { ErrorBoundary, ThemeProvider, ThemeToggle } from "@jeswr/app-shell";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  addRegistrations,
  addToProfile,
  arrived,
  missingFromProfile,
  movedRegistrations,
  newAddress,
  type OldAccount,
  readOldAccount,
} from "./auth/account.js";
import type { PodConnection } from "./auth/connections.js";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  type MigrationPlan,
  type MigrationResult,
  type PodSide,
  type Progress,
  planMigration,
  type Resolutions,
} from "./engine/index.js";
import {
  type AccountOutcome,
  AccountResult,
  NextSteps,
  OldLinks,
  PodFull,
} from "./ui/AfterMove.js";
import { ConnectionCard } from "./ui/ConnectionCard.js";
import { inside, onPodSpaces, peopleLeftBehind } from "./ui/leaving.js";
import { type AccountOffer, NewAccountChoices } from "./ui/NewAccount.js";
import { OldPodChoice } from "./ui/OldPod.js";
import { PlanReport } from "./ui/Report.js";
import { WhatMoves } from "./ui/WhatMoves.js";

export type { MigrationPlan, OptionId, ReportKind, Resolutions } from "./engine/index.js";

const steps = ["Your old pod", "Your new pod", "Options", "Check the plan", "Moving", "Result"];
const phaseLabels: Record<Progress["phase"], string> = {
  crawl: "Finding your files",
  "read-access": "Reading permissions",
  plan: "Preparing your plan",
  lock: "Protecting destination folders",
  copy: "Copying your files",
  grant: "Applying reviewed permissions",
  verify: "Checking copied files and permissions",
};
const journalKey = "pod-migrator:run-report:v1";
const orderKey = "pod-migrator:swapped:v1";

interface RunReport {
  version: 1;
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
        !(result.oldLinks === undefined || Array.isArray(result.oldLinks)) ||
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
    sessionStorage.setItem(journalKey, JSON.stringify(report));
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
          ? "Stopping after the current request…"
          : progress
            ? phaseLabels[progress.phase]
            : "Getting ready…"}
      </p>
      <progress
        aria-label={progress ? phaseLabels[progress.phase] : "Migration progress"}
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

function ResultView({ report }: { report: RunReport }) {
  const result = report.result;
  return (
    <div className="result-view">
      <span className="eyebrow">Migration report</span>
      <h2>
        {!result
          ? "Migration interrupted"
          : result.cancelled
            ? "Migration cancelled"
            : result.stopped === "quota"
              ? "Your new pod is full"
              : result.failed.length
                ? "Migration finished with failures"
                : result.copied.length
                  ? "Migration finished"
                  : "No files were copied"}
      </h2>
      <p>
        {!result
          ? "The last request may have completed. Files may already exist at the destination. Review the log and create a fresh plan before trying again."
          : result.cancelled
            ? "The run has stopped. Files already copied remain at the destination. Review the report before starting again."
            : result.copied.length || result.failed.length
              ? "Your source files remain in place. Here is what happened at the destination."
              : "Everything was left out by your choices, or the old pod has no files. Do not delete the old pod."}
      </p>
      {result && (
        <>
          <dl className="stats">
            <div>
              <dt>Copied</dt>
              <dd>{result.copied.length}</dd>
            </div>
            <div>
              <dt>Skipped</dt>
              <dd>{result.skipped.length}</dd>
            </div>
            <div>
              <dt>Failed</dt>
              <dd>{result.failed.length}</dd>
            </div>
            <div>
              <dt>Permission documents written</dt>
              <dd>{result.aclWritten.length}</dd>
            </div>
          </dl>
          {result.stopped === "quota" && <PodFull result={result} />}
          {!(result.stopped === "quota" && result.failed.length === 1) && (
            <p className={`notice ${result.verified ? "success" : "error"}`}>
              <strong>
                {result.verified ? "Verification passed" : "Verification has not passed"}
              </strong>
              <br />
              {result.verified
                ? "The copied data and permission rules were checked."
                : "Do not assume all files and permissions have been verified. Review the failures and run log."}
            </p>
          )}
          {report.leaving && result.verified && result.copied.length > 0 && (
            <NextSteps
              oldWebId={report.source.webId}
              newWebId={report.target.webId}
              people={report.people ?? []}
            />
          )}
          {report.account && <AccountResult outcome={report.account} root={report.target.root} />}
          {result.failed.length > 0 && result.stopped !== "quota" && (
            <section aria-label="Failures">
              <h3>Failures</h3>
              <ul>
                {result.failed.map((failure) => (
                  <li key={failure.url}>
                    <strong className="resource-url">{failure.url}</strong>
                    <p>{failure.error}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {result.oldLinks && <OldLinks urls={result.oldLinks} />}
          {result.skipped.length > 0 && (
            <details>
              <summary>Skipped files ({result.skipped.length})</summary>
              <ul>
                {result.skipped.map((item) => (
                  <li key={item.url}>
                    {item.url}: {item.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <details>
        <summary>Run log</summary>
        <ul className="run-log">
          {report.log.map((entry) => (
            <li key={`${entry.at}-${entry.message}`}>
              <time>{entry.at}</time> {entry.message}
            </li>
          ))}
          {result?.log.map((entry) => (
            <li key={`engine-${entry.at}-${entry.level}-${entry.message}`}>
              <time>{entry.at}</time> [{entry.level}] {entry.message}
            </li>
          ))}
        </ul>
      </details>
      <button type="button" className="primary" onClick={() => downloadReport(report)}>
        Download report JSON
      </button>
    </div>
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
  const [report, setReport] = useState<RunReport | null>(null);
  const [previous, setPrevious] = useState(readPreviousRun);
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
    const closing = side !== null && onPodSpaces(side.root, side.ownerWebId);
    setLeaving(closing);
    setRewriteIris(closing);
    setRewriteWebId(false);
    setLeftOut([]);
    setOldAccount(null);
    setAccountChoice({ registrations: true, profile: false });
  }, []);

  // Invalidate reviewed decisions whenever credentials, storage, or direction change.
  useEffect(() => {
    generation.current++;
    operation.current?.abort();
    operation.current = null;
    setPlan(null);
    setResolutions({});
    setAccepted(false);
    setStopping(running.current);
    setError(
      running.current
        ? "The migration stopped because an account signed out or changed. Files already copied stay in the new pod. The report is at the bottom of this page once the last request has finished."
        : null,
    );
    setBusy(null);
    setCancelling(false);
    setTargetContainer(target?.root ?? "");
    resetChoices(source);
    setStep((current) =>
      current === 5 ? current : source ? (target ? Math.min(current, 2) : Math.min(current, 1)) : 0,
    );
  }, [source, target, resetChoices]);

  let destination: string | null = null;
  let destinationError: string | null = null;
  if (target && targetContainer.trim()) {
    try {
      destination = assertWithinPodScope(target.root, targetContainer.trim());
      const url = new URL(destination);
      if (!url.pathname.endsWith("/") || url.hash || url.search) throw new Error("Not a container");
      if (source) {
        // Overlapping trees can cause recursive copies or modify the source.
        const overlaps = (a: string, b: string) => {
          try {
            assertWithinPodScope(a, b);
            return true;
          } catch {
            return false;
          }
        };
        if (overlaps(source.root, destination) || overlaps(destination, source.root))
          throw new Error("Overlapping pods");
      }
    } catch {
      destination = null;
      destinationError =
        "Choose a folder URL ending in / inside the target pod, outside the source tree, with no query or fragment.";
    }
  }
  const questions = plan?.report.filter((item) => !inside(item.resourceUrl, leftOut)) ?? [];
  const unresolved = questions.filter(
    (item) =>
      item.severity === "needs-decision" &&
      !item.options.some((option) => option.id === resolutions[item.id]),
  ).length;
  const aborted = questions.some((item) => resolutions[item.id] === "abort");
  const nothingLeft =
    plan !== null &&
    plan.resources.length > 0 &&
    !plan.resources.some(
      (resource) => resource.kind === "resource" && !inside(resource.sourceUrl, leftOut),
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
  const people = plan && source && leaving ? peopleLeftBehind(plan, source.ownerWebId) : [];
  const offer = useMemo<AccountOffer | null>(() => {
    if (!plan || !oldAccount) return null;
    const { name, photo, registrations } = oldAccount;
    const newPhoto = photo && !inside(photo, leftOut) ? newAddress(plan, photo) : undefined;
    return {
      registrations: movedRegistrations(plan, registrations, (url) => inside(url, leftOut)),
      profile: { ...(name ? { name } : {}), ...(newPhoto ? { photo: newPhoto } : {}) },
    };
  }, [plan, oldAccount, leftOut]);

  function invalidateOptions(): void {
    setPlan(null);
    setResolutions({});
    setAccepted(false);
    setError(null);
  }

  async function prepare(): Promise<void> {
    if (!source || !target || !destination || operation.current) return;
    const controller = new AbortController();
    const current = ++generation.current;
    operation.current = controller;
    setBusy("planning");
    setAccepted(false);
    setStep(3);
    setPlan(null);
    setLeftOut([]);
    setOldAccount(null);
    setProgress(null);
    setError(null);
    setCancelling(false);
    try {
      const next = await planMigration({
        source,
        target,
        targetContainer: destination,
        rewriteIris,
        rewriteWebId: leaving && rewriteWebId,
        signal: controller.signal,
        onProgress: (value) => {
          if (generation.current === current) setProgress(value);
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
      setPlan(next);
      setResolutions(
        Object.fromEntries(
          next.report
            .filter(
              (item) =>
                item.severity === "info" &&
                item.options.some((option) => option.id === item.recommended),
            )
            .map((item) => [item.id, item.recommended]),
        ),
      );
    } catch {
      if (generation.current === current) {
        if (controller.signal.aborted) setStep(2);
        else
          setError(
            "The plan could not be prepared. Check both sign-ins and pod access, then try again.",
          );
      }
    } finally {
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
    const limited = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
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
    }
  }

  /** Runs after the files arrived; whatever cannot be done is reported, never thrown. */
  async function setUpAccount(
    reviewed: MigrationPlan,
    result: MigrationResult,
    to: PodSide,
    signal: AbortSignal,
  ): Promise<AccountOutcome | undefined> {
    if (!offer || !result.copied.length || result.cancelled) return undefined;
    const entries = accountChoice.registrations
      ? offer.registrations.filter((entry) => arrived(reviewed, result, entry.location))
      : [];
    const { name, photo } = offer.profile;
    const profile = {
      ...(name ? { name } : {}),
      ...(photo && arrived(reviewed, result, photo) ? { photo } : {}),
    };
    const changeProfile = accountChoice.profile && Object.keys(profile).length > 0;
    if (!entries.length && !changeProfile) return undefined;
    const account = { root: to.root, webId: to.ownerWebId, fetch: targetConnection.fetch };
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
    if (!ready || !plan || !source || !target || operation.current) return;
    let executable: ReturnType<typeof finalizePlan>;
    try {
      executable = finalizePlan(plan, resolutions, leftOut);
    } catch {
      setError(
        "This plan cannot run safely with these choices, so nothing was written. A folder that is already in the new pod may be open to more people than your files are: leave that folder out, or go back and choose a new target folder.",
      );
      return;
    }
    const controller = new AbortController();
    const current = ++generation.current;
    operation.current = controller;
    running.current = true;
    setBusy("running");
    setStep(4);
    setProgress(null);
    setError(null);
    setCancelling(false);
    setPrevious(null);
    let journal: RunReport = {
      version: 1,
      status: "running",
      source: { root: source.root, webId: source.ownerWebId },
      target: { root: target.root, webId: target.ownerWebId },
      startedAt: new Date().toISOString(),
      plan,
      resolutions,
      progress: null,
      result: null,
      leaving,
      people,
      log: [{ at: new Date().toISOString(), message: "Migration started." }],
    };
    const persist = () => {
      if (!saveReport(journal)) setStorageWarning(true);
    };
    persist();
    try {
      const result = await executeMigration(executable, {
        source,
        target,
        signal: controller.signal,
        onProgress: (value) => {
          if (generation.current !== current) return;
          if (journal.progress?.phase !== value.phase)
            journal.log.push({ at: new Date().toISOString(), message: phaseLabels[value.phase] });
          journal = { ...journal, progress: value };
          persist();
          setProgress(value);
        },
      });
      journal = { ...journal, status: "finished", result };
      persist();
      if (generation.current === current) {
        const account = await setUpAccount(plan, result, target, controller.signal);
        if (account) journal = { ...journal, account };
      }
    } catch {
      journal = {
        ...journal,
        status: "interrupted",
        log: [
          ...journal.log,
          {
            at: new Date().toISOString(),
            message: controller.signal.aborted
              ? "Cancellation requested. A complete report was not available."
              : "The migration stopped unexpectedly. Partial writes may have completed.",
          },
        ],
      };
    } finally {
      // Keep the record even when an account change ended the run: it lists what was written.
      persist();
      running.current = false;
      setStopping(false);
      if (generation.current !== current) setPrevious(journal);
      else {
        setReport(journal);
        setStep(5);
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
        Skip to migration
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
                <span aria-hidden="true">◇</span> Review first. Keep control. Your source stays in
                place.
              </div>
            </>
          )}
        </section>
        <nav aria-label="Migration steps">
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
              Waiting for the last request to finish…
            </p>
          )}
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
                Continue to target <span aria-hidden="true">→</span>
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
              <section className="options-panel" aria-label="Migration options">
                <OldPodChoice
                  leaving={leaving}
                  closing={source !== null && onPodSpaces(source.root, source.ownerWebId)}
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
                    type="url"
                    value={targetContainer}
                    aria-describedby="destination-help"
                    onChange={(event) => {
                      invalidateOptions();
                      setTargetContainer(event.target.value);
                    }}
                  />
                </label>
                <p className="muted" id="destination-help">
                  Defaults to the top of your new pod. To keep everything together, add a new folder
                  name ending in /, and it will be created.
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
                      Links that lead to the old pod will lead to the same thing in the new pod.
                      This covers linked data, the format Solid apps use. Other files, such as
                      photos, PDFs and web pages, and signed files are copied exactly as they are.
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
                the plan and select Start migration.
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
                  Create migration plan <span aria-hidden="true">→</span>
                </button>
              </div>
            </>
          )}
          {step === 3 && (
            <>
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
                  <p className="muted">
                    Permission systems:{" "}
                    <abbr title="Web Access Control (WAC) and Access Control Policies (ACP) describe who can access pod data.">
                      {plan.sourceSystem.toUpperCase()} → {plan.targetSystem.toUpperCase()}
                    </abbr>
                  </p>
                  <PlanReport
                    plan={{ ...plan, report: questions }}
                    people={people}
                    sourceRoot={source?.root ?? ""}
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
                      onChange={setAccountChoice}
                    />
                  )}
                  <div aria-live="polite" className={`notice ${aborted ? "error" : ""}`}>
                    {aborted ? (
                      <>
                        <strong>Migration will not run.</strong> You chose to stop it. Change that
                        choice, or go back.
                      </>
                    ) : nothingLeft ? (
                      "There are no files to move. Tick at least one under “Choose what to move”."
                    ) : unresolved ? (
                      `${unresolved.toLocaleString()} ${unresolved === 1 ? "item still needs" : "items still need"} your choice.`
                    ) : (
                      "Every choice is made. Confirm below, then start when you are ready."
                    )}
                  </div>
                  <label className="toggle-option acceptance">
                    <input
                      type="checkbox"
                      checked={accepted}
                      disabled={unresolved > 0 || aborted}
                      onChange={(event) => setAccepted(event.target.checked)}
                    />
                    <span>I have reviewed the destination and these choices.</span>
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
                      Start migration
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
              <p>Keep this tab open while the migration runs.</p>
              <ProgressView progress={progress} cancelling={cancelling} settingUp={settingUp} />
              <ol className="run-phases">
                {(["lock", "copy", "grant", "verify"] as const).map((phase) => (
                  <li key={phase} aria-current={progress?.phase === phase ? "step" : undefined}>
                    {phaseLabels[phase]}
                  </li>
                ))}
              </ol>
              <p className="muted">
                Cancel stops after the current request. Files already copied remain at the
                destination.
              </p>
              <button type="button" className="danger" disabled={cancelling} onClick={cancel}>
                Cancel migration
              </button>
            </>
          )}
          {step === 5 && report && (
            <>
              <ResultView report={report} />
              <div className="actions">
                <button
                  type="button"
                  onClick={() => {
                    setPlan(null);
                    setReport(null);
                    setResolutions({});
                    setTargetContainer(target?.root ?? "");
                    resetChoices(source);
                    setStep(0);
                  }}
                >
                  Plan another migration
                </button>
              </div>
            </>
          )}
          {storageWarning && (
            <p role="status" className="notice">
              This browser could not save the run log for reload. Download the report before
              leaving.
            </p>
          )}
        </div>
        {previous && (
          <details className="previous-run">
            <summary>
              Report from your previous run{" "}
              {previous.result?.cancelled
                ? "(cancelled)"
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
              Dismiss previous report
            </button>
          </details>
        )}
      </main>
      <footer>
        <span>Made for your Solid data.</span>
        <span>Experimental software · Review your plan carefully.</span>
      </footer>
    </div>
  );
}
