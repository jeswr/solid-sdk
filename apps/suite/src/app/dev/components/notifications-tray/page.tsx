// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { Button } from "@jeswr/suite-ui";
import { CapabilityProvider, SyncSheet } from "@jeswr/suite-ui/sync";
import { useMemo, useState } from "react";
import type { NotificationSource } from "@/shell/lib/notifications-model";
import { createDemoNotificationSource } from "@/shell/notifications/demo-source";
import styles from "@/shell/notifications/notifications.module.css";
import { NotificationsBell } from "@/shell/notifications/notifications-bell";
import { NotificationsTray } from "@/shell/notifications/notifications-tray";
import { NotificationSessionProvider, useNotifications } from "@/shell/notifications/provider";

type State =
  | "populated"
  | "loading"
  | "error"
  | "empty"
  | "decision-error"
  | "older"
  | "full"
  | "new-device";
const STATES: readonly State[] = [
  "populated",
  "loading",
  "error",
  "empty",
  "decision-error",
  "older",
  "full",
  "new-device",
];
function Content({ fullPage, onOpenSync }: { fullPage: boolean; onOpenSync: () => void }) {
  const { refresh } = useNotifications();
  return (
    <>
      <div className={styles.fixtureControls}>
        <NotificationsBell onOpenSync={onOpenSync} />
        <NotificationsBell mobile />
        <Button variant="outline" onClick={() => void refresh()}>
          Refresh notifications
        </Button>
      </div>
      {fullPage && <NotificationsTray onOpenSync={onOpenSync} />}
    </>
  );
}
export default function Page() {
  const [state, setState] = useState<State>("populated");
  const [expiry, setExpiry] = useState(true);
  const [live, setLive] = useState(true);
  const [fullPage, setFullPage] = useState(false);
  const [sync, setSync] = useState(false);
  const [retry, setRetry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the fixture on demand
  const source = useMemo(() => {
    const demo = createDemoNotificationSource();
    let decisionFailed = false;
    const fresh = state === "new-device";
    const paged = state === "older" || state === "full" || fresh;
    let shown = 3;
    let old = 12;
    return {
      ...demo,
      ...(paged
        ? {
            older: () =>
              state === "full" || fresh
                ? { more: false, overflowing: old > 0 }
                : shown < 9
                  ? { more: true, overflowing: false }
                  : undefined,
            showOlder: () => {
              shown += 3;
            },
            cleaner: {
              find: async (accepts: (id: string) => boolean) => {
                const ids = Array.from({ length: old }, (_, index) => `fixture-old-${index}`);
                // Nothing was read on a new device, so only what the tray lists can be found.
                return { urls: fresh ? ids.filter(accepts) : ids, truncated: false };
              },
              clear: async (urls: readonly string[]) => {
                old = 0;
                return { cleared: [...urls], kept: [] };
              },
            },
          }
        : {}),
      async list(signal) {
        if (state === "loading")
          return new Promise<never>((_resolve, reject) =>
            signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
          );
        if (state === "error") {
          throw new Error("Fixture failure");
        }
        if (state === "empty") return [];
        if (fresh)
          return Array.from({ length: old }, (_, index) => ({
            id: `fixture-old-${index}`,
            kind: "task" as const,
            title: `Alex assigned you 'Book the village hall for week ${index + 1}'`,
            createdAt: new Date(Date.now() - (index + 100) * 86_400_000),
            read: false,
          }));
        if (paged)
          return Array.from({ length: shown }, (_, index) => ({
            id: `fixture-paged-${index}`,
            kind: "comment" as const,
            title: `Comment ${index + 1} on the project plan`,
            createdAt: new Date(Date.now() - (index + 1) * 86_400_000),
            read: true,
          }));
        const items = await demo.list(signal);
        return [
          ...items,
          {
            id: "fixture-conflict",
            kind: "sync-conflict" as const,
            title: "Project plan changed somewhere else",
            createdAt: new Date(),
            read: true,
          },
        ];
      },
      async decide(request, decision) {
        if (state === "decision-error" && !decisionFailed) {
          decisionFailed = true;
          throw new Error("Fixture decision failure");
        }
        await demo.decide(request, decision);
      },
    } satisfies NotificationSource & Pick<typeof demo, "decide">;
  }, [state, retry]);
  const sources = useMemo(() => [source], [source]);
  return (
    <main id="main-content" tabIndex={-1} className={styles.fixture}>
      <h1>Notifications tray</h1>
      <a href="/dev/components">All component fixtures</a>
      <div className={styles.fixtureControls}>
        <label>
          Fixture state{" "}
          <select value={state} onChange={(event) => setState(event.target.value as State)}>
            {STATES.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={expiry}
            onChange={(event) => setExpiry(event.target.checked)}
          />
          Expiring access
        </label>
        <label>
          <input
            type="checkbox"
            checked={live}
            onChange={(event) => setLive(event.target.checked)}
          />
          Live updates
        </label>
        <label>
          <input
            type="checkbox"
            checked={fullPage}
            onChange={(event) => setFullPage(event.target.checked)}
          />
          Show list
        </label>
        <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>
          Reset fixture
        </Button>
      </div>
      <CapabilityProvider
        capabilities={{ grantExpiry: expiry, liveUpdates: live, accessRequests: true }}
      >
        <NotificationSessionProvider
          key={`${state}:${retry}`}
          accountId="fixture"
          sources={sources}
          decider={source}
          liveUpdates={live}
        >
          <Content fullPage={fullPage} onOpenSync={() => setSync(true)} />
        </NotificationSessionProvider>
      </CapabilityProvider>
      <SyncSheet
        open={sync}
        onOpenChange={setSync}
        snapshot={{
          online: true,
          reconnecting: false,
          pending: [],
          conflicts: [
            {
              id: "conflict",
              name: "Project plan",
              where: "Documents",
              summary: "Changed somewhere else",
              changedAt: new Date(),
            },
          ],
        }}
        onRetryAll={() => {}}
        onRetry={() => {}}
        onResolve={() => {}}
      />
    </main>
  );
}
