// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { beforeEach, expect, it, vi } from "vitest";
import {
  forgetEntry,
  keepEntry,
  LogConflict,
  manualReadings,
  type PendingDose,
  type PendingReading,
  pendingDose,
  sendEntry,
  stillWaiting,
  waiting,
  writeManual,
} from "../src/apps/health/lib/browser/pending";
import { doseRange, loadDoses, logDoses } from "../src/apps/health/lib/data/doses";
import { loadRecords, saveRecord } from "../src/apps/health/lib/data/records";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { HealthIoError } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import {
  allowDeviceWrites,
  clearCopiedKeys,
  discardUnsavedKeys,
} from "../src/lib/session/device-storage";
import { countKeptChanges, keptChangesPhrase } from "../src/shell/lib/settings-offline";
import "./drive-ui-dom";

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

it("counts distinct unsent entries at sign-out, scopes by account and storage and honours discard", () => {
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
  forgetEntry(account, another);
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
it("refuses a forged target or an unreadable local entry and keeps the original for recovery", () => {
  keepEntry(account, reading);
  const key = localStorage.key(0) as string;
  localStorage.setItem(key, JSON.stringify({ ...reading, id: "../../other" }));
  expect(waiting(account)).toEqual({ entries: [], unreadable: true });
  forgetEntry(account, reading);
  expect(localStorage.getItem(key)).toContain("../../other");
  localStorage.setItem(key, JSON.stringify({ ...reading, id: crypto.randomUUID() }));
  expect(waiting(account)).toEqual({ entries: [], unreadable: true });
});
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
  await expect(sendEntry(store, owner, reading)).rejects.toThrow("Failed to fetch");
  await sendEntry(store, owner, reading);
  expect(writes).toBe(1);
  const range = { start: new Date("2026-11-01"), end: new Date("2026-11-02") };
  expect(await store.metric("systolic", range)).toMatchObject([{ value: 120, note: reading.note }]);
  expect(await store.metric("diastolic", range)).toMatchObject([{ value: 80, note: reading.note }]);
  await expect(sendEntry(store, owner, { ...reading, note: "New" })).rejects.toThrow(LogConflict);
  await expect(
    sendEntry(store, owner, {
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
async function medicine() {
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
    dose: "",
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
it("rechecks both the medicine and the scheduled dose before sending, including across months", async () => {
  const { store, entry, logged, record } = await medicine();
  await sendEntry(store, owner, entry);
  await sendEntry(store, owner, entry);
  const expected = pendingDose(store, entry);
  expect(await logged()).toMatchObject([{ iri: expected.iri, at: new Date(at), outcome: "taken" }]);
  await logDoses(store, owner, [{ ...expected, id: entry.id, outcome: "skipped" }]);
  await expect(sendEntry(store, owner, entry)).rejects.toThrow(LogConflict);
  await expect(
    sendEntry(store, owner, { ...entry, id: `dose-${crypto.randomUUID()}` }),
  ).rejects.toThrow(LogConflict);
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
  await expect(sendEntry(store, owner, entry)).rejects.toThrow("medicine changed");
  await expect(
    sendEntry(store, owner, { ...entry, statement: "https://elsewhere.test/record" }),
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
  await expect(sendEntry(store, owner, entry)).rejects.toThrow("medicine changed");
  expect(await logged()).toEqual([]);
  expect(waiting(account).entries).toEqual([entry]);
});
it("does not apply a pending dose to another patient or an unversioned medicine", async () => {
  const { store, entry, logged } = await medicine();
  await expect(sendEntry(store, "https://another.example/#me", entry)).rejects.toThrow(
    "medicine changed",
  );
  await expect(sendEntry(store, owner, { ...entry, etag: null })).rejects.toThrow(
    "medicine changed",
  );
  expect(await logged()).toEqual([]);
});
it("uses the listed medicine's product and version from a single read", async () => {
  const { store, entry, reads } = await medicine();
  await sendEntry(store, owner, entry);
  expect(reads.filter((path) => path.endsWith("/medications/example.ttl"))).toHaveLength(1);
});
it("sends separate as-needed doses once each", async () => {
  const { store, entry, logged } = await medicine();
  const unscheduled = { ...entry, scheduledAt: null };
  await sendEntry(store, owner, unscheduled);
  await sendEntry(store, owner, unscheduled);
  await sendEntry(store, owner, {
    ...unscheduled,
    id: `dose-${crypto.randomUUID()}`,
    at: "2026-11-01T00:12:00.000Z",
  });
  expect(await logged()).toHaveLength(2);
});
