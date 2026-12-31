// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDiaryStore } from "../src/apps/health/lib/data/diary";
import { logDoses } from "../src/apps/health/lib/data/doses";
import { addMeasurement } from "../src/apps/health/lib/data/metrics";
import { type RecordDraft, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { localZone, shift } from "../src/apps/health/lib/diary-time";
import { setDateLocale } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { act, click, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

vi.mock("../src/apps/health/components/health-app", () => ({ useMeasurement: () => vi.fn() }));
const phone = vi.hoisted(() => ({
  canShare: vi.fn(async () => ({ value: true })),
  share: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@jeswr/suite-native/capacitor", () => ({ sharePlugin: phone }));
vi.mock("@/lib/native/save-file", () => ({ saveNatively: phone.save }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/health/export",
  useRouter: () => ({ replace: vi.fn() }),
}));
// Radix must be imported after the DOM harness installs document.
const { HealthProvider } = await import("../src/apps/health/state/health-context");
const { AppointmentSheet } = await import("../src/apps/health/components/appointment-sheet");
const { ExportView } = await import("../src/apps/health/components/export-view");

const ROOT = "https://appointment-ui.test/";
const OWNER = `${ROOT}profile/card#me`;
const NOW = new Date();
const daysAgo = (days: number, hour = 9) => {
  const at = shift(NOW, -days);
  at.setHours(hour);
  return at;
};
const print = vi.fn();
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia);
  print.mockClear();
  phone.share.mockReset();
  phone.save.mockReset();
  window.print = print;
});
afterEach(() => {
  vi.unstubAllEnvs();
  setDateLocale(undefined);
});

async function eventually(assert: () => unknown) {
  await vi.waitFor(
    async () => {
      await act(async () => {});
      await assert();
    },
    { timeout: 5000 },
  );
}
async function setup({
  fill = true,
  fails = () => false,
}: {
  fill?: boolean;
  fails?: (url: string) => boolean;
} = {}) {
  const pod = createDemoPod({ root: ROOT });
  await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const store = createHealthDataStore(pod.fetch, ROOT, OWNER);
  const draft: RecordDraft = {
    name: "Example pill",
    dose: "5 mg",
    note: "Private remark",
    date: "2020-01-01",
    times: ["00:00"],
    timeZone: localZone(),
    frequency: "daily",
  };
  if (fill) {
    const statement = await saveRecord(
      store,
      OWNER,
      "medications",
      "pill",
      draft,
      { create: true },
      NOW,
    );
    await logDoses(store, OWNER, [
      { id: "a", statement, outcome: "taken", scheduledAt: daysAgo(3, 0), at: daysAgo(3) },
    ]);
    for (const [kind, name] of [
      ["conditions", "Hay fever"],
      ["immunisations", "Influenza vaccine"],
    ] as const)
      await saveRecord(store, OWNER, kind, "one", { ...draft, name }, { create: true }, NOW);
    for (const [index, value] of [80, 78.5].entries())
      await addMeasurement(store, `w${index}`, "weight", value, "kg", daysAgo(9 - index));
    await addMeasurement(store, "old", "weight", 99, "kg", daysAgo(60));
    for (let index = 0; index < 25; index++) {
      const at = daysAgo(index + 1);
      await addMeasurement(store, `p${index}-systolic`, "systolic", 120 + index, "mmHg", at);
      await addMeasurement(store, `p${index}-diastolic`, "diastolic", 80, "mmHg", at);
    }
    await createDiaryStore(pod.fetch, ROOT, OWNER).save(
      {
        kind: "symptom",
        at: daysAgo(2),
        note: "",
        symptomType: "bloating",
        severity: 4,
        durationMinutes: null,
      },
      "one",
    );
  }
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (fails(url)) return new Response(null, { status: 500 });
      if (url === OWNER.split("#")[0])
        return new Response(`<${OWNER}> <http://xmlns.com/foaf/0.1/name> "Alice Example" .`, {
          headers: { "content-type": "text/turtle" },
        });
      return pod.fetch(input, init);
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return mount(h(HealthProvider, { session, children: h(ExportView) }));
}
const sheet = () => document.querySelector<HTMLElement>(".hlt-visit");
const text = () => sheet()?.textContent ?? "";
function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
function labelled(label: string) {
  const found = [...document.querySelectorAll("label")].find(
    (element) => element.textContent?.trim() === label,
  );
  const control = found?.htmlFor
    ? document.getElementById(found.htmlFor)
    : found?.querySelector("input");
  if (!control) throw new Error(`Missing field: ${label}`);
  return control as HTMLInputElement;
}
async function type(label: string, value: string) {
  const control = labelled(label);
  await act(async () => {
    // Past React's own setter, so that it sees a change.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")?.set?.call(
      control,
      value,
    );
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("puts the readable summary before the file, with plain facts from the records", async () => {
  await setup();
  await eventually(() => expect(text()).toContain("Health summary for Alice Example"));
  expect([...document.querySelectorAll("h2")].map((heading) => heading.textContent)).toEqual([
    "Summary for an appointment",
    "Health summary for Alice Example",
    "File for another health app",
  ]);
  expect([...(sheet()?.querySelectorAll("h3") ?? [])].map((part) => part.textContent)).toEqual([
    "Current medicines",
    "Conditions",
    "Immunisations",
    "Blood pressure",
    "Weight",
    "Symptoms",
  ]);
  expect(text()).toContain("5 mg, Every day at");
  expect(text()).toContain("1 of ");
  expect(text()).toContain("99 kg on");
  expect(text()).toContain("20.5 kg less");
  // 25 readings averaged, 20 listed, and the page says so.
  expect(text()).toContain("132/80");
  expect(text()).toContain("120 to 144");
  expect(text()).toContain("The latest 20 of 25 readings");
  expect(text()).toContain("Bloating14");
  // Nothing is said about parts with no data, except beside the button.
  expect(text()).not.toContain("Heart rate");
  expect(document.querySelector(".hlt-visit-actions [role=status]")?.textContent).toContain(
    "Nothing recorded, so left out: Heart rate, Sleep, Steps.",
  );
  for (const table of sheet()?.querySelectorAll("table") ?? []) {
    expect(table.caption?.textContent).toBeTruthy();
    expect(table.querySelectorAll("thead th[scope=col]").length).toBeGreaterThan(1);
    for (const row of table.querySelectorAll("tbody tr"))
      expect(row.querySelectorAll("th[scope=row]")).toHaveLength(1);
  }
});

it("asks before leaving a page with questions that only exist in the preview", async () => {
  await setup({ fill: false });
  await eventually(() => expect(text()).toContain("Health summary"));
  expect(leavingNeedsWarning()).toBe(false);
  await type("Things I want to ask (optional)", "When should I come back?");
  expect(leavingNeedsWarning()).toBe(true);
  await click(button("Own dates"));
  expect(leavingNeedsWarning()).toBe(true);
  await type("Things I want to ask (optional)", "");
  expect(leavingNeedsWarning()).toBe(false);
});

it("prints only what was chosen, with questions that are never saved", async () => {
  await setup();
  await eventually(() => expect(text()).toContain("Hay fever"));
  // Notes were written for the reader alone.
  expect(text()).not.toContain("Private remark");
  await click(labelled("My notes on medicines, conditions and immunisations"));
  expect(text()).toContain("Private remark");
  await click(labelled("Conditions"));
  expect(text()).not.toContain("Hay fever");
  expect(text()).not.toContain("Things I want to ask");
  await type("Things I want to ask (optional)", "Is it the pill?\nWhat next?");
  expect(document.querySelector(".hlt-visit-questions")?.textContent).toBe(
    "Is it the pill?\nWhat next?",
  );
  const before = document.title;
  let printed = "";
  print.mockImplementation(() => {
    printed = document.title;
  });
  await click(button("Print or save as PDF"));
  expect(print).toHaveBeenCalledOnce();
  expect(printed).toMatch(/^Health summary \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d$/);
  window.dispatchEvent(new Event("afterprint"));
  expect(document.title).toBe(before);
});

it("offers no Print in the phone app, which can't, and says where it can be done", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  await setup();
  await eventually(() => expect(text()).toContain("Hay fever"));
  expect(() => button("Print or save as PDF")).toThrow();
  expect(document.querySelector(".hlt-visit-actions")?.textContent).toContain(
    "To print this or save it as a PDF, open the suite in a browser.",
  );
});

it("shares only the current appointment preview as text, retaining labels and line breaks", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  await setup();
  await eventually(() => expect(text()).toContain("Health summary for Alice Example"));
  await click(labelled("Conditions"));
  await type("Things I want to ask (optional)", "My question?\nAnd another?");
  expect(phone.share).not.toHaveBeenCalled();
  phone.share.mockResolvedValue({});
  await click(button("Share summary"));
  await eventually(() => expect(phone.share).toHaveBeenCalledOnce());
  const sent = phone.share.mock.calls[0]?.[0];
  expect(sent).toEqual({ title: "Health summary", text: expect.any(String) });
  for (const included of [
    "Health summary for Alice Example",
    "Dose and times",
    "Influenza vaccine",
    "120/80",
    "My question?\nAnd another?",
  ])
    expect(sent.text).toContain(included);
  for (const absent of ["Hay fever", "Private remark", OWNER, "Choose dates", "Share summary"])
    expect(sent.text).not.toContain(absent);
  expect(phone.save).not.toHaveBeenCalled();
  await click(labelled("My notes on medicines, conditions and immunisations"));
  await click(button("Share summary"));
  await eventually(() => expect(phone.share.mock.calls[1]?.[0]?.text).toContain("Private remark"));
  expect(phone.share.mock.calls[1]?.[0]?.text).not.toContain("Hay fever");
});

it("keeps the questions on cancellation or failure and never echoes a plugin error", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  await setup({ fill: false });
  await eventually(() => expect(text()).toContain("Health summary"));
  await type("Things I want to ask (optional)", "Keep this");
  phone.share
    .mockRejectedValueOnce(new Error("Share cancelled"))
    .mockRejectedValueOnce(new Error("private error"));
  await click(button("Share summary"));
  await eventually(() => expect(document.body.textContent).toContain("Sharing cancelled."));
  await click(button("Share summary"));
  await eventually(() =>
    expect(document.body.textContent).toContain("Couldn’t open the share sheet"),
  );
  expect(document.body.textContent).not.toContain("private error");
  expect(labelled("Things I want to ask (optional)").value).toBe("Keep this");
});

it("offers long summaries as a complete text file only after an explicit choice", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  await setup({ fill: false });
  await eventually(() => expect(text()).toContain("Health summary"));
  const question = `${"Question? ".repeat(1100)}The end`;
  await type("Things I want to ask (optional)", question);
  await click(button("Share summary"));
  await eventually(() => expect(document.body.textContent).toContain("temporary copy"));
  expect(phone.share).not.toHaveBeenCalled();
  expect(phone.save).not.toHaveBeenCalled();
  phone.save.mockResolvedValueOnce(false);
  await click(button("Share summary as a file"));
  await eventually(() => expect(document.body.textContent).toContain("Sharing cancelled."));
  const [file, name, typeName] = phone.save.mock.calls[0] as [Blob, string, string];
  expect(name).toBe("Health summary.txt");
  expect(typeName).toBe("text/plain");
  expect(await file.text()).toContain(question);
  await type("Things I want to ask (optional)", "Next visit?");
  expect(document.body.textContent).not.toContain("temporary copy");
  phone.share.mockResolvedValueOnce({});
  await click(button("Share summary"));
  await eventually(() => expect(phone.share).toHaveBeenCalledOnce());
  expect(phone.share.mock.calls[0]?.[0]?.text).toContain("Next visit?");
  expect(phone.save).toHaveBeenCalledOnce();
});

it("says in words what the numbers can't: changed times, no time, two sources, other units", async () => {
  setDateLocale("en-GB");
  const row = (name: string, doses: unknown) => ({
    record: {
      iri: name,
      name,
      dose: "",
      note: "",
      date: "2026-01-01",
      endDate: name === "Course" ? "2026-10-20" : "",
      frequency: "daily",
      times: ["08:00"],
      timeZone: localZone(),
    },
    doses,
  });
  const at = new Date("2026-10-05T12:00:00");
  const half = { iri: "bp", at, source: "bp.csv" };
  const pair = {
    systolic: { ...half, kind: "systolic", value: 120 },
    diastolic: { ...half, kind: "diastolic", value: 80 },
  };
  const daily = { average: 8000, days: 9, least: 1, most: 9000 };
  await mount(
    h(AppointmentSheet, {
      data: {
        medicines: [
          row("Changed today", { taken: 60, skipped: 0, expected: null }),
          row("Changed", {
            taken: 2,
            skipped: 0,
            expected: 2,
            since: at,
            more: { taken: 28, skipped: 1 },
          }),
        ],
        stopped: [row("Course", { taken: 20, skipped: 0, expected: 20 })],
        conditions: [],
        immunisations: [],
        pressure: { rows: [], listed: [{ ...pair, timed: false }], total: 1, unpaired: 0 },
        weight: null,
        daily: [
          { ...daily, kind: "steps", overlapping: 3 },
          { ...daily, average: 8, kind: "sleep", overlapping: 1 },
        ],
        foreign: 1,
      },
      symptoms: [],
      unreadDiary: 0,
      include: new Set(["medicines", "pressure", "sleep", "steps"]),
      name: undefined,
      dates: { from: "2026-10-01", to: "2026-10-31" },
      questions: "",
      now: new Date("2026-10-31T12:00:00"),
    } as never),
  );
  expect(text()).toContain("Taken 60 times");
  expect(text()).toMatch(
    /2 of 2 taken, counted from 5 Oct[^,]*, and 28 more logged as taken, and 1 more logged as skipped/,
  );
  expect(text()).not.toContain("None logged");
  expect(text()).toMatch(/Medicines stopped since 1 Oct.*Course.*20 of 20 taken/);
  expect(text()).toMatch(/5 Oct[^,]*, time not recorded120\/80/);
  expect(text()).not.toContain("12:00");
  expect(text()).toContain(
    "recorded steps on 3 days and sleep on 1 day. On those days the one with",
  );
  expect(text()).toContain("Left out: 1 reading in a unit that Health doesn't use.");
});

it("follows the dates, and says why own dates can't be used", async () => {
  await setup();
  await eventually(() => expect(text()).toContain("99 kg on"));
  await click(button("Last 30 days"));
  await eventually(() => expect(text()).toContain("1.5 kg less"));
  expect(text()).not.toContain("99 kg");
  await click(button("Own dates"));
  // They start from the dates on show.
  expect(labelled("First day").value).not.toBe("");
  await eventually(() => expect(text()).toContain("1.5 kg less"));
  await type("Last day", "2020-01-01");
  expect(document.querySelector("[role=alert]")?.textContent).toBe(
    "Choose a start date on or before the end date",
  );
  expect(labelled("Last day").getAttribute("aria-invalid")).toBe("true");
  expect(sheet()).toBeNull();
});

it("shows no half summary when something couldn't be read, and tries again", async () => {
  let broken = true;
  await setup({ fails: (url) => broken && url.endsWith("/conditions/one.ttl") });
  await eventually(() =>
    expect(document.body.textContent).toContain("Couldn't read everything for this summary"),
  );
  expect(sheet()).toBeNull();
  broken = false;
  const retry = [...document.querySelectorAll("button")].find((element) =>
    /try again|retry/i.test(element.textContent ?? ""),
  );
  await click(retry as HTMLButtonElement);
  await eventually(() => expect(text()).toContain("Hay fever"));
});

it("names every chosen part that has nothing recorded", async () => {
  await setup({ fill: false });
  await eventually(() => expect(sheet()).not.toBeNull());
  expect(sheet()?.querySelectorAll("h3")).toHaveLength(0);
  expect(document.querySelector(".hlt-visit-actions [role=status]")?.textContent).toContain(
    "Medicines, Conditions, Immunisations, Blood pressure, Weight, Heart rate, Sleep, Steps, Symptoms from my diary.",
  );
});

it("withdraws a printable negative statement until the current revision has loaded", async () => {
  const { healthUi } = await import("./health-ui-harness");
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  let reading = false;
  const gate = Promise.withResolvers<void>();
  const { store, show } = await healthUi(
    "https://visit-changed.test/",
    (pod) => async (input, init) => {
      if (String(input).endsWith("/records/allergy-one.ttl") && (init?.method ?? "GET") === "GET") {
        reading = true;
        await gate.promise;
      }
      return pod(input, init);
    },
  );
  await saveAllergy(store, "none", { ...blankAllergy, kind: "none", date: "2025-01-01" });
  const { host } = await show(h(ExportView));
  await eventually(() => expect(text()).toContain("No known allergies"));
  await act(async () => {
    await saveAllergy(store, "one", { ...blankAllergy, name: "Milk", reaction: "Hives" });
  });
  try {
    await eventually(() => expect(reading).toBe(true));
    expect(text()).not.toContain("No known allergies");
    expect(host.textContent).not.toContain("Print or save as PDF");
  } finally {
    gate.resolve();
  }
  await eventually(() => expect(text()).toContain("Hives"));
  expect(text()).not.toContain("No known allergies");
});

it("distinguishes the dates of the medicine and its current directions on the appointment page", async () => {
  setDateLocale("en-GB");
  const record = {
    iri: "x",
    name: "Tablet",
    dose: "One",
    date: "2026-01-01",
    timeZone: "UTC",
    frequency: "daily",
    times: ["08:00", "18:00"],
    scheduleChanged: new Date("2026-10-05T12:00Z"),
  };
  const doses = { taken: 0, skipped: 0, expected: null };
  await mount(
    h(AppointmentSheet, {
      data: {
        medicines: [
          { record, doses },
          {
            record: {
              ...record,
              iri: "y",
              name: "Check tablet",
              frequency: "other",
              repeat: "Text only",
              scheduleChanged: undefined,
            },
            doses,
          },
        ],
        stopped: [],
        conditions: [],
        immunisations: [],
        pressure: null,
        weight: null,
        daily: [],
        foreign: 0,
      },
      symptoms: [],
      unreadDiary: 0,
      include: new Set(["medicines"]),
      name: undefined,
      dates: { from: "2026-10-01", to: "2026-10-31" },
      questions: "",
      now: new Date("2026-10-31T12:00Z"),
    } as never),
  );
  expect.soft(text()).toMatch(/Current schedule from 5 Oct.*18:00/);
  expect.soft(text()).not.toContain("times kept in another app");
  expect(text()).toContain("Check directions");
});
