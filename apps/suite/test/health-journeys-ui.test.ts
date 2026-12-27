// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import { spanLabel, timeLabel } from "../src/apps/health/lib/format";
import { measureSuggestions } from "../src/apps/health/lib/measure-pages";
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
const failures = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", async (original) => {
  const actual = await original<typeof import("@jeswr/suite-ui")>();
  return {
    ...actual,
    toast: Object.assign(vi.fn(), actual.toast, { success: toasts, error: failures }),
  };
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
  failures.mockClear();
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
const ready = (name: string) => !button(name, dialog()).hasAttribute("aria-disabled");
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

it("lets a phone user type a value straight after Add without hiding the metric", async () => {
  const { session } = await setup();
  const media = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) => ({
    ...media(query),
    matches: query === "(max-width: 767px)",
  }));
  await mount(
    h(HealthProvider, {
      session,
      children: h(MeasurementSheet, { metric: "weight", chosen: false, onClose: () => {} }),
    }),
  );
  await eventually(() => expect(document.activeElement?.id).toBe("hlt-value"));
  expect(dialog().querySelector<HTMLSelectElement>("#hlt-metric")?.value).toBe("weight");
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
  await eventually(() => expect(ready("Keep taking it")).toBe(true));
  await click(button("Keep taking it", dialog()));
  await eventually(async () => expect(await end()).toBe(""));
});

// "Keep taking it" cleared the end date, so a course of pills went on for ever.
it("puts back the end a medicine had, also after its page was closed", async () => {
  const { session, store, record } = await setup();
  const planned = diaryDay(shift(new Date(), 10));
  await record("medications", "pill", { endDate: planned });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  const end = async () => (await loadRecords(store, "medications"))[0]?.endDate;
  await eventually(() => click(button("Example pill", view.host)));
  button("Stop after today", dialog()).focus();
  await click(button("Stop after today", dialog()));
  // The press keeps its place while it is saved, and a second one does nothing.
  expect(document.activeElement).toBe(button("Keep taking it", dialog()));
  await eventually(async () => expect(await end()).toBe(diaryDay(new Date())));
  await eventually(() => expect(ready("Keep taking it")).toBe(true));
  expect(document.activeElement).toBe(button("Keep taking it", dialog()));
  await click(button("Close", dialog()));
  await click(button("Example pill", view.host));
  await click(button("Keep taking it", dialog()));
  await eventually(async () => expect(await end()).toBe(planned));
  await eventually(() => expect(ready("Stop after today")).toBe(true));
});

it("leaves an end it didn't set to Edit, and a medicine it can't end", async () => {
  const { session, store, record } = await setup();
  await record("medications", "last", { name: "Last day", endDate: diaryDay(new Date()) });
  await record("medications", "undated", { name: "Undated" });
  // Another app stored this one without a start date.
  const { document: stored, etag } = await store.read("medications/undated.ttl");
  for (const quad of [...stored]) if (/startDate$/.test(quad.predicate.value)) stored.delete(quad);
  await store.write("medications/undated.ttl", stored, { etag: etag as string });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  for (const name of ["Last day", "Undated"]) {
    await eventually(() => click(button(name, view.host)));
    expect(button("Edit medicine", dialog())).toBeTruthy();
    expect(dialog().textContent).not.toMatch(/Keep taking it|Stop after today/);
    await click(button("Close", dialog()));
  }
});

it("says that a linked record has gone", async () => {
  const { session, record } = await setup();
  await record("medications", "pill");
  route.query = `open=${encodeRef(`${ROOT}health/medications/gone.ttl#it`)}`;
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  const notice = () => view.host.querySelector("p[role=status]")?.textContent;
  await eventually(() => expect(notice()).toBe("That medicine is no longer in Health."));
  expect(button("Example pill", view.host)).toBeTruthy();
  const none = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "conditions" }) }),
  );
  await eventually(() => expect(none.host.textContent).toContain("No conditions yet"));
  expect(none.host.textContent).toContain("That condition is no longer in Health.");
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
  await click(button("Edit medicine", dialog()));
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

it("finds a measure's page by the name people use for it", async () => {
  const { session } = await setup();
  const search = await mount(
    h(HealthProvider, { session, children: h(SearchView, { query: "Blood sugar" }) }),
  );
  await eventually(() =>
    expect(search.host.querySelector(".hlt-search-results a")?.getAttribute("href")).toBe(
      "/health/m/glucose",
    ),
  );
});

it.each([
  ["BP", "Blood pressure", "/health/m/blood-pressure"],
  ["bpm", "Heart rate", "/health/m/heartRate"],
  ["  PRESS   Blo  ", "Blood pressure", "/health/m/blood-pressure"],
  ["goals", "Goals", "/health?open=goals"],
  ["import", "Import", "/health/import"],
  ["export", "Export", "/health/export"],
  ["doctor", "Summary for an appointment", "/health/export#appointment"],
])("finds %s at the start of words and offers the same page while typing", async (query, name, href) => {
  const { session } = await setup();
  const search = await mount(h(HealthProvider, { session, children: h(SearchView, { query }) }));
  await eventually(() =>
    expect(search.host.querySelector(".hlt-search-results a")?.getAttribute("href")).toBe(href),
  );
  expect(search.host.querySelector(".hlt-search-results")?.textContent).toBe(name);
  expect(measureSuggestions(session.webId)).toContainEqual(
    expect.objectContaining({ title: name, href }),
  );
});

it("doesn't match the middle of a word or offer non-existent filters", async () => {
  const { session } = await setup();
  const search = await mount(
    h(HealthProvider, { session, children: h(SearchView, { query: "essure" }) }),
  );
  await eventually(() => expect(search.host.textContent).toContain("No matches in Health"));
  expect(search.host.textContent).not.toContain("filters");
});

it("opens Goals once from search with the stored goals", async () => {
  const { session } = await setup();
  route.query = "open=goals";
  await mount(h(HealthProvider, { session, children: h(Dashboard) }));
  await eventually(() => expect(dialog()?.textContent).toContain("Target weight"));
  route.query = "";
  expect(route.replace).toHaveBeenCalledWith("/health", { scroll: false });
  await click(button("Cancel", dialog()));
  await eventually(() => expect(dialog()).toBeNull());
});

const span = (from: number, to: number) =>
  spanLabel(shift(new Date(), -from), shift(new Date(), -to), new Date());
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
      `Down from an average of 74 kg (${span(28, 22)}) to 72 kg (${span(8, 2)}).`,
    ),
  );
  await click(button("Year", view.host));
  await eventually(() =>
    expect(text(view.host)).toMatch(
      /^Down from an average of 80 kg \(.+ – .+\) to 7\d kg \(.+ – .+\)\.$/,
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
      `From an average of 130 / 80 mmHg (${span(28, 22)}) to 120 / 80 mmHg (${span(8, 2)}).`,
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
      `The same on average, 72 kg, for ${span(28, 22)} and ${span(8, 2)}.`,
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
    expect(links).toContainEqual(["Add a medicine", "/health/medications"]);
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

// The form used to go, with what was typed, when the read after a failed save failed as well.
it("keeps the coeliac form and its message when nothing can be saved or read", async () => {
  const { pod, session } = await setup();
  let offline = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (offline) throw new TypeError("Failed to fetch");
    return pod.fetch(input, init);
  };
  const changed = new Set<(url: string) => void>();
  const flaky: PodSession = {
    ...session,
    fetch,
    subscribe: (listener) => {
      changed.add(listener);
      return () => changed.delete(listener);
    },
  };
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
  const view = await mount(h(HealthProvider, { session: flaky, children: h(DiaryPatterns) }));
  await eventually(() => click(button("Add coeliac disease", view.host)));
  offline = true;
  await submit();
  await eventually(() =>
    expect(dialog().textContent).toContain("Couldn't save this record. Check your connection"),
  );
  // Coming back to the page reads everything again, the diary too.
  await act(async () => {
    for (const listener of changed) listener(ROOT);
  });
  await eventually(() => expect(view.host.textContent).toContain("Couldn't load diary patterns"));
  expect(view.host.textContent).not.toContain("Already diagnosed");
  expect(dialog().querySelector<HTMLInputElement>("#hlt-record-name")?.value).toBe(
    "Coeliac disease",
  );
  expect(dialog().textContent).toContain("Couldn't save this record.");
});

it("offers to put a route back that was deleted without its workout", async () => {
  const { pod, session, store } = await setup();
  await importGpx(store, "run", sampleGpx(new Date("2026-11-01T09:00:00Z")));
  const iri = (await store.loadWorkouts())[0]?.iri as string;
  const path = `${ROOT}health/workouts/run/`;
  let offline = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "DELETE" && String(input) === `${path}index.ttl`) offline = true;
    if (offline) throw new TypeError("Failed to fetch");
    return pod.fetch(input, init);
  };
  const view = await mount(
    h(HealthProvider, {
      session: { ...session, fetch },
      children: h(WorkoutView, { reference: encodeRef(iri) }),
    }),
  );
  await eventually(() => click(button("Delete", view.host)));
  await eventually(() => expect(failures).toHaveBeenCalled());
  // One message, and not that everything was rolled back.
  expect(failures).toHaveBeenCalledTimes(1);
  const [message, options] = failures.mock.calls[0] as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect(message).toContain("its route may have been deleted");
  expect(options.action.label).toBe("Put the route back");
  expect(pod.has(`${path}route.gpx`)).toBe(false);
  offline = false;
  await act(async () => options.action.onClick());
  await eventually(() => expect(pod.has(`${path}route.gpx`)).toBe(true));
  await eventually(() => expect(toasts).toHaveBeenCalledWith("“Riverside run” is back"));
});

it("deletes a workout, says so on the list, and brings it back", async () => {
  const { session, store } = await setup();
  await importGpx(store, "run", sampleGpx(new Date("2026-11-01T09:00:00Z")));
  const iri = (await store.loadWorkouts())[0]?.iri as string;
  const view = await mount(
    h(HealthProvider, { session, children: h(WorkoutView, { reference: encodeRef(iri) }) }),
  );
  await eventually(() => click(button("Delete", view.host)));
  // In place of the workout's own page, so that Back doesn't open one that has gone.
  expect(route.replace).toHaveBeenCalledWith("/health/workouts");
  expect(route.push).not.toHaveBeenCalled();
  await eventually(async () => expect(await store.loadWorkouts()).toEqual([]));
  await eventually(() => expect(toasts).toHaveBeenCalled());
  const [message, options] = toasts.mock.calls[0] as [string, { action: { onClick(): void } }];
  expect(message).toBe("Deleted “Riverside run”");
  await act(async () => options.action.onClick());
  await eventually(async () => expect(await store.loadWorkouts()).toHaveLength(1));
});

it("keeps the saving line off the round button", () => {
  const css = readFileSync(
    new URL("../src/apps/health/components/health.css", import.meta.url),
    "utf8",
  );
  const lifted = [
    ...css.matchAll(
      /body:has\(\.hlt-main-action\) \.hlt-save-status\.hlt-save-status \{\s*bottom: calc\(([^;]*)\);/g,
    ),
  ].map((match) => match[1]);
  // Above the button's own 56 px, beside the tab bar's 64 px on a phone and without it on a tablet.
  expect(lifted).toHaveLength(2);
  for (const bottom of lifted) expect(bottom).toContain("56px");
  expect(lifted[1]).toContain("64px");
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
// A suggestion picked on the page that is already open changed the address and nothing else.
it("opens another record that is asked for while its page is open", async () => {
  const { session, record } = await setup();
  await record("conditions", "first", { name: "Hay fever", dose: "" });
  await record("conditions", "second", { name: "Low iron", dose: "" });
  const show = () =>
    h(HealthProvider, { session, children: h(RecordsView, { kind: "conditions" }) });
  const view = await mount(show());
  await eventually(() => expect(view.host.textContent).toContain("Low iron"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  for (const [id, name] of [
    ["first", "Hay fever"],
    ["second", "Low iron"],
  ]) {
    route.query = `open=${encodeRef(`${ROOT}health/conditions/${id}.ttl#it`)}`;
    await view.render(show());
    await eventually(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(name),
    );
  }
  await view.unmount();
});
