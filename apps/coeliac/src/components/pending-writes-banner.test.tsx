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

function renderChrome(harness: ReturnType<typeof makeSession>) {
  return render(
    <SessionContext.Provider value={harness.value}>
      <AppChrome>
        <p>page</p>
      </AppChrome>
    </SessionContext.Provider>,
  );
}
const empty = { meals: [], symptoms: [], protocols: [], conclusions: [], genetics: [] };

it("shows a write still in flight as syncing, and clears it when connectivity returns", async () => {
  const harness = makeSession();
  await harness.store.putSymptom(symptom("pending"));
  renderChrome(harness);
  expect(await screen.findByRole("status")).toHaveTextContent("Syncing 1 change…");
  vi.spyOn(harness.store, "pending").mockResolvedValue(empty);
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("never calls a failed write syncing: it offers Retry, which flushes the outbox (review M2)", async () => {
  const harness = makeSession();
  await harness.store.putSymptom(symptom("error"));
  let finish = () => {};
  harness.value.reconcile = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  renderChrome(harness);
  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent(
    "1 change couldn't be saved to your pod yet. It's safe on this device.",
  );
  expect(status).not.toHaveTextContent("Syncing");
  const retry = screen.getByRole("button", { name: "Retry" });
  act(() => retry.click());
  expect(screen.getByRole("button", { name: "Retrying…" })).toBeDisabled();
  expect(harness.value.reconcile).toHaveBeenCalledOnce();
  await act(async () => {
    await harness.store.markSymptomSync("s1", "synced");
    finish();
  });
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("counts every failed write, and keeps the banner when Retry itself fails", async () => {
  const harness = makeSession();
  await harness.store.putSymptom(symptom("error"));
  await harness.store.putSymptom({ ...symptom("error"), ulid: "s2" });
  harness.value.reconcile = vi.fn(async () => {
    throw new Error("still offline");
  });
  renderChrome(harness);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "2 changes couldn't be saved to your pod yet. They're safe on this device.",
  );
  await act(async () => screen.getByRole("button", { name: "Retry" }).click());
  expect(await screen.findByRole("button", { name: "Retry" })).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent("2 changes couldn't be saved");
});

it("shows a write that fails on the current page at once, with nothing pending before (review M3)", async () => {
  const harness = makeSession();
  renderChrome(harness);
  await screen.findByText("page");
  await act(async () => {});
  expect(screen.queryByRole("status")).toBeNull();
  await act(async () => {
    await harness.store.putSymptom(symptom("pending"));
    await harness.store.markSymptomSync("s1", "error", "403");
  });
  expect(await screen.findByRole("status")).toHaveTextContent("1 change couldn't be saved");
});

it("tells the person offline that their logs are safe on this device", async () => {
  const harness = makeSession();
  await harness.store.putSymptom(symptom("error"));
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    renderChrome(harness);
    expect(await screen.findByRole("status")).toHaveTextContent("You're offline");
  } finally {
    onLine.mockRestore();
  }
});

it("re-reads a non-zero count until the outbox has drained, with one poll chain (review L1)", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const harness = makeSession();
  await harness.store.putSymptom(symptom("pending"));
  const real = harness.store.pending.bind(harness.store);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = vi.spyOn(harness.store, "pending").mockImplementation(async () => {
    await gate;
    return real();
  });
  renderChrome(harness);
  // Connectivity changes while the first read is in flight: they share one more read.
  act(() => {
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  release();
  expect(await screen.findByRole("status")).toHaveTextContent("Syncing 1 change…");
  await waitFor(() => expect(pending).toHaveBeenCalledTimes(2));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
  });
  expect(pending).toHaveBeenCalledTimes(3);
  pending.mockResolvedValue(empty);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
  });
  expect(pending).toHaveBeenCalledTimes(4);
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  // Nothing outstanding: the poll stops.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS * 2);
  });
  expect(pending).toHaveBeenCalledTimes(4);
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
