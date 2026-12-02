// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { createPodClient } from "@jeswr/storage-client";
import { Button, PodMeter } from "@jeswr/suite-ui";
import { useCapabilities } from "@jeswr/suite-ui/sync";
import { useEffect, useRef, useState } from "react";
import { getDemoPod } from "../../lib/demo-pod/browser";
import { capabilityRows } from "../lib/settings-capabilities";
import { measureUsage, type UsageReport, usageReport } from "../lib/settings-usage";
import { useAccounts } from "../session/accounts-provider";
import { useDisplayPreferences } from "./display";

type Usage = { id: string; report: UsageReport } | { id: string; failed: true } | null;

/**
 * Demo pods are measured from their in-browser snapshot (unchanged); real storage is measured
 * from the sizes its own listings report. The walk is aborted when the account or page changes.
 */
function useStorageUsage(): { usage: Usage; measuring: boolean; measure: () => void } {
  const accounts = useAccounts();
  const { active, status } = accounts;
  const [usage, setUsage] = useState<Usage>(null);
  const [attempt, setAttempt] = useState(0);
  const id = active?.id;
  const kind = active?.kind;
  const storageUrl = active?.storageUrl;
  // `fetchFor` throws once the session has ended (expired, retiring), so it is never called
  // during render: an ended session fails the walk, not the page.
  const latest = useRef(accounts);
  latest.current = accounts;
  useEffect(() => {
    void attempt;
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    setUsage(null);
    if (kind === "demo")
      void getDemoPod()
        .then((pod) => {
          const used = pod
            .snapshot()
            .resources.reduce((total, [, resource]) => total + resource.body.byteLength, 0);
          if (!signal.aborted) setUsage({ id, report: { status: "known", used } });
        })
        .catch(() => {
          if (!signal.aborted) setUsage({ id, failed: true });
        });
    else if (storageUrl && status === "ready") {
      // The walk belongs to the account it started for: every request goes out as that account,
      // even if another account becomes active meanwhile (the effect then aborts the walk).
      const { active: account, fetch, fetchFor } = latest.current;
      const accountFetch: typeof globalThis.fetch = async (input, init) => {
        if (!account) throw new Error("Signed out");
        if (fetchFor) return fetchFor(account)(input, init);
        // Older adapters without fetchFor only offer the active account's fetch.
        if (latest.current.active?.id !== id) throw new Error("Account changed");
        return fetch(input, init);
      };
      void createPodClient({ storage: storageUrl, fetch: accountFetch, signal })
        .then(({ storage }) => measureUsage(storage, signal))
        .then((measurement) => {
          if (!signal.aborted) setUsage({ id, report: usageReport(measurement) });
        })
        .catch(() => {
          if (!signal.aborted) setUsage({ id, failed: true });
        });
    }
    return () => controller.abort();
  }, [id, kind, storageUrl, status, attempt]);
  const current = usage && usage.id === id ? usage : null;
  return {
    usage: current,
    measuring: Boolean(id) && !current,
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
  const { active } = useAccounts();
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
        {!measuring && active?.kind !== "demo" && (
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
