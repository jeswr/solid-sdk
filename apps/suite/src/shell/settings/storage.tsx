// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";
import { createPodClient } from "@jeswr/storage-client";
import { Button, formatBytes, PodMeter } from "@jeswr/suite-ui";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { nameOf } from "@/apps/drive/lib/files/paths";
import { hrefFor } from "@/apps/drive/lib/files/urls";
import { getDemoPod } from "../../lib/demo-pod/open";
import { capabilityRows } from "../lib/settings-capabilities";
import {
  demoUsage,
  folderTrail,
  type LargestItem,
  largestItems,
  measureUsage,
  type UsageReport,
  usageReport,
} from "../lib/settings-usage";
import { useAccounts } from "../session/accounts-provider";
import { useDisplayPreferences } from "./display";

type Usage =
  | { scope: string; report: UsageReport; largest: LargestItem[] }
  | { scope: string; failed: true }
  | null;

/**
 * Demo pods are measured from their in-browser snapshot; real storage is measured
 * from the sizes its own listings report. The walk is aborted when the account or page changes.
 */
function useStorageUsage(): { usage: Usage; measuring: boolean; measure: () => void } {
  const accounts = useAccounts();
  const { active, status, sessionVersion } = accounts;
  const [usage, setUsage] = useState<Usage>(null);
  const [attempt, setAttempt] = useState(0);
  const id = active?.id;
  const kind = active?.kind;
  const storageUrl = active?.storageUrl;
  const scope = JSON.stringify([id, active?.webId, storageUrl, kind, sessionVersion]);
  // `fetchFor` throws once the session has ended (expired, retiring), so it is never called
  // during render: an ended session fails the walk, not the page.
  const latest = useRef(accounts);
  latest.current = accounts;
  useEffect(() => {
    void attempt;
    if (!id || status !== "ready") return;
    const controller = new AbortController();
    const { signal } = controller;
    setUsage(null);
    const largest = largestItems(storageUrl ?? "");
    if (kind === "demo")
      void getDemoPod()
        .then((pod) => {
          const report = demoUsage(pod.snapshot().resources, largest.add);
          if (!signal.aborted) setUsage({ scope, largest: largest.items, report });
        })
        .catch(() => {
          if (!signal.aborted) setUsage({ scope, failed: true });
        });
    else if (storageUrl) {
      // The walk belongs to the account it started for: every request goes out as that account,
      // even if another account becomes active meanwhile (the effect then aborts the walk).
      const { active: account, fetch, fetchFor } = latest.current;
      const accountFetch: typeof globalThis.fetch = async (input, init) => {
        const now = latest.current;
        if (
          !account ||
          sessionVersion !== now.sessionVersion ||
          (now.active?.id === id &&
            (now.status !== "ready" ||
              now.active.storageUrl !== storageUrl ||
              now.active.webId !== account.webId ||
              now.isActiveAccount?.(id, sessionVersion) === false))
        )
          throw new Error("Signed out");
        // Older adapters without fetchFor only offer the active account's fetch.
        if (!fetchFor && now.active?.id !== id) throw new Error("Account changed");
        return (fetchFor ? fetchFor(account) : fetch)(input, {
          ...init,
          signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
        });
      };
      void createPodClient({ storage: storageUrl, fetch: accountFetch, signal })
        .then(({ storage }) => measureUsage(storage, signal, undefined, largest.add))
        .then((measurement) => {
          if (!signal.aborted)
            setUsage({ scope, largest: largest.items, report: usageReport(measurement) });
        })
        .catch(() => {
          if (!signal.aborted) setUsage({ scope, failed: true });
        });
    }
    return () => controller.abort();
  }, [id, kind, storageUrl, status, attempt, scope, sessionVersion]);
  const current = usage && usage.scope === scope && status === "ready" ? usage : null;
  return {
    usage: current,
    measuring: Boolean(id) && !current && (status === "ready" || status === "loading"),
    measure: () => setAttempt((value) => value + 1),
  };
}

const partialCopy = {
  budget: "Your storage holds more items than were counted here, so it uses at least this much.",
  unreadable: "Some folders couldn't be opened, so your storage uses at least this much.",
  unsized: "Your storage didn't report the size of some items, so it uses at least this much.",
} as const;

export function StorageSettings() {
  const caps = useCapabilities();
  const { active, status } = useAccounts();
  const { technicalDetails } = useDisplayPreferences();
  const { usage, measuring, measure } = useStorageUsage();
  const report = usage && "report" in usage ? usage.report : null;
  return (
    <>
      <section aria-label="Storage usage">
        <h2>Storage usage</h2>
        {report && report.status !== "unknown" ? (
          <PodMeter used={report.used} />
        ) : (
          <PodMeter state={{ status: measuring ? "loading" : "empty" }} />
        )}
        {report?.status === "partial" && <p>{partialCopy[report.reason]}</p>}
        {report?.status === "unknown" && (
          <p>Your storage doesn't report how big your items are, so usage is unknown.</p>
        )}
        {usage && "failed" in usage && <p>We couldn't measure your storage just now.</p>}
        {active?.kind === "demo" && (
          <p>
            Sample files come with the demo. They don’t use your storage or appear under Largest
            items.
          </p>
        )}
        {status === "expired" && <p>Sign in again to measure your storage.</p>}
        {status === "ready" && !measuring && active?.kind !== "demo" && (
          <Button className="justify-self-start" variant="outline" onClick={measure}>
            Measure again
          </Button>
        )}
        <p>Your storage has not reported a size limit.</p>
        {technicalDetails && active && (
          <dl className="settings-technical">
            <dt>Storage root</dt>
            <dd>
              <code>{active.storageUrl}</code>
            </dd>
          </dl>
        )}
      </section>
      {usage && "largest" in usage && (
        <section aria-label="Largest items">
          <h2>Largest items</h2>
          <p>
            Up to 10 visible files with a known size
            {report?.status === "partial" ? " from the folders we could check" : ""}.
          </p>
          {active?.kind === "demo" && <p>Sample files don't use storage, so they're left out.</p>}
          {usage.largest.length ? (
            <ol>
              {usage.largest.map(({ url, size }) => (
                <li key={url} style={{ overflowWrap: "anywhere" }}>
                  <Link href={hrefFor({ url, kind: "file" })}>{nameOf(url)}</Link>{" "}
                  {active && folderTrail(url, active.storageUrl)
                    ? `in ${folderTrail(url, active.storageUrl)} `
                    : ""}
                  · {formatBytes(size)}
                </li>
              ))}
            </ol>
          ) : (
            <p>No file sizes available.</p>
          )}
        </section>
      )}
      <section aria-label="Storage capabilities">
        <table className="settings-table">
          <caption>What your storage supports</caption>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Available</th>
            </tr>
          </thead>
          <tbody>
            {capabilityRows(caps).map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <details>
          <summary>Learn what these mean</summary>
          <p>
            Live co-editing lets people edit together. Live updates refresh changes as they happen.
            Search finds items on your storage. Access requests let people ask an owner for
            permission. Version history keeps earlier copies. Trash lets you restore deleted items.
            Link sharing lets anyone with a link open an item. Expiring access ends sharing after a
            chosen time. Move changes where an item is stored.
          </p>
        </details>
      </section>
    </>
  );
}
