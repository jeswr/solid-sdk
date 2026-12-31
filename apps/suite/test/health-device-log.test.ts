// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { beforeEach, expect, it, vi } from "vitest";
import {
  forgetEntry,
  keepEntry,
  LogConflict,
  manualReadings,
  type PendingDose,
  type PendingEntry,
  type PendingReading,
  pendingDose,
  prepareDoseUndo,
  sendEntry,
  stillWaiting,
  waiting,
  writeManual,
} from "../src/apps/health/lib/browser/pending";
import {
  doseRange,
  loadDoses,
  logDoses,
  otherAmount,
  removeDose,
  scheduledDoses,
} from "../src/apps/health/lib/data/doses";
import type { HealthStore } from "../src/apps/health/lib/data/metrics";
import { loadRecords, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { HealthIoError } from "../src/apps/health/lib/model";
import { HealthPrivacyError } from "../src/apps/health/lib/model/privacy";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import {
  allowDeviceWrites,
  clearCopiedKeys,
  discardUnsavedKeys,
} from "../src/lib/session/device-storage";
import type { PodSession } from "../src/lib/session/pod-session";
import { countKeptChanges, keptChangesPhrase } from "../src/shell/lib/settings-offline";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { act, deferred, h, mount } from "./drive-ui-dom";
import { eventually } from "./health-ui-harness";

const { useDeviceLog } = await import("../src/apps/health/state/device-log");
const { ShellPodSessionProvider, usePodSessionState } = await import(
  "../src/lib/session/shell-pod-session"
);

const root = "https://device.test/";
const owner = `${root}profile#me`;
const account = { webId: owner, storageUrl: root, mode: "demo" } as const;
const at = "2026-11-01T00:10:00.000Z";
const reading: PendingReading = {
  type: "reading",
  id: crypto.randomUUID(),
  note: "Keep these words",
  at,
  parts: [
    { kind: "systolic", value: 120 },
    { kind: "diastolic", value: 80 },
  ],
};
beforeEach(() => {
  localStorage.clear();
  allowDeviceWrites(account);
});

// One mounted sender per tab, sharing storage but no React state or mutation queue.
async function tab(store: HealthStore, active = () => true) {
  const session: PodSession = {
    ...account,
    active,
    displayName: "Example",
    fetch: vi.fn(),
    subscribe: () => () => {},
    reset: vi.fn(),
  };
  const finished = vi.fn();
  async function write<T>(task: () => Promise<T>) {
    try {
      return await task();
    } finally {
      finished();
    }
  }
  let device!: ReturnType<typeof useDeviceLog>;
  function Sender() {
    device = useDeviceLog(session, store, true, write);
    return h("p", null, device.sentDoses.length);
  }
  const view = await mount(h(Sender));
  return {
    ...view,
    finished,
    get device() {
      return device;
    },
  };
}

it("retains the reading when the privacy check removed it before sign-out", async () => {
  const store = createHealthDataStore(createDemoPod({ root }).fetch, root, owner);
  let active = true;
  keepEntry(account, reading);
  vi.spyOn(store, "write").mockImplementationOnce(async (_path, _document, _condition, checks) => {
    checks?.onAccepted?.();
    active = false;
    throw new HealthPrivacyError(true);
  });
  await expect(sendEntry(store, { ...account, active: () => active }, reading)).rejects.toThrow(
    HealthPrivacyError,
  );
  expect(waiting(account).entries).toEqual([reading]);
});

it.each([
  "accepted",
  "updated",
  "checking",
  "replacement",
  "refused",
  "pending",
  "folder",
  "read",
  "lost",
] as const)("settles only the original reading when the shell ends the session during a PUT (%s)", async (result) => {
  const pod = createDemoPod({ root });
  const user = {
    id: "demo",
    kind: "demo",
    name: "Example",
    webId: owner,
    storageUrl: root,
  } as const;
  const path = "observations/2026-11.ttl";
  if (result === "updated") {
    const before = createHealthDataStore(pod.fetch, root, owner);
    await writeManual(
      before,
      owner,
      manualReadings(before, { ...reading, id: crypto.randomUUID() }),
    );
  }
  let active = true;
  let accepted = false;
  let session!: PodSession;
  function Capture() {
    const state = usePodSessionState();
    if (state.status === "ready") session = state.session;
    return null;
  }
  const changed = { ...reading, note: "Replacement" };
  const accounts: AccountsContextValue = {
    active: user,
    accounts: [user],
    backendKinds: ["demo"],
    status: "ready",
    isActiveAccount: () => active,
    fetchFor: () => accounts.fetch,
    fetch: async (input, init) => {
      if (accepted) active = false; // Sign out as the post-write privacy check starts.
      if (result === "read" && !init?.method) active = false;
      const put = init?.method === "PUT";
      if (put && String(input).endsWith(path)) {
        if (result === "refused" || result === "pending") {
          active = false;
          return new Response(null, { status: result === "refused" ? 403 : 202 });
        }
        const reply = await pod.fetch(input, init);
        expect(reply.ok).toBe(true);
        if (result === "updated") expect(reply.status).toBe(205);
        if (result === "lost") {
          active = false;
          throw new TypeError("Failed to fetch");
        }
        accepted = true;
        if (result === "replacement") {
          localStorage.removeItem(localStorage.key(0) as string);
          keepEntry(account, changed);
        }
        if (result !== "checking") active = false;
        return reply;
      }
      const reply = await pod.fetch(input, init);
      if (put && result === "folder" && reply.ok) active = false;
      return reply;
    },
    signIn: vi.fn(),
    signInDemo: vi.fn(),
    signInWith: vi.fn(),
    add: vi.fn(),
    switchTo: vi.fn(),
    signOut: vi.fn(),
    signOutAll: vi.fn(),
    reauth: vi.fn(),
  };
  await mount(h(ShellPodSessionProvider, { accounts, children: h(Capture) }));
  const store = createHealthDataStore(session.fetch, root, owner);
  keepEntry(session, reading);
  const other = { ...account, webId: `${root}other#me` };
  keepEntry(other, reading);
  await expect(sendEntry(store, session, reading)).rejects.toThrow();
  expect(active).toBe(false);
  await expect(session.fetch(store.base + path)).rejects.toThrow("Sign in to continue");
  expect(waiting(other).entries).toEqual([reading]);
  expect(waiting(account).entries).toEqual(
    result === "replacement" ? [changed] : accepted ? [] : [reading],
  );
  if (result === "accepted" || result === "updated") {
    const next = createHealthDataStore(pod.fetch, root, owner);
    const saved = await next.read(path);
    await next.remove(path, saved.etag as string);
    expect(await sendEntry(next, account, reading)).toBe(false);
    await expect(next.read(path)).rejects.toMatchObject({ status: 404 });
  }
});

it.each([
  "same",
  "replacement",
  "failed",
] as const)("clears only the confirmed reading after sign-out (%s)", async (result) => {
  const pod = createDemoPod({ root });
  const store = createHealthDataStore(pod.fetch, root, owner);
  const elsewhere = { ...account, storageUrl: `${root}other/` };
  keepEntry(account, reading);
  keepEntry(elsewhere, reading);
  const changed = { ...reading, note: "Different note" };
  let active = true;
  const write = store.write;
  const attempt = vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
    if (result !== "failed") await write(...args);
    if (result === "replacement") {
      localStorage.removeItem(localStorage.key(0) as string);
      keepEntry(account, changed);
    }
    active = false;
    if (result === "failed") throw new TypeError("Failed to fetch");
    return new Response(null, { status: 204 });
  });
  const first = await tab(store, () => active);
  await eventually(() => expect(first.finished).toHaveBeenCalledOnce());
  expect(attempt).toHaveBeenCalledOnce();
  expect(waiting(elsewhere).entries).toEqual([reading]);
  expect(waiting(account).entries).toEqual(
    result === "same" ? [] : [result === "replacement" ? changed : reading],
  );
  if (result === "same") {
    await first.unmount();
    const path = "observations/2026-11.ttl";
    const saved = await store.read(path);
    await store.remove(path, saved.etag as string);
    await tab(store);
    expect(attempt).toHaveBeenCalledOnce();
  }
});

it.each([
  "dose",
  "reading",
] as const)("does not retry a %s after the exact queued value disappeared during a 412", async (kind) => {
  const { store, entry, logged } = await medicine();
  const original = kind === "reading" ? reading : { ...entry, scheduledAt: null };
  const newer = { ...original, at: "2026-11-01T00:20:00.000Z" };
  keepEntry(account, original);
  const writes = vi.spyOn(store, "write").mockImplementationOnce(async () => {
    localStorage.clear();
    if (kind === "reading") keepEntry(account, newer);
    throw new HealthIoError(412, "write");
  });
  const current = await tab(store);
  await eventually(() => expect(current.finished).toHaveBeenCalledOnce());
  expect(writes).toHaveBeenCalledOnce();
  expect(current.host.textContent).toBe("0");
  expect(await logged()).toEqual([]);
  expect(waiting(account).entries).toEqual(kind === "reading" ? [newer] : []);
});

it("serializes different entries when two tabs read the queue in different orders", async () => {
  const store = createHealthDataStore(createDemoPod({ root }).fetch, root, owner);
  await store.initialize();
  const next = { ...reading, id: crypto.randomUUID(), note: "A second reading" };
  keepEntry(account, reading);
  keepEntry(account, next);
  const read = store.read;
  let owners = 0;
  let peak = 0;
  vi.spyOn(store, "read").mockImplementation(async (...args) => {
    peak = Math.max(peak, ++owners);
    try {
      return await read(...args);
    } finally {
      owners--;
    }
  });
  await Promise.all([sendEntry(store, account, reading), sendEntry(store, account, next)]);
  expect(peak).toBe(1);
  expect(waiting(account).entries).toEqual([]);
  const { document } = await read("observations/2026-11.ttl");
  expect([...document.observations]).toHaveLength(4);
});

it.each([
  "saved",
  "corrected",
  "replaced",
] as const)("honours Undo in a second tab while the first sends a dose (%s)", async (result) => {
  const { store, entry, logged } = await medicine();
  keepEntry(account, entry);
  const write = store.write;
  const hold = deferred<void>();
  const writes = vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
    await hold.promise;
    const reply = await write(...args);
    if (result === "corrected")
      await logDoses({ ...store, write }, owner, [
        { ...pendingDose(store, entry), id: entry.id, outcome: "skipped" },
      ]);
    if (result === "replaced") {
      localStorage.clear();
      keepEntry(account, { ...entry, outcome: "skipped" });
    }
    return reply;
  });
  try {
    const a = await tab(store);
    await eventually(() => expect(writes).toHaveBeenCalledOnce());
    const b = await tab(store);
    await eventually(() => expect(b.device.sending).toBe(true));
    const [copy] = b.device.entries;
    if (copy?.type !== "dose") throw new Error("Missing dose in the second tab");
    const undo = b.device.prepareUndo(copy, true);
    expect(undo).toBeTypeOf("function");
    await act(async () => hold.resolve());
    await eventually(() => expect(a.finished).toHaveBeenCalledOnce());
    await eventually(() => expect(b.finished).toHaveBeenCalledOnce());
    if (result === "saved") {
      await act(async () => {
        await undo?.();
      });
      expect(await logged()).toEqual([]);
      expect(writes).toHaveBeenCalledTimes(2);
    } else {
      await act(async () => {
        await expect(undo?.()).rejects.toMatchObject({ status: 412 });
      });
      expect(await logged()).toMatchObject([
        { outcome: result === "corrected" ? "skipped" : "taken" },
      ]);
      expect(writes).toHaveBeenCalledOnce();
    }
    expect(waiting(account).entries).toEqual(
      result === "replaced" ? [{ ...entry, outcome: "skipped" }] : [],
    );
  } finally {
    hold.resolve();
  }
});

it("only reconciles an Undo tapped while queued, and only against the exact saved ID", async () => {
  const { store, entry, logged } = await medicine();
  const stale = prepareDoseUndo(store, account, entry, true);
  keepEntry(account, entry);
  const undo = prepareDoseUndo(store, account, entry, true);
  await sendEntry(store, account, entry);
  await expect(stale()).rejects.toMatchObject({ status: 412 });
  const [saved] = await logged();
  if (!saved) throw new Error("Missing dose");
  await removeDose(store, saved);
  await logDoses(store, owner, [{ ...saved, id: "other" }]);
  await expect(undo()).rejects.toMatchObject({ status: 412 });
  expect(await logged()).toMatchObject([{ iri: expect.stringMatching(/#other$/) }]);
});

it("rechecks the device copy on a retry of an Undo after a send in another tab", async () => {
  const { store, entry, logged } = await medicine();
  keepEntry(account, entry);
  const undo = prepareDoseUndo(store, account, entry, true);
  await sendEntry(store, account, entry);
  const replacement = { ...entry, outcome: "skipped" as const };
  const writes = vi.spyOn(store, "write").mockImplementationOnce(async () => {
    keepEntry(account, replacement);
    throw new HealthIoError(412, "write");
  });
  await expect(undo()).rejects.toMatchObject({ status: 412 });
  expect(writes).toHaveBeenCalledOnce();
  expect(waiting(account).entries).toEqual([replacement]);
  expect(await logged()).toMatchObject([{ outcome: "taken" }]);
});

it.each([true, false])("lets only one tab send an as-needed dose (Web Locks %s)", async (locks) => {
  const { store, entry, logged } = await medicine();
  const unscheduled = { ...entry, scheduledAt: null };
  keepEntry(account, unscheduled);
  const write = store.write;
  const hold = deferred<void>();
  const retry = deferred<void>();
  const writes = vi
    .spyOn(store, "write")
    .mockImplementationOnce(async (...args) => {
      await hold.promise;
      return write(...args);
    })
    .mockImplementationOnce(async (...args) => {
      await retry.promise;
      return write(...args);
    });
  const original = navigator.locks;
  if (!locks) Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  try {
    const a = await tab(store);
    await eventually(() => expect(writes).toHaveBeenCalledOnce());
    const b = await tab(store);
    await act(async () => hold.resolve());
    await eventually(() => expect(a.finished).toHaveBeenCalledOnce());
    expect(waiting(account).entries).toEqual([]);
    // A takes the confirmed dose back on the pod. A second, stale PUT must not
    // re-create it, even if the sender thinks that the month raced.
    const [saved] = await logged();
    if (!saved) throw new Error("Missing dose");
    const other = { ...store, write };
    await removeDose(other, saved);
    await act(async () => retry.resolve());
    await eventually(() => expect(b.finished).toHaveBeenCalledOnce());
    expect(await logged()).toEqual([]);
    expect(writes).toHaveBeenCalledOnce();
    expect(b.host.textContent).toBe("0");
  } finally {
    hold.resolve();
    retry.resolve();
    Object.defineProperty(navigator, "locks", { configurable: true, value: original });
  }
});

it.each([
  "open",
  "deleteDatabase",
] as const)("retains the queue if a fallback lock cannot be acquired (%s)", async (operation) => {
  const locks = navigator.locks;
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  const store = createHealthDataStore(createDemoPod({ root }).fetch, root, owner);
  keepEntry(account, reading);
  const write = vi.spyOn(store, "write");
  try {
    if (operation === "deleteDatabase") {
      // Simulate a stale, closed connection left by a browser crash.
      await new Promise<void>((resolve, reject) => {
        const opened = indexedDB.open("suite.health.sync");
        opened.onerror = () => reject(opened.error);
        opened.onsuccess = () => {
          opened.result.close();
          resolve();
        };
      });
    }
    const failure = new Error("Unavailable");
    vi.spyOn(indexedDB, operation).mockImplementationOnce(() => {
      const request = { error: failure } as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.(new Event("error")));
      return request;
    });
    await expect(sendEntry(store, account, reading)).rejects.toBe(failure);
    expect(waiting(account).entries).toEqual([reading]);
    expect(write).not.toHaveBeenCalled();
    await sendEntry(store, account, reading);
    expect(write).toHaveBeenCalledOnce();
    expect(waiting(account).entries).toEqual([]);
  } finally {
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
  }
});

it("checks the queue after preparing the write and before actually sending the reading", async () => {
  const pod = createDemoPod({ root });
  const store = createHealthDataStore(pod.fetch, root, owner);
  keepEntry(account, reading);
  const write = store.write;
  vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
    localStorage.clear();
    return write(...args);
  });
  const current = await tab(store);
  await eventually(() => expect(current.finished).toHaveBeenCalledOnce());
  expect(store.write).toHaveBeenCalledOnce();
  await expect(store.read("observations/2026-11.ttl")).rejects.toMatchObject({ status: 404 });
});

it("does not show a late success as this tab's dose if the entry is no longer queued", async () => {
  const { store, entry } = await medicine();
  keepEntry(account, entry);
  const write = store.write;
  vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
    const reply = await write(...args);
    localStorage.clear();
    return reply;
  });
  const current = await tab(store);
  await eventually(() => expect(current.finished).toHaveBeenCalledOnce());
  expect(current.host.textContent).toBe("0");
});

it("counts distinct unsent entries at sign-out, scopes by account and storage and honours discard", async () => {
  keepEntry(account, reading);
  const another = { ...reading, id: crypto.randomUUID() };
  keepEntry(account, another);
  expect(() => keepEntry(account, { ...reading, note: "Changed" })).toThrow();
  expect(waiting({ ...account, mode: "solid" }).entries).toEqual([]);
  expect(waiting({ ...account, storageUrl: `${root}other/` }).entries).toEqual([]);
  expect(waiting({ ...account, webId: `${root}other#me` }).entries).toEqual([]);
  clearCopiedKeys([owner], localStorage);
  expect(waiting(account).entries).toHaveLength(2);
  expect(keptChangesPhrase(countKeptChanges([owner], localStorage))).toBe(
    "2 unsent Health entries",
  );
  await forgetEntry(account, another);
  expect(keptChangesPhrase(countKeptChanges([owner], localStorage))).toBe("1 unsent Health entry");
  expect(stillWaiting(account, reading)).toBe(true);
  discardUnsavedKeys(owner, localStorage);
  expect(waiting(account).entries).toEqual([]);
  expect(() => keepEntry(account, reading)).toThrow("Signed out");
  allowDeviceWrites(account);
  expect(() => keepEntry({ ...account, active: () => false }, reading)).toThrow("Signed out");
});
it("only allows a pulse alongside a pressure and preserves all three numbers", () => {
  const parts = [...reading.parts, { kind: "heartRate", value: 78 } as const];
  expect(() =>
    keepEntry(account, { ...reading, parts: [...reading.parts, { kind: "weight", value: 78 }] }),
  ).toThrow();
  expect(localStorage.length).toBe(0);
  keepEntry(account, { ...reading, parts });
  expect(waiting(account)).toEqual({ entries: [{ ...reading, parts }], unreadable: false });
});
it("requires a copy to be readable before telling the person it was kept", () => {
  const silent = vi.spyOn(window.Storage.prototype, "setItem").mockImplementationOnce(() => {});
  try {
    expect(() => keepEntry(account, reading)).toThrow("Storage unavailable");
    expect(waiting(account)).toEqual({ entries: [], unreadable: false });
  } finally {
    silent.mockRestore();
  }
});
it("flags an entry that disappears between listing and reading, and tries the next one", () => {
  keepEntry(account, reading);
  const another = { ...reading, id: crypto.randomUUID() };
  keepEntry(account, another);
  const missing = vi.spyOn(window.Storage.prototype, "getItem").mockReturnValueOnce(null);
  try {
    const { entries, unreadable } = waiting(account);
    expect(unreadable).toBe(true);
    expect(entries).toHaveLength(1);
    expect([reading, another]).toContainEqual(entries[0]);
    expect(waiting(account).entries).toHaveLength(2);
  } finally {
    missing.mockRestore();
  }
});
it("refuses a forged target or an unreadable local entry and keeps the original for recovery", async () => {
  keepEntry(account, reading);
  const key = localStorage.key(0) as string;
  localStorage.setItem(key, JSON.stringify({ ...reading, id: "../../other" }));
  expect(waiting(account)).toEqual({ entries: [], unreadable: true });
  await forgetEntry(account, reading);
  expect(localStorage.getItem(key)).toContain("../../other");
  localStorage.setItem(key, JSON.stringify({ ...reading, id: crypto.randomUUID() }));
  expect(waiting(account)).toEqual({ entries: [], unreadable: true });
});
// Exercise the same transport checks with an actual device copy, including when a
// prior upload is retried from a second copy of the original entry.
function keepAndSend(store: HealthStore, entry: PendingEntry, webId: string = owner) {
  const session = { ...account, webId };
  keepEntry(session, entry);
  return sendEntry(store, session, entry);
}
it("confirms a lost reply without rewriting the month or undoing a later correction", async () => {
  const { fetch } = createDemoPod({ root });
  let lose = true;
  let writes = 0;
  const store = createHealthDataStore(
    async (input, init) => {
      const reply = await fetch(input, init);
      if (init?.method === "PUT" && String(input).endsWith("observations/2026-11.ttl")) {
        writes++;
        if (lose) {
          lose = false;
          throw new TypeError("Failed to fetch");
        }
      }
      return reply;
    },
    root,
    owner,
  );
  await expect(keepAndSend(store, reading)).rejects.toThrow("Failed to fetch");
  expect(waiting(account).entries).toEqual([reading]);
  await sendEntry(store, account, reading);
  expect(waiting(account).entries).toEqual([]);
  expect(writes).toBe(1);
  const range = { start: new Date("2026-11-01"), end: new Date("2026-11-02") };
  expect(await store.metric("systolic", range)).toMatchObject([{ value: 120, note: reading.note }]);
  expect(await store.metric("diastolic", range)).toMatchObject([{ value: 80, note: reading.note }]);
  await expect(keepAndSend(store, { ...reading, note: "New" })).rejects.toThrow(LogConflict);
  await forgetEntry(account, { ...reading, note: "New" });
  await expect(
    keepAndSend(store, {
      ...reading,
      parts: [...reading.parts, { kind: "heartRate", value: 60 }],
    }),
  ).rejects.toThrow(LogConflict);
  expect(writes).toBe(1);
});
it("does not split a paired reading when there is one space in the month", async () => {
  const { fetch } = createDemoPod({ root });
  const store = createHealthDataStore(fetch, root, owner);
  const { emptyHealthDocument } = await import("../src/apps/health/lib/model");
  const document = emptyHealthDocument();
  vi.spyOn(document, "observations", "get").mockReturnValue(new Array(9999));
  vi.spyOn(store, "read").mockImplementation(async (path) => ({
    document,
    etag: '"full"',
    url: store.base + path,
  }));
  const write = vi.spyOn(store, "write");
  await expect(writeManual(store, owner, manualReadings(store, reading))).rejects.toThrow("10,000");
  expect(write).not.toHaveBeenCalled();
});
async function medicine(dose = "") {
  const { fetch } = createDemoPod({ root });
  const reads: string[] = [];
  const store = createHealthDataStore(
    async (input, init) => {
      if (!init?.method || init.method === "GET") reads.push(String(input));
      return fetch(input, init);
    },
    root,
    owner,
  );
  const draft = {
    name: "Example",
    dose,
    note: "",
    date: "2026-10-01",
    frequency: "daily",
    times: ["19:00"],
    timeZone: "UTC",
  } as const;
  await saveRecord(
    store,
    owner,
    "medications",
    "example",
    { ...draft, times: [...draft.times] },
    { create: true },
    new Date(at),
  );
  const [record] = await loadRecords(store, "medications");
  if (!record?.etag) throw new Error("No medicine");
  const entry: PendingDose = {
    type: "dose",
    id: `dose-${crypto.randomUUID()}`,
    name: record.name,
    statement: record.iri,
    etag: record.etag,
    scheduledAt: "2026-10-31T19:00:00.000Z",
    at,
    outcome: "taken",
  };
  reads.length = 0;
  return { store, record, entry, reads, logged: () => loadDoses(store, doseRange(new Date(at))) };
}
it("keeps the amount that was taken when the medicine changes between the last read and the PUT", async () => {
  const { store, entry, record, logged } = await medicine("5 mg");
  keepEntry(account, entry);
  const write = store.write;
  vi.spyOn(store, "write").mockImplementationOnce(async (...args) => {
    await saveRecord(
      store,
      owner,
      "medications",
      "example",
      { ...record, dose: "10 mg" },
      { etag: entry.etag as string },
      new Date(at),
    );
    return write(...args);
  });
  await sendEntry(store, account, entry);
  const [current] = await loadRecords(store, "medications");
  if (!current) throw new Error("Missing prescription");
  const answers = await logged();
  const window = doseRange(new Date(at));
  const state = (prescription: typeof record) =>
    scheduledDoses(prescription, answers, window.start, window.end, new Date(at)).find(
      ({ scheduledAt }) => scheduledAt.toISOString() === entry.scheduledAt,
    );
  expect(current.dose).toBe("10 mg");
  // Showing it as due could have the person take it twice. It is listed for review instead.
  expect(state(current)?.state).toBe("taken");
  expect(answers).toHaveLength(1);
  const [answer] = answers;
  if (!answer) throw new Error("Lost the dose");
  expect(answer.regimen?.directions).toBe("5 mg");
  expect(otherAmount(current, answer)).toBe(true);
  expect(otherAmount(record, answer)).toBe(false);
  await expect(
    keepAndSend(store, { ...entry, id: `dose-${crypto.randomUUID()}`, etag: current.etag }),
  ).rejects.toThrow();
  expect(await logged()).toHaveLength(1);
});

it("rechecks both the medicine and the scheduled dose before sending, including across months", async () => {
  const { store, entry, logged, record } = await medicine();
  await keepAndSend(store, entry);
  await keepAndSend(store, entry);
  const expected = pendingDose(store, entry);
  expect(await logged()).toMatchObject([{ iri: expected.iri, at: new Date(at), outcome: "taken" }]);
  await logDoses(store, owner, [{ ...expected, id: entry.id, outcome: "skipped" }]);
  await expect(keepAndSend(store, entry)).rejects.toThrow(LogConflict);
  await expect(keepAndSend(store, { ...entry, id: `dose-${crypto.randomUUID()}` })).rejects.toThrow(
    LogConflict,
  );
  expect(await logged()).toMatchObject([{ outcome: "skipped" }]);
  await saveRecord(
    store,
    owner,
    "medications",
    "example",
    { ...record, note: "Changed" },
    { etag: entry.etag as string },
    new Date(at),
  );
  await expect(sendEntry(store, account, entry)).rejects.toThrow("medicine changed");
  await forgetEntry(account, entry);
  await expect(
    keepAndSend(store, { ...entry, statement: "https://elsewhere.test/record" }),
  ).rejects.toThrow("medicine changed");
});
it("rechecks the medicine on each retry of the doses month and preserves the local decision", async () => {
  const { store, record, entry, logged } = await medicine();
  keepEntry(account, entry);
  vi.spyOn(store, "write").mockImplementationOnce(async () => {
    await saveRecord(
      store,
      owner,
      "medications",
      "example",
      { ...record, name: "Replacement medicine" },
      { etag: record.etag as string },
      new Date(at),
    );
    throw new HealthIoError(412, "write");
  });
  await expect(sendEntry(store, account, entry)).rejects.toThrow("medicine changed");
  expect(await logged()).toEqual([]);
  expect(waiting(account).entries).toEqual([entry]);
});
it("does not undo a different dose recorded at the same instant while a copy is queued", async () => {
  const { store, entry, logged } = await medicine();
  keepEntry(account, entry);
  const answer = pendingDose(store, entry);
  await logDoses(store, owner, [{ ...answer, id: "different" }]);
  const undo = prepareDoseUndo(store, account, entry, false);
  await undo();
  expect(await logged()).toMatchObject([{ iri: expect.stringMatching(/#different$/) }]);
  expect(waiting(account).entries).toEqual([]);
});
it("does not apply a pending dose to another patient or an unversioned medicine", async () => {
  const { store, entry, logged } = await medicine();
  await expect(keepAndSend(store, entry, "https://another.example/#me")).rejects.toThrow(
    "medicine changed",
  );
  await expect(keepAndSend(store, { ...entry, etag: null })).rejects.toThrow("medicine changed");
  expect(await logged()).toEqual([]);
});
it("uses the listed medicine's product and version from a single read", async () => {
  const { store, entry, reads } = await medicine();
  await keepAndSend(store, entry);
  expect(reads.filter((path) => path.endsWith("/medications/example.ttl"))).toHaveLength(1);
});
it("sends separate as-needed doses once each", async () => {
  const { store, entry, logged } = await medicine();
  const unscheduled = { ...entry, scheduledAt: null };
  await keepAndSend(store, unscheduled);
  await keepAndSend(store, unscheduled);
  await keepAndSend(store, {
    ...unscheduled,
    id: `dose-${crypto.randomUUID()}`,
    at: "2026-11-01T00:12:00.000Z",
  });
  expect(await logged()).toHaveLength(2);
});

it.each([
  "discard",
  "undo",
  "send",
] as const)("does not acknowledge %s when the device silently retains a dose", async (operation) => {
  const { store, entry, logged } = await medicine();
  keepEntry(account, entry);
  const ignored = vi.spyOn(window.Storage.prototype, "removeItem").mockImplementationOnce(() => {});
  try {
    const task =
      operation === "discard"
        ? forgetEntry(account, entry)
        : operation === "undo"
          ? prepareDoseUndo(store, account, entry, true)()
          : sendEntry(store, account, entry);
    await expect(task).rejects.toThrow();
    expect(waiting(account).entries).toHaveLength(1);
    if (operation === "send") {
      await sendEntry(store, account, entry);
      expect(await logged()).toHaveLength(1);
    } else {
      await forgetEntry(account, entry);
      expect(await logged()).toEqual([]);
    }
    expect(waiting(account).entries).toEqual([]);
  } finally {
    ignored.mockRestore();
  }
});
it.each([
  "refused",
  "ignored",
])("%s cleanup after Undo cannot put the dose back on reconnect", async (failure) => {
  const { store, entry, logged } = await medicine();
  await keepAndSend(store, entry);
  keepEntry(account, entry);
  const blocked = vi.spyOn(window.Storage.prototype, "removeItem").mockImplementationOnce(() => {
    if (failure === "refused") throw new Error("Unavailable");
  });
  try {
    await expect(prepareDoseUndo(store, account, entry, false)()).rejects.toThrow();
    expect(await logged()).toEqual([]);
    const [retry] = waiting(account).entries;
    if (!retry) throw new Error("Lost the pending Undo");
    await sendEntry(store, account, retry);
    expect(await logged()).toEqual([]);
    expect(waiting(account).entries).toEqual([]);
  } finally {
    blocked.mockRestore();
  }
});
