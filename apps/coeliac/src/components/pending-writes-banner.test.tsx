// AUTHORED-BY Claude Opus 5.5
/**
 * The pending-writes banner and re-challenge prompts are mounted again after the home
 * screen went (sst-8taf): the chrome shows how many writes still wait for the pod, the
 * count falls once they sync, and `/log` carries the re-challenge prompts.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import LogPage from "@/app/log/page";
import type { StoredSymptom } from "@/lib/cache/diary-store";
import { SessionContext } from "@/lib/session/context";
import { PENDING_POLL_MS } from "@/lib/session/use-pending-writes";
import { makeSession } from "../../test/session-harness";
import { AppChrome } from "./app-chrome";

vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/log" }));
vi.mock("@jeswr/app-shell", () => ({
  AccountMenu: () => null,
  FeedbackButton: () => null,
  ThemeToggle: () => null,
}));
vi.mock("./scan-log", () => ({ ScanLog: () => null }));
vi.mock("./manual-meal", () => ({ ManualMeal: () => null }));
afterEach(() => vi.useRealTimers());

function symptom(sync: StoredSymptom["sync"]): StoredSymptom {
  return {
    kind: "symptom",
    ulid: "s1",
    url: "https://alice.example/health/diary/s1.ttl",
    symptomType: "bloating",
    onset: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-12-01T10:00:00.000Z",
    sync,
  };
}

it("shows nothing while every write has synced", async () => {
  const harness = makeSession();
  await harness.store.putSymptom(symptom("synced"));
  render(
    <SessionContext.Provider value={harness.value}>
      <AppChrome>
        <p>page</p>
      </AppChrome>
    </SessionContext.Provider>,
  );
  await screen.findByText("page");
  await act(async () => {});
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows the pending count and clears it when connectivity returns and the writes sync", async () => {
  const harness = makeSession();
  await harness.store.putSymptom(symptom("error"));
  render(
    <SessionContext.Provider value={harness.value}>
      <AppChrome>
        <p>page</p>
      </AppChrome>
    </SessionContext.Provider>,
  );
  expect(await screen.findByRole("status")).toHaveTextContent("Syncing 1 change…");
  await harness.store.putSymptom(symptom("synced"));
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("re-reads a non-zero count until the outbox has drained", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const harness = makeSession();
  await harness.store.putSymptom(symptom("pending"));
  render(
    <SessionContext.Provider value={harness.value}>
      <AppChrome>
        <p>page</p>
      </AppChrome>
    </SessionContext.Provider>,
  );
  expect(await screen.findByRole("status")).toHaveTextContent("Syncing 1 change…");
  await harness.store.putSymptom(symptom("synced"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
  });
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("shows no banner when the cache cannot be read", async () => {
  const harness = makeSession();
  vi.spyOn(harness.store, "pending").mockRejectedValue(new Error("idb gone"));
  render(
    <SessionContext.Provider value={harness.value}>
      <AppChrome>
        <p>page</p>
      </AppChrome>
    </SessionContext.Provider>,
  );
  await waitFor(() => expect(harness.store.pending).toHaveBeenCalled());
  expect(screen.queryByRole("status")).toBeNull();
});

it("puts the re-challenge prompts on /log, the app's landing page", async () => {
  const harness = makeSession();
  await harness.store.putConclusion({
    kind: "conclusion",
    ulid: "c-lactose",
    url: "https://alice.example/conclusions/lactose.ttl",
    aboutTrigger: "lactose",
    verdict: "reacts",
    confidence: "confirmed",
    createdAt: "2026-01-01T00:00:00.000Z",
    reviewAfter: "2020-01-01T00:00:00.000Z",
    sync: "synced",
  } as Parameters<typeof harness.store.putConclusion>[0]);
  render(
    <SessionContext.Provider value={harness.value}>
      <LogPage />
    </SessionContext.Provider>,
  );
  expect(await screen.findByRole("region", { name: "Ready to re-test" })).toBeInTheDocument();
});
