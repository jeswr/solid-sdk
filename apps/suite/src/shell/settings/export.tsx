// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { Button, Checkbox, Progress } from "@jeswr/suite-ui";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { sampleUrls } from "../../lib/demo-pod/assets";
import { getDemoPod } from "../../lib/demo-pod/open";
import { companionApps } from "../../welcome/apps";
import { warnBeforeLeaving } from "../lib/leave-warning";
import { useAccounts } from "../session/accounts-provider";
import { RequiresOnline } from "../sync/requires-online";
import { exportApps, exportRootFolders } from "./export-apps";
import { createTakeoutJob, exportFilename, skippedSummary, type TakeoutState } from "./export-job";

const bytes = (value: number) => `${value.toLocaleString()} bytes`;
const empty: TakeoutState = { phase: "idle" };
const migrator = companionApps.find((app) => app.id === "pod-migrator");

/** Where each app saves files that other programs open. */
const readable = [
  ["/docs", "Docs", "open a document, then download it as Word, PDF, a web page or Markdown"],
  ["/sheets", "Sheets", "open a spreadsheet, then download it as Excel or CSV"],
  ["/slides", "Slides", "open a presentation, then download it as PowerPoint or save it as PDF"],
  ["/contacts", "Contacts", "Export all saves one file for other address books (.vcf)"],
  ["/calendar", "Calendar", "Export in a calendar's menu saves a file for other calendars (.ics)"],
] as const;

export function ExportSettings() {
  const { active, status, sessionVersion, isActiveAccount } = useAccounts();
  if (
    !active ||
    status === "expired" ||
    status === "signed-out" ||
    (status === "ready" && !isActiveAccount(active.id, sessionVersion))
  )
    return <p>Sign in to export your pod.</p>;
  // A brief loading state can keep a job. A new login for the same account
  // must never inherit its open stream, file handle or ZIP download.
  const key = JSON.stringify([
    active.id,
    active.webId,
    active.storageUrl,
    active.kind,
    sessionVersion,
  ]);
  return (
    <>
      <MoveSettings />
      <AccountExportSettings key={key} />
      <ReadableExports />
    </>
  );
}

function ReadableExports() {
  return (
    <section aria-labelledby="readable-heading">
      <h2 id="readable-heading">Get files you can open</h2>
      <p>To read or print your things in other programs, export them from the app they are in.</p>
      <ul>
        {readable.map(([href, name, how]) => (
          <li key={href}>
            <Link href={href}>{name}</Link>: {how}.
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Moving between pods is an app of its own: it signs in to both pods at once. */
function MoveSettings() {
  return (
    <section aria-labelledby="move-heading">
      <h2 id="move-heading">Move to another pod</h2>
      <p>
        Pod Migrator copies your files to a pod at another provider and shows who will be able to
        open them before anything is written. This pod stays as it is.
      </p>
      <div className="settings-choice-row">
        <Button variant="outline" asChild>
          <a href={migrator?.href} target="_blank" rel="noopener noreferrer">
            Open Pod Migrator
            <span className="suite-sr-only">
              {process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
                ? " (opens outside Solid Suite)"
                : " (opens in a new tab)"}
            </span>
          </a>
        </Button>
      </div>
    </section>
  );
}

function AccountExportSettings() {
  const accounts = useAccounts();
  const latest = useRef(accounts);
  latest.current = accounts;
  const [job, setJob] = useState<ReturnType<typeof createTakeoutJob>>();
  const [folders, setFolders] = useState<{ url: string; label: string }[]>([]);
  const [apps, setApps] = useState<{ label: string; urls: string[] }[]>([]);
  const [everything, setEverything] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const activeId = accounts.active?.id;
  const storageUrl = accounts.active?.storageUrl;
  const webId = accounts.active?.webId;
  const sessionVersion = accounts.sessionVersion;
  const demo = accounts.active?.kind === "demo";
  const waiting = useRef(new Set<() => void>());
  useEffect(() => {
    if (accounts.status === "ready") for (const resume of waiting.current) resume();
  }, [accounts.status]);
  useLayoutEffect(() => {
    if (!activeId || !storageUrl || !webId) {
      setJob(undefined);
      return;
    }
    const controller = new AbortController();
    const sameAccount = () =>
      latest.current.active?.id === activeId &&
      latest.current.active.webId === webId &&
      latest.current.active.storageUrl === storageUrl &&
      latest.current.sessionVersion === sessionVersion &&
      (latest.current.status === "loading" ||
        latest.current.isActiveAccount(activeId, sessionVersion));
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const signal = init?.signal
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal;
      signal.throwIfAborted();
      while (sameAccount() && latest.current.status !== "ready") {
        await new Promise<void>((resolve, reject) => {
          const resume = () => {
            waiting.current.delete(resume);
            signal.removeEventListener("abort", abort);
            resolve();
          };
          const abort = () => {
            waiting.current.delete(resume);
            reject(signal.reason);
          };
          waiting.current.add(resume);
          signal.addEventListener("abort", abort, { once: true });
        });
      }
      if (!sameAccount()) throw new Error("Account changed");
      const response = await latest.current.fetch(input, { ...init, signal });
      if (signal.aborted || !sameAccount()) {
        void response.body?.cancel().catch(() => {});
        throw new Error("Account changed");
      }
      return response;
    };
    const next = createTakeoutJob(
      fetch,
      storageUrl,
      undefined,
      undefined,
      demo ? async () => sampleUrls((await getDemoPod()).snapshot().resources) : undefined,
    );
    setJob(next);
    setFolders([]);
    setApps([]);
    setEverything(true);
    setSelected([]);
    void next.plan();
    void exportRootFolders(fetch, storageUrl, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) setFolders(found);
      })
      .catch(() => {});
    void exportApps(fetch, storageUrl, webId, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) setApps(found);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      next.dispose();
    };
  }, [activeId, storageUrl, webId, demo, sessionVersion]);
  const state = useSyncExternalStore(
    job?.subscribe ?? (() => () => {}),
    job?.snapshot ?? (() => empty),
    () => empty,
  );
  useEffect(() => {
    if (state.phase !== "exporting" && !state.download) return;
    return warnBeforeLeaving();
  }, [state.phase, state.download]);
  const fileCount = useMemo(
    () =>
      state.plan?.resources.reduce((count, item) => count + Number(item.kind !== "container"), 0) ??
      0,
    [state.plan],
  );
  const busy = state.phase === "planning" || state.phase === "exporting";
  const choose = (all: boolean, urls: string[]) => {
    setEverything(all);
    setSelected(urls);
    void job?.plan(all ? undefined : urls);
  };
  const skipped = useMemo(
    () => state.manifest?.entries.filter((entry) => entry.error) ?? [],
    [state.manifest],
  );
  const option = (id: string, label: string, urls: string[]) => (
    <label key={id} htmlFor={id} className="settings-toggle export-choice">
      <Checkbox
        id={id}
        checked={urls.every((url) => selected.includes(url))}
        onCheckedChange={(checked) => {
          const others = selected.filter((url) => !urls.includes(url));
          choose(false, checked === true ? [...others, ...urls] : others);
        }}
      />
      {label}
    </label>
  );
  const folderOptions = folders.map(({ url, label }, index) =>
    option(`export-folder-${index}`, label, [url]),
  );
  const unreadable = skippedSummary(state.plan?.resources ?? []);
  return (
    <section aria-labelledby="export-heading">
      <h2 id="export-heading">Download your data</h2>
      <p>
        Keep a copy of your files in a ZIP. Files you can't read are left out. You can't restore
        this ZIP in Solid Suite. To move your files to another pod, use Pod Migrator above.
      </p>
      {demo && (
        <p>
          The demo's own sample photos, songs and files are left out. Everything you add or change
          is included.
        </p>
      )}
      <fieldset disabled={state.phase === "exporting"}>
        <legend>What to export</legend>
        <label className="settings-toggle">
          <input
            type="radio"
            name="export-scope"
            checked={everything}
            onChange={() => choose(true, [])}
          />
          Everything
        </label>
        <label className="settings-toggle">
          <input
            type="radio"
            name="export-scope"
            checked={!everything}
            onChange={() => choose(false, selected)}
          />
          Choose apps or folders
        </label>
        {!everything && (
          <>
            {apps.map(({ label, urls }, index) => option(`export-app-${index}`, label, urls))}
            {apps.length > 0 && folders.length > 0 ? (
              <details>
                <summary>Show folders</summary>
                {folderOptions}
              </details>
            ) : (
              folderOptions
            )}
            {!apps.length && !folders.length && <p>No apps or folders were found.</p>}
          </>
        )}
      </fieldset>
      <div role="status" aria-live="polite">
        {state.phase === "planning" && <p>Estimating your export…</p>}
        {state.plan && (
          <p>
            Estimate: {fileCount} files, {bytes(state.plan.estimatedBytes)}
            {state.plan.unknownSizes > 0 &&
              `, plus ${state.plan.unknownSizes} files of unknown size`}
            .{unreadable && ` ${unreadable} can't be read and will be left out.`}
          </p>
        )}
        {state.progress && (
          <p>
            {state.progress.files} of {state.progress.totalFiles} files processed ·{" "}
            {bytes(state.progress.bytes)} read
          </p>
        )}
        {state.phase === "cancelled" && <p>Export cancelled.</p>}
        {state.phase === "complete" && (
          <p>
            {state.saved ? "Export saved." : "Export ready."}{" "}
            {skipped.length
              ? `Skipped or incomplete: ${skippedSummary(skipped)}.`
              : "Nothing was skipped."}
          </p>
        )}
      </div>
      {state.phase === "exporting" && (
        <Progress
          aria-label="Export progress"
          max={Math.max(1, state.progress?.totalFiles ?? 1)}
          value={state.progress?.files ?? 0}
        />
      )}
      {state.warning && <p role="note">{state.warning}</p>}
      {state.error && <p role="alert">{state.error}</p>}
      <div className="settings-choice-row">
        {busy ? (
          <Button variant="outline" onClick={() => job?.cancel()}>
            Cancel
          </Button>
        ) : state.download ? (
          <Button asChild>
            <a href={state.download} download={exportFilename()}>
              Download ZIP
            </a>
          </Button>
        ) : (
          <RequiresOnline>
            <Button
              disabled={!job || state.phase !== "ready" || (!everything && selected.length === 0)}
              onClick={() => void job?.start()}
            >
              Start export
            </Button>
          </RequiresOnline>
        )}
        {!busy && state.phase !== "ready" && (
          <Button
            variant="outline"
            onClick={() => void job?.plan(everything ? undefined : selected)}
          >
            Refresh estimate
          </Button>
        )}
      </div>
      {skipped.length > 0 && (
        <details>
          <summary>Skipped or incomplete items ({skipped.length})</summary>
          <ul>
            {skipped.map((entry) => (
              <li key={entry.url} className="export-skipped">
                {entry.url}
                {entry.kind === "container" && " and everything in it"}: {entry.error?.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
