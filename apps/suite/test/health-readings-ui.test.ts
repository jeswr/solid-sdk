// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { beforeEach, expect, it, vi } from "vitest";
import { writeSamples } from "../src/apps/health/lib/data/import";
import { loadMetric } from "../src/apps/health/lib/data/metrics";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { type Measurement, type MetricKind, monthKey } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

const notifications = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), message: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: notifications,
}));
// The sheet normally hangs off the app's frame; here the page's own opener drives it.
const opener = vi.hoisted(() => ({ open: (..._: unknown[]) => {} }));
vi.mock("../src/apps/health/components/health-app", () => ({
  useMeasurement:
    () =>
    (...args: unknown[]) =>
      opener.open(...args),
}));
// Radix portals must be imported after the DOM harness installs document.
const { useState, useLayoutEffect } = await import("react");
const { useUnsavedForm } = await import("../src/apps/health/components/unsaved");
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { MeasurementSheet } = await import("../src/apps/health/components/measurement-sheet");
const { MetricView } = await import("../src/apps/health/components/metric-view");

const ROOT = "https://readings-ui.test/";
const OWNER = `${ROOT}profile#me`;
type Opened = { metric: "weight"; editing?: readonly Measurement[] } | null;
function Page({ metric }: { metric: string }) {
  const [opened, setOpened] = useState<Opened>(null);
  opener.open = (name, editing) =>
    setOpened({ metric: name, editing } as unknown as NonNullable<Opened>);
  return h(
    "div",
    null,
    h(MetricView, { metric }),
    h(MeasurementSheet, {
      metric: opened?.metric ?? null,
      editing: opened?.editing,
      onClose: () => setOpened(null),
    }),
  );
}
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  notifications.error.mockClear();
  notifications.success.mockClear();
  notifications.message.mockClear();
});
const DAY = 86_400_000;
const at = new Date(Date.now() - 2 * 3_600_000);
async function setup(
  metric: string,
  samples: Partial<Measurement>[],
  gate: (init: RequestInit | undefined, url: string) => Promise<Response | undefined> = async () =>
    undefined,
) {
  const pod = createDemoPod({ root: ROOT });
  await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  await writeSamples(
    store,
    samples.map((sample, index) => ({
      iri: `${ROOT}x#sample-${index}`,
      kind: "weight",
      at,
      value: 73.2,
      source: "Manual entry",
      ...sample,
    })),
    OWNER,
    () => {},
  );
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: async (input, init) =>
      (await gate(init, String(input))) ?? (await pod.fetch(input, init)),
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const view = await mount(h(HealthProvider, { session, children: h(Page, { metric }) }));
  const stored = async (kind: MetricKind) =>
    (
      await loadMetric(store, kind, {
        start: new Date(Date.now() - 80 * DAY),
        end: new Date(Date.now() + DAY),
      })
    ).entries;
  const listed = () =>
    [...view.host.querySelectorAll(".hlt-entry strong")].map((item) => item.textContent);
  await eventually(() => expect(listed()).not.toEqual([]));
  return { stored, listed, store, pod, host: view.host };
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
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
async function choose(entry: string, action: "Edit" | "Delete") {
  const trigger = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((button) =>
    button.getAttribute("aria-label")?.startsWith(`Actions for ${entry}, `),
  );
  if (!trigger) throw new Error(`No actions for ${entry}`);
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await eventually(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    ({ textContent }) => textContent === action,
  );
  await click(item as HTMLElement);
}
async function fill(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`Missing field: ${selector}`);
  const prototype = selector === "#hlt-note" ? "HTMLTextAreaElement" : "HTMLInputElement";
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      (window as unknown as Record<string, typeof HTMLInputElement>)[prototype]?.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const submit = () =>
  act(async () =>
    dialog()
      ?.querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
const value = (selector: string) => document.querySelector<HTMLInputElement>(selector)?.value;

it("corrects a reading in the form it was added with, and shows it once throughout", async () => {
  const release = deferred<void>();
  let held = false;
  const { stored, listed, host } = await setup(
    "weight",
    [{ value: 73.2468, note: "Before breakfast" }],
    async (init, url) => {
      if (init?.method === "PUT" && url.includes("/observations/")) {
        held = true;
        await release.promise;
      }
      return undefined;
    },
  );
  expect(host.textContent).not.toContain("can't be changed");
  const [before] = await stored("weight");
  await choose("73.2 kg", "Edit");
  await eventually(() => expect(dialog()?.textContent).toContain("Edit measurement"));
  expect(value("#hlt-value")).toBe("73.25");
  expect(value("#hlt-note")).toBe("Before breakfast");
  // What a reading measures can't change.
  expect(document.querySelector("#hlt-metric")).toBeNull();
  await fill("#hlt-value", "71.5");
  await submit();
  await eventually(() => expect(held).toBe(true));
  expect(listed()).toEqual(["71.5 kg"]);
  const locked = ["#hlt-value", "#hlt-note", "#hlt-unit"].every((selector) =>
    document.querySelector(selector)?.closest("[inert], :disabled"),
  );
  await act(async () => release.resolve());
  await eventually(() => expect(dialog()).toBeNull());
  expect(locked).toBe(true);
  await eventually(async () =>
    expect(await stored("weight")).toEqual([{ ...before, value: 71.5 }]),
  );
  expect(listed()).toEqual(["71.5 kg"]);
  // Only the note this time: the value keeps the digits the form doesn't show.
  await choose("71.5 kg", "Edit");
  await eventually(() => expect(dialog()).not.toBeNull());
  await fill("#hlt-note", "After a run");
  await submit();
  await eventually(async () =>
    expect(await stored("weight")).toEqual([{ ...before, value: 71.5, note: "After a run" }]),
  );
});

it("keeps the exact stored value when only the note changes", async () => {
  const { stored } = await setup("weight", [{ value: 73.2468 }]);
  await choose("73.2 kg", "Edit");
  await eventually(() => expect(dialog()).not.toBeNull());
  await fill("#hlt-note", "Tired");
  await submit();
  await eventually(async () =>
    expect(await stored("weight")).toMatchObject([
      { value: 73.2468, note: "Tired", source: "Manual entry" },
    ]),
  );
});

it("edits and deletes both halves of a blood pressure reading together", async () => {
  const { stored, listed } = await setup("blood-pressure", [
    { kind: "systolic", value: 120 },
    { kind: "diastolic", value: 80 },
    { kind: "diastolic", value: 77, at: new Date(at.getTime() - DAY) },
  ]);
  await eventually(() => expect(listed()).toEqual(["120 / 80 mmHg", "— / 77 mmHg"]));
  await choose("120 / 80 mmHg", "Edit");
  await eventually(() => expect(value("#hlt-second")).toBe("80"));
  await fill("#hlt-value", "125");
  await fill("#hlt-second", "84");
  await submit();
  await eventually(() => expect(listed()).toEqual(["125 / 84 mmHg", "— / 77 mmHg"]));
  await eventually(() => expect(dialog()).toBeNull());
  // Half a reading has one number to correct.
  await choose("— / 77 mmHg", "Edit");
  await eventually(() => expect(value("#hlt-value")).toBe("77"));
  expect(document.querySelector('label[for="hlt-value"]')?.textContent).toBe("Diastolic");
  expect(document.querySelector("#hlt-second")).toBeNull();
  await fill("#hlt-value", "78");
  await submit();
  await eventually(() => expect(listed()).toEqual(["125 / 84 mmHg", "— / 78 mmHg"]));
  await eventually(() => expect(dialog()).toBeNull());
  await choose("125 / 84 mmHg", "Delete");
  await eventually(() => expect(listed()).toEqual(["— / 78 mmHg"]));
  await eventually(async () => expect(await stored("systolic")).toEqual([]));
  expect((await stored("diastolic")).map((entry) => entry.value)).toEqual([78]);
});

it("deletes at once and brings back the same reading with Undo", async () => {
  const { stored, listed } = await setup("weight", [
    { note: "Before breakfast" },
    { value: 80, iri: `${ROOT}x#apple-1`, source: "Watch", at: new Date(at.getTime() - DAY) },
  ]);
  const before = await stored("weight");
  await choose("73.2 kg", "Delete");
  expect(listed()).toEqual(["80 kg"]);
  await eventually(() =>
    expect(notifications.success).toHaveBeenCalledWith("Deleted “73.2 kg”", expect.anything()),
  );
  // Focus goes to the list, not to the button that went with the row.
  await eventually(() => expect(document.activeElement?.textContent).toBe("Entries"));
  expect(await stored("weight")).toHaveLength(1);
  const options = notifications.success.mock.calls.at(-1)?.[1];
  expect(options.description).toBeUndefined();
  await act(async () => options.action.onClick());
  await eventually(async () => expect(await stored("weight")).toEqual(before));
  await eventually(() => expect(listed()).toEqual(["73.2 kg", "80 kg"]));
  await choose("80 kg", "Delete");
  await eventually(() => expect(notifications.success).toHaveBeenCalledTimes(2));
  expect(notifications.success.mock.calls.at(-1)?.[1].description).toBe(
    "Importing the same file again won't bring it back.",
  );
});

it("offers Undo again when it didn't finish, unless something took the reading's place", async () => {
  let down = false;
  const { stored, store, listed } = await setup("weight", [{}], async (init, url) =>
    down && init?.method === "PUT" && url.includes("/observations/")
      ? new Response(null, { status: 503 })
      : undefined,
  );
  const before = await stored("weight");
  await choose("73.2 kg", "Delete");
  await eventually(() => expect(notifications.success).toHaveBeenCalled());
  const undo = notifications.success.mock.calls[0]?.[1].action;
  down = true;
  // One failure used to lose the reading: nothing offered to bring it back again.
  await act(async () => undo.onClick());
  await eventually(() =>
    expect(notifications.message).toHaveBeenCalledWith("Undo didn't finish", expect.anything()),
  );
  down = false;
  await act(async () => notifications.message.mock.calls[0]?.[1].action.onClick());
  await eventually(async () => expect(await stored("weight")).toEqual(before));
  await eventually(() => expect(listed()).toEqual(["73.2 kg"]));
  await choose("73.2 kg", "Delete");
  await eventually(() => expect(notifications.success).toHaveBeenCalledTimes(2));
  await writeSamples(store, [{ ...(before[0] as Measurement), value: 60 }], OWNER, () => {});
  await act(async () => notifications.success.mock.calls[1]?.[1].action.onClick());
  await eventually(() => expect(listed()).toEqual(["60 kg"]));
  expect(notifications.message).toHaveBeenCalledOnce();
});

it("gives focus back to the entry's own button when its form closes", async () => {
  await setup("weight", [{}]);
  await choose("73.2 kg", "Edit");
  await eventually(() => expect(dialog()).not.toBeNull());
  const cancel = [...(dialog()?.querySelectorAll("button") ?? [])].find(
    ({ textContent }) => textContent === "Cancel",
  );
  await click(cancel as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Actions for 73.2 kg/),
  );
});

it("puts the reading back in the list when it couldn't be deleted", async () => {
  const { stored, listed } = await setup("weight", [{}], async (init, url) =>
    init?.method === "PUT" && url.includes("/observations/")
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await choose("73.2 kg", "Delete");
  await eventually(() => expect(notifications.error).toHaveBeenCalled());
  await eventually(() => expect(listed()).toEqual(["73.2 kg"]));
  expect(notifications.success).not.toHaveBeenCalled();
  expect(await stored("weight")).toHaveLength(1);
});

it("says so when the reading changed elsewhere since it was opened", async () => {
  const { stored, store, listed } = await setup("weight", [{}]);
  await choose("73.2 kg", "Edit");
  await eventually(() => expect(dialog()).not.toBeNull());
  const [opened] = (await stored("weight")) as [Measurement];
  await writeSamples(store, [{ ...opened, value: 60 }], OWNER, () => {});
  await fill("#hlt-value", "71");
  await submit();
  await eventually(() => expect(dialog()?.textContent).toContain("changed elsewhere"));
  expect(await stored("weight")).toMatchObject([{ value: 60 }]);
  await eventually(() => expect(listed()).toEqual(["60 kg"]));
});

it("finishes a move to another month on the second try, with one reading in the end", async () => {
  const month = monthKey(at);
  let fail = true;
  const { stored, listed } = await setup("weight", [{}], async (init, url) =>
    fail && init?.method === "PUT" && url.endsWith(`/observations/${month}.ttl`)
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await choose("73.2 kg", "Edit");
  await eventually(() => expect(dialog()).not.toBeNull());
  const day = new Date(at.getTime() - 32 * DAY).toLocaleDateString(navigator.language);
  const date = [...(dialog()?.querySelectorAll<HTMLInputElement>("input") ?? [])].find(
    (input) => !["hlt-value", "hlt-second"].includes(input.id),
  ) as HTMLInputElement;
  date.id ||= "date";
  await fill(`[id="${date.id}"]`, day);
  await act(async () => date.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
  await submit();
  await eventually(() => expect(dialog()?.textContent).toContain("may be listed twice"));
  expect(await stored("weight")).toHaveLength(2);
  fail = false;
  await submit();
  await eventually(() => expect(dialog()).toBeNull());
  const entries = await stored("weight");
  expect(entries).toHaveLength(1);
  expect(monthKey((entries[0] as Measurement).at)).not.toBe(month);
  // More than 30 days ago, so this month's list no longer has it.
  await eventually(() => expect(listed()).toEqual([]));
});

const asked = () => document.querySelector('[role="alertdialog"]');
const press = (text: string, within: ParentNode | null = dialog()) =>
  click(
    [...(within?.querySelectorAll("button") ?? [])].find(
      ({ textContent }) => textContent === text,
    ) as HTMLElement,
  );
const pressEscape = () =>
  act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
async function addWeight() {
  await act(async () => opener.open("weight"));
  await eventually(() => expect(dialog()?.textContent).toContain("Add measurement"));
}

it("removes the leave warning in the same frame that a saved form closes", async () => {
  const warnings: boolean[] = [];
  function Form() {
    const [draft, setDraft] = useState(true);
    useUnsavedForm(draft, "Discard?", () => setDraft(false));
    useLayoutEffect(() => {
      warnings.push(leavingNeedsWarning());
    }, [draft]);
    return h("button", { onClick: () => setDraft(false) }, "Saved");
  }
  const view = await mount(h(Form));
  const saved = view.host.querySelector("button");
  if (!saved) throw new Error("Missing button");
  await click(saved);
  expect(warnings).toEqual([true, false]);
});
it("protects a time entered first even after switching which number to log", async () => {
  await setup("weight", [{}]);
  await addWeight();
  expect(leavingNeedsWarning()).toBe(false);
  const when = document.querySelector<HTMLInputElement>(
    '[role="dialog"] input[role="combobox"], [role="dialog"] input:not([id^="hlt-"])',
  );
  await fill(`#${CSS.escape(when?.id ?? "")}`, "yesterday 6pm");
  await act(async () => when?.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
  expect(leavingNeedsWarning()).toBe(true);
  await select("#hlt-metric", "steps");
  await press("Cancel");
  await eventually(() => expect(asked()?.textContent).toContain("Discard this measurement?"));
  await press("Keep editing", asked());
  await eventually(() => expect(asked()).toBeNull());
  expect(leavingNeedsWarning()).toBe(true);
  await press("Cancel");
  await press("Discard", asked());
  await eventually(() => expect(leavingNeedsWarning()).toBe(false));
});

it("asks before Escape or Cancel throws away a half-filled measurement", async () => {
  await setup("weight", [{}]);
  await addWeight();
  // Nothing typed, nothing to ask.
  await press("Cancel");
  await eventually(() => expect(dialog()).toBeNull());
  await addWeight();
  expect(leavingNeedsWarning()).toBe(false);
  await fill("#hlt-note", "Before breakfast");
  expect(leavingNeedsWarning()).toBe(true);
  await pressEscape();
  await eventually(() => expect(asked()?.textContent).toContain("Discard this measurement?"));
  await press("Keep editing", asked());
  await eventually(() => expect(asked()).toBeNull());
  expect(value("#hlt-note")).toBe("Before breakfast");
  await press("Cancel");
  await eventually(() => expect(asked()).not.toBeNull());
  await press("Discard", asked());
  await eventually(() => expect(dialog()).toBeNull());
  expect(leavingNeedsWarning()).toBe(false);
  // A saved one closes by itself, and leaves no warning behind.
  await choose("73.2 kg", "Edit");
  await eventually(() => expect(dialog()).not.toBeNull());
  await fill("#hlt-note", "Tired");
  await submit();
  await eventually(() => expect(dialog()).toBeNull());
  expect(asked()).toBeNull();
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps typed values and the other device's edit when a new measurement's reply was lost", async () => {
  let lose = true;
  const { stored, store, pod } = await setup("weight", [{}], async (init, url) => {
    if (lose && init?.method === "PUT" && url.includes("/observations/") && url.endsWith(".ttl")) {
      lose = false;
      await pod.fetch(url, init);
      throw new TypeError("Lost reply");
    }
    return undefined;
  });
  await addWeight();
  await fill("#hlt-value", "75");
  await fill("#hlt-note", "After lunch");
  await submit();
  await eventually(() => expect(dialog()?.textContent).toContain("Couldn't save"));
  const added = (await stored("weight")).find(({ value }) => value === 75) as Measurement;
  expect(added.note).toBe("After lunch");
  await writeSamples(store, [{ ...added, value: 70 }], OWNER, () => {});
  await submit();
  await eventually(() => expect(dialog()?.textContent).toContain("changed on your pod"));
  expect(value("#hlt-note")).toBe("After lunch");
  expect(value("#hlt-value")).toBe("75");
  expect((await stored("weight")).map(({ value }) => value).sort()).toEqual([70, 73.2]);
});

it("reads a comma as the decimal point, and grouped digits in steps", async () => {
  const { stored } = await setup("weight", [{}]);
  await addWeight();
  await fill("#hlt-value", "75,5");
  await submit();
  await eventually(async () =>
    expect((await stored("weight")).map((entry) => entry.value).sort()).toEqual([73.2, 75.5]),
  );
  await eventually(() => expect(dialog()).toBeNull());
  await act(async () => opener.open("steps"));
  await eventually(() => expect(dialog()).not.toBeNull());
  await fill("#hlt-value", "10.5");
  await submit();
  expect(document.querySelector("#hlt-value-error")?.textContent).toBe(
    "Enter a whole number of steps",
  );
  await fill("#hlt-value", "lots");
  await submit();
  expect(document.querySelector("#hlt-value-error")?.textContent).toBe("Enter a positive number");
  await fill("#hlt-value", "10,000");
  await submit();
  await eventually(async () => expect(await stored("steps")).toMatchObject([{ value: 10000 }]));
});

it("asks before saving a value far outside the usual, and again when it changes", async () => {
  const { stored } = await setup("weight", [{}]);
  await addWeight();
  await fill("#hlt-value", "800");
  await submit();
  expect(dialog()?.textContent).toContain("800 kg is unusual. Save anyway?");
  expect(await stored("weight")).toHaveLength(1);
  await fill("#hlt-value", "900");
  expect(dialog()?.textContent).not.toContain("unusual");
  await submit();
  expect(dialog()?.textContent).toContain("900 kg is unusual. Save anyway?");
  expect(await stored("weight")).toHaveLength(1);
  await press("Save anyway");
  await submit();
  await eventually(async () =>
    expect((await stored("weight")).map((entry) => entry.value).sort()).toEqual([73.2, 900]),
  );
  // It was agreed to: changing its note doesn't ask about it again.
  await eventually(() => expect(dialog()).toBeNull());
  await choose("900 kg", "Edit");
  await eventually(() => expect(value("#hlt-value")).toBe("900"));
  await fill("#hlt-note", "The whole family");
  await submit();
  await eventually(async () =>
    expect((await stored("weight")).map((entry) => entry.note)).toContain("The whole family"),
  );
});

it.each([
  ["7:30", "", 27000],
  ["7", "30", 27000],
  ["", "35", 2100],
  ["7.5", "", 27000],
] as const)("records sleep as %s hours and %s minutes", async (hours, minutes, seconds) => {
  const { stored } = await setup("weight", [{}]);
  await act(async () => opener.open("sleep"));
  await eventually(() => expect(dialog()?.textContent).toContain("Hours"));
  await fill("#hlt-value", hours);
  if (minutes) await fill("#hlt-second", minutes);
  await submit();
  await eventually(async () => expect(await stored("sleep")).toMatchObject([{ value: seconds }]));
});

async function select(id: string, choice: string) {
  const element = document.querySelector<HTMLSelectElement>(id);
  if (!element) throw new Error(`Missing choice ${id}`);
  await act(async () => {
    element.value = choice;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
it("never reuses a blood pressure, pulse or sleep minutes for another metric", async () => {
  await setup("weight", [{}]);
  await addWeight();
  await select("#hlt-metric", "blood-pressure");
  await fill("#hlt-value", "126");
  await fill("#hlt-second", "74");
  await fill("#hlt-pulse", "71");
  await fill("#hlt-note", "At home");
  await select("#hlt-metric", "sleep");
  expect(asked()?.textContent).toContain("Discard these numbers to change the metric?");
  await press("Keep editing", asked());
  expect(value("#hlt-metric")).toBe("blood-pressure");
  expect(value("#hlt-pulse")).toBe("71");
  expect(value("#hlt-second")).toBe("74");
  await select("#hlt-metric", "sleep");
  await press("Discard", asked());
  expect(value("#hlt-metric")).toBe("sleep");
  expect(value("#hlt-value")).toBe("");
  expect(value("#hlt-second")).toBe("");
  expect(value("#hlt-note")).toBe("At home");
  await select("#hlt-metric", "blood-pressure");
  expect(value("#hlt-pulse")).toBe("");
});
it("keeps both numbers if changing the unit cannot resolve two sleep durations", async () => {
  await setup("weight", [{}]);
  await act(async () => opener.open("sleep"));
  await fill("#hlt-value", "7:30");
  await fill("#hlt-second", "20");
  await select("#hlt-unit", "min");
  expect(value("#hlt-unit")).toBe("h");
  expect(dialog()?.textContent).toContain("Leave Minutes blank");
  expect(value("#hlt-value")).toBe("7:30");
  expect(value("#hlt-second")).toBe("20");
});
it("keeps sleep on the sheet for bad minutes or two durations and converts to minutes only", async () => {
  const { stored } = await setup("weight", [{}]);
  await act(async () => opener.open("sleep"));
  await fill("#hlt-value", "7:60");
  await submit();
  expect(dialog()?.textContent).toContain("7:30");
  await fill("#hlt-value", "7");
  await fill("#hlt-second", "60");
  await submit();
  expect(dialog()?.textContent).toContain("0 to 59");
  await fill("#hlt-value", "7:30");
  await fill("#hlt-second", "10");
  await submit();
  expect(dialog()?.textContent).toContain("Leave Minutes blank");
  expect(await stored("sleep")).toEqual([]);
  await fill("#hlt-second", "");
  const unit = document.querySelector("#hlt-unit") as HTMLSelectElement;
  await act(async () => {
    unit.value = "min";
    unit.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(value("#hlt-value")).toBe("450");
  await submit();
  await eventually(async () => expect(await stored("sleep")).toMatchObject([{ value: 27000 }]));
});

it("keeps unrounded seconds when editing a sleep note", async () => {
  const { stored } = await setup("sleep", [{ kind: "sleep", value: 27013 }]);
  const [reading] = await stored("sleep");
  await act(async () => opener.open("sleep", [reading]));
  await eventually(() => expect(value("#hlt-value")).toBe("7"));
  expect(value("#hlt-second")).toBe("30");
  await fill("#hlt-note", "Slept well");
  await submit();
  await eventually(async () =>
    expect(await stored("sleep")).toMatchObject([{ value: 27013, note: "Slept well" }]),
  );
});

it("logs an optional pulse at the same instant and in the same write as a blood pressure", async () => {
  let writes = 0;
  const { stored } = await setup("weight", [{}], async (init, url) => {
    if (init?.method === "PUT" && url.includes("observations/20")) writes++;
    return undefined;
  });
  await act(async () => opener.open("blood-pressure"));
  await fill("#hlt-value", "121");
  await fill("#hlt-second", "75");
  await fill("#hlt-pulse", "abc");
  await submit();
  expect(dialog()?.textContent).toContain("Enter a positive pulse");
  await fill("#hlt-pulse", "893");
  await submit();
  expect(dialog()?.textContent).toContain("893 bpm");
  expect(writes).toBe(0);
  await fill("#hlt-pulse", "83");
  await fill("#hlt-note", "At lunch");
  await submit();
  await eventually(async () =>
    expect(await stored("heartRate")).toMatchObject([{ value: 83, note: "At lunch" }]),
  );
  const instant = (await stored("heartRate"))[0]?.at;
  expect(await stored("systolic")).toMatchObject([{ value: 121, at: instant }]);
  expect(await stored("diastolic")).toMatchObject([{ value: 75, at: instant }]);
  expect(writes).toBe(1);
});

it.each(["80", "120"])("asks about %s over 120 and waits for a decision", async (top) => {
  const { stored } = await setup("weight", [{}]);
  await act(async () => opener.open("blood-pressure"));
  await eventually(() => expect(dialog()).not.toBeNull());
  await fill("#hlt-value", top);
  await fill("#hlt-second", "120");
  await submit();
  expect(dialog()?.textContent).toContain("Are these the wrong way round?");
  expect(await stored("systolic")).toEqual([]);
  await fill("#hlt-second", "70");
  expect(dialog()?.textContent).not.toContain("wrong way round");
  await submit();
  await eventually(async () => expect(await stored("diastolic")).toMatchObject([{ value: 70 }]));
});

it.each([
  "91",
  "64",
])("checks a jump to %s kg against the most recent weight, and accepts confirmation", async (next) => {
  const { stored } = await setup("weight", [
    { value: 73 },
    { value: Number(next), at: new Date(at.getTime() - DAY) },
  ]);
  await addWeight();
  await fill("#hlt-value", next);
  await fill("#hlt-note", "Checked");
  await submit();
  expect(dialog()?.textContent).toContain("Your last weight was 73 kg");
  expect(value("#hlt-note")).toBe("Checked");
  expect(await stored("weight")).toHaveLength(2);
  await submit();
  await eventually(async () => expect(await stored("weight")).toHaveLength(3));
});

it("checks a jump offline against the readings already open without contacting the pod", async () => {
  let disconnected = false;
  let reads = 0;
  await setup("weight", [{ value: 73 }], async (_init, url) => {
    if (disconnected && /observations\/20/.test(url)) {
      reads++;
      throw new TypeError("Offline");
    }
    return undefined;
  });
  await addWeight();
  try {
    disconnected = true;
    await act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      window.dispatchEvent(new Event("offline"));
    });
    await fill("#hlt-value", "91");
    await submit();
    expect(dialog()?.textContent).toContain("Your last weight was 73 kg");
    expect(reads).toBe(0);
  } finally {
    disconnected = false;
    Reflect.deleteProperty(navigator, "onLine");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
  }
});

it("does not accept new typing that would be lost when a slow save closes the sheet", async () => {
  const wait = deferred<Response | undefined>();
  let waiting = false;
  const { stored } = await setup("weight", [{}], async (init, url) => {
    if (init?.method === "PUT" && /observations\/20/.test(url)) {
      waiting = true;
      return wait.promise;
    }
    return undefined;
  });
  await addWeight();
  await fill("#hlt-value", "74");
  await fill("#hlt-note", "Walk");
  await submit();
  await eventually(() => expect(waiting).toBe(true));
  try {
    expect(document.querySelector("#hlt-note")?.matches(":disabled")).toBe(true);
    expect(document.querySelector("#hlt-value")?.matches(":disabled")).toBe(true);
  } finally {
    await act(async () => wait.resolve(undefined));
  }
  await eventually(async () =>
    expect(await stored("weight")).toMatchObject([{ value: 74, note: "Walk" }, { value: 73.2 }]),
  );
});

it("ignores old and future weights and accepts exactly a ten percent change", async () => {
  const { stored } = await setup("weight", [
    { value: 45, at: new Date(at.getTime() - 32 * DAY) },
    { value: 110, at: new Date(Date.now() + DAY / 2) },
    { value: 70 },
  ]);
  await addWeight();
  await fill("#hlt-value", "77");
  await submit();
  await eventually(async () => expect(await stored("weight")).toHaveLength(4));
});

it("asks about either half of a blood pressure reading", async () => {
  await setup("blood-pressure", [
    { kind: "systolic", value: 120 },
    { kind: "diastolic", value: 80 },
  ]);
  await choose("120 / 80 mmHg", "Edit");
  await eventually(() => expect(value("#hlt-second")).toBe("80"));
  await fill("#hlt-second", "8");
  await submit();
  expect(dialog()?.textContent).toContain("120 / 8 mmHg is unusual. Save anyway?");
});

it("refuses a reading dated in the future, but not the time one already has", async () => {
  const soon = new Date(Date.now() + 3_600_000);
  const { stored } = await setup("weight", [{}]);
  await addWeight();
  await fill("#hlt-value", "75.5");
  const when = document.querySelector<HTMLInputElement>(
    '[role="dialog"] input[role="combobox"], [role="dialog"] input:not([id^="hlt-"])',
  );
  await fill(`#${CSS.escape(when?.id ?? "")}`, "next Mon");
  await act(async () => when?.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })));
  await submit();
  await eventually(() => expect(dialog()?.textContent).toContain("Choose a time that has passed"));
  expect(await stored("weight")).toHaveLength(1);
  await press("Cancel");
  await press("Discard", asked());
  await act(async () =>
    opener.open("weight", [{ ...((await stored("weight"))[0] as Measurement), at: soon }]),
  );
  await eventually(() => expect(dialog()).not.toBeNull());
  await fill("#hlt-note", "Clock was wrong");
  await submit();
  expect(dialog()?.textContent).not.toContain("Choose a time that has passed");
});

it("counts one source a day, lists every entry and says so", async () => {
  const steps = { kind: "steps" as const };
  const { host, listed } = await setup("steps", [
    { ...steps, value: 8000, source: "iPhone" },
    { ...steps, value: 8500, source: "Watch" },
  ]);
  expect(listed()).toHaveLength(2);
  expect(host.querySelector(".hlt-stats")?.textContent).toContain("8,500");
  expect(host.textContent).not.toContain("16,500");
  expect(host.textContent).toContain("They aren't added together.");
});
