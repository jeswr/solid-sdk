// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { sampleGpx } from "../src/apps/health/demo/sample";
import { createDiaryStore, MANUAL_EXPOSURE_NOTE } from "../src/apps/health/lib/data/diary";
import { doseRange, loadDoses } from "../src/apps/health/lib/data/doses";
import { writeSamples } from "../src/apps/health/lib/data/import";
import { loadRecords, type RecordDraft, saveRecord } from "../src/apps/health/lib/data/records";
import { importGpx } from "../src/apps/health/lib/data/workouts";
import { diaryDay, localZone, shift } from "../src/apps/health/lib/diary-time";
import { timeLabel } from "../src/apps/health/lib/format";
import type { MetricKind } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

const route = vi.hoisted(() => ({ query: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(route.query),
  usePathname: () => "/health",
  useRouter: () => ({ replace: route.replace, push: route.push }),
}));
const toasts = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", async (original) => {
  const actual = await original<typeof import("@jeswr/suite-ui")>();
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { success: toasts }) };
});
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { RecordsView } = await import("../src/apps/health/components/records-view");
const { MeasurementSheet } = await import("../src/apps/health/components/measurement-sheet");
const { DiarySheet } = await import("../src/apps/health/components/diary-sheet");
const { DiaryModeProvider } = await import("../src/apps/health/state/diary-mode-context");
const { DiaryPatterns } = await import("../src/apps/health/components/diary-patterns");
const { MetricView } = await import("../src/apps/health/components/metric-view");
const { Dashboard } = await import("../src/apps/health/components/dashboard");
const { SearchView } = await import("../src/apps/health/components/search-view");
const { WorkoutView } = await import("../src/apps/health/components/workouts-view");

const ROOT = "https://journeys.test/";
const OWNER = `${ROOT}profile#me`;
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  route.query = "";
  route.push.mockClear();
  route.replace.mockClear();
  toasts.mockClear();
});
async function setup() {
  const pod = createDemoPod({ root: ROOT });
  const store = await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const record = (
    kind: "medications" | "conditions",
    id: string,
    partial: Partial<RecordDraft> = {},
  ) =>
    saveRecord(
      store,
      OWNER,
      kind,
      id,
      {
        name: "Example pill",
        dose: "1 tablet",
        note: "",
        date: "2026-01-01",
        // Due from the first minute of the day, so it is never "later" whenever this runs.
        times: ["00:00"],
        timeZone: localZone(),
        frequency: "daily",
        ...partial,
      },
      { create: true },
      new Date(),
    );
  const readings = (kind: MetricKind, values: readonly [ago: number, value: number][]) =>
    writeSamples(
      store,
      values.map(([ago, value]) => ({
        iri: `${ROOT}x#${kind}-${ago}`,
        kind,
        value,
        at: new Date(shift(new Date(), -ago).getTime() + 60_000),
        source: "Manual entry",
      })),
      OWNER,
      () => {},
    );
  return { pod, store, session, record, readings };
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
function button(name: string, base: ParentNode = document) {
  const found = [...base.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const submit = () =>
  act(async () =>
    dialog()
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
const day = () =>
  new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

it("starts on the value when the measure was chosen, and on the measure when it wasn't", async () => {
  const { session } = await setup();
  const sheet = (chosen: boolean) =>
    h(HealthProvider, {
      session,
      children: h(MeasurementSheet, { metric: "weight", chosen, onClose: () => {} }),
    });
  const view = await mount(sheet(true));
  await eventually(() => expect(document.activeElement?.id).toBe("hlt-value"));
  await view.unmount();
  await mount(sheet(false));
  await eventually(() => expect(document.activeElement?.id).toBe("hlt-metric"));
});

it("starts a meal on the food and a symptom on the symptom, with the time last", async () => {
  const { session } = await setup();
  for (const [kind, first] of [
    ["meal", "hlt-diary-foods"],
    ["symptom", "hlt-diary-type"],
  ] as const) {
    const view = await mount(
      h(HealthProvider, {
        session,
        children: h(DiaryModeProvider, null, h(DiarySheet, { kind, onClose: () => {} })),
      }),
    );
    await eventually(() => expect(document.activeElement?.id).toBe(first));
    const fields = [...dialog().querySelectorAll("form :is(input, textarea, select)")];
    expect(fields.at(-1)?.id).toBe("hlt-diary-at");
    await view.unmount();
  }
});

it("stops a medicine after today in one press, and takes that back", async () => {
  const { session, store, record } = await setup();
  await record("medications", "pill");
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  const end = async () => (await loadRecords(store, "medications"))[0]?.endDate;
  await eventually(() => click(button("Example pill", view.host)));
  await click(button("Stop after today", dialog()));
  await eventually(async () => expect(await end()).toBe(diaryDay(new Date())));
  expect(toasts).toHaveBeenCalledWith("Example pill saved");
  expect(dialog().textContent).toContain("Ends");
  await eventually(() => expect(button("Keep taking it", dialog()).disabled).toBe(false));
  await click(button("Keep taking it", dialog()));
  await eventually(async () => expect(await end()).toBe(""));
});

it("notes a dose that was taken on time but not logged then, or skips it, from its page", async () => {
  const { session, store, record } = await setup();
  await record("medications", "pill");
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  const midnight = shift(new Date(), 0);
  await eventually(() =>
    expect(view.host.textContent).toContain(`Due today at ${timeLabel(midnight)}`),
  );
  await click(button("Example pill", view.host));
  await click(button(`Taken at ${timeLabel(midnight)}, ${day()}`, dialog()));
  const logged = () => loadDoses(store, doseRange(new Date()));
  await eventually(async () =>
    expect(await logged()).toMatchObject([{ outcome: "taken", at: midnight }]),
  );
  // The pressed button has gone, and focus is on the one that takes it back.
  expect(document.activeElement).toBe(button(`Undo ${day()}`, dialog()));
  await eventually(async () => {
    await click(button(`Undo ${day()}`, dialog()));
    expect(await logged()).toEqual([]);
  });
  await eventually(() => click(button(`Skip, ${day()}`, dialog())));
  await eventually(async () => expect(await logged()).toMatchObject([{ outcome: "skipped" }]));
  expect(view.host.textContent).not.toContain("Due today");
});

it("gives focus back to the medicine after it was opened, edited and saved", async () => {
  const { session, record } = await setup();
  await record("medications", "pill");
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => click(button("Example pill", view.host)));
  await click(button("Edit medication", dialog()));
  await submit();
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(document.activeElement).toBe(button("Example pill", view.host)));
});

it("finds a record by everyday words, and opens it from the result", async () => {
  const { session, store, record } = await setup();
  await record("medications", "pill");
  const iri = (await loadRecords(store, "medications"))[0]?.iri as string;
  const search = await mount(
    h(HealthProvider, { session, children: h(SearchView, { query: "medicine" }) }),
  );
  const href = `/health/medications?open=${encodeRef(iri)}`;
  await eventually(() =>
    expect(search.host.querySelector(".hlt-search-results a")?.getAttribute("href")).toBe(href),
  );
  route.query = href.split("?")[1] as string;
  const page = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  await eventually(() => expect(dialog()?.textContent).toContain("Example pill"));
  await click(button("Close", dialog()));
  // A reload doesn't open it again.
  expect(route.replace).toHaveBeenCalledWith("/health/medications", { scroll: false });
  await eventually(() => expect(document.activeElement).toBe(button("Example pill", page.host)));
});

it("says in words how a measure went over a month and a year", async () => {
  const { session, readings } = await setup();
  await readings("weight", [
    [120, 80],
    [28, 74],
    [2, 72],
  ]);
  await readings("systolic", [
    [28, 130],
    [2, 120],
  ]);
  await readings("diastolic", [
    [28, 80],
    [2, 80],
  ]);
  const text = (host: HTMLElement) => host.querySelector(".hlt-trend-copy")?.textContent;
  const view = await mount(
    h(HealthProvider, { session, children: h(MetricView, { metric: "weight" }) }),
  );
  await eventually(() =>
    expect(text(view.host)).toBe(
      "Down from an average of 74 kg in the first week to 72 kg in the last.",
    ),
  );
  await click(button("Year", view.host));
  await eventually(() =>
    expect(text(view.host)).toMatch(
      /^Down from an average of 80 kg in the first 4 weeks to 7\d kg in the last\.$/,
    ),
  );
  await click(button("Week", view.host));
  await eventually(() => expect(view.host.querySelector(".hlt-latest")).not.toBeNull());
  expect(text(view.host)).toBeUndefined();
  const pressure = await mount(
    h(HealthProvider, { session, children: h(MetricView, { metric: "blood-pressure" }) }),
  );
  await eventually(() =>
    expect(text(pressure.host)).toBe(
      "From an average of 130 / 80 mmHg in the first week to 120 / 80 mmHg in the last.",
    ),
  );
});

it("says that a measure stayed the same, and which way it rose", async () => {
  const { session, readings } = await setup();
  await readings("weight", [
    [28, 72],
    [2, 72],
  ]);
  await readings("heartRate", [
    [28, 60],
    [27, 60],
    [26, 60],
    [3, 66],
    [2, 66],
    [1, 66],
  ]);
  const weight = await mount(
    h(HealthProvider, { session, children: h(MetricView, { metric: "weight" }) }),
  );
  await eventually(() =>
    expect(weight.host.textContent).toContain(
      "On average the same in the first and the last week: 72 kg.",
    ),
  );
  const heart = await mount(
    h(HealthProvider, { session, children: h(MetricView, { metric: "heartRate" }) }),
  );
  await eventually(() => expect(heart.host.textContent).toContain("Up from an average of 60 bpm"));
});

it("shows somebody with nothing recorded where to start", async () => {
  const { session } = await setup();
  const view = await mount(h(HealthProvider, { session, children: h(Dashboard) }));
  await eventually(() => {
    const links = [...view.host.querySelectorAll("a")].map((link) => [
      link.textContent,
      link.getAttribute("href"),
    ]);
    expect(links).toContainEqual(["Import readings", "/health/import"]);
    expect(links).toContainEqual(["Add a medication", "/health/medications"]);
  });
  expect(view.host.querySelector(".hlt-metric-grid")).toBeNull();
  await act(async () => button("Weight", view.host));
});

it("leaves out advice for before a diagnosis once coeliac disease is a condition", async () => {
  const { pod, session, store } = await setup();
  await createDiaryStore(pod.fetch, ROOT, OWNER).save(
    {
      kind: "meal",
      at: new Date(Date.now() - 4 * 86_400_000),
      foods: ["Toast"],
      ingredients: "",
      tags: [],
      note: "",
      exposures: [{ trigger: "gluten", exposureLevel: "present", note: MANUAL_EXPOSURE_NOTE }],
    },
    "gluten-meal",
  );
  route.query = "mode=coeliac";
  const view = await mount(h(HealthProvider, { session, children: h(DiaryPatterns) }));
  await eventually(() => expect(view.host.textContent).toContain("Don't cut out gluten yet"));
  await eventually(() => click(button("Add coeliac disease", view.host)));
  expect(dialog().querySelector<HTMLInputElement>("#hlt-record-name")?.value).toBe(
    "Coeliac disease",
  );
  // Nothing is stored until the person saves it.
  expect(await loadRecords(store, "conditions")).toEqual([]);
  await submit();
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => {
    expect(view.host.textContent).toContain("Coeliac disease is in your conditions");
    expect(view.host.textContent).not.toContain("Don't cut out gluten yet");
  });
  await eventually(() =>
    expect(document.activeElement?.getAttribute("href")).toBe("/health/conditions"),
  );
  expect(await loadRecords(store, "conditions")).toMatchObject([{ name: "Coeliac disease" }]);
});

it("deletes a workout, says so on the list, and brings it back", async () => {
  const { session, store } = await setup();
  await importGpx(store, "run", sampleGpx(new Date("2026-11-01T09:00:00Z")));
  const iri = (await store.loadWorkouts())[0]?.iri as string;
  const view = await mount(
    h(HealthProvider, { session, children: h(WorkoutView, { reference: encodeRef(iri) }) }),
  );
  await eventually(() => click(button("Delete", view.host)));
  expect(route.push).toHaveBeenCalledWith("/health/workouts");
  await eventually(async () => expect(await store.loadWorkouts()).toEqual([]));
  await eventually(() => expect(toasts).toHaveBeenCalled());
  const [message, options] = toasts.mock.calls[0] as [string, { action: { onClick(): void } }];
  expect(message).toBe("Deleted “Riverside run”");
  await act(async () => options.action.onClick());
  await eventually(async () => expect(await store.loadWorkouts()).toHaveLength(1));
});

it("keeps the date labels under narrow charts inside the page", () => {
  const css = readFileSync(
    new URL("../src/apps/health/components/health.css", import.meta.url),
    "utf8",
  );
  const label = css.match(/^\.hlt-bars-days > span \{([^}]*)\}/m)?.[1];
  expect(label).toContain("min-width: 0");
  expect(label).not.toContain("nowrap");
});
