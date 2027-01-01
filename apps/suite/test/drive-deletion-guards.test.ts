// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra

import { parseRdf } from "@jeswr/fetch-rdf";
import { expect, it, onTestFinished, vi } from "vitest";
import { accessControl, bindAccess, requireAccess } from "../src/apps/drive/lib/client/access";
import { ancestorGuard } from "../src/apps/drive/lib/client/ancestors";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { commitHttp, settleTogether } from "../src/apps/drive/lib/client/commit";
import { protectionLedger } from "../src/apps/drive/lib/client/protection-ledger";
import {
  deleteForever,
  listTrash,
  restoreItems,
  trashItems,
} from "../src/apps/drive/lib/operations/operations";
import {
  addTrashRecord,
  emptyTrashIndex,
  removeTrashRecord,
  serializeTrashIndex,
  trashIndexFrom,
} from "../src/apps/drive/lib/operations/trash-index";
import { aclBody, DRIVE, OWNER, PRIVATE, ROOT, wacPod } from "./drive-wac-pod";

it.each([
  "before restore",
  "during failed index write",
])("does not use or replace another transfer's receipt (%s)", async (when) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const { done } = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
  const entry = done[0];
  if (!entry) throw new Error("Missing Trash entry");
  const marker = new URL("partial.ttl", entry.url).href;
  const receipt = emptyTrashIndex();
  addTrashRecord(receipt, entry);
  receipt.record(entry.url).status = "complete";
  receipt.record(entry.url).leaseOwner = "urn:uuid:another-tab";
  const body = await serializeTrashIndex(receipt);
  const replace = () =>
    pod.pod.fetch(marker, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
  if (when === "before restore") await replace();
  else
    pod.intercept(async (url, init) => {
      if (url !== `${DRIVE}.trash/index.ttl` || init?.method !== "PUT") return undefined;
      await replace();
      return new Response(null, { status: 503 });
    });
  const result = await restoreItems(client, DRIVE, [entry]);
  expect(result.done).toEqual([]);
  expect(result.failed[0]?.error).toMatchObject({ kind: "conflict", url: marker });
  expect(pod.pod.has(source)).toBe(false);
  expect(await (await pod.pod.fetch(entry.url)).text()).toBe("secret contents");
  expect(await (await pod.pod.fetch(marker)).text()).toBe(body);
});

it.each([
  "gone",
  "retargeted",
  "retargeted after deletion",
  "new before purge",
  "new after purge",
])("does not drain or clean up against a different destination receipt (%s)", async (change) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const [entry] = (await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER }))
    .done;
  if (!entry) throw new Error("Missing Trash entry");
  const marker = new URL("partial.ttl", entry.url).href;
  const purge = change.includes("purge");
  const late = change.includes("after");
  const replacement = emptyTrashIndex();
  addTrashRecord(replacement, entry);
  replacement.record(entry.url).status = "complete";
  replacement.record(entry.url).restoredLocation = `${PRIVATE}another`;
  const body = await serializeTrashIndex(replacement);
  // The index is readable. A failed PUT makes the slot's receipt the only destination record.
  if (!purge)
    pod.intercept(async (url, init) =>
      url === index && init?.method === "PUT" ? new Response(null, { status: 503 }) : undefined,
    );
  let changed = false;
  pod.after(async (url, method, response) => {
    if (changed || !response.ok) return response;
    if (late) {
      if (url !== entry.url || method !== "DELETE") return response;
    } else if (purge) {
      if (!url.endsWith("/.access.json") || method !== "GET") return response;
    } else if (
      url !== source ||
      method !== "PUT" ||
      (await (await pod.pod.fetch(source)).text()) !== "secret contents"
    )
      return response;
    if (!purge) expect(pod.pod.has(marker)).toBe(true);
    changed = (
      await pod.pod.fetch(
        marker,
        change === "gone"
          ? { method: "DELETE" }
          : { method: "PUT", headers: { "content-type": "text/turtle" }, body },
      )
    ).ok;
    return response;
  });
  const result = await (purge ? deleteForever : restoreItems)(client, DRIVE, [entry]);
  expect(changed).toBe(true);
  if (!late) {
    expect(pod.calls).not.toContainEqual({ url: entry.url, method: "DELETE" });
    expect(await (await pod.pod.fetch(entry.url)).text()).toBe("secret contents");
  }
  if (change !== "gone") expect(await (await pod.pod.fetch(marker)).text()).toBe(body);
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
});

// Lose only the final index write or its reply. With no slot receipt a later
// listing can only promote a still-pending record to a partial recovery.
async function interruptedMove(receipt: boolean, failure: "refused" | "lost reply" = "refused") {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  onTestFinished(() => {
    warn.mockRestore();
  });
  // Older moves have no slot receipt.
  const write = client.write;
  client.write = async (...args) => {
    if (!receipt && args[0].endsWith("/partial.ttl")) throw new TypeError("Stopped");
    return write(...args);
  };
  if (failure === "lost reply")
    pod.after(async (url, method, response) => {
      if (method === "PUT" && !pod.pod.has(source) && url === index && response.ok)
        throw new TypeError("Connection closed");
      return response;
    });
  else
    pod.intercept(async (url, init) =>
      init?.method === "PUT" && !pod.pod.has(source) && url === index
        ? new Response(null, { status: 503 })
        : undefined,
    );
  const moved = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
  const [entry] = moved.done;
  if (!entry) throw new Error("Expected a moved file");
  expect(moved.warnings).toHaveLength(1);
  const marker = new URL("partial.ttl", entry.url).href;
  pod.intercept(undefined);
  pod.after(undefined);
  client.write = write;
  expect(pod.pod.has(marker)).toBe(receipt);
  pod.calls.length = 0;
  return { client, pod, source, index, entry, marker };
}

async function expiredMove(receipt: boolean) {
  const moved = await interruptedMove(receipt);
  const later = Date.now() + 10 * 60_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(later);
  onTestFinished(() => {
    clock.mockRestore();
  });
  return moved;
}

async function anotherTab(fetch: typeof globalThis.fetch) {
  // Each tab has its own index queue and set of live transfers.
  vi.resetModules();
  const [tab, { createSolidDriveClient: connect }] = await Promise.all([
    import("../src/apps/drive/lib/operations/operations"),
    import("../src/apps/drive/lib/client/client"),
  ]);
  return { tab, other: connect({ storageUrl: ROOT, fetch, webId: OWNER }) };
}

it.each([
  "restore",
  "permanent deletion",
])("allows %s when the original completion reply was lost", async (operation) => {
  const { client, pod, source, index, entry, marker } = await interruptedMove(true, "lost reply");
  const stored = await client.readRdf(index);
  if (!stored) throw new Error("Missing Trash index");
  expect(trashIndexFrom(stored.dataset).record(entry.url).status).toBe("complete");
  const restore = operation === "restore";
  const result = await (restore ? restoreItems : deleteForever)(client, DRIVE, [entry]);
  expect(result.failed).toEqual([]);
  expect(result.done).toHaveLength(1);
  expect(pod.pod.has(source)).toBe(restore);
  if (restore) expect(await (await pod.pod.fetch(source)).text()).toBe("secret contents");
  expect(pod.pod.has(entry.url)).toBe(false);
  expect(pod.pod.has(marker)).toBe(false);
  expect(await listTrash(client, DRIVE)).toEqual([]);
});

it("restores in another tab immediately after listing a receipt-backed move", async () => {
  const { pod, source, index, entry, marker } = await interruptedMove(true);
  const { tab, other } = await anotherTab(pod.fetch);
  const stored = await other.readRdf(index);
  if (!stored) throw new Error("Missing Trash index");
  const pending = trashIndexFrom(stored.dataset).record(entry.url);
  expect(pending.status).toBe("pending");
  expect(pending.leaseUntil?.getTime()).toBeGreaterThan(Date.now());
  const rows = await tab.listTrash(other, DRIVE);
  expect(rows).toMatchObject([{ url: entry.url }]);
  expect(rows[0]?.status).toBeUndefined();
  const result = await tab.restoreItems(other, DRIVE, rows);
  expect(result.failed).toEqual([]);
  expect(result.done).toHaveLength(1);
  expect(await (await pod.pod.fetch(source)).text()).toBe("secret contents");
  expect(pod.pod.has(marker)).toBe(false);
  expect(await tab.listTrash(other, DRIVE)).toEqual([]);
});

it.each([
  "same transfer",
  "complete transfer",
  "changed owner",
  "renewed lease",
  "changed source",
  "changed destination",
  "other status",
  "removed record",
  "removed index",
])("lists only the exact promotion after another tab writes first (%s)", async (change) => {
  const complete = change === "complete transfer";
  const { client, pod, index, entry, marker } = await expiredMove(complete);
  const { tab, other } = await anotherTab(pod.fetch);
  const write = client.write;
  let advanced = false;
  client.write = async (...args) => {
    if (args[0] === index) {
      const promoted = await tab.listTrash(other, DRIVE);
      if (!promoted.length || promoted[0]?.status !== (complete ? undefined : "partial"))
        throw new Error("Expected the other tab to confirm the transfer");
      if (change === "removed index") await other.remove(index);
      else if (!complete && change !== "same transfer") {
        const latest = await other.readRdf(index);
        if (!latest?.etag) throw new Error("Missing Trash index");
        const data = trashIndexFrom(latest.dataset);
        const record = data.record(entry.url);
        if (change === "changed owner") record.leaseOwner = "urn:uuid:another-tab";
        if (change === "renewed lease") record.leaseUntil = new Date(Date.now() + 60_000);
        if (change === "changed source") record.sourceVersions.clear();
        if (change === "changed destination") record.restoredLocation = `${PRIVATE}another`;
        if (change === "other status") record.status = "complete";
        if (change === "removed record") removeTrashRecord(data, entry.url);
        await other.write(
          index,
          await serializeTrashIndex(data),
          { contentType: "text/turtle", ifMatch: latest.etag },
          { kind: "owner-only" },
        );
      }
      advanced = true;
    }
    return write(...args);
  };
  const rows = await listTrash(client, DRIVE);
  expect(advanced).toBe(true);
  if (change === "same transfer")
    expect(rows).toMatchObject([{ url: entry.url, status: "partial", remaining: [entry.url] }]);
  else if (complete) {
    expect(rows).toMatchObject([{ url: entry.url }]);
    expect(rows[0]?.status).toBeUndefined();
  } else expect(rows).toEqual([]);
  expect(pod.calls).not.toContainEqual({ url: marker, method: "PUT" });
  expect(pod.pod.has(entry.url)).toBe(true);
});

it.each([
  "restore",
  "permanent deletion",
])("rechecks ownership after a confirmed promotion before %s", async (operation) => {
  const { client, pod, source, index, entry, marker } = await expiredMove(false);
  const { other } = await anotherTab(pod.fetch);
  let lost = false;
  let changed = false;
  pod.after(async (url, method, response) => {
    if (url !== index || !response.ok) return response;
    if (!lost && method === "PUT") {
      lost = true;
      throw new TypeError("Connection closed");
    }
    if (lost && !changed && method === "GET") {
      // The reply confirms this promotion, but a new transfer starts while it is in flight.
      changed = true;
      const latest = await other.readRdf(index);
      if (!latest?.etag) throw new Error("Missing Trash index");
      const data = trashIndexFrom(latest.dataset);
      data.record(entry.url).leaseOwner = "urn:uuid:new-owner";
      await other.write(
        index,
        await serializeTrashIndex(data),
        {
          contentType: "text/turtle",
          ifMatch: latest.etag,
        },
        { kind: "owner-only" },
      );
    }
    return response;
  });
  const result = await (operation === "restore" ? restoreItems : deleteForever)(client, DRIVE, [
    entry,
  ]);
  expect(changed).toBe(true);
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
  const current = await other.readRdf(index);
  if (!current) throw new Error("Missing Trash index");
  expect(trashIndexFrom(current.dataset).record(entry.url).leaseOwner).toBe("urn:uuid:new-owner");
  expect(pod.pod.has(source)).toBe(false);
  expect(await (await pod.pod.fetch(entry.url)).text()).toBe("secret contents");
  expect(pod.calls).not.toContainEqual({ url: marker, method: "PUT" });
  expect(pod.calls).not.toContainEqual({ url: entry.url, method: "DELETE" });
});

it.each(["pending", "unreadable"])("keeps a receipt while the index is still %s", async (state) => {
  const { client, pod, index, entry, marker } = await expiredMove(false);
  let refused = false;
  let checked = false;
  pod.intercept(async (url, init) => {
    if (url !== index) return;
    if (init?.method === "PUT") {
      refused = true;
      return new Response(null, { status: 503 });
    }
    if (refused && (init?.method ?? "GET") === "GET") {
      checked = true;
      if (state === "unreadable") return new Response(null, { status: 503 });
    }
  });
  expect(await listTrash(client, DRIVE)).toMatchObject([{ url: entry.url, status: "partial" }]);
  expect(checked).toBe(true);
  expect(pod.pod.has(marker)).toBe(true);
});

it.each([
  true,
  false,
])("restores after storage confirms a promotion whose reply was lost (receipt %s)", async (receipt) => {
  const { client, pod, source, index, entry, marker } = await expiredMove(receipt);
  let lost = false;
  pod.after(async (url, method, response) => {
    if (!lost && url === index && method === "PUT" && response.ok) {
      lost = true;
      throw new TypeError("Connection closed");
    }
    return response;
  });
  const restored = await restoreItems(client, DRIVE, [entry]);
  expect(lost).toBe(true);
  expect(restored.failed).toEqual([]);
  expect(restored.done).toHaveLength(1);
  expect(await (await pod.pod.fetch(source)).text()).toBe("secret contents");
  expect(await listTrash(client, DRIVE)).toEqual([]);
  expect(pod.calls).not.toContainEqual({ url: marker, method: "PUT" });
});

it.each([
  "before the restore intent",
  "after the restore intent",
  "before permanent deletion",
  "after restoring",
  "after deleting forever",
  "while listing a missing file",
])("preserves another tab's Trash record when it takes over %s", async (when) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const [entry] = (await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER }))
    .done;
  if (!entry) throw new Error("Missing Trash entry");
  const listing = when === "while listing a missing file";
  const purge = when === "before permanent deletion" || when === "after deleting forever";
  const finished = when === "after restoring" || when === "after deleting forever";
  if (listing) await pod.pod.fetch(entry.url, { method: "DELETE" });
  let replaced = "";
  pod.after(async (url, method, response) => {
    if (replaced) return response;
    if (listing) {
      if (url !== entry.url || response.status !== 404) return response;
    } else if (finished) {
      if (url !== entry.url || method !== "DELETE" || !response.ok) return response;
    } else if (purge) {
      if (!url.endsWith("/.access.json") || method !== "GET") return response;
    } else if (url !== index || method !== (when === "before the restore intent" ? "GET" : "PUT"))
      return response;
    const data = trashIndexFrom(
      await parseRdf(await (await pod.pod.fetch(index)).text(), "text/turtle"),
    );
    const record = data.record(entry.url);
    record.leaseOwner = "urn:uuid:other-tab";
    record.leaseUntil = new Date(Date.now() + 60_000);
    record.status = "pending";
    record.restoredLocation = undefined;
    replaced = await serializeTrashIndex(data);
    await pod.pod.fetch(index, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: replaced,
    });
    return response;
  });
  const requireOtherRecord = async () => {
    expect(replaced).not.toBe("");
    const stored = await (await pod.pod.fetch(index)).text();
    const data = trashIndexFrom(await parseRdf(stored, "text/turtle"));
    expect(data.record(entry.url).leaseOwner).toBe("urn:uuid:other-tab");
    expect(stored).toBe(replaced);
  };
  if (listing) {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await listTrash(client, DRIVE)).toEqual([]);
    await requireOtherRecord();
    expect(warning).toHaveBeenCalled();
  } else {
    const result = await (purge ? deleteForever : restoreItems)(client, DRIVE, [entry]);
    await requireOtherRecord();
    expect(result.done).toHaveLength(finished ? 1 : 0);
    if (finished) expect(result.warnings).toMatchObject([{ kind: "trash-index-persistence" }]);
    else {
      expect(result.failed[0]?.error).toMatchObject({ kind: "invalid-trash-record" });
      expect(await (await pod.pod.fetch(entry.url)).text()).toBe("secret contents");
      expect(pod.pod.has(source)).toBe(false);
      expect(pod.pod.has(new URL("partial.ttl", entry.url).href)).toBe(false);
    }
  }
});

it.each([
  "restore",
  "purge",
])("keeps the file if the index disappears before %s", async (action) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const [entry] = (
    await trashItems(client, DRIVE, [await client.stat(`${PRIVATE}secret`)], { webId: OWNER })
  ).done;
  if (!entry) throw new Error("Missing Trash entry");
  let removed = false;
  pod.after(async (url, method, response) => {
    if (!removed && url.endsWith("/.access.json") && method === "GET") {
      const result = await pod.pod.fetch(`${DRIVE}.trash/index.ttl`, { method: "DELETE" });
      removed = result.ok;
    }
    return response;
  });
  const result = await (action === "purge" ? deleteForever : restoreItems)(client, DRIVE, [entry]);
  expect(removed).toBe(true);
  expect(result.done).toEqual([]);
  expect(result.failed[0]?.error).toMatchObject({ kind: "invalid-trash-record" });
  expect(pod.calls).not.toContainEqual({ url: entry.url, method: "DELETE" });
  expect(await (await pod.pod.fetch(entry.url)).text()).toBe("secret contents");
});

it.each([
  "restore",
  "purge",
])("accepts removal already reconciled by a refresh during %s", async (action) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const [entry] = (
    await trashItems(client, DRIVE, [await client.stat(`${PRIVATE}secret`)], { webId: OWNER })
  ).done;
  if (!entry) throw new Error("Missing Trash entry");
  let refreshed = false;
  let rewrites = 0;
  pod.after(async (url, method, response) => {
    if (url === entry.url && method === "DELETE" && response.ok) {
      expect(await listTrash(client, DRIVE)).toEqual([]);
      refreshed = true;
    }
    if (refreshed && url === `${DRIVE}.trash/index.ttl` && method === "PUT") rewrites++;
    return response;
  });
  const result = await (action === "purge" ? deleteForever : restoreItems)(client, DRIVE, [entry]);
  expect(refreshed).toBe(true);
  expect(result.done).toHaveLength(1);
  expect(result.warnings).toBeUndefined();
  expect(rewrites).toBe(0);
});

it("skips heartbeats before a recorded intent and never queues renewals behind a slow one", async () => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const { prepareTrash, write, readRdf } = client;
  const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let moving = false;
  let reads = 0;
  let early = 0;
  let writes = 0;
  client.prepareTrash = async function (...args) {
    await vi.advanceTimersByTimeAsync(15_000);
    early = pod.calls.filter(({ url }) => url === index).length;
    return prepareTrash.apply(this, args);
  };
  client.readRdf = async function (url, ...args) {
    if (moving && url === index) reads++;
    return readRdf.call(this, url, ...args);
  };
  client.write = async function (url, ...args) {
    if (moving && url === index) {
      started.resolve();
      await release.promise;
      const result = await write.call(this, url, ...args);
      writes++;
      return result;
    }
    return write.call(this, url, ...args);
  };
  client.move = async () => {
    moving = true;
    await vi.advanceTimersByTimeAsync(15_000);
    await started.promise;
    await vi.advanceTimersByTimeAsync(60_000);
    release.resolve();
    throw new Error("Transfer stopped");
  };
  try {
    const result = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
    expect(result.done).toEqual([]);
    expect(early).toBe(0);
    expect(reads).toBe(1);
    // The one renewal, which nobody else overtook, still counts although it took a minute.
    expect(writes).toBe(1);
    expect(pod.pod.has(source)).toBe(true);
  } finally {
    release.resolve();
    warning.mockRestore();
    vi.useRealTimers();
  }
});

it("a renewal that comes due during a deletion waits, and never spoils that deletion", async () => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const item = await client.stat(source);
  const { move } = client;
  let intents = 0;
  let writes = 0;
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  client.move = async function (from, to, policy, options) {
    const read = options?.beforeDelete;
    return move.call(this, from, to, policy, {
      ...options,
      beforeDelete: async () => {
        const intent = await read?.();
        intents++;
        const before = pod.calls.filter(({ url, method }) => url === index && method === "PUT");
        // The beat falls between reading the intent and the DELETE that depends on it.
        await vi.advanceTimersByTimeAsync(15_000);
        const after = pod.calls.filter(({ url, method }) => url === index && method === "PUT");
        writes += after.length - before.length;
        return intent as never;
      },
    });
  };
  try {
    const result = await trashItems(client, DRIVE, [item], { webId: OWNER });
    expect(result.failed).toEqual([]);
    expect(result.done).toHaveLength(1);
    expect(pod.pod.has(source)).toBe(false);
    expect(intents).toBeGreaterThan(1);
    expect(writes).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  "taken over while it was expired",
  "shortened",
  "extended",
  "replaced",
])("a heartbeat cannot rewrite a Trash intent that was %s", async (change) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const move = client.move;
  const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  let observed: number | undefined;
  let expected: number | undefined;
  client.move = async function (from, to, policy, options) {
    const current = await this.readRdf(index);
    if (!current) throw new Error("Missing intent");
    const intent = trashIndexFrom(current.dataset);
    const pending = intent.record(to);
    const until = (pending.leaseUntil as Date).getTime();
    if (change === "taken over while it was expired") {
      vi.setSystemTime(until + 1000);
      // Another tab settled it, and could only leave its receipt beside the copy.
      intent.record(to).status = "partial";
      await pod.pod.fetch(new URL("partial.ttl", to).href, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await serializeTrashIndex(intent),
      });
    } else if (change === "replaced") pending.sourceVersions.clear();
    else pending.leaseUntil = new Date(until + (change === "extended" ? 120_000 : -15_000));
    if (change !== "taken over while it was expired")
      await pod.pod.fetch(index, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await serializeTrashIndex(intent),
      });
    expected = pending.leaseUntil?.getTime();
    await vi.advanceTimersByTimeAsync(15_000);
    try {
      return await move.call(this, from, to, policy, options);
    } finally {
      const fresh = await this.readRdf(index);
      if (fresh) observed = trashIndexFrom(fresh.dataset).record(to).leaseUntil?.getTime();
    }
  };
  try {
    const result = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
    expect(expected).toBeDefined();
    expect(result.done).toHaveLength(change === "extended" ? 1 : 0);
    expect(pod.pod.has(source)).toBe(change !== "extended");
    expect(observed).toBe(expected);
    if (change !== "extended") expect(warning).toHaveBeenCalled();
  } finally {
    warning.mockRestore();
    vi.useRealTimers();
  }
});

// A renewal used to be refused once the lease had run out, so the whole folder was copied and then
// nothing was deleted, at every try.
it("finishes a move to Trash after the device slept past its lease", async () => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const source = `${PRIVATE}secret`;
  const move = client.move;
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  client.move = async function (...args) {
    vi.setSystemTime(Date.now() + 10 * 60_000);
    return move.apply(this, args);
  };
  try {
    const result = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
    expect(result.failed).toEqual([]);
    expect(result.done).toHaveLength(1);
    expect(pod.pod.has(source)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  "before container archive",
  "different source version",
  "different pairing",
  "shorter lease",
  "lost lease after DELETE",
  "changed archive",
  "unlisted record",
  "before DELETE",
  "after DELETE",
  "after final index read",
])("does not adopt or settle a replaced pending record (%s)", async (when) => {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const index = `${DRIVE}.trash/index.ttl`;
  const source = when === "before container archive" ? PRIVATE : `${PRIVATE}secret`;
  const afterDelete = when.endsWith("after DELETE") || when === "after final index read";
  let replaced = "";
  let deleted = false;
  let copy = "";
  pod.after(async (url, method, response) => {
    if (url === source && method === "DELETE" && response.ok) deleted = true;
    if (replaced) return response;
    if (when === "before container archive") {
      if (url !== index || method !== "PUT") return response;
    } else if (afterDelete) {
      if (!deleted || (when === "after final index read" && (url !== index || method !== "GET")))
        return response;
    } else {
      if (method !== "PUT" || !url.endsWith("/secret") || url === source) return response;
      if (!(await (await pod.pod.fetch(url)).text())) return response;
    }
    const body = await (await pod.pod.fetch(index)).text();
    if (!body) return response;
    const data = trashIndexFrom(await parseRdf(body, "text/turtle"));
    const record = data.records[0];
    if (!record) throw new Error("Expected pending Trash record");
    copy = record.value;
    if (when === "different source version") record.sourceVersions.clear();
    else if (when === "different pairing") record.pairedWith = `${PRIVATE}wrong`;
    else if (when === "shorter lease")
      record.leaseUntil = new Date((record.leaseUntil as Date).getTime() - 15_000);
    else if (when === "lost lease after DELETE") record.leaseUntil = undefined;
    else if (when === "changed archive") record.containerAcls = "{}";
    else if (when === "unlisted record") record.types.clear();
    else record.leaseOwner = "urn:uuid:another-tab";
    replaced = await serializeTrashIndex(data);
    await pod.pod.fetch(index, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: replaced,
    });
    return response;
  });
  const result = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
  expect(replaced).not.toBe("");
  expect(deleted).toBe(afterDelete);
  expect(result.done).toHaveLength(afterDelete ? 1 : 0);
  expect(result.failed).toHaveLength(afterDelete ? 0 : 1);
  expect(pod.pod.has(source)).toBe(!afterDelete);
  if (afterDelete) {
    expect(result.warnings).toMatchObject([{ kind: "trash-index-persistence" }]);
    if (when === "lost lease after DELETE") {
      expect(await (await pod.pod.fetch(index)).text()).toBe(replaced);
      expect(await listTrash(client, DRIVE)).toMatchObject([{ status: "partial", url: copy }]);
      return;
    }
    expect(await listTrash(client, DRIVE)).toEqual([]);
    expect(await (await pod.pod.fetch(copy)).text()).toBe("secret contents");
  }
  expect(await (await pod.pod.fetch(index)).text()).toBe(replaced);
});

it.each([
  ['"first"', '"second"'],
  ['"present"', null],
  [null, '"present"'],
])("refuses contradictory policy guards %s and %s before asking the server", async (first, second) => {
  const url = `${PRIVATE}.policy`;
  const http = vi.fn<typeof fetch>();
  await expect(
    commitHttp({
      url: PRIVATE,
      http,
      init: { method: "DELETE", headers: { "if-match": '"1"' } },
      verifyHeaders: () => undefined,
      policyGuards: [first, second].map((etag) => ({ url, etag, verifyHeaders: () => undefined })),
      response: async () => undefined,
      error: (status, url) => new Error(`${status} ${url}`),
    }),
  ).rejects.toThrow(`412 ${url}`);
  expect(http).not.toHaveBeenCalled();
});

it.each([
  "target",
  "survivor",
  "protected file",
  "parent link",
])("rejects a contradictory %s even if the server could satisfy the reads in sequence", async (part) => {
  const http = vi.fn<typeof fetch>(async (_url, init) => {
    const headers = new Headers(init?.headers);
    if (headers.has("if-none-match")) return new Response(null, { status: 404 });
    return new Response(null, { headers: { etag: headers.get("if-match") ?? '"old"' } });
  });
  const error = (status: number, url: string) => new Error(`${status} ${url}`);
  const url = part === "target" ? PRIVATE : `${PRIVATE}other`;
  const verifyHeaders = () => undefined;
  const first = { url, etag: '"old"', verifyHeaders };
  const second = { ...first, etag: '"new"' };
  await expect(
    commitHttp({
      url: PRIVATE,
      http,
      error,
      verifyHeaders,
      init: { method: "DELETE", headers: { "if-match": '"new"' } },
      policyGuards:
        part === "parent link"
          ? [
              { url, etag: null },
              { ...first, url: `${url}.acl`, inheritedFrom: [first] },
            ]
          : [first],
      finalIdentities: part === "survivor" ? [{ ...second, http, error }] : [],
      resourceGuards: part === "protected file" ? [second] : [],
      response: async () => {},
    }),
  ).rejects.toThrow(`412 ${url}`);
  expect(http).not.toHaveBeenCalled();
});

it("checks thousands of captures of the same inherited policy without recursive calls", async () => {
  const http = vi.fn<typeof fetch>(async () => new Response(null, { headers: { etag: '"1"' } }));
  let checks = 0;
  await commitHttp({
    url: PRIVATE,
    http,
    verifyHeaders: () => undefined,
    init: { method: "DELETE", headers: { "if-match": '"1"' } },
    policyGuards: Array.from({ length: 20000 }, () => ({
      url: `${PRIVATE}.policy`,
      etag: '"1"',
      verifyHeaders: () => {
        checks++;
        return undefined;
      },
    })),
    error: (status) => new Error(String(status)),
    response: async () => {},
  });
  expect(checks).toBe(20000);
  expect(http).toHaveBeenCalledTimes(3);
});

it("waits for every positive guard, including the last batch, before testing absence", async () => {
  const calls: string[] = [];
  const guards = Array.from({ length: 10 }, (_, i) => ({
    url: `${ROOT}positive-${i}`,
    etag: '"1"',
    verifyHeaders: () => undefined,
  }));
  const absent = `${ROOT}absent`;
  let exists = false;
  const http: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method} ${url}`);
    if (url === absent) {
      expect(new Headers(init?.headers).get("if-none-match")).toBe("*");
      return new Response(null, { status: exists ? 304 : 404 });
    }
    if (url.endsWith("positive-9")) {
      await Promise.resolve();
      exists = true;
    }
    return new Response(null, { headers: { etag: '"1"' } });
  };
  await expect(
    commitHttp({
      url: PRIVATE,
      http,
      init: { method: "DELETE", headers: { "if-match": '"1"' } },
      verifyHeaders: () => undefined,
      policyGuards: [{ url: absent, etag: null }, ...guards],
      response: async () => undefined,
      error: (status, url) => new Error(`${status} ${url}`),
    }),
  ).rejects.toThrow(`412 ${absent}`);
  expect(calls).toEqual([...guards.map(({ url }) => `HEAD ${url}`), `HEAD ${absent}`]);
});

it("does not send bytes if an intermediate folder gets rules while the governing policy is checked", async () => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const file = `${folder}notes.txt`;
  await pod.pod.fetch(folder, { method: "PUT", body: "" });
  await pod.pod.fetch(file, { method: "PUT", body: "old text" });
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const selected = await client.stat(file);
  const widened = await aclBody(folder, true);
  let changed = false;
  pod.intercept(async (url, init) => {
    if (
      !changed &&
      url === `${PRIVATE}.policy` &&
      init?.method === "HEAD" &&
      new Headers(init.headers).has("if-match")
    ) {
      await Promise.resolve();
      pod.policies.set(`${folder}.policy`, widened);
      changed = true;
    }
    return undefined;
  });
  await expect(
    client.write(
      file,
      "secret contents",
      { contentType: "text/plain", ifMatch: selected.etag as string },
      { kind: "protect-ancestors" },
    ),
  ).rejects.toThrow();
  expect(changed).toBe(true);
  expect(pod.calls).not.toContainEqual({ method: "PUT", url: file });
  expect(await (await pod.pod.fetch(file)).text()).toBe("old text");
});

it("keeps the absence of each intervening policy with a file's inherited rules", async () => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const file = `${folder}file`;
  await pod.pod.fetch(folder, { method: "PUT", body: "" });
  await pod.pod.fetch(file, { method: "PUT", body: "hello" });
  const access = accessControl(pod.fetch, ROOT);
  const bound = await bindAccess(access, file, file);
  expect(bound.identities).toContainEqual({ url: `${folder}.policy`, etag: null });
  pod.endpoints.set(folder, `${folder}other.policy`);
  await expect(bound.recheck()).rejects.toMatchObject({ kind: "private-access-unavailable" });
});

it.each([
  "same 404",
  "same 404 without a link",
  "folder appeared",
  "link changed",
  "link appeared",
  "unreadable",
])("checks a missing parent and its discovery after the governing policy (%s)", async (change) => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const file = `${folder}file`;
  await pod.pod.fetch(folder, { method: "PUT", body: "" });
  await pod.pod.fetch(file, { method: "PUT", body: "keep me" });
  const etag = (await pod.pod.fetch(file, { method: "HEAD" })).headers.get("etag") as string;
  let policyChecked = false;
  let parentChecked = false;
  pod.intercept(async (url, init) => {
    const headers = new Headers(init?.headers);
    if (url === `${PRIVATE}.policy` && init?.method === "HEAD" && headers.has("if-match"))
      policyChecked = true;
    if (url !== folder) return;
    const final = headers.get("if-none-match") === "*";
    if (final) {
      parentChecked = policyChecked;
      if (change === "folder appeared") return new Response(null);
      if (change === "unreadable") return new Response(null, { status: 503 });
    }
    const link = change !== "same 404 without a link" && (change !== "link appeared" || final);
    const acl = final && change === "link changed" ? "other.policy" : ".policy";
    return new Response(null, {
      status: 404,
      headers: link ? { link: `<${folder}${acl}>; rel="acl"` } : {},
    });
  });
  const binding = await bindAccess(accessControl(pod.fetch, ROOT), file, file);
  const committing = commitHttp({
    url: file,
    http: pod.fetch,
    init: { method: "DELETE", headers: { "if-match": etag } },
    verifyHeaders: (headers) => {
      binding.verifyEndpoint(file, headers);
    },
    policyGuards: binding.identities,
    rechecks: [() => binding.recheck()],
    response: async (response) => response.ok,
    error: (status, url) => new Error(`${status} ${url}`),
  });
  if (change.startsWith("same")) {
    await expect(committing).resolves.toBe(true);
    expect(pod.pod.has(file)).toBe(false);
  } else {
    await expect(committing).rejects.toThrow();
    expect(pod.calls).not.toContainEqual({ method: "DELETE", url: file });
    expect(await (await pod.pod.fetch(file)).text()).toBe("keep me");
  }
  expect(parentChecked).toBe(true);
});

it("stops on the first recheck if an absent parent has appeared with the same ACL link", async () => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const file = `${folder}file`;
  const binding = await bindAccess(accessControl(pod.fetch, ROOT), file, file);
  await pod.pod.fetch(folder, { method: "PUT", body: "" });
  await expect(binding.recheck()).rejects.toMatchObject({ kind: "private-access-unavailable" });
});

it("waits out a speculative ACL read when the protected item's HEAD fails", async () => {
  const pod = await wacPod();
  const access = accessControl(pod.fetch, ROOT);
  const policy = requireAccess(await access.effective(PRIVATE), PRIVATE);
  const failed = new Error("lost the folder");
  let ended = false;
  pod.intercept(async (url, init) => {
    if (url === PRIVATE && init?.method === "HEAD") throw failed;
    if (url === policy.url) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      ended = true;
    }
    return undefined;
  });
  await expect(
    access.install(policy, PRIVATE, PRIVATE, {
      identity: { url: PRIVATE, etag: '"1"' },
      knownAcl: policy.url,
      expectedAcl: policy,
    }),
  ).rejects.toBe(failed);
  expect(ended).toBe(true);
  expect(pod.calls.some(({ method }) => method === "PUT")).toBe(false);
});

it("a rejected speculative ancestor is drained when a nearer ACL has appeared", async () => {
  const pod = await wacPod();
  const access = accessControl(pod.fetch, ROOT);
  const file = `${PRIVATE}secret`;
  expect((await access.effective(file)).status).toBe("known");
  pod.policies.set(`${file}.policy`, await aclBody(file));
  let failed = false;
  pod.intercept(async (url) => {
    if (url === PRIVATE) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      failed = true;
      throw new Error("no longer needed");
    }
    return undefined;
  });
  expect(requireAccess(await access.effective(file), file).url).toBe(`${file}.policy`);
  expect(failed).toBe(true);
});

it("reads a shared absent policy once per speculative walk and waits for it", async () => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const file = `${folder}file`;
  await pod.pod.fetch(folder, { method: "PUT", body: "" });
  await pod.pod.fetch(file, { method: "PUT", body: "hello" });
  const same = `${folder}shared.policy`;
  pod.endpoints.set(file, same);
  pod.endpoints.set(folder, same);
  const access = accessControl(pod.fetch, ROOT);
  expect(requireAccess(await access.effective(file), file).url).toBe(`${PRIVATE}.policy`);
  let begun = 0;
  let ended = 0;
  pod.intercept(async (url) => {
    if (url === same) {
      begun++;
      await new Promise((resolve) => setTimeout(resolve, 0));
      ended++;
    }
    return undefined;
  });
  expect(requireAccess(await access.effective(file), file).url).toBe(`${PRIVATE}.policy`);
  expect([begun, ended]).toEqual([1, 1]);
});

it("a synchronous transport error is unknown access and does not escape the walk", async () => {
  const failure = new TypeError("offline");
  const access = accessControl(() => {
    throw failure;
  }, ROOT);
  await expect(access.effective(PRIVATE)).resolves.toEqual({ status: "unknown", cause: failure });
});

it("even a synchronous check failure waits for earlier reads before returning", async () => {
  const finished = vi.fn();
  await expect(
    settleTogether([0, 1], (item) => {
      if (item) throw new Error("failed immediately");
      return new Promise<void>((resolve) =>
        setTimeout(() => {
          finished();
          resolve();
        }, 0),
      );
    }),
  ).rejects.toThrow("failed immediately");
  expect(finished).toHaveBeenCalledOnce();
});

it("does not start a speculative read outside this storage", async () => {
  const pod = await wacPod();
  const access = accessControl(pod.fetch, ROOT);
  const policy = requireAccess(await access.effective(PRIVATE), PRIVATE);
  const knownAcl = "https://other.example/foreign.policy";
  await expect(
    access.install(policy, PRIVATE, PRIVATE, {
      identity: { url: PRIVATE, etag: '"1"' },
      knownAcl,
      expectedAcl: policy,
    }),
  ).rejects.toThrow();
  expect(pod.calls.some(({ url }) => url === knownAcl)).toBe(false);
});

it.each([
  true,
  false,
])("only shares the same read-only ancestor check in one client (same %s)", async (same) => {
  const guard = (refuse: boolean) => {
    const http = vi.fn<typeof globalThis.fetch>(
      async (input) =>
        new Response(null, { status: refuse && String(input) === DRIVE ? 403 : 200 }),
    );
    const client = ancestorGuard({
      http,
      storageUrl: ROOT,
      access: accessControl(http, ROOT),
      readRdf: vi.fn(),
      putFolder: vi.fn(),
      error: () => new Error("refused"),
      owner: () => OWNER,
      deleteVersion: vi.fn(),
      onVersion: vi.fn(),
    });
    return { client, checks: () => http.mock.calls.filter(([input]) => String(input) === DRIVE) };
  };
  const first = guard(false);
  const next = same ? first : guard(true);
  const results = await Promise.allSettled([
    first.client.guard(`${PRIVATE}one`, true),
    next.client.guard(`${PRIVATE}two`, true),
  ]);
  expect(first.checks()).toHaveLength(1);
  expect(next.checks()).toHaveLength(1);
  expect(results.map(({ status }) => status)).toEqual([
    "fulfilled",
    same ? "fulfilled" : "rejected",
  ]);
});

it("a repair recorded while waiting for an ancestor lock cannot run in the parallel read pass", async () => {
  const pod = await wacPod();
  const ledger = protectionLedger(pod.fetch);
  const folder = `${PRIVATE}nested/`;
  const target = `${folder}notes.txt`;
  await pod.pod.fetch(folder, { method: "PUT", body: "" });
  const requirement = {
    acl: `${folder}.policy`,
    ownAcl: { url: `${folder}.policy`, etag: null },
    from: folder,
    etag: (await pod.pod.fetch(folder, { method: "HEAD" })).headers.get("etag") as string,
    turtle: await aclBody(folder),
  };
  let changed = false;
  const request = navigator.locks.request.bind(navigator.locks);
  const spy = vi
    .spyOn(navigator.locks, "request")
    .mockImplementation(async (...args: Parameters<typeof request>) => {
      if (!changed && args[0] === `solid-drive:ancestor:${folder}`) {
        changed = true;
        await ledger.set(folder, requirement);
      }
      return request(...args);
    });
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  try {
    await expect(
      client.write(
        target,
        "secret contents",
        { contentType: "text/plain", ifNoneMatch: "*" },
        { kind: "protect-ancestors" },
      ),
    ).rejects.toMatchObject({ kind: "private-access-unavailable" });
  } finally {
    spy.mockRestore();
  }
  expect(changed).toBe(true);
  expect(await ledger.get(folder)).toEqual(requirement);
  expect(pod.calls.some(({ method }) => method === "PUT")).toBe(false);
  // The next pass must recognize the pending requirement and repair it in order.
  await client.write(
    target,
    "secret contents",
    { contentType: "text/plain", ifNoneMatch: "*" },
    { kind: "protect-ancestors" },
  );
  expect(await ledger.get(folder)).toBeUndefined();
  expect(pod.pod.has(target)).toBe(true);
});

it.each([
  "index",
  "archive",
  "intermediate ACL",
])("does not delete the original if the %s changes while checking the copy", async (change) => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const source = `${folder}budget.txt`;
  const index = `${DRIVE}.trash/index.ttl`;
  await pod.pod.fetch(source, { method: "PUT", body: "secret contents" });
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const shared = await aclBody(folder, true);
  let copy = "";
  let archive = "";
  let checks = 0;
  let changed = false;
  pod.intercept(async (url, init) => {
    if (init?.method === "PUT" && init.body) {
      if (url.endsWith("/.access.json")) archive = url;
      if (url.endsWith("/budget.txt")) copy = url;
    }
    if (url === index && (!init?.method || init.method === "GET") && copy) checks++;
    if (
      checks === 2 &&
      !changed &&
      url === copy &&
      init?.method === "HEAD" &&
      new Headers(init.headers).has("if-match")
    ) {
      changed = true;
      if (change === "intermediate ACL") pod.policies.set(`${folder}.policy`, shared);
      else await pod.pod.fetch(change === "index" ? index : archive, { method: "DELETE" });
    }
    return undefined;
  });
  const result = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
  expect(copy).not.toBe("");
  expect(archive).not.toBe("");
  expect(changed).toBe(true);
  expect(pod.calls).not.toContainEqual({ method: "DELETE", url: source });
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
  expect(await (await pod.pod.fetch(source)).text()).toBe("secret contents");
});

it.each([
  "missing validator",
  "weak validator",
  "missing discovery",
  "expired lease",
  "expiry at final source check",
])("refuses a late Trash intent with %s before deleting anything", async (change) => {
  const pod = await wacPod();
  const source = `${PRIVATE}secret`;
  const index = `${DRIVE}.trash/index.ttl`;
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  let copied = false;
  let inspected = false;
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const read = client.readRdf;
  client.readRdf = async (url) => {
    const result = await read(url);
    if (!copied || url !== index || !result) return result;
    inspected = true;
    const { etag, verifyHeaders, ...rest } = result;
    if (change === "missing discovery") return { ...rest, etag: etag as string };
    if (change === "weak validator") return { ...result, etag: 'W/"v1"' };
    if (change === "missing validator") return rest;
    return result;
  };
  pod.intercept(async (url, init) => {
    if (url.endsWith("/secret") && init?.method === "PUT" && init.body) copied = true;
    if (
      inspected &&
      ((change === "expired lease" && url === index) ||
        (change === "expiry at final source check" && url === source)) &&
      init?.method === "HEAD" &&
      new Headers(init.headers).has("if-match")
    )
      now += 61000;
    return undefined;
  });
  try {
    const outcome = await trashItems(client, DRIVE, [await client.stat(source)], { webId: OWNER });
    expect(inspected).toBe(true);
    expect(outcome.done).toHaveLength(0);
    expect(outcome.failed).toHaveLength(1);
    expect(pod.calls).not.toContainEqual({ url: source, method: "DELETE" });
    expect(pod.pod.has(source)).toBe(true);
  } finally {
    clock.mockRestore();
  }
});

it.each([
  "governing",
  "intervening",
  "unreadable",
])("does not send bytes if the %s folder's ACL discovery changes after checking the old policy", async (where) => {
  const pod = await wacPod();
  const folder = `${PRIVATE}nested/`;
  const changed = where === "governing" ? PRIVATE : folder;
  const file = `${folder}notes.txt`;
  await pod.pod.fetch(file, { method: "PUT", body: "old text" });
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  const selected = await client.stat(file);
  const endpoint = `${changed}other.policy`;
  pod.policies.set(endpoint, await aclBody(changed, true));
  let switched = false;
  pod.intercept(async (url, init) => {
    if (
      url === `${PRIVATE}.policy` &&
      init?.method === "HEAD" &&
      new Headers(init.headers).has("if-match")
    ) {
      await Promise.resolve();
      switched = true;
      if (where !== "unreadable") pod.endpoints.set(changed, endpoint);
    }
    if (switched && where === "unreadable" && url === changed)
      return new Response(null, { status: 503 });
  });
  await expect(
    client.write(
      file,
      "secret contents",
      { contentType: "text/plain", ifMatch: selected.etag as string },
      { kind: "protect-ancestors" },
    ),
  ).rejects.toThrow();
  expect(switched).toBe(true);
  expect(pod.calls).not.toContainEqual({ method: "PUT", url: file });
  expect(await (await pod.pod.fetch(file)).text()).toBe("old text");
});
