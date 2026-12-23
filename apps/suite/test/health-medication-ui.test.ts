// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { doseRange, loadDoses } from "../src/apps/health/lib/data/doses";
import { createGoalStore } from "../src/apps/health/lib/data/goals";
import { loadRecords, type RecordDraft, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { localZone, shift } from "../src/apps/health/lib/diary-time";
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
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { MedicationToday } = await import("../src/apps/health/components/medication-today");
const { RecordsView } = await import("../src/apps/health/components/records-view");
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
  time: "00:00",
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
async function eventually(assert: () => void | Promise<void>) {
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

it("shows adherence and history for one medication, and logs a dose taken as needed", async () => {
  const { store, session, add } = await setup();
  await add("medications", "pill");
  await add("medications", "spray", { name: "Example spray", dose: "", frequency: "none" });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => button("Example pill", view.host));
  await click(button("Example pill", view.host));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  // Nothing has been logged, so nothing is shown as missed.
  expect(dialog().textContent).not.toContain("Not logged");
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  await eventually(() => click(button(`Mark ${today} as taken`, dialog())));
  await eventually(() =>
    expect(dialog().textContent).toContain("1 of 1 dose taken in the last 7 days"),
  );
  await click(button("Close", dialog()));
  await click(button("Example spray", view.host));
  await eventually(() => click(button("Log a dose now", dialog())));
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
