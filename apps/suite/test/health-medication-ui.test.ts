// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { beforeEach, expect, it, vi } from "vitest";
import { keepEntry, waiting } from "../src/apps/health/lib/browser/pending";
import type { DiaryEntry } from "../src/apps/health/lib/data/diary";
import { doseRange, loadDoses, logDoses } from "../src/apps/health/lib/data/doses";
import { createGoalStore } from "../src/apps/health/lib/data/goals";
import { loadRecords, type RecordDraft, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { localZone, shift } from "../src/apps/health/lib/diary-time";
import { timeLabel } from "../src/apps/health/lib/format";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

vi.mock("../src/apps/health/components/health-app", () => ({ useMeasurement: () => vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn() }),
}));
// Radix portals must be imported after the DOM harness installs document.
const { HealthProvider, useHealth } = await import("../src/apps/health/state/health-context");
const { WaitingToSend } = await import("../src/apps/health/state/device-log");
const { MedicationToday } = await import("../src/apps/health/components/medication-today");
const { RecordsView } = await import("../src/apps/health/components/records-view");
const { MetricView } = await import("../src/apps/health/components/metric-view");
const { DiarySheet } = await import("../src/apps/health/components/diary-sheet");
const { RecordSheet } = await import("../src/apps/health/components/record-sheet");
const { GoalsSheet } = await import("../src/apps/health/components/goals-sheet");
const { WeekBars } = await import("../src/apps/health/components/summary-charts");
const { Dashboard } = await import("../src/apps/health/components/dashboard");

const ROOT = "https://medication-ui.test/";
const OWNER = `${ROOT}profile#me`;
const NOW = new Date();
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia);
});
const draft = (partial: Partial<RecordDraft> = {}): RecordDraft => ({
  name: "Example pill",
  dose: "1 tablet",
  note: "",
  date: "2026-01-01",
  // Due from the first minute of the day, so it is never "later" whenever this runs.
  times: ["00:00"],
  timeZone: localZone(),
  frequency: "daily",
  ...partial,
});
async function setup(
  transform: (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    next: typeof globalThis.fetch,
  ) => Promise<Response> = (input, init, next) => next(input, init),
) {
  const pod = createDemoPod({ root: ROOT });
  await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: (input, init) => transform(input, init, pod.fetch),
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const add = (kind: "medications" | "conditions", id: string, partial?: Partial<RecordDraft>) =>
    saveRecord(store, OWNER, kind, id, draft(partial), { create: true }, NOW);
  return { pod, store, session, add };
}
async function eventually(assert: () => unknown) {
  await vi.waitFor(
    async () => {
      await act(async () => {});
      await assert();
    },
    { timeout: 5000 },
  );
}
function button(name: string, root: ParentNode = document) {
  const found = [...root.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
async function fill(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`Missing field: ${selector}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const submit = () =>
  act(async () =>
    document
      .querySelector('[role="dialog"] form')
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );

it("logs or skips yesterday's evening dose at midnight without answering today's", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const now = new Date("2026-11-01T00:10Z");
    vi.setSystemTime(now);
    const { store, session, add } = await setup();
    await add("medications", "pill", { times: ["19:00"] });
    const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
    await eventually(() => expect(view.host.textContent).toContain("1 not logged yesterday"));
    const time = timeLabel(new Date("2026-10-31T19:00Z"));
    const late = (label: string) => button(`${label} Example pill, Yesterday, ${time}`, view.host);
    const takenAt = new Date();
    await click(late("Taken"));
    await eventually(() => expect(document.activeElement).toBe(late("Undo")));
    const saved = () => loadDoses(store, doseRange(now));
    await eventually(async () =>
      expect(await saved()).toMatchObject([
        {
          outcome: "taken",
          scheduledAt: new Date("2026-10-31T19:00Z"),
          at: takenAt,
        },
      ]),
    );
    expect(view.host.textContent).toContain("1 later today");
    await click(late("Undo"));
    await eventually(async () => expect(await saved()).toEqual([]));
    await click(late("Skip"));
    await eventually(async () =>
      expect(await saved()).toMatchObject([
        {
          outcome: "skipped",
          scheduledAt: new Date("2026-10-31T19:00Z"),
        },
      ]),
    );
    expect(button("Taken Example pill", view.host)).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it("logs a due dose in one tap, takes it back and skips it, keeping focus in the row", async () => {
  const { store, session, add } = await setup();
  await add("medications", "pill");
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => expect(view.host.textContent).toContain("1 to take now"));
  expect(view.host.querySelector(".hlt-dose")?.textContent).toContain("1 tablet · Due at");
  await click(button("Taken Example pill", view.host));
  await eventually(() => expect(view.host.textContent).toContain("All done for today"));
  expect(document.activeElement).toBe(button("Undo Example pill", view.host));
  const logged = () => loadDoses(store, doseRange(new Date()));
  await eventually(async () =>
    expect(await logged()).toMatchObject([{ outcome: "taken", scheduledAt: shift(new Date(), 0) }]),
  );
  await eventually(() => click(button("Undo Example pill", view.host)));
  await eventually(async () => expect(await logged()).toEqual([]));
  await eventually(() => expect(view.host.textContent).toContain("1 to take now"));
  await click(button("Skip Example pill", view.host));
  await eventually(async () => expect(await logged()).toMatchObject([{ outcome: "skipped" }]));
  await eventually(() => expect(view.host.textContent).toContain("Skipped (due at"));
});

it("takes a tap back while it is still being saved, but not on the second half of a double tap", async () => {
  const release = deferred<void>();
  let held = false;
  let writes = 0;
  const { store, session, add } = await setup(async (input, init, next) => {
    if (init?.method === "PUT" && /\/doses\/\d{4}-\d{2}\.ttl$/.test(String(input)) && !held) {
      held = true;
      await release.promise;
    }
    if (held && init?.method === "PUT") writes++;
    return next(input, init);
  });
  await add("medications", "pill");
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => button("Taken Example pill", view.host));
  const tap = (name: string) =>
    act(async () => {
      button(name, view.host).dispatchEvent(
        new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      );
    });
  await tap("Taken Example pill");
  await tap("Undo Example pill");
  expect(view.host.textContent).toContain("All done for today");
  await eventually(() => expect(held).toBe(true));
  // A deliberate press later is queued behind the first write.
  await click(button("Undo Example pill", view.host));
  expect(view.host.textContent).toContain("1 to take now");
  await act(async () => release.resolve());
  // Both the dose and its removal reached the pod.
  await eventually(() => expect(writes).toBeGreaterThanOrEqual(2));
  await eventually(async () => expect(await loadDoses(store, doseRange(new Date()))).toEqual([]));
  expect(view.host.textContent).toContain("1 to take now");
});

it("acts on a click right after a key press, which can't be half of a double tap", async () => {
  const { session, add } = await setup();
  await add("medications", "pill");
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => button("Taken Example pill", view.host));
  // A key press on a button arrives as a click with a count of 0.
  const press = (name: string, detail: 0 | 1) =>
    act(async () => {
      button(name, view.host).dispatchEvent(
        new window.MouseEvent("click", { bubbles: true, cancelable: true, detail }),
      );
    });
  await press("Taken Example pill", 1);
  await press("Undo Example pill", 0);
  await press("Skip Example pill", 1);
  expect(view.host.textContent).toContain("Skipped (due at");
});

it("puts the row back when a dose couldn't be saved", async () => {
  const { store, session, add } = await setup(async (input, init, next) =>
    init?.method === "PUT" && /\/doses\/\d{4}-\d{2}\.ttl$/.test(String(input))
      ? new Response(null, { status: 500 })
      : next(input, init),
  );
  await add("medications", "pill");
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => button("Taken Example pill", view.host));
  await click(button("Taken Example pill", view.host));
  await eventually(() => expect(view.host.textContent).toContain("1 to take now"));
  expect(await loadDoses(store, doseRange(new Date()))).toEqual([]);
});

it("keeps a dose offline only by choice and shows that it has yet to reach the pod", async () => {
  const { session, store, add } = await setup();
  await add("medications", "pill");
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  const connection = async (online: boolean) =>
    act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
      window.dispatchEvent(new Event(online ? "online" : "offline"));
    });
  const saved = () => loadDoses(store, doseRange(new Date()));
  await eventually(() => button("Taken Example pill", view.host));
  try {
    await connection(false);
    await click(button("Taken Example pill", view.host));
    await eventually(() => click(button("Keep on this device")));
    await eventually(() => expect(view.host.textContent).toContain("Waiting to send"));
    expect(await saved()).toEqual([]);
    await click(button("Undo Example pill", view.host));
    await eventually(() => button("Taken Example pill", view.host));
    await click(button("Skip Example pill", view.host));
    await eventually(() => click(button("Keep on this device")));
    await eventually(() => expect(view.host.textContent).toContain("Waiting to send"));
    expect(await saved()).toEqual([]);
    await connection(true);
    await eventually(async () => expect(await saved()).toMatchObject([{ outcome: "skipped" }]));
    await eventually(() => expect(view.host.textContent).not.toContain("Waiting to send"));
  } finally {
    await connection(true);
    Reflect.deleteProperty(navigator, "onLine");
  }
});

it.each([
  "daily",
  "none",
] as const)("keeps an offline dose of 5 mg for review without crediting its 10 mg replacement (%s)", async (frequency) => {
  const { session, store, add } = await setup();
  await add("medications", "pill", { frequency, dose: "5 mg" });
  const [before] = await loadRecords(store, "medications");
  if (!before?.etag) throw new Error("Missing prescription");
  const entry = {
    type: "dose" as const,
    id: `dose-${crypto.randomUUID()}`,
    statement: before.iri,
    name: before.name,
    etag: before.etag,
    outcome: "taken" as const,
    at: NOW.toISOString(),
    scheduledAt: frequency === "daily" ? shift(NOW, 0).toISOString() : null,
  };
  keepEntry(session, entry);
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    { ...before, dose: "10 mg" },
    { etag: before.etag },
    NOW,
  );
  function Summary() {
    const { device, clock } = useHealth();
    return h("div", null, h(MedicationToday), h(WaitingToSend, { device, clock }));
  }
  try {
    const view = await mount(h(HealthProvider, { session, children: h(Summary) }));
    await eventually(() => expect(view.host.textContent).toContain("The medicine changed"));
    await eventually(() => expect(view.host.textContent).toContain("10 mg"));
    expect(waiting(session).entries).toEqual([entry]);
    expect(await loadDoses(store, doseRange(NOW))).toEqual([]);
    const expected = frequency === "daily" ? "1 to take now" : "No dose logged";
    expect(view.host.textContent).toContain(expected);
    await view.unmount();
    const list = await mount(
      h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
    );
    await eventually(() => expect(list.host.textContent).toContain("10 mg"));
    await eventually(() =>
      expect(list.host.textContent).toContain(frequency === "daily" ? "Due today" : expected),
    );
    expect(list.host.textContent).not.toContain("Last taken");
  } finally {
    localStorage.clear();
  }
});

it.each([
  "daily",
  "none",
] as const)("flags the saved 5 mg dose for review if the medicine changed during sync (%s)", async (frequency) => {
  let change: (() => Promise<void>) | undefined;
  const { session, store, add } = await setup(async (input, init, next) => {
    if (change && init?.method === "PUT" && /\/doses\/\d{4}-\d{2}\.ttl$/.test(String(input))) {
      await change();
      change = undefined;
    }
    return next(input, init);
  });
  await add("medications", "pill", { frequency, dose: "5 mg" });
  const [before] = await loadRecords(store, "medications");
  if (!before?.etag) throw new Error("Missing prescription");
  const entry = {
    type: "dose" as const,
    id: `dose-${crypto.randomUUID()}`,
    statement: before.iri,
    name: before.name,
    etag: before.etag,
    outcome: "taken" as const,
    at: NOW.toISOString(),
    scheduledAt: frequency === "daily" ? shift(NOW, 0).toISOString() : null,
  };
  keepEntry(session, entry);
  change = async () => {
    await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      { ...before, dose: "10 mg" },
      { etag: entry.etag },
      NOW,
    );
  };
  const screen = () => mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  try {
    const view = await screen();
    await eventually(() => expect(waiting(session).entries).toEqual([]));
    await eventually(() => expect(view.host.textContent).toContain("10 mg"));
    expect(await loadDoses(store, doseRange(NOW))).toHaveLength(1);
    await view.unmount();
    const reloaded = await screen();
    await eventually(() => expect(reloaded.host.textContent).toContain("10 mg"));
    expect(reloaded.host.textContent).toContain(
      frequency === "none" ? "Last taken" : "All done for today",
    );
    expect(reloaded.host.textContent).toContain("5 mg");
    expect(reloaded.host.textContent).toContain("Review");
  } finally {
    localStorage.clear();
  }
});

it("abandons a queued Undo if its device copy disappears during a write conflict", async () => {
  let writes = 0;
  const { session, store, add } = await setup(async (input, init, next) => {
    if (init?.method === "PUT" && /\/doses\/\d{4}-\d{2}\.ttl$/.test(String(input))) {
      writes++;
      if (writes === 1) {
        localStorage.clear();
        return new Response(null, { status: 412 });
      }
    }
    return next(input, init);
  });
  await add("medications", "pill");
  const dose = {
    id: `dose-${crypto.randomUUID()}`,
    statement: `${ROOT}health/medications/pill.ttl#it`,
    outcome: "taken" as const,
    at: NOW,
    scheduledAt: shift(NOW, 0),
  };
  await logDoses(store, OWNER, [dose]);
  keepEntry(session, {
    ...dose,
    type: "dose",
    name: "Example pill",
    etag: '"previous"',
    at: dose.at.toISOString(),
    scheduledAt: dose.scheduledAt.toISOString(),
  });
  function Screen() {
    const { device, clock, saving } = useHealth();
    return h(
      "div",
      { "data-saving": saving },
      h(MedicationToday),
      h(WaitingToSend, { device, clock }),
    );
  }
  const view = await mount(h(HealthProvider, { session, children: h(Screen) }));
  await eventually(() => expect(view.host.textContent).toContain("The medicine changed"));
  await click(button("Undo Example pill", view.host));
  await eventually(() => {
    expect(writes).toBeGreaterThan(0);
    expect(view.host.querySelector("[data-saving]")?.getAttribute("data-saving")).toBe("0");
  });
  expect(writes).toBe(1);
  expect(await loadDoses(store, doseRange(NOW))).toMatchObject([{ outcome: "taken" }]);
  await eventually(() => button("Undo Example pill", view.host));
});

it("undoes a dose on the pod even if its local receipt couldn't be cleared", async () => {
  const { session, store, add } = await setup();
  await add("medications", "pill");
  const dose = {
    id: `dose-${crypto.randomUUID()}`,
    statement: `${ROOT}health/medications/pill.ttl#it`,
    outcome: "taken" as const,
    at: new Date(),
    scheduledAt: shift(new Date(), 0),
  };
  await logDoses(store, OWNER, [dose]);
  // A prior upload went through, then the prescription changed before the retry.
  keepEntry(session, {
    ...dose,
    type: "dose",
    name: "Example pill",
    etag: '"previous"',
    at: dose.at.toISOString(),
    scheduledAt: dose.scheduledAt.toISOString(),
  });
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => button("Undo Example pill", view.host));
  expect(view.host.textContent).not.toContain("Waiting to send");
  await click(button("Undo Example pill", view.host));
  await eventually(() => expect(waiting(session).entries).toEqual([]));
  await eventually(async () => expect(await loadDoses(store, doseRange(new Date()))).toEqual([]));
  await eventually(() => button("Taken Example pill", view.host));
});

it.each([
  "undo during send",
  "await refresh",
] as const)("never offers a duplicate dose after reconnecting – %s", async (action) => {
  const release = deferred<void>();
  const refreshed = deferred<void>();
  let putting = false;
  let reading = false;
  const { session, store, add } = await setup(async (input, init, next) => {
    if (/\/doses\/\d{4}-\d{2}\.ttl$/.test(String(input))) {
      if (init?.method === "PUT" && !putting) {
        putting = true;
        await release.promise;
      } else if (putting && (init?.method ?? "GET") === "GET" && action === "await refresh") {
        reading = true;
        await refreshed.promise;
      }
    }
    return next(input, init);
  });
  await add("medications", "pill");
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  const connection = (online: boolean) =>
    act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
      window.dispatchEvent(new Event(online ? "online" : "offline"));
    });
  try {
    await eventually(() => button("Taken Example pill", view.host));
    await connection(false);
    await click(button("Taken Example pill", view.host));
    await eventually(() => click(button("Keep on this device")));
    await eventually(() => expect(view.host.textContent).toContain("Waiting to send"));
    await connection(true);
    await eventually(() => expect(putting).toBe(true));
    if (action === "undo during send") {
      await click(button("Undo Example pill", view.host));
      expect(view.host.textContent).toContain("1 to take now");
      await act(async () => release.resolve());
      await eventually(() => expect(localStorage.length).toBe(0));
      await eventually(async () =>
        expect(await loadDoses(store, doseRange(new Date()))).toEqual([]),
      );
    } else {
      await act(async () => release.resolve());
      await eventually(() => expect(reading).toBe(true));
      await eventually(() => expect(view.host.textContent).not.toContain("Waiting to send"));
      expect(view.host.textContent).toContain("All done for today");
      expect(button("Undo Example pill", view.host)).toBeDefined();
      await act(async () => refreshed.resolve());
      await eventually(async () =>
        expect(await loadDoses(store, doseRange(new Date()))).toHaveLength(1),
      );
    }
  } finally {
    await act(async () => {
      release.resolve();
      refreshed.resolve();
    });
    await connection(true);
    Reflect.deleteProperty(navigator, "onLine");
  }
});

it("says where to find dose times and never promises a notification", async () => {
  const { session } = await setup();
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("No medicines yet"));
  expect(view.host.textContent).toContain("Health doesn't send notifications");
  expect(view.host.textContent).not.toMatch(/remind/i);
  await click(button("Add medicine", view.host));
  const sheet = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(sheet.textContent).toContain("Dose time");
  expect(sheet.textContent).toContain("Health doesn't send notifications");
  expect(sheet.textContent).not.toMatch(/remind/i);
});

it("logs an as-needed medicine from the summary, gives the last time and lets me undo", async () => {
  const { store, session, add } = await setup();
  await add("medications", "as-needed", { frequency: "none" });
  await add("medications", "stopped", {
    frequency: "none",
    name: "Stopped",
    endDate: "2026-01-02",
  });
  await add("medications", "future", { frequency: "none", name: "Future", date: "2099-01-02" });
  const at = new Date(Date.now() - 2 * 3600_000);
  const statement = `${ROOT}health/medications/as-needed.ttl#it`;
  await logDoses(store, OWNER, [
    { id: "earlier", at, statement, scheduledAt: null, outcome: "taken" },
    { id: "skipped", at: new Date(), statement, scheduledAt: null, outcome: "skipped" },
  ]);
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => expect(view.host.textContent).toContain("Last taken 2 h ago"));
  expect(view.host.textContent).toContain(timeLabel(at));
  expect(view.host.textContent).not.toMatch(/Stopped|Future|Nothing to take/);
  const log = () => button("Log a dose of Example pill", view.host);
  const doubleTap = () => {
    log().dispatchEvent(new window.MouseEvent("click", { bubbles: true, detail: 1 }));
  };
  await act(async () => {
    doubleTap();
    doubleTap();
  });
  const saved = () => loadDoses(store, doseRange(new Date()));
  await eventually(async () => expect(await saved()).toHaveLength(3));
  expect(view.host.textContent).toContain("Last taken just now");
  await click(button("Undo last dose of Example pill", view.host));
  await eventually(async () => expect(await saved()).toHaveLength(2));
  expect(view.host.textContent).toContain("Last taken 2 h ago");
  expect(document.activeElement).toBe(log());
  const list = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => expect(list.host.textContent).toContain("Last taken 2 h ago"));
});

it("shows adherence and history for one medication, and logs a dose taken as needed", async () => {
  const { store, session, add } = await setup();
  await add("medications", "pill");
  await add("medications", "spray", { name: "Example spray", dose: "", frequency: "none" });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Example pill", view.host));
  await eventually(() =>
    expect(view.host.textContent).toContain("No dose logged in the last 60 days"),
  );
  await click(button("Example pill", view.host));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  // Nothing has been logged, so nothing is shown as missed.
  expect(dialog().textContent).not.toContain("Not logged");
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  await eventually(() => click(button(`Mark as taken, ${today}`, dialog())));
  await eventually(() =>
    expect(dialog().textContent).toContain("1 of 1 dose taken in the last 7 days"),
  );
  await click(button("Close", dialog()));
  await click(button("Example spray", view.host));
  await eventually(() => click(button("Log a dose now", dialog())));
  await eventually(() => expect(dialog().textContent).toContain("Last taken just now"));
  await eventually(async () =>
    expect(
      (await loadDoses(store, doseRange(new Date()))).filter(
        ({ scheduledAt }) => scheduledAt === null,
      ),
    ).toHaveLength(1),
  );
});

it("asks before deleting a record, and refuses when it changed elsewhere since it was opened", async () => {
  const { store, session, add } = await setup();
  await add("conditions", "asthma", { name: "Asthma", frequency: "none" });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "conditions" }) }),
  );
  await eventually(() => button("Asthma", view.host));
  await click(button("Asthma", view.host));
  await click(button("Edit condition"));
  const [opened] = await loadRecords(store, "conditions");
  await saveRecord(
    store,
    OWNER,
    "conditions",
    "asthma",
    draft({ name: "Asthma, mild", frequency: "none" }),
    { etag: opened?.etag as string },
    NOW,
  );
  await click(button("Delete"));
  expect(await loadRecords(store, "conditions")).toHaveLength(1);
  await click(button("Delete Asthma for good"));
  await eventually(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "It may have changed elsewhere",
    ),
  );
  expect((await loadRecords(store, "conditions")).map(({ name }) => name)).toEqual([
    "Asthma, mild",
  ]);
  await click(button("Cancel"));
  await eventually(() => button("Asthma, mild", view.host));
  await click(button("Asthma, mild", view.host));
  await click(button("Edit condition"));
  await click(button("Delete"));
  await click(button("Delete Asthma, mild for good"));
  await eventually(async () => expect(await loadRecords(store, "conditions")).toEqual([]));
  await eventually(() => expect(view.host.textContent).toContain("No conditions yet"));
});

it("sets daily goals from the summary and refuses impossible ones", async () => {
  const { store, session } = await setup();
  await store.addObservation("walk", {
    kind: "steps",
    value: 2000,
    at: shift(new Date(), 0),
    source: "Manual entry",
  });
  const view = await mount(h(HealthProvider, { session, children: h(Dashboard) }));
  await eventually(() => expect(button("Set goals", view.host).disabled).toBe(false));
  await click(button("Set goals", view.host));
  await fill("#hlt-goal-steps", "12.5");
  await fill("#hlt-goal-hours", "7");
  await fill("#hlt-goal-minutes", "75");
  await submit();
  const dialog = document.querySelector('[role="dialog"]')?.textContent;
  expect(dialog).toContain("Enter a whole number from 500 to 100,000.");
  expect(dialog).toContain("with minutes under 60");
  await fill("#hlt-goal-steps", "8000");
  await fill("#hlt-goal-minutes", "30");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await eventually(() => expect(view.host.textContent).toContain("6,000 to go to 8,000"));
  expect(await createGoalStore(store).read()).toEqual({ steps: 8000, sleep: 27000 });
  const progress = view.host.querySelector('[role="progressbar"][aria-label="Steps goal"]');
  expect(progress?.getAttribute("aria-valuenow")).toBe("25");
});

it("keeps a goal somebody changed elsewhere, with what was typed here, until it is replaced knowingly", async () => {
  const { store, session } = await setup();
  const elsewhere = createGoalStore(store);
  await elsewhere.save({ steps: 8000 }, { create: true });
  const view = await mount(h(HealthProvider, { session, children: h(Dashboard) }));
  await eventually(() => expect(button("Goals", view.host).disabled).toBe(false));
  // Nothing walked yet isn't the same as nothing recorded.
  await eventually(() => button("Add steps", view.host));
  expect(view.host.querySelector('[aria-label="Steps goal"]')).toBeNull();
  await click(button("Goals", view.host));
  await elsewhere.save({ steps: 12000, sleep: 28800 }, (await elsewhere.load()).version);
  await fill("#hlt-goal-steps", "8,500");
  await submit();
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  await eventually(() =>
    expect(dialog().textContent).toContain(
      "changed somewhere else to 12,000 steps a day and 8 h of sleep a night",
    ),
  );
  expect(document.querySelector<HTMLInputElement>("#hlt-goal-steps")?.value).toBe("8,500");
  expect(await elsewhere.read()).toEqual({ steps: 12000, sleep: 28800 });
  await click(button("Use the newer goals", dialog()));
  expect(document.querySelector<HTMLInputElement>("#hlt-goal-steps")?.value).toBe("12000");
  expect(document.querySelector<HTMLInputElement>("#hlt-goal-hours")?.value).toBe("8");
  await fill("#hlt-goal-steps", "10,000");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await elsewhere.read()).toEqual({ steps: 10000, sleep: 28800 });
});

it("says which medication can't be timed, and keeps the others on both pages", async () => {
  const { pod, session, add } = await setup();
  await add("medications", "pill");
  await add("medications", "lost", { name: "Example drops" });
  await add("medications", "odd", { name: "Example patch" });
  const rewrite = async (id: string, from: string | RegExp, to: string) => {
    const url = `${ROOT}health/medications/${id}.ttl`;
    const body = await (await pod.fetch(url)).text();
    expect(body).toMatch(from);
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: body.replace(from, to),
    });
  };
  await rewrite("lost", `"${localZone()}"`, '"Not/AZone"');
  await rewrite("odd", '"P1D"', '"P2D"');
  const today = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => button("Taken Example pill", today.host));
  expect(today.host.textContent).toMatch(/Example drops.*Couldn't work out today's time/);
  expect(today.host.textContent).toMatch(/Example patch.*Schedule not supported here/);
  expect(today.host.textContent).not.toContain("Nothing to take today");
  const page = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Example pill", page.host));
  expect(page.host.textContent).toContain("Couldn't work out today's time");
  await click(button("Example patch", page.host));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog().textContent).toContain("Schedule not supported here");
  expect(dialog().textContent).not.toContain("As needed");
  await eventually(() => click(button("Edit medicine", dialog())));
  const schedule = document.querySelector<HTMLSelectElement>("#hlt-frequency");
  expect(schedule?.value).toBe("other");
  expect(document.querySelector("#hlt-time")).toBeNull();
});

it("says that deleting a medication takes its logged doses, and does so", async () => {
  const { store, session, add } = await setup();
  await add("medications", "pill");
  await logDoses(store, OWNER, [
    {
      id: "one",
      statement: `${ROOT}health/medications/pill.ttl#it`,
      outcome: "taken",
      scheduledAt: shift(new Date(), 0),
      at: new Date(),
    },
  ]);
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Example pill", view.host));
  await click(button("Example pill", view.host));
  await click(button("Edit medicine"));
  await click(button("Delete"));
  expect(await loadDoses(store, doseRange(new Date()))).toHaveLength(1);
  await click(button("Delete Example pill and its logged doses for good"));
  await eventually(async () => expect(await loadRecords(store, "medications")).toEqual([]));
  expect(await loadDoses(store, doseRange(new Date()))).toEqual([]);
});

it("gives the highest and lowest reading itself, not a day's average", async () => {
  const { store, session } = await setup();
  const day = shift(new Date(), -1);
  for (const [id, value, hour] of [
    ["morning", 60, 8],
    ["evening", 90, 20],
  ] as const)
    await store.addObservation(id, {
      kind: "heartRate",
      value,
      at: new Date(day.getTime() + hour * 3_600_000),
      source: "Watch",
    });
  for (const [id, value, hour] of [
    ["walk", 3000, 8],
    ["errand", 2000, 18],
  ] as const)
    await store.addObservation(id, {
      kind: "steps",
      value,
      at: new Date(day.getTime() + hour * 3_600_000),
      source: "Watch",
    });
  const stats = (host: ParentNode) =>
    [...host.querySelectorAll(".hlt-stats .hlt-stat")].map((stat) =>
      [...stat.children].map((child) => child.textContent).join(": "),
    );
  const heart = await mount(
    h(HealthProvider, { session, children: h(MetricView, { metric: "heartRate" }) }),
  );
  await eventually(() =>
    expect(stats(heart.host)).toEqual(["Average: 75 bpm", "Lowest: 60 bpm", "Highest: 90 bpm"]),
  );
  // A total only means something for a whole day, and says so.
  const steps = await mount(
    h(HealthProvider, { session, children: h(MetricView, { metric: "steps" }) }),
  );
  await eventually(() =>
    expect(stats(steps.host)).toEqual([
      "Daily average: 5,000 steps",
      "Lowest day: 5,000 steps",
      "Highest day: 5,000 steps",
    ]),
  );
});

it("marks a night that met its goal exactly", async () => {
  const seconds = 8 * 3600 + 10 * 60;
  const view = await mount(
    h(WeekBars, {
      days: [{ day: "2026-11-10", value: seconds / 3600 - Number.EPSILON * 8 }],
      kind: "sleep",
      now: new Date("2026-11-10T12:00:00Z"),
      goal: seconds / 3600,
    }),
  );
  expect(view.host.querySelector('.hlt-bar[data-reached="true"]')).not.toBeNull();
});

it("won't log a meal again from a form with unsaved changes", async () => {
  const { session } = await setup();
  const entry = {
    kind: "meal",
    url: `${ROOT}health/diary/a.ttl`,
    etag: '"1"',
    at: new Date("2026-11-10T08:00:00Z"),
    foods: ["Oats"],
    ingredients: "",
    tags: ["breakfast"],
    note: "",
  } as unknown as DiaryEntry;
  const onRepeat = vi.fn();
  await mount(
    h(HealthProvider, {
      session,
      children: h(DiarySheet, { kind: "meal", entry, onClose: () => {}, onRepeat }),
    }),
  );
  await eventually(() => button("Log this meal again now"));
  expect(button("Log this meal again now").disabled).toBe(false);
  await fill("#hlt-diary-tags", "breakfast, at work");
  expect(button("Log this meal again now").disabled).toBe(true);
  expect(document.body.textContent).toContain("Save your changes first");
  await fill("#hlt-diary-tags", "breakfast");
  await click(button("Log this meal again now"));
  expect(onRepeat).toHaveBeenCalledOnce();
});

it("takes several dose times, and refuses the same one twice", async () => {
  const { store, session } = await setup();
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Add medicine", view.host));
  await click(button("Add medicine", view.host));
  await fill("#hlt-record-name", "Example pill");
  const labels = () =>
    [...document.querySelectorAll('[role="dialog"] input[type="time"]')].map((input) =>
      input.getAttribute("aria-label"),
    );
  expect(labels()).toEqual([null]);
  await click(button("Add another time"));
  expect(labels()).toEqual(["Dose time 1", "Dose time 2"]);
  const second = document.querySelector<HTMLInputElement>("#hlt-time-2");
  expect(second?.value).toBe("20:00");
  expect(document.activeElement).toBe(second);
  await fill("#hlt-time-2", "08:00");
  await submit();
  await eventually(() =>
    expect(document.querySelector("#hlt-time-2-error")?.textContent).toContain(
      "is already in the list",
    ),
  );
  expect(document.activeElement).toBe(second);
  expect(await loadRecords(store, "medications")).toEqual([]);
  await fill("#hlt-time-2", "21:00");
  await eventually(() => expect(document.querySelector("#hlt-time-2-error")?.textContent).toBe(""));
  for (let more = 0; more < 4; more++) await click(button("Add another time"));
  // Six is as many as the form offers.
  expect(() => button("Add another time")).toThrow();
  for (let extra = 6; extra > 2; extra--) await click(button(`Remove dose time ${extra}`));
  expect(document.activeElement).toBe(button("Add another time"));
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await loadRecords(store, "medications")).toMatchObject([{ times: ["08:00", "21:00"] }]);
  const clock = (time: string) =>
    new Date(`2001-01-01T${time}:00`).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  await eventually(() =>
    expect(view.host.textContent).toContain(`Every day at ${clock("08:00")} and ${clock("21:00")}`),
  );
});

it("saves a medicine taken as needed whatever its hidden times say", async () => {
  const { store, session } = await setup();
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Add medicine", view.host));
  await click(button("Add medicine", view.host));
  await fill("#hlt-record-name", "Example spray");
  await click(button("Add another time"));
  await fill("#hlt-time-2", "08:00");
  const schedule = document.querySelector("#hlt-frequency") as HTMLSelectElement;
  await act(async () => {
    schedule.value = "none";
    schedule.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // Save used to do nothing and say nothing: the wrong time was no longer on screen.
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await loadRecords(store, "medications")).toMatchObject([
    { frequency: "none", times: ["08:00"] },
  ]);
});

it("tells two doses of one medicine on the same day apart by their times", async () => {
  const { store, session, add } = await setup();
  await add("medications", "pill", { times: ["00:00", "00:01"] });
  await add("medications", "other", { name: "Other pill" });
  const clock = (minute: number) =>
    new Date(shift(new Date(), 0).getTime() + minute * 60_000).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => button(`Skip Example pill, ${clock(1)}`, view.host));
  // Due once today, so its name is enough.
  button("Taken Other pill", view.host);
  await click(button(`Taken Example pill, ${clock(1)}`, view.host));
  await eventually(() => button(`Undo Example pill, ${clock(1)}`, view.host));
  button(`Taken Example pill, ${clock(0)}`, view.host);
  await eventually(async () =>
    expect(await loadDoses(store, doseRange(new Date()))).toMatchObject([
      { scheduledAt: new Date(shift(new Date(), 0).getTime() + 60_000) },
    ]),
  );
  await view.unmount?.();
  const records = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Example pill", records.host));
  await click(button("Example pill", records.host));
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  await eventually(() => button(`Undo ${today}, ${clock(1)}`));
  button(`Mark as taken, ${today}, ${clock(0)}`);
});

const question = () => document.querySelector('[role="alertdialog"]')?.textContent ?? "";
it("asks before a changed record, goal or symptom is thrown away", async () => {
  const { session } = await setup();
  for (const [form, field, typed, title] of [
    [
      h(RecordSheet, { kind: "conditions", onClose: vi.fn() }),
      "#hlt-record-name",
      "Asthma",
      "Discard this condition?",
    ],
    [
      h(GoalsSheet, {
        stored: { goals: {}, version: { create: true } },
        load: vi.fn(),
        save: vi.fn(),
        onClose: vi.fn(),
      }),
      "#hlt-goal-hours",
      "8",
      "Discard your changes?",
    ],
    [
      h(DiarySheet, { kind: "symptom", onClose: vi.fn() }),
      "#hlt-diary-duration",
      "30",
      "Discard this symptom?",
    ],
  ] as const) {
    const onClose = form.props.onClose as unknown as ReturnType<typeof vi.fn>;
    const view = await mount(h(HealthProvider, { session, children: form }));
    await eventually(() => button("Cancel"));
    await click(button("Cancel"));
    expect(onClose).toHaveBeenCalledOnce();
    await fill(field, typed);
    await click(button("Cancel"));
    await eventually(() => expect(question()).toContain(title));
    expect(onClose).toHaveBeenCalledOnce();
    await click(button("Discard"));
    expect(onClose).toHaveBeenCalledTimes(2);
    await view.unmount();
  }
});

it("refuses a diary entry in the future", async () => {
  const { session } = await setup();
  const onClose = vi.fn();
  await mount(
    h(HealthProvider, { session, children: h(DiarySheet, { kind: "symptom", onClose }) }),
  );
  await eventually(() => button("Save symptom"));
  await fill("#hlt-diary-at", `${new Date().getFullYear() + 1}-06-01T09:30`);
  await submit();
  expect(document.querySelector("#hlt-diary-at-error")?.textContent).toBe(
    "Choose a time that has passed.",
  );
  expect(onClose).not.toHaveBeenCalled();
});

it("previews chosen weekdays and checks before logging an extra dose", async () => {
  const { session, store } = await setup();
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Add medicine", view.host));
  await click(button("Add medicine", view.host));
  await fill("#hlt-record-name", "Tuesday example");
  const select = document.querySelector("#hlt-frequency") as HTMLSelectElement;
  await act(async () => {
    select.value = "weekdays";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await submit();
  await eventually(() => expect(document.body.textContent).toContain("Choose at least one day"));
  expect(document.activeElement?.id).toBe("hlt-weekday-1");
  const day = (NOW.getDay() + 1) % 7 || 7;
  await click(document.querySelector(`#hlt-weekday-${day}`) as HTMLInputElement);
  await eventually(() => expect(document.body.textContent).toContain("Next dates"));
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await loadRecords(store, "medications")).toMatchObject([
    { frequency: "weekdays", weekdays: [day] },
  ]);
  await click(button("Tuesday example", view.host));
  await click(button("Log an extra dose"));
  expect(document.body.textContent).toContain("Log an extra dose now?");
  await click(button("Yes, log dose"));
  await eventually(() => expect(document.body.textContent).toContain("Extra dose"));
});

it("shows the allergy note and warns for the same medicine without blocking it", async () => {
  const { session, store } = await setup();
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  await saveAllergy(store, "milk", { ...blankAllergy, name: "Milk", reaction: "Hives" });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("Hives"));
  await click(button("Add medicine", view.host));
  await fill("#hlt-record-name", "milk");
  await eventually(() => expect(document.body.textContent).toContain("matches your active"));
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await loadRecords(store, "medications")).toMatchObject([{ name: "milk" }]);
});

it("keeps readable warnings alongside a failed allergy read and retries without an absence claim", async () => {
  let refuse = false;
  const { store, session } = await setup(async (input, init, next) => {
    if (refuse && String(input).includes("allergy-hidden.ttl"))
      return new Response(null, { status: 403 });
    return next(input, init);
  });
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  await saveAllergy(store, "visible", { ...blankAllergy, name: "Penicillin", reaction: "Hives" });
  await saveAllergy(store, "hidden", { ...blankAllergy, name: "Milk" });
  await saveAllergy(store, "none", { ...blankAllergy, kind: "none", date: "2022-01-01" });
  refuse = true;
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  const panel = () => view.host.querySelector("#allergies");
  await eventually(() => expect(panel()?.textContent).toContain("Couldn't read"));
  expect(panel()?.textContent).toContain("Hives");
  expect(panel()?.textContent).not.toMatch(/known allergies/i);
  expect(panel()?.textContent).not.toContain("No allergy information");
  refuse = false;
  await click(button("Try again", panel() as HTMLElement));
  await eventually(() => expect(panel()?.textContent).toContain("Milk"));
  expect(panel()?.textContent).not.toContain("Couldn't read");
  expect(panel()?.textContent).not.toContain("No known allergies");
});

it("keeps an allergy draft after a write refusal and combines edits only on request", async () => {
  let deny = true;
  const { store, session } = await setup(async (input, init, next) => {
    if (deny && String(input).includes("allergy-milk.ttl") && init?.method === "PUT") {
      deny = false;
      return new Response(null, { status: 403 });
    }
    return next(input, init);
  });
  const { saveAllergy, loadAllergies, blankAllergy } = await import(
    "../src/apps/health/lib/data/allergies"
  );
  const record = { ...blankAllergy, name: "Milk", reaction: "Rash" };
  await saveAllergy(store, "milk", record);
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("Rash"));
  await click(view.host.querySelector(".hlt-allergy button") as HTMLButtonElement);
  await fill("#hlt-allergy-name", "Milk powder");
  await submit();
  await eventually(() =>
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
      "access",
    ),
  );
  const old = (await loadAllergies(store))[0];
  await saveAllergy(store, "milk", { ...record, reaction: "Hives" }, old);
  await submit();
  await eventually(() =>
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
      "changed elsewhere",
    ),
  );
  expect((document.querySelector("#hlt-allergy-name") as HTMLInputElement).value).toEqual(
    "Milk powder",
  );
  expect((await loadAllergies(store))[0]?.name).toEqual("Milk");
  await click(button("Review my changes"));
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(await loadAllergies(store)).toMatchObject([{ name: "Milk powder", reaction: "Hives" }]);
});

it("rechecks the exact name when saving and pauses for a newly recorded allergy", async () => {
  const { store, session } = await setup();
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  const view = await mount(
    h(HealthProvider, {
      session: { ...session, subscribe: () => () => {} },
      children: h(RecordsView, { kind: "medications" }),
    }),
  );
  await eventually(() => expect(view.host.textContent).toContain("No allergy information"));
  await click(button("Add medicine", view.host));
  await fill("#hlt-record-name", "milk   powder");
  await eventually(() => expect(document.body.textContent).not.toContain("Checking allergy"));
  await saveAllergy(store, "milk", {
    ...blankAllergy,
    name: "Milk powder",
    kind: "allergy",
    reaction: "Hives",
    note: "Private",
  });
  await submit();
  const form = () => document.querySelector('[role="dialog"]');
  await eventually(() => expect(form()?.textContent).toContain("Review the new allergy"));
  expect(form()?.textContent).toContain("Hives");
  expect(form()?.textContent).not.toContain("Private");
  expect(await loadRecords(store, "medications")).toHaveLength(0);
  await submit();
  await eventually(() => expect(form()).toBeNull());
  expect(await loadRecords(store, "medications")).toHaveLength(1);
});

it("warns for every same-name reaction including uncertain status in summary and detail", async () => {
  const { store, session, add } = await setup();
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  await saveAllergy(store, "a", {
    ...blankAllergy,
    name: "Example pill",
    kind: "allergy",
    reaction: "Rash",
  });
  await saveAllergy(store, "b", {
    ...blankAllergy,
    name: "Example pill",
    kind: "intolerance",
    reaction: "Upset",
    status: "unknown",
    note: "Only me",
  });
  await saveAllergy(store, "c", {
    ...blankAllergy,
    name: "Example pill",
    reaction: "Historical",
    status: "resolved",
  });
  await add("medications", "one");
  const today = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => expect(today.host.textContent).toContain("Rash"));
  expect(today.host.textContent).toContain("Upset");
  expect(today.host.textContent).not.toMatch(/Historical|Only me/);
  await today.unmount();
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() =>
    expect(view.host.querySelector(".hlt-record")?.textContent).toContain(
      "matches your active allergy",
    ),
  );
  await click(button("Example pill", view.host));
  await eventually(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Rash"),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("status unknown");
});

it("makes a failed check explicit before a save and a retry preserves the name", async () => {
  let refuse = false;
  const { store, session } = await setup(async (input, init, next) => {
    if (refuse && String(input).includes("allergy-pen.ttl"))
      return new Response(null, { status: 403 });
    return next(input, init);
  });
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  await saveAllergy(store, "pen", {
    ...blankAllergy,
    name: "Penicillin",
    kind: "allergy",
    reaction: "Rash",
  });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => expect(view.host.textContent).toContain("Penicillin"));
  await click(button("Add medicine", view.host));
  await fill("#hlt-record-name", "Penicillin");
  await eventually(() => expect(document.body.textContent).toContain("matches your active"));
  refuse = true;
  await submit();
  const sheet = () => document.querySelector('[role="dialog"]');
  await eventually(() => expect(sheet()?.textContent).toContain("Save without check"));
  expect(sheet()?.textContent).toContain("Rash");
  expect(await loadRecords(store, "medications")).toHaveLength(0);
  refuse = false;
  await click(button("Check again", sheet() as HTMLElement));
  await eventually(() => expect(sheet()?.textContent).not.toContain("Save without check"));
  expect((document.querySelector("#hlt-record-name") as HTMLInputElement).value).toEqual(
    "Penicillin",
  );
  await submit();
  await eventually(() => expect(sheet()).toBeNull());
});

const atClock = (when: string, test: () => Promise<void>) => async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(when) });
  try {
    await test();
  } finally {
    vi.useRealTimers();
  }
};
const repeatPill = {
  frequency: "days" as const,
  interval: 2,
  date: "2026-11-01",
  times: ["08:00"],
};
const openMedicines = (session: PodSession) =>
  mount(h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }));
const openMedicineSummary = (session: PodSession) =>
  mount(h(HealthProvider, { session, children: h(MedicationToday) }));
const currentSheet = () => document.querySelector('[role="dialog"]') as HTMLElement;
const openPill = async (session: PodSession) => {
  const list = await openMedicines(session);
  await eventually(() => button("Example pill", list.host));
  await click(button("Example pill", list.host));
  await eventually(() => button("Edit medicine"));
  return list;
};
it(
  "selects the earliest next medicine after taking a dose without forgetting today's rows",
  atClock("2026-11-01T08:00:30Z", async () => {
    const { session, add, store } = await setup();
    await add("medications", "pill", repeatPill);
    await add("medications", "second", {
      ...repeatPill,
      name: "Another",
      frequency: "monthly",
      date: "2026-10-20",
    });
    const home = await openMedicineSummary(session);
    await eventually(() => button("Taken Example pill"));
    await click(button("Taken Example pill"));
    await eventually(() => button("Undo Example pill"));
    await eventually(async () =>
      expect(await loadDoses(store, doseRange(new Date()))).toHaveLength(1),
    );
    expect(home.host.textContent).toContain("Next · Example pill");
  }),
);
it(
  "does not advertise a dose taken early as the next one on its card",
  atClock("2026-11-01T07:15Z", async () => {
    const { session, add, store } = await setup();
    await add("medications", "pill", repeatPill);
    const home = await openMedicineSummary(session);
    await eventually(() => button("Taken Example pill"));
    await click(button("Taken Example pill"));
    await eventually(async () =>
      expect(await loadDoses(store, doseRange(new Date()))).toHaveLength(1),
    );
    await home.unmount();
    const list = await openMedicines(session);
    await eventually(() => expect(list.host.textContent).toContain("1 of 1 dose taken"));
    expect(list.host.textContent).not.toContain("Next: Today");
    expect(list.host.textContent).toMatch(/Next: .*3 Nov|Next: .*Nov 3/);
  }),
);
it(
  "keeps Undo in history after a dose moves back across reader midnight",
  atClock("2026-11-03T00:30Z", async () => {
    const { session, add, store } = await setup();
    const statement = await add("medications", "pill", {
      ...repeatPill,
      date: "2026-11-02",
      timeZone: "America/Los_Angeles",
      times: ["16:30"],
    });
    await logDoses(store, OWNER, [
      { statement, id: "first", at: new Date(), scheduledAt: new Date(), outcome: "taken" },
    ]);
    const [before] = await loadRecords(store, "medications");
    await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      draft({ ...before, times: ["15:30"] }),
      { etag: before?.etag as string },
      new Date("2026-11-03T00:45Z"),
    );
    await openPill(session);
    await eventually(() => expect(currentSheet().textContent).toContain("1 of 1 dose taken"));
    expect(currentSheet().textContent).toContain("Undo");
  }),
);
it(
  "dates the schedule change from saving when an editor stays open overnight",
  atClock("2026-11-01T23:58Z", async () => {
    const { session, add, store } = await setup();
    await add("medications", "pill", repeatPill);
    await openPill(session);
    await click(button("Edit medicine"));
    await eventually(() => expect(document.querySelector("#hlt-time")).toBeTruthy());
    vi.setSystemTime(new Date("2026-11-02T00:03Z"));
    await fill("#hlt-time", "17:00");
    await submit();
    await eventually(() => expect(currentSheet()).toBeNull());
    const [r] = await loadRecords(store, "medications");
    expect(r?.past?.[0]?.until).toEqual(new Date("2026-11-02"));
  }),
);
it(
  "retains a logged as-needed dose and its Undo on summary after a schedule is added",
  atClock("2026-11-01T09:15Z", async () => {
    const { session, add, store } = await setup();
    const statement = await add("medications", "pill", { ...repeatPill, frequency: "none" });
    await logDoses(store, OWNER, [
      { id: "extra", statement, at: new Date(), scheduledAt: null, outcome: "taken" },
    ]);
    const [r] = await loadRecords(store, "medications");
    await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      draft({ ...repeatPill, times: ["18:00"] }),
      { etag: r?.etag as string },
      new Date(),
    );
    const home = await openMedicineSummary(session);
    await eventually(() => button("Taken Example pill", home.host));
    expect(home.host.textContent).toMatch(/Taken at .*9:15/);
    const undo = home.host.querySelector<HTMLButtonElement>('[aria-label^="Undo"]');
    expect(undo).not.toBeNull();
    await click(undo as HTMLButtonElement);
    await eventually(async () =>
      expect(await loadDoses(store, doseRange(new Date()))).toHaveLength(0),
    );
  }),
);
it(
  "does not claim the whole day is done with an unsupported repeat",
  atClock("2026-11-01T08:05Z", async () => {
    const { session, add, store } = await setup();
    const statement = await add("medications", "pill", repeatPill);
    await logDoses(store, OWNER, [
      {
        statement,
        id: "first",
        at: new Date(),
        scheduledAt: new Date("2026-11-01T08:00Z"),
        outcome: "taken",
      },
    ]);
    await add("medications", "unknown", { ...repeatPill, name: "Other", frequency: "other" });
    const home = await openMedicineSummary(session);
    await eventually(() => button("Undo Example pill"));
    expect(home.host.textContent).toContain("Schedule not supported here");
    expect(home.host.textContent).not.toContain("All done for today");
  }),
);
it(
  "names the actual final dose when the prescription day straddles reader midnight",
  atClock("2026-11-02T17:00Z", async () => {
    const { session, add, store } = await setup();
    await add("medications", "pill", {
      ...repeatPill,
      frequency: "weekdays",
      weekdays: [1, 3, 5],
      timeZone: "America/Los_Angeles",
      times: ["08:00", "20:00"],
    });
    await openPill(session);
    expect(currentSheet().textContent).not.toContain("Stop after today");
    const stop = [...currentSheet().querySelectorAll("button")].find((b) =>
      /Stop after Tomorrow, .*4:00/.test(b.textContent ?? ""),
    );
    expect(stop).toBeDefined();
    await click(stop as HTMLButtonElement);
    await eventually(async () =>
      expect((await loadRecords(store, "medications"))[0]?.endDate).toBe("2026-11-02"),
    );
    await eventually(() => button("Keep taking it"));
  }),
);

it(
  "reads back an ended weekly course and refuses a last day beyond the scheduler",
  atClock("2026-11-14T13:05Z", async () => {
    const { session, add } = await setup();
    await add("medications", "pill", { ...repeatPill, frequency: "weekly", endDate: "2026-11-14" });
    await openPill(session);
    await click(button("Edit medicine"));
    await eventually(() => expect(document.querySelector("#hlt-time")).toBeTruthy());
    const preview = () => currentSheet().querySelector(".hlt-info-note[role=status]")?.textContent;
    expect.soft(preview()).toMatch(/Sunday.*08:00.*14 Nov/);
    await fill("#hlt-record-end", "2100-01-01");
    await submit();
    expect(document.querySelector("#hlt-record-end-error")?.textContent).toContain("2099");
  }),
);

async function editingPill(session: PodSession) {
  await openPill(session);
  await click(button("Edit medicine"));
  await eventually(() => expect(document.querySelector("#hlt-dose")).toBeTruthy());
}
it("lets a stale medicine editor review the latest dates and dose while retaining local edits", async () => {
  const { store, session, add } = await setup();
  await add("medications", "pill", repeatPill);
  const [initial] = await loadRecords(store, "medications");
  await editingPill(session);
  await fill("#hlt-record-name", "My tablet");
  await saveRecord(
    store,
    OWNER,
    "medications",
    "pill",
    draft({ ...initial, interval: 3, dose: "Other dose" }),
    { etag: initial?.etag as string },
    new Date(),
  );
  await submit();
  await eventually(() => expect(currentSheet().textContent).toMatch(/changed elsewhere/));
  expect(currentSheet().textContent).toContain("Other dose");
  await click(button("Review my changes"));
  const value = (id: string) => document.querySelector<HTMLInputElement>(id)?.value;
  expect(value("#hlt-record-name")).toBe("My tablet");
  expect(value("#hlt-interval")).toBe("3");
  expect(value("#hlt-dose")).toBe("Other dose");
  await submit();
  await eventually(() => expect(currentSheet()).toBeNull());
  expect(await loadRecords(store, "medications")).toMatchObject([
    { name: "My tablet", dose: "Other dose", interval: 3 },
  ]);
});
it("keeps deliberate deletions on the pod while allowing an editor to keep a new copy", async () => {
  const { store, session, add } = await setup();
  const iri = await add("medications", "pill", repeatPill);
  const [initial] = await loadRecords(store, "medications");
  await editingPill(session);
  await fill("#hlt-record-name", "Keep my draft");
  await store.remove(iri.split("#")[0] as string, initial?.etag as string);
  await submit();
  await eventually(() => expect(currentSheet().textContent).toMatch(/deleted elsewhere/));
  expect(await loadRecords(store, "medications")).toEqual([]);
  await click(button("Review as a new medicine"));
  expect(document.querySelector<HTMLInputElement>("#hlt-record-name")?.value).toBe("Keep my draft");
  await submit();
  await eventually(() => expect(currentSheet()).toBeNull());
  const after = await loadRecords(store, "medications");
  expect(after).toMatchObject([{ name: "Keep my draft" }]);
  expect(after[0]?.iri).not.toBe(iri);
});
it("confirms an edit after losing its PUT reply instead of making the user discard the draft", async () => {
  let lose = true;
  const { store, session, add } = await setup(async (input, init, next) => {
    const response = await next(input, init);
    if (lose && init?.method === "PUT" && String(input).endsWith("medications/pill.ttl")) {
      lose = false;
      throw new TypeError("Lost reply");
    }
    return response;
  });
  await add("medications", "pill", repeatPill);
  await editingPill(session);
  await fill("#hlt-dose", "Half");
  await submit();
  await eventually(async () =>
    expect((await loadRecords(store, "medications"))[0]?.dose).toBe("Half"),
  );
  await eventually(() => expect(currentSheet()).toBeNull());
  expect(await loadRecords(store, "medications")).toHaveLength(1);
});
it("keeps a refused medicine draft, warns about unsaved changes before deleting and cancels that choice on input", async () => {
  let refuse = true;
  const { session, add } = await setup(async (input, init, next) =>
    refuse && init?.method === "PUT" && String(input).endsWith("medications/pill.ttl")
      ? new Response(null, { status: 403 })
      : next(input, init),
  );
  await add("medications", "pill", repeatPill);
  await editingPill(session);
  await fill("#hlt-dose", "Two");
  await submit();
  await eventually(() => expect(currentSheet().textContent).toMatch(/access/));
  expect(document.querySelector<HTMLInputElement>("#hlt-dose")?.value).toBe("Two");
  await click(button("Delete"));
  expect(currentSheet().textContent).toMatch(/unsaved changes/);
  await fill("#hlt-dose", "One");
  button("Delete");
  refuse = false;
  await submit();
  await eventually(() => expect(currentSheet()).toBeNull());
});

it(
  "keeps the other dose available after local Undo with every request failing",
  atClock("2026-11-01T12:00Z", async () => {
    let reject = false;
    let reads = 0;
    const { session, store, add } = await setup(async (input, init, next) => {
      if (reject) {
        reads++;
        throw new TypeError("fetch failed offline");
      }
      return next(input, init);
    });
    await add("medications", "pill", { ...repeatPill, times: ["08:00", "10:00"] });
    const home = await openMedicineSummary(session);
    const conn = (online: boolean) =>
      act(async () => {
        Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
        window.dispatchEvent(new Event(online ? "online" : "offline"));
      });
    const action = (name: string, hour: string) =>
      button(`${name} Example pill, ${timeLabel(new Date(`2026-11-01T${hour}:00Z`))}`, home.host);
    await eventually(() => action("Taken", "08"));
    try {
      await conn(false);
      reject = true;
      for (const hour of ["08", "10"]) {
        await click(action("Taken", hour));
        await eventually(() => click(button("Keep on this device")));
        await eventually(() => action("Undo", hour));
      }
      await click(action("Undo", "08"));
      await eventually(() => expect(waiting(session).entries).toHaveLength(1));
      await act(async () => {});
      expect.soft(reads).toBe(0);
      expect(home.host.textContent).toContain("Waiting to send");
      action("Undo", "10");
      reject = false;
      await conn(true);
      await eventually(() => expect(waiting(session).entries).toHaveLength(0));
      await eventually(async () =>
        expect(await loadDoses(store, doseRange(new Date()))).toMatchObject([
          { scheduledAt: new Date("2026-11-01T10:00Z") },
        ]),
      );
    } finally {
      reject = false;
      await conn(true);
      Reflect.deleteProperty(navigator, "onLine");
      localStorage.clear();
    }
  }),
);
it.each([
  "another answer",
  "prescription",
] as const)("does not overwrite %s changed during an online dose tap", async (race) => {
  let armed = false;
  let changed = false;
  let writes = 0;
  const { session, store, add } = await setup(async (input, init, next) => {
    const url = String(input);
    const writing = init?.method === "PUT" && /doses\/[^/]+\.ttl$/.test(url);
    if (writing) writes++;
    if (
      armed &&
      (race === "another answer"
        ? writing
        : url.endsWith("/medications/pill.ttl") && (init?.method ?? "GET") === "GET")
    ) {
      armed = false;
      const [original] = await loadRecords(store, "medications");
      if (!original) throw new Error("No medicine");
      if (race === "another answer")
        await logDoses(store, OWNER, [
          {
            id: "other",
            statement: original.iri,
            outcome: "skipped",
            scheduledAt: shift(new Date(), 0),
            at: new Date(),
          },
        ]);
      else
        await saveRecord(
          store,
          OWNER,
          "medications",
          "pill",
          { ...original, dose: "Other dose" },
          { etag: original.etag as string },
          new Date(),
        );
      changed = true;
    }
    return next(input, init);
  });
  await add("medications", "pill");
  const home = await openMedicineSummary(session);
  await eventually(() => button("Taken Example pill", home.host));
  armed = true;
  await click(button("Taken Example pill", home.host));
  await eventually(() => expect(changed).toBe(true));
  if (race === "another answer") {
    await eventually(() => expect(home.host.textContent).toContain("Skipped"));
    expect(await loadDoses(store, doseRange(new Date()))).toMatchObject([{ outcome: "skipped" }]);
    expect(writes).toBe(1);
  } else {
    await eventually(() => expect(home.host.textContent).toContain("Other dose"));
    expect(writes).toBe(0);
    expect(await loadDoses(store, doseRange(new Date()))).toEqual([]);
  }
});

it("keeps the current dose visible with a warning when the connection drops before the offline event", async () => {
  let failed = false;
  const { session, store, add } = await setup(async (input, init, next) => {
    if (failed) throw new TypeError("Failed to fetch");
    return next(input, init);
  });
  await add("medications", "pill");
  const view = await openMedicineSummary(session);
  try {
    await eventually(() => button("Taken Example pill", view.host));
    failed = true;
    await click(button("Taken Example pill", view.host));
    await eventually(() => click(button("Keep on this device")));
    await eventually(() => expect(waiting(session).entries).toHaveLength(1));
    await eventually(() => expect(view.host.textContent).toContain("Last loaded medicines"));
    expect(view.host.textContent).toContain("Waiting to send");
    button("Undo Example pill", view.host);
    failed = false;
    await click(button("Refresh medicines", view.host));
    await eventually(() => expect(view.host.textContent).not.toContain("Last loaded medicines"));
    await click(button("Undo Example pill", view.host));
    await eventually(() => expect(waiting(session).entries).toHaveLength(0));
    expect(await loadDoses(store, doseRange(NOW))).toEqual([]);
  } finally {
    failed = false;
    localStorage.clear();
  }
});
it("rechecks a lost dose receipt without inviting a second tap or asking to store the answer", async () => {
  let writes = 0;
  const { session, store, add } = await setup(async (input, init, next) => {
    const response = await next(input, init);
    if (init?.method === "PUT" && /doses\/[^/]+\.ttl$/.test(String(input)) && ++writes === 1)
      throw new TypeError("Failed to fetch");
    return response;
  });
  await add("medications", "pill");
  const view = await openMedicineSummary(session);
  await eventually(() => button("Taken Example pill", view.host));
  await click(button("Taken Example pill", view.host));
  await eventually(() => expect(writes).toBe(1));
  await eventually(() => button("Undo Example pill", view.host));
  await act(async () => {});
  expect(document.body.textContent).not.toContain("Keep on this device");
  expect(await loadDoses(store, doseRange(NOW))).toHaveLength(1);
  await click(button("Undo Example pill", view.host));
  await eventually(async () => expect(await loadDoses(store, doseRange(NOW))).toEqual([]));
});
it("reports a refused local Undo and preserves the entry for another try", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error");
  const { session, add } = await setup();
  await add("medications", "pill");
  const view = await openMedicineSummary(session);
  const connection = (online: boolean) =>
    act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
      window.dispatchEvent(new Event(online ? "online" : "offline"));
    });
  try {
    await eventually(() => button("Taken Example pill", view.host));
    await connection(false);
    await click(button("Taken Example pill", view.host));
    await eventually(() => click(button("Keep on this device")));
    await eventually(() => button("Undo Example pill", view.host));
    vi.spyOn(window.Storage.prototype, "removeItem").mockImplementationOnce(() => {
      throw new Error("Storage unavailable");
    });
    await click(button("Undo Example pill", view.host));
    await eventually(() =>
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/undo.*dose/i)),
    );
    expect(waiting(session).entries).toHaveLength(1);
    await click(button("Undo Example pill", view.host));
    await eventually(() => expect(waiting(session).entries).toHaveLength(0));
  } finally {
    vi.restoreAllMocks();
    localStorage.clear();
    await connection(true);
    Reflect.deleteProperty(navigator, "onLine");
  }
});

it("can retry a refused dose restoration from the open medicine without losing its draft", async () => {
  let down = false;
  const { session, store, add } = await setup(async (input, init, next) => {
    if (init?.method === "DELETE") {
      down = true;
      return new Response(null, { status: 403 });
    }
    if (down && init?.method === "PUT" && String(input).includes("doses/"))
      return new Response(null, { status: 403 });
    return next(input, init);
  });
  const statement = await add("medications", "pill");
  await logDoses(store, OWNER, [
    { id: "answer", statement, outcome: "taken", at: new Date(), scheduledAt: null },
  ]);
  await editingPill(session);
  await fill("#hlt-dose", "Keep this draft");
  await click(button("Delete"));
  await click(button("Delete Example pill and its logged doses for good"));
  await eventually(() => button("Restore logged doses"));
  expect(await loadDoses(store, doseRange(NOW))).toEqual([]);
  await click(button("Restore logged doses"));
  await eventually(() => expect(currentSheet().textContent).toContain("Keep this form open"));
  down = false;
  await eventually(() => click(button("Restore logged doses")));
  await eventually(async () => expect(await loadDoses(store, doseRange(NOW))).toHaveLength(1));
  await eventually(() => expect(currentSheet().textContent).toContain("Logged doses restored"));
  expect(document.querySelector<HTMLInputElement>("#hlt-dose")?.value).toBe("Keep this draft");
});

it.each([
  "daily",
  "none",
] as const)("waits for a version before offering to log the new %s medicine", async (frequency) => {
  const held = deferred<void>();
  const { session, store } = await setup(async (input, init, next) => {
    if (init?.method === "PUT" && String(input).includes("/medications/pending.ttl"))
      await held.promise;
    return next(input, init);
  });
  let state!: ReturnType<typeof useHealth>;
  function Test() {
    state = useHealth();
    return h(MedicationToday);
  }
  const view = await mount(h(HealthProvider, { session, children: h(Test) }));
  await eventually(() => expect(state.boot.status).toBe("ready"));
  const label = frequency === "daily" ? "Taken Example pill" : "Log a dose of Example pill";
  let saving!: Promise<void>;
  try {
    await act(async () => {
      saving = state.save("medications", draft({ frequency }), undefined, {
        id: "pending",
        at: new Date(),
      });
    });
    await eventually(() => button(label, view.host));
    expect.soft(button(label, view.host).disabled).toBe(true);
    expect(await loadDoses(store, doseRange(NOW))).toEqual([]);
    await act(async () => {
      held.resolve();
      await saving;
    });
    await eventually(() => expect(button(label, view.host).disabled).toBe(false));
  } finally {
    held.resolve();
  }
});

it("keeps long multiline directions intact when correcting the name on a restored medicine", async () => {
  const { store, session, add } = await setup();
  const long = `These are the directions supplied in the file.
${"Written directions. ".repeat(15)}End.`;
  await add("medications", "pill", { frequency: "other", dose: long });
  await editingPill(session);
  expect.soft(currentSheet().textContent).toContain("No dose times are set");
  expect.soft(document.querySelector<HTMLTextAreaElement>("#hlt-dose")?.value).toBe(long);
  await fill("#hlt-record-name", "Corrected tablet");
  await submit();
  expect.soft(document.querySelector("#hlt-dose-error")?.textContent).toBeFalsy();
  expect(await loadRecords(store, "medications")).toMatchObject([
    { name: "Corrected tablet", dose: long, frequency: "other" },
  ]);
});
