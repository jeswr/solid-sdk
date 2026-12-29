// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  forgetEntry,
  keepEntry,
  type PendingReading,
  waiting,
} from "../src/apps/health/lib/browser/pending";
import { loadMetric, type MetricId } from "../src/apps/health/lib/data/metrics";
import { loadRecords, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { countUnsavedKeys } from "../src/lib/session/device-storage";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";
import { control } from "./health-ui-harness";

vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
// Install the DOM before loading Radix's browser-dependent portal hooks.
const { MeasurementSheet } = await import("../src/apps/health/components/measurement-sheet");
const { toast } = await import("@jeswr/suite-ui");
const { RecordsView } = await import("../src/apps/health/components/records-view");
const { MedicationToday } = await import("../src/apps/health/components/medication-today");
const { HealthProvider, useHealth } = await import("../src/apps/health/state/health-context");
const { useDeviceLog } = await import("../src/apps/health/state/device-log");
const ROOT = "https://form.health.test/";
const OWNER = `${ROOT}profile#me`;
let context: ReturnType<typeof useHealth>;
function Probe() {
  context = useHealth();
  return null;
}
function Entry({ metric }: { metric: MetricId }) {
  const [open, setOpen] = useState(true);
  return h(
    "div",
    null,
    h("button", { onClick: () => setOpen(true) }, "New draft"),
    h(MeasurementSheet, { metric: open ? metric : null, onClose: () => setOpen(false) }),
  );
}
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia);
});
async function eventually(assert: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => {});
      assert();
    },
    { timeout: 5000 },
  );
}
async function setup(
  fetchFor?: (pod: ReturnType<typeof createDemoPod>) => typeof globalThis.fetch,
) {
  const pod = createDemoPod({ root: ROOT });
  await withoutHealthSample(pod.fetch, ROOT, OWNER);
  const fetch = fetchFor?.(pod) ?? pod.fetch;
  const store = createHealthDataStore(fetch, ROOT, OWNER);
  await store.initialize();
  const session: PodSession = {
    mode: "demo",
    webId: OWNER,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return { store, session };
}
async function fill(id: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(id);
  if (!input) throw new Error(`Missing input ${id}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function submit() {
  const form = document.querySelector('[role="dialog"] form');
  if (!form) throw new Error("Missing form");
  await act(async () =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}

it("keeps the form and its own message on a forbidden write without a covering toast", async () => {
  const { session } = await setup(
    (pod) => async (input, init) =>
      init?.method === "PUT" && String(input).includes("/observations/20")
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init),
  );
  await mount(
    h(HealthProvider, {
      session,
      children: [h(Probe, { key: "probe" }), h(Entry, { key: "sheet", metric: "steps" })],
    }),
  );
  await eventually(() => expect(context.boot.status).toBe("ready"));
  vi.mocked(toast.error).mockClear();
  const scroll = vi.fn();
  const before = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    await fill("#hlt-value", "212");
    await submit();
    await eventually(() =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
        "Couldn't save this measurement",
      ),
    );
    expect((document.querySelector("#hlt-value") as HTMLInputElement).value).toBe("212");
    expect(toast.error).not.toHaveBeenCalled();
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
    expect(countUnsavedKeys([OWNER])).toEqual({});
  } finally {
    HTMLElement.prototype.scrollIntoView = before;
  }
});

it("offers local storage after a failed month read while online and keeps the form if storage is full", async () => {
  const { session } = await setup((pod) => async (input, init) => {
    if (String(input).includes("/observations/20")) throw new TypeError("Failed to fetch");
    return pod.fetch(input, init);
  });
  await mount(
    h(HealthProvider, {
      session,
      children: [h(Probe, { key: "probe" }), h(Entry, { key: "sheet", metric: "steps" })],
    }),
  );
  await eventually(() => expect(context.boot.status).toBe("ready"));
  expect(context.device.offline).toBe(false);
  vi.mocked(toast.error).mockClear();
  await fill("#hlt-value", "412");
  await submit();
  await eventually(() => control("Keep on this device"));
  const fail = vi.spyOn(window.Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new Error("Device full");
  });
  try {
    await click(control("Keep on this device"));
    await eventually(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        "Couldn't keep this entry here",
      ),
    );
  } finally {
    fail.mockRestore();
  }
  const prompt = document.querySelector('[role="alertdialog"]') as HTMLElement;
  await click(control("Cancel", prompt));
  expect(document.querySelector<HTMLInputElement>("#hlt-value")?.value).toBe("412");
  expect(toast.error).not.toHaveBeenCalled();
  expect(countUnsavedKeys([OWNER])).toEqual({});
});
it("asks about an unreachable dose without also giving a failure toast over the question", async () => {
  let unavailable = false;
  const { store, session } = await setup((pod) => async (input, init) => {
    if (unavailable && String(input).endsWith("/medications/example.ttl"))
      throw new TypeError("Network request failed");
    return pod.fetch(input, init);
  });
  await saveRecord(
    store,
    OWNER,
    "medications",
    "example",
    {
      name: "Example",
      dose: "",
      note: "",
      frequency: "daily",
      date: "2021-01-01",
      times: ["00:00"],
      timeZone: "UTC",
    },
    { create: true },
    new Date(),
  );
  const view = await mount(h(HealthProvider, { session, children: h(MedicationToday) }));
  await eventually(() => control("Taken Example", view.host));
  vi.mocked(toast.error).mockClear();
  unavailable = true;
  await click(control("Taken Example", view.host));
  await eventually(() => control("Keep on this device"));
  expect(toast.error).not.toHaveBeenCalled();
  unavailable = false;
  await click(control("Cancel", document.querySelector('[role="alertdialog"]') as HTMLElement));
  expect(countUnsavedKeys([OWNER])).toEqual({});
});

it("doesn't start or loop uploads for an account that just signed out", async () => {
  const { session, store } = await setup();
  const entry: PendingReading = {
    id: crypto.randomUUID(),
    type: "reading",
    at: new Date().toISOString(),
    parts: [{ kind: "steps", value: 12 }],
    note: "",
  };
  keepEntry(session, entry);
  const inactive = { ...session, active: () => false };
  const resume = deferred<void>();
  const started = vi.fn();
  async function write<T>(task: () => Promise<T>): Promise<T> {
    started();
    await resume.promise;
    return task();
  }
  function OldView() {
    const device = useDeviceLog(inactive, store, true, write);
    return h("p", null, device.entries.length);
  }
  const view = await mount(h(OldView));
  try {
    await eventually(() => expect(view.host.textContent).toBe("0"));
    expect(started).not.toHaveBeenCalled();
    expect(waiting(session).entries).toHaveLength(1);
  } finally {
    await view.unmount();
    resume.resolve();
    await forgetEntry(session, entry);
  }
});

it("asks before keeping a private reading here, survives a reload, then sends it once", async () => {
  const { store, session } = await setup();
  const opened = () =>
    mount(
      h(HealthProvider, {
        session,
        children: [h(Probe, { key: "probe" }), h(Entry, { key: "sheet", metric: "steps" })],
      }),
    );
  const view = await opened();
  await eventually(() => expect(context.boot.status).toBe("ready"));
  const connection = async (online: boolean) =>
    act(async () => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
      window.dispatchEvent(new Event(online ? "online" : "offline"));
    });
  const confirm = () => document.querySelector('[role="alertdialog"]') as HTMLElement;
  const action = (name: string) =>
    [...confirm().querySelectorAll("button")].find(
      (button) => button.textContent === name,
    ) as HTMLButtonElement;
  const now = Date.now();
  const steps = () =>
    store.metric("steps", { start: new Date(now - 3600_000), end: new Date(now + 3600_000) });
  vi.mocked(toast.success).mockClear();
  try {
    await connection(false);
    await fill("#hlt-value", "325");
    await submit();
    await eventually(() => expect(confirm().textContent).toContain("even after you sign out"));
    expect(countUnsavedKeys([OWNER])).toEqual({});
    await click(action("Cancel"));
    expect((document.querySelector("#hlt-value") as HTMLInputElement).value).toBe("325");
    await submit();
    await eventually(() => expect(confirm()).toBeTruthy());
    await click(action("Keep on this device"));
    await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(countUnsavedKeys([OWNER])).toEqual({ health: 1 });
    expect(countUnsavedKeys(["https://other.test/#me"])).toEqual({});
    expect(await steps()).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
    await view.unmount();
    await mount(h(HealthProvider, { session, children: h(Probe) }));
    await eventually(() => expect(context.device.entries).toHaveLength(1));
    expect(await steps()).toEqual([]);
    await connection(true);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(countUnsavedKeys([OWNER])).toEqual({});
      expect(await steps()).toMatchObject([{ value: 325 }]);
    });
  } finally {
    await connection(true);
    Reflect.deleteProperty(navigator, "onLine");
  }
});

it.each([
  "steps",
  "blood-pressure",
] as const)("keeps a %s draft ID across lost-response retries and changes it for the next draft", async (metric) => {
  let lose = true;
  const { store, session } = await setup((pod) => async (input, init) => {
    const response = await pod.fetch(input, init);
    if (lose && init?.method === "PUT" && /observations\/\d{4}-\d{2}\.ttl$/.test(String(input))) {
      lose = false;
      throw new Error("Response lost after commit");
    }
    return response;
  });
  const view = await mount(
    h(HealthProvider, {
      session,
      children: [h(Probe, { key: "probe" }), h(Entry, { key: "entry", metric })],
    }),
  );
  await eventually(() => expect(context.boot.status).toBe("ready"));
  await fill("#hlt-value", metric === "steps" ? "1000" : "120");
  if (metric === "blood-pressure") await fill("#hlt-second", "80");
  await submit();
  await eventually(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Couldn't save this measurement",
    ),
  );
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const now = new Date();
  const range = {
    start: new Date(now.getTime() - 86400000),
    end: new Date(now.getTime() + 86400000),
  };
  const kind = metric === "steps" ? "steps" : "systolic";
  const saved = await loadMetric(store, kind, range);
  expect(saved.entries).toHaveLength(1);
  expect(saved.buckets[0]?.value).toBe(metric === "steps" ? 1000 : 120);
  if (metric === "blood-pressure")
    expect((await loadMetric(store, "diastolic", range)).entries).toHaveLength(1);
  const newDraft = view.host.querySelector("button");
  if (!newDraft) throw new Error("Missing new draft button");
  await click(newDraft);
  await fill("#hlt-value", metric === "steps" ? "1000" : "120");
  if (metric === "blood-pressure") await fill("#hlt-second", "80");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const again = await loadMetric(store, kind, range);
  expect(again.entries).toHaveLength(2);
  expect(new Set(again.entries.map((entry) => entry.iri)).size).toBe(2);
});

it("labels and preserves the actual timezone when editing an Auckland medication", async () => {
  const { store, session } = await setup();
  await saveRecord(
    store,
    OWNER,
    "medications",
    "auckland",
    {
      name: "Auckland prescription",
      dose: "As prescribed",
      note: "",
      frequency: "daily",
      date: "2026-11-01",
      times: ["08:00"],
      timeZone: "Pacific/Auckland",
    },
    { create: true },
    new Date("2026-11-01T12:00:00Z"),
  );
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "medications" }) }),
  );
  const button = (name: string, root: ParentNode) =>
    [...root.querySelectorAll("button")].find((item) => item.textContent === name);
  await eventually(() => expect(button("Auckland prescription", view.host)).toBeDefined());
  await click(button("Auckland prescription", view.host) as HTMLButtonElement);
  await click(button("Edit medicine", document) as HTMLButtonElement);
  expect(document.querySelector('label[for="hlt-time"]')?.textContent).toBe("Dose time (Auckland)");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("keeps Auckland time");
  await fill("#hlt-time", "09:00");
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const record = (await loadRecords(store, "medications"))[0];
  expect(record).toMatchObject({ times: ["09:00"], timeZone: "Pacific/Auckland" });
  expect(record?.reminders.length).toBeGreaterThan(0);
  for (const at of record?.reminders ?? [])
    expect(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Pacific/Auckland",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(at),
    ).toBe("09:00");
});

it("retries a new record with its original ID after the create response is lost", async () => {
  let lose = true;
  const { store, session } = await setup((pod) => async (input, init) => {
    const response = await pod.fetch(input, init);
    if (lose && init?.method === "PUT" && /conditions\/[^/]+\.ttl$/.test(String(input))) {
      lose = false;
      throw new Error("Response lost after commit");
    }
    return response;
  });
  const view = await mount(
    h(HealthProvider, { session, children: h(RecordsView, { kind: "conditions" }) }),
  );
  const add = [...view.host.querySelectorAll("button")].find(
    (item) => item.textContent === "Add condition",
  );
  if (!add) throw new Error("Missing add condition");
  await click(add);
  await fill("#hlt-record-name", "Seasonal allergy");
  await submit();
  await eventually(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Couldn't save this record",
    ),
  );
  await submit();
  await eventually(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect((await loadRecords(store, "conditions")).map((record) => record.name)).toEqual([
    "Seasonal allergy",
  ]);
});
