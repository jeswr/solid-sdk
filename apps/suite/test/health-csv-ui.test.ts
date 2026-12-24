// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { beforeEach, expect, it, vi } from "vitest";
import { loadMeasurements } from "../src/apps/health/lib/data/metrics";
import { deleteReadings } from "../src/apps/health/lib/data/readings";
import { setDateLocale } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

const notifications = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), message: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: notifications,
}));
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { CsvImport } = await import("../src/apps/health/components/csv-import");

const ROOT = "https://csv.test/";
const OWNER = `${ROOT}profile#me`;
const YEAR = { start: new Date("2026-01-01Z"), end: new Date("2027-01-01Z") };
const fixture = (name: string) =>
  readFile(new URL(`../e2e/health/fixtures/csv/${name}`, import.meta.url), "utf8");
beforeEach(() => {
  setDateLocale("en-GB");
  for (const mock of Object.values(notifications)) mock.mockClear();
});

async function setup(fail: (url: string) => boolean = () => false) {
  const pod = createDemoPod({ root: ROOT });
  const store = await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: async (input, init) => {
      if (init?.method === "PUT" && fail(String(input))) throw new TypeError("Offline");
      return pod.fetch(input, init);
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(h(HealthProvider, { session, children: h(CsvImport) }));
  const see = async (check: () => void) =>
    vi.waitFor(
      async () => {
        await act(async () => {});
        check();
      },
      { timeout: 10_000 },
    );
  const text = () => view.host.textContent ?? "";
  const choose = async (name: string, content: string) => {
    const input = view.host.querySelector("#hlt-csv-file") as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File([content], name)],
      configurable: true,
    });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const button = (label: string | RegExp) => {
    const found = [...view.host.querySelectorAll("button")].find((item) =>
      typeof label === "string" ? item.textContent === label : label.test(item.textContent ?? ""),
    );
    if (!found) throw new Error(`Missing button ${label} in ${text()}`);
    return found;
  };
  /** A control by its label's words, as somebody looks for it. */
  const control = <T extends Element>(label: string) => {
    const named = view.host.querySelector(`[aria-label="${label}"]`);
    const found = [...view.host.querySelectorAll("label")].find((item) =>
      item.textContent?.startsWith(label),
    );
    const target = named ?? found?.querySelector("input") ?? found?.control;
    if (!target) throw new Error(`Missing ${label} in ${text()}`);
    return target as unknown as T;
  };
  const pick = async (label: string, value: string) => {
    const select = control<HTMLSelectElement>(label);
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), "value")?.set?.call(
        select,
        value,
      );
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const all = () => loadMeasurements(store, YEAR);
  return { view, store, see, text, choose, button, control, pick, all };
}

it("asks about the dates once, saves what is shown, and saves nothing twice", async () => {
  const { store, see, text, choose, button, control, all } = await setup();
  await choose("home.csv", await fixture("home-made.csv"));
  await see(() => expect(text()).toContain("Which day is 03/04/2026?"));
  expect(button(/^Import/).disabled).toBe(true);
  await click(control("3 Apr 2026"));
  await see(() => expect(text()).toContain("8 readings ready to import from home.csv."));
  expect(text()).toContain("2 rows can't be read");
  expect(text()).toContain("Line 6: “yesterday” isn't a date Health can read.");
  // What the form would ask about is left out until somebody says it is right.
  expect(text()).toContain("1 reading looks unusual");
  expect(text()).toContain("128 / 82 mmHg");
  await click(control("Import it anyway"));
  await see(() => expect(button("Import 9 readings").disabled).toBe(false));
  await click(control("Import it anyway"));
  await click(button("Import 8 readings"));
  await see(() => expect(text()).toContain("8 new readings saved."));
  const saved = await all();
  expect(saved).toHaveLength(10);
  expect(new Set(saved.map(({ source }) => source))).toEqual(new Set(["home.csv"]));

  const weight = saved.filter(({ kind }) => kind === "weight").slice(0, 1);
  await act(async () => void (await deleteReadings(store, weight)));
  await choose("copy of home.csv", await fixture("home-made.csv"));
  await see(() => expect(text()).toContain("Which day is 03/04/2026?"));
  await click(control("3 Apr 2026"));
  await see(() => expect(button("Import 8 readings").disabled).toBe(false));
  await click(button("Import 8 readings"));
  await see(() => expect(text()).toContain("0 new readings saved."));
  expect(text()).toContain("7 readings were already in Health.");
  expect(text()).toContain("1 reading left out because you had deleted, corrected or moved it.");
  expect(await all()).toHaveLength(9);
  expect(() => button("Undo import")).toThrow();
}, 60_000);

it("asks for a unit nothing names, and Undo lets the file be imported again", async () => {
  const { see, text, choose, button, pick, all } = await setup();
  await choose("fitbit.csv", await fixture("fitbit.csv"));
  await see(() => expect(text()).toContain("Choose the unit to see and import these readings."));
  expect(text()).toContain("This file has 3 tables.");
  expect(button(/^Import/).disabled).toBe(true);
  await pick("Unit of Weight", "kg");
  await see(() => expect(button("Import 2 readings").disabled).toBe(false));
  await click(button("Import 2 readings"));
  await see(() => expect(text()).toContain("2 new readings saved."));
  await click(button("Undo import"));
  await see(() => expect(text()).toContain("Import undone."));
  expect(await all()).toEqual([]);

  await choose("fitbit.csv", await fixture("fitbit.csv"));
  await see(() => expect(text()).toContain("Choose the unit"));
  await pick("Unit of Weight", "lb");
  await see(() => expect(button("Import 2 readings").disabled).toBe(false));
  await click(button("Import 2 readings"));
  await see(() => expect(text()).toContain("2 new readings saved."));
  expect((await all())[0]?.value).toBeCloseTo(63.562, 3);
}, 60_000);

it("changes what a column is and which table is read", async () => {
  const { see, text, choose, button, pick } = await setup();
  await choose("fitbit.csv", await fixture("fitbit.csv"));
  await see(() => expect(text()).toContain("This file has 3 tables."));
  await pick("This file has 3 tables.", "1");
  await see(() => expect(text()).toContain("2 readings ready to import"));
  expect(text()).toContain("Steps 13,845 steps");
  await pick("Steps", "skip");
  await see(() => expect(text()).toContain("Choose at least one column with readings."));
  expect(button(/^Import/).disabled).toBe(true);
  await pick("Steps", "steps");
  await see(() => expect(button("Import 2 readings").disabled).toBe(false));
});

it("keeps what was saved when an import stops, and finishes it on a second try", async () => {
  let offline = true;
  const { see, text, choose, button, all } = await setup(
    (url) => offline && url.endsWith("2026-05.ttl"),
  );
  await choose("pulse.csv", "Date,Pulse\n2026-04-13,61\n2026-05-13,62");
  await see(() => expect(button("Import 2 readings").disabled).toBe(false));
  await click(button("Import 2 readings"));
  await see(() => expect(text()).toContain("Import stopped."));
  expect(text()).toContain("1 new reading saved.");
  offline = false;
  await click(button("Import 2 readings"));
  await see(() => expect(text()).toContain("2 new readings saved."));
  expect(text()).not.toContain("already in Health");
  expect(await all()).toHaveLength(2);
  // Undo takes back both tries.
  await click(button("Undo import"));
  await see(() => expect(text()).toContain("Import undone."));
  expect(await all()).toEqual([]);
}, 60_000);

it("says why a file can't be used", async () => {
  const { see, text, choose } = await setup();
  await choose("readings.xlsx", "PK");
  await see(() => expect(text()).toContain("Choose a .csv or .tsv file."));
  await choose("empty.csv", "\n\n");
  await see(() => expect(text()).toContain("Couldn't find any rows in this file."));
});
