// AUTHORED-BY Codex GPT-6

import { parseRdf } from "@jeswr/fetch-rdf";
import { expect, it, vi } from "vitest";
import { accessControl, bindAccess, requireAccess } from "../src/apps/drive/lib/client/access";
import { ancestorGuard } from "../src/apps/drive/lib/client/ancestors";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { commitHttp, settleTogether } from "../src/apps/drive/lib/client/commit";
import { protectionLedger } from "../src/apps/drive/lib/client/protection-ledger";
import { listTrash, restoreItems, trashItems } from "../src/apps/drive/lib/operations/operations";
import {
  addTrashRecord,
  emptyTrashIndex,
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
  "before container archive",
  "different source version",
  "different pairing",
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
  const afterDelete = when === "after DELETE" || when === "after final index read";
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
