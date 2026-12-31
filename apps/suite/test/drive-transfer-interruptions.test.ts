// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSolidDriveClient,
  DrivePartialFailureError,
} from "../src/apps/drive/lib/client/client";
import { listTrash, restoreItems, trashItems } from "../src/apps/drive/lib/operations/operations";
import {
  addTrashRecord,
  emptyTrashIndex,
  serializeTrashIndex,
  trashIndexFrom,
} from "../src/apps/drive/lib/operations/trash-index";
import {
  ACL,
  aclBody,
  aclClauses,
  DRIVE,
  OWNER,
  PRIVATE,
  ROOT,
  turtle,
  wacPod,
} from "./drive-wac-pod";

const TO = `${DRIVE}moved/`;
const INDEX = `${DRIVE}.trash/index.ttl`;
const other = "urn:uuid:other-tab";
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function fixture(weak: boolean) {
  const pod = await wacPod();
  const put = (url: string, body: string, contentType = "text/plain") =>
    pod.pod.fetch(url, { method: "PUT", body, headers: { "content-type": contentType } });
  for (const name of ["a", "b"]) await put(`${PRIVATE}${name}`, name);
  let signedIn = true;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (!signedIn) throw new Error("Sign in to continue");
    const url = String(input);
    // Even an edited file or ACL has the same weak tag. It can never pass If-Match.
    const constant = weak && !url.endsWith("/");
    if (constant && new Headers(init?.headers).has("if-match"))
      return new Response(null, { status: 412 });
    const response = await pod.fetch(input, init);
    if (constant && response.ok) response.headers.set("etag", 'W/"unchanged"');
    return response;
  };
  const open = () => createSolidDriveClient({ storageUrl: ROOT, webId: OWNER, fetch });
  const client = open();
  const index = async () =>
    trashIndexFrom(
      await parseRdf(await (await pod.pod.fetch(INDEX)).text(), "text/turtle", { baseIRI: INDEX }),
    );
  const takeover = async () => {
    const current = await index();
    const record = current.records[0];
    if (!record) throw new Error("No transfer record");
    record.leaseOwner = other;
    record.leaseUntil = new Date(Date.now() + 60_000);
    await put(INDEX, await serializeTrashIndex(current), "text/turtle");
  };
  const content = async (url: string) => (await pod.pod.fetch(url)).text();
  const rewriteRules = async () => {
    const url = `${TO}.policy`;
    const rules = await parseRdf(pod.policies.get(url) as string, "text/turtle", { baseIRI: url });
    // Write already includes Append. The effective audience is the same,
    // but somebody replaced the policy we decided to trust.
    for (const rule of new AclResource(rules, DataFactory).authorizations)
      rule.mode.add(`${ACL}Append`);
    pod.policies.set(url, await turtle(rules));
  };
  const originals = () =>
    pod.calls
      .filter(({ url, method }) => url.startsWith(PRIVATE) && method === "DELETE")
      .map(({ url }) => url);
  const afterFirst = (from: string, run: () => Promise<void> | void) => {
    pod.after(async (url, method, response) => {
      if (url === `${from}a` && method === "DELETE" && response.ok) {
        pod.after(undefined);
        await run();
      }
      return response;
    });
  };
  const trash = async (signal?: AbortSignal) =>
    trashItems(client, DRIVE, [await client.stat(PRIVATE)], { webId: OWNER, signal });
  return {
    pod,
    client,
    put,
    open,
    index,
    takeover,
    content,
    rewriteRules,
    originals,
    afterFirst,
    trash,
    signIn: (value: boolean) => {
      signedIn = value;
    },
  };
}

describe.each([
  false,
  true,
])("between consecutive source deletions (constant weak file and rule tags %s)", (weak) => {
  it.each([
    "original",
    "copy",
    "rules",
  ])("keeps every original if a later %s changed before the first removal", async (change) => {
    const f = await fixture(weak);
    const beforeDelete = vi.fn(async () => {
      if (change === "rules") await f.rewriteRules();
      else await f.put(`${change === "copy" ? TO : PRIVATE}secret`, "new body");
    });
    await expect(
      f.client.move(PRIVATE, TO, { kind: "confirm-move" }, { beforeDelete }),
    ).rejects.toThrow();
    expect(beforeDelete).toHaveBeenCalledTimes(1);
    expect(f.originals()).toEqual([]);
    expect(await f.content(`${PRIVATE}secret`)).toBe(
      change === "original" ? "new body" : "secret contents",
    );
    if (change === "copy") expect(await f.content(`${TO}secret`)).toBe("new body");
  });
  it.each([
    "edited copy",
    "missing copy",
    "new own rule",
    "wider defaults",
    "changed rules",
    "rewritten rules with identical grants",
    "changed original",
    "missing original",
    "changed link",
    "sign out",
  ] as const)("stops on %s", async (fault) => {
    const f = await fixture(weak);
    const second = `${TO}b`;
    f.afterFirst(PRIVATE, async () => {
      switch (fault) {
        case "edited copy":
          await f.put(second, "changed");
          break;
        case "missing copy":
          await f.pod.pod.fetch(second, { method: "DELETE" });
          break;
        case "new own rule":
          f.pod.policies.set(`${second}.policy`, await aclBody(second, true));
          break;
        case "wider defaults":
          f.pod.policies.set(`${TO}.policy`, await aclBody(TO, true));
          break;
        case "changed rules":
          f.pod.policies.set(`${TO}.policy`, await aclBody(TO, false, false));
          break;
        case "rewritten rules with identical grants":
          await f.rewriteRules();
          break;
        case "changed original":
          await f.put(`${PRIVATE}b`, "changed");
          break;
        case "missing original":
          await f.pod.pod.fetch(`${PRIVATE}b`, { method: "DELETE" });
          break;
        case "changed link":
          f.pod.endpoints.set(second, `${TO}changed.policy`);
          break;
        case "sign out":
          f.signIn(false);
          break;
      }
    });
    const failure = await f.client
      .move(PRIVATE, TO, { kind: "confirm-move" })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DrivePartialFailureError);
    expect(failure).toMatchObject({
      kind: "partial-failure",
      deletedSources: [`${PRIVATE}a`],
    });
    expect(f.originals()).toEqual([`${PRIVATE}a`]);
    if (fault === "missing original") expect(await f.content(second)).toBe("b");
    else
      expect(await f.content(`${PRIVATE}b`)).toBe(fault === "changed original" ? "changed" : "b");
    expect(await f.content(`${PRIVATE}secret`)).toBe("secret contents");
    // A changed parent can prevent installing a private ACL in place. In
    // that case the first file must be recoverable at a reported private URL.
    const retained = (failure as DrivePartialFailureError).retainedDestinations;
    const first = await Promise.all(
      retained
        .filter((url) => url === `${TO}a` || url.endsWith("/0-a"))
        .map(async (url) => ({
          content: await f.content(url),
          public: (await f.pod.anonymous(url)).ok,
        })),
    );
    expect(first).toContainEqual({ content: "a", public: false });
    if (fault === "edited copy") expect(await f.content(second)).toBe("changed");
  });
  it("checks just this file's copy and rules again", async () => {
    const f = await fixture(weak);
    let start = 0;
    f.afterFirst(PRIVATE, () => {
      start = f.pod.calls.length;
    });
    await f.client.move(PRIVATE, TO, { kind: "confirm-move" });
    const at = f.pod.calls.findIndex(
      ({ url, method }) => method === "DELETE" && url === `${PRIVATE}b`,
    );
    expect(at).toBeGreaterThan(start);
    const group = f.pod.calls.slice(start, at);
    expect(group).toContainEqual({ url: `${PRIVATE}b`, method: "HEAD" });
    expect(group).toContainEqual({ url: `${TO}b`, method: "HEAD" });
    expect(group).toContainEqual({ url: `${TO}.policy`, method: "GET" });
    expect(group).toContainEqual({ url: `${TO}b.policy`, method: "HEAD" });
    if (weak)
      for (const url of [`${TO}b`, `${PRIVATE}b`])
        expect(group).toContainEqual({ url, method: "GET" });
    expect(group.some(({ url }) => url === `${TO}a` || url === `${TO}secret`)).toBe(false);
  });
  it("does not overwrite a takeover or delete the second file", async () => {
    const f = await fixture(weak);
    f.afterFirst(PRIVATE, f.takeover);
    const result = await f.trash();
    expect(result.failed).toHaveLength(1);
    expect(f.originals()).toEqual([`${PRIVATE}a`]);
    const record = (await f.index()).records[0];
    if (!record) throw new Error("No transfer record");
    expect(record.leaseOwner).toBe(other);
    expect(await f.content(`${record.value}a`)).toBe("a");
    expect(await f.content(`${PRIVATE}b`)).toBe("b");
  });
  it.each([
    ["Trash", "copy"],
    ["Trash", "rules"],
    ["Restore", "copy"],
    ["Restore", "rules"],
  ] as const)("checks for a %s takeover during the second file's %s check", async (operation, check) => {
    const f = await fixture(weak);
    const entry = operation === "Restore" ? (await f.trash()).done[0] : undefined;
    const original = entry?.url ?? PRIVATE;
    let changed = false;
    f.afterFirst(original, () => {
      f.pod.after(async (url, method, response) => {
        if (changed || !response.ok) return response;
        if (check === "copy") {
          if (method !== "HEAD" || !url.endsWith("/b") || url === `${original}b`) return response;
        } else if (method !== "GET" || url !== `${PRIVATE}.policy`) return response;
        changed = true;
        await f.takeover();
        return response;
      });
    });
    const result = entry ? await restoreItems(f.open(), DRIVE, [entry]) : await f.trash();
    expect(changed).toBe(true);
    expect(result.failed).toHaveLength(1);
    expect((await f.index()).records[0]?.leaseOwner).toBe(other);
    expect(f.pod.calls).not.toContainEqual({ url: `${original}b`, method: "DELETE" });
    expect(await f.content(`${original}b`)).toBe("b");
    expect(await f.content(`${original}secret`)).toBe("secret contents");
  });
  it.each([
    false,
    true,
  ])("keeps the next file when another restore writes the slot receipt during its proof (had receipt %s)", async (existing) => {
    const f = await fixture(weak);
    const [entry] = (await f.trash()).done;
    if (!entry) throw new Error("No recovery entry");
    const marker = new URL("../partial.ttl", entry.url).href;
    if (existing) {
      // The first Restore has to record its destination beside the
      // recovery copy because the shared index is read-only.
      f.pod.intercept(async (url, init) =>
        url === INDEX && init?.method === "PUT" ? new Response(null, { status: 503 }) : undefined,
      );
    }
    const next = emptyTrashIndex();
    addTrashRecord(next, entry);
    const changed = next.record(entry.url);
    changed.status = "partial";
    changed.restoredLocation = TO;
    changed.leaseOwner = other;
    const body = await serializeTrashIndex(next);
    let previous: boolean | undefined;
    f.afterFirst(entry.url, () => {
      f.pod.after(async (url, method, response) => {
        if (previous === undefined && url === `${PRIVATE}.policy` && method === "GET") {
          previous = f.pod.pod.has(marker);
          await f.put(marker, body, "text/turtle");
        }
        return response;
      });
    });
    const result = await restoreItems(f.open(), DRIVE, [entry]);
    expect(previous).toBe(existing);
    expect(result.failed).toHaveLength(1);
    expect(f.pod.calls).not.toContainEqual({ url: `${entry.url}b`, method: "DELETE" });
    expect(await f.content(`${entry.url}b`)).toBe("b");
    expect(await f.content(`${PRIVATE}a`)).toBe("a");
    expect(await f.content(marker)).toBe(body);
  });
  it("renews an expired lease after waking up between files", async () => {
    const f = await fixture(weak);
    const now = Date.now();
    f.afterFirst(PRIVATE, () => {
      vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
    });
    const result = await f.trash();
    expect(result.failed).toEqual([]);
    expect(f.pod.pod.has(PRIVATE)).toBe(false);
    expect((await f.index()).records[0]?.status).toBe("complete");
    expect((await restoreItems(f.open(), DRIVE, result.done)).failed).toEqual([]);
    for (const file of ["a", "b"]) expect(await f.content(`${PRIVATE}${file}`)).toBe(file);
  });
  it.each([false, true])("wakes while reading the first intent (takeover %s)", async (taken) => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const f = await fixture(weak);
    let copied = false;
    let slept = false;
    f.pod.after(async (url, method, response) => {
      if (copied && !slept && url === INDEX && method === "GET" && response.ok) {
        slept = true;
        // Hold the old response across expiry. A retry must use the
        // current index even on a server with a constant weak tag.
        vi.setSystemTime(Date.now() + 61_000);
        if (taken) await f.takeover();
      }
      return response;
    });
    const result = await trashItems(f.client, DRIVE, [await f.client.stat(PRIVATE)], {
      webId: OWNER,
      watch: {
        onProgress: ({ done, total }) => {
          if (done === total) copied = true;
        },
      },
    });
    expect(slept).toBe(true);
    if (taken) {
      expect(result.failed).toHaveLength(1);
      expect(f.originals()).toEqual([]);
      expect((await f.index()).records[0]?.leaseOwner).toBe(other);
    } else {
      expect(result.failed).toEqual([]);
      expect(f.pod.pod.has(PRIVATE)).toBe(false);
      expect((await f.index()).records[0]?.status).toBe("complete");
    }
  });
  it("rechecks the second file if the heartbeat renewed the index while waking", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const f = await fixture(weak);
    let checks = 0;
    const written = Promise.withResolvers<void>();
    f.afterFirst(PRIVATE, () => {
      f.pod.after(async (url, method, response) => {
        if (method === "PUT" && url === INDEX && response.ok) written.resolve();
        if (method === "HEAD" && url !== `${PRIVATE}b` && url.endsWith("/b") && !checks++) {
          vi.setSystemTime(Date.now() + 61_000);
          await vi.advanceTimersByTimeAsync(15_000);
          await written.promise;
        }
        return response;
      });
    });
    const result = await f.trash();
    expect(result.failed).toEqual([]);
    expect(checks).toBeGreaterThan(1);
    expect(f.originals()).toEqual([`${PRIVATE}a`, `${PRIVATE}b`, `${PRIVATE}secret`, PRIVATE]);
    expect((await f.index()).records[0]?.status).toBe("complete");
  });
  it.each([
    false,
    true,
  ])("restarts the whole proof after sleeping during the final source check (takeover %s)", async (takeover) => {
    const f = await fixture(weak);
    const now = Date.now();
    let awake = 0;
    f.afterFirst(PRIVATE, () => {
      f.pod.after(async (url, method, response) => {
        if (url === `${PRIVATE}b` && method === "HEAD" && !awake) {
          awake = f.pod.calls.length;
          vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
          if (takeover) await f.takeover();
        }
        return response;
      });
    });
    const result = await f.trash();
    expect(awake).toBeGreaterThan(0);
    if (takeover) {
      expect(f.originals()).toEqual([`${PRIVATE}a`]);
      expect(result.failed).toHaveLength(1);
      expect((await f.index()).records[0]?.leaseOwner).toBe(other);
    } else {
      expect(result.failed).toEqual([]);
      const copy = `${result.done[0]?.url}b`;
      const at = f.pod.calls.findIndex(
        ({ url, method }) => url === `${PRIVATE}b` && method === "DELETE",
      );
      const checked = f.pod.calls.slice(awake, at);
      expect(checked).toContainEqual({ url: copy, method: "HEAD" });
      expect(checked).toContainEqual({ url: `${copy}.policy`, method: "GET" });
      expect(checked).toContainEqual({ url: INDEX, method: "PUT" });
    }
  });
  it("can finish interrupted Trash recovery when the person signs back in", async () => {
    const f = await fixture(weak);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    f.afterFirst(PRIVATE, () => f.signIn(false));
    const result = await f.trash();
    expect(result.failed).toHaveLength(1);
    expect(f.originals()).toEqual([`${PRIVATE}a`]);
    f.signIn(true);
    const resumed = f.open();
    const entries = await listTrash(resumed, DRIVE);
    expect(entries).toMatchObject([{ status: "partial" }]);
    expect((await restoreItems(resumed, DRIVE, entries)).failed).toEqual([]);
    expect(await listTrash(resumed, DRIVE)).toEqual([]);
    for (const file of ["a", "b"]) expect(await f.content(`${PRIVATE}${file}`)).toBe(file);
    expect(await f.content(`${PRIVATE}secret`)).toBe("secret contents");
  });
  it.each([
    "missing file",
    "duplicate",
  ])("stops a partial Restore if the index changes while checking a %s", async (kind) => {
    const f = await fixture(weak);
    const stop = new AbortController();
    f.afterFirst(PRIVATE, () => stop.abort());
    expect((await f.trash(stop.signal)).failed).toHaveLength(1);
    const client = f.open();
    const entries = await listTrash(client, DRIVE);
    const entry = entries[0];
    if (!entry) throw new Error("No interrupted transfer");
    const name = kind === "missing file" ? "a" : "b";
    const source = `${entry.url}${name}`;
    const survivor = `${PRIVATE}${name}`;
    let checking = false;
    let changed = false;
    // Change ownership after the recovery record was checked, when the
    // corresponding survivor is about to certify the deletion.
    const move = client.move;
    const remove = client.remove;
    client.move = function (from, to, policy, options) {
      if (from !== source) return move.call(this, from, to, policy, options);
      return move.call(this, from, to, policy, {
        ...options,
        beforeDelete: async () => {
          const intent = await options?.beforeDelete?.();
          checking = true;
          return intent as never;
        },
      });
    };
    client.remove = function (url, options) {
      if (url !== source) return remove.call(this, url, options);
      return remove.call(this, url, {
        ...options,
        commit: {
          ...options?.commit,
          identityChecks: [
            ...(options?.commit?.identityChecks ?? []),
            async () => {
              checking = true;
            },
          ],
        },
      });
    };
    f.pod.after(async (url, method, response) => {
      if (checking && !changed && method === "HEAD" && url === survivor) {
        changed = true;
        await f.takeover();
      }
      return response;
    });
    const result = await restoreItems(client, DRIVE, entries);
    expect(changed).toBe(true);
    expect(result.failed).toHaveLength(1);
    expect((await f.index()).records[0]?.leaseOwner).toBe(other);
    expect(f.pod.calls.some((call) => call.url === source && call.method === "DELETE")).toBe(false);
    expect(await f.content(source)).toBe(name);
    expect(await f.content(survivor)).toBe(name);
  });
  it.each([
    "Trash",
    "Restore",
  ] as const)("finishes recovery after the server refuses the second %s deletion", async (stage) => {
    const f = await fixture(weak);
    const entry = stage === "Restore" ? (await f.trash()).done[0] : undefined;
    const from = entry?.url ?? PRIVATE;
    f.afterFirst(from, () => {
      f.pod.intercept(async (url, init) =>
        url === `${from}b` && init?.method === "DELETE"
          ? new Response(null, { status: 403 })
          : undefined,
      );
    });
    const stopped = entry ? await restoreItems(f.client, DRIVE, [entry]) : await f.trash();
    expect(stopped.failed).toHaveLength(1);
    expect(f.pod.pod.has(`${from}a`)).toBe(false);
    expect(await f.content(`${from}b`)).toBe("b");
    expect(await f.content(`${from}secret`)).toBe("secret contents");
    f.pod.intercept(undefined);
    const resumed = f.open();
    const entries = await listTrash(resumed, DRIVE);
    expect(entries).toHaveLength(1);
    const restored = await restoreItems(resumed, DRIVE, entries);
    expect(restored.failed).toEqual([]);
    expect(await listTrash(resumed, DRIVE)).toEqual([]);
    for (const file of ["a", "b"]) expect(await f.content(`${PRIVATE}${file}`)).toBe(file);
    expect(await f.content(`${PRIVATE}secret`)).toBe("secret contents");
  });
});

it.each([
  "move",
  "Trash",
  "Restore",
] as const)("cancels %s after the first removal and keeps both halves recoverable", async (operation) => {
  const f = await fixture(false);
  const entry = operation === "Restore" ? (await f.trash()).done[0] : undefined;
  const source = entry?.url ?? PRIVATE;
  const stop = new AbortController();
  const stages: string[] = [];
  const removed: number[] = [];
  const watch = {
    signal: stop.signal,
    onStage: ({ stage, done }: { stage: string; done: number }) => {
      stages.push(`${stage} ${done}`);
    },
    onProgress: (progress: { removed?: number }) => {
      if (progress.removed === undefined) return;
      removed.push(progress.removed);
      if (progress.removed === 1) stop.abort();
    },
  };
  if (entry) {
    const result = await restoreItems(f.client, DRIVE, [entry], watch);
    expect(result.failed[0]?.error).toMatchObject({
      kind: "partial-failure",
      cause: { name: "AbortError" },
    });
  } else if (operation === "move") {
    await expect(
      f.client.move(source, TO, { kind: "confirm-move" }, { watch }),
    ).rejects.toMatchObject({
      kind: "partial-failure",
      deletedSources: [`${PRIVATE}a`],
      cause: { name: "AbortError" },
    });
  } else {
    const result = await trashItems(f.client, DRIVE, [await f.client.stat(source)], {
      webId: OWNER,
      watch,
    });
    expect(result.failed[0]?.error).toMatchObject({
      kind: "partial-failure",
      cause: { name: "AbortError" },
    });
    expect(stages).toContain("listing 3");
  }
  expect(removed).toEqual([0, 1]);
  expect(stages).toContain("reading 4");
  expect(stages).toContain("checking 4");
  expect(f.pod.pod.has(`${source}a`)).toBe(false);
  expect(await f.content(`${source}b`)).toBe("b");
  expect(await f.content(`${source}secret`)).toBe("secret contents");
  if (operation === "move") {
    expect(await f.content(`${TO}a`)).toBe("a");
    expect(await f.content(`${TO}b`)).toBe("b");
    return;
  }
  const resumed = f.open();
  const entries = await listTrash(resumed, DRIVE);
  expect(entries).toHaveLength(1);
  const retry = new AbortController();
  const interrupted = await restoreItems(resumed, DRIVE, entries, {
    signal: retry.signal,
    onStage: ({ stage, done }) => {
      if (stage === "recovering" && done === 1) retry.abort();
    },
  });
  expect(interrupted.failed[0]?.error).toMatchObject({ name: "AbortError" });
  const restored = await restoreItems(resumed, DRIVE, await listTrash(resumed, DRIVE));
  expect(restored.failed).toEqual([]);
  expect(await listTrash(resumed, DRIVE)).toEqual([]);
  for (const file of ["a", "b"]) expect(await f.content(`${PRIVATE}${file}`)).toBe(file);
  expect(await f.content(`${PRIVATE}secret`)).toBe("secret contents");
});

it.each([
  "storage",
  "reading",
  "checking",
  "sharing",
] as const)("stops during %s before removing any originals", async (stage) => {
  const f = await fixture(false);
  const stop = new AbortController();
  const undone: number[] = [];
  await expect(
    f.client.move(
      PRIVATE,
      TO,
      { kind: "confirm-move" },
      {
        watch: {
          signal: stop.signal,
          onStage: (event) => {
            if (event.stage === stage && (event.done === 1 || stage === "sharing")) stop.abort();
            if (event.stage === "undoing") {
              undone.push(event.done);
              if (event.done === 1) throw new Error("Display unavailable");
            }
          },
        },
      },
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(f.originals()).toEqual([]);
  expect(f.pod.pod.has(TO)).toBe(false);
  expect(undone).toEqual(stage === "checking" || stage === "sharing" ? [1, 2, 3, 4] : []);
});

it.each([
  "preparing",
  "copying",
  "removing",
] as const)("a staged transfer can stop during %s and leave all originals in place", async (at) => {
  const f = await fixture(false);
  const stop = new AbortController();
  const result = await trashItems(f.client, DRIVE, [await f.client.stat(PRIVATE)], {
    webId: OWNER,
    watch: {
      signal: stop.signal,
      onStage: ({ stage }) => {
        if (stage === at) stop.abort();
      },
      onProgress: ({ item, removed }) => {
        if ((at === "copying" && item === "b") || (at === "removing" && removed === 0))
          stop.abort();
      },
    },
  });
  expect(stop.signal.aborted).toBe(true);
  expect(result.failed[0]?.error).toMatchObject({ name: "AbortError" });
  expect(f.originals()).toEqual([]);
  expect(await f.content(`${PRIVATE}a`)).toBe("a");
  expect(await f.content(`${PRIVATE}b`)).toBe("b");
  expect(await listTrash(f.open(), DRIVE)).toEqual([]);
});

it.each([
  false,
  true,
])("a previous folder's history can only restrict the new audience (different reader %s)", async (different) => {
  const f = await fixture(false);
  const target = `${TO}b`;
  const recovery = `${DRIVE}.trash/00000000-0000-4000-8000-000000000001/moved/`;
  const index = emptyTrashIndex();
  addTrashRecord(index, { url: recovery, original: TO, name: "moved", trashedAt: new Date() });
  f.pod.policies.set(`${PRIVATE}.policy`, await aclBody(PRIVATE, `${ROOT}current#me`));
  await f.put(INDEX, await serializeTrashIndex(index), "text/turtle");
  const restricted = await aclBody(target, different ? `${ROOT}previous#me` : false);
  await f.put(
    new URL("../.access.json", recovery).href,
    JSON.stringify({
      [`${recovery}b`]: { resource: target, acl: `${target}.policy`, turtle: restricted },
    }),
    "application/json",
  );
  const moved = f.client.move(PRIVATE, TO, { kind: "confirm-move" });
  if (different) {
    await expect(moved).rejects.toThrow("earlier sharing rules");
    expect(f.originals()).toEqual([]);
    expect(f.pod.pod.has(target)).toBe(false);
  } else {
    await moved;
    expect(await f.content(target)).toBe("b");
    const clauses = async (body: string) =>
      aclClauses(await parseRdf(body, "text/turtle", { baseIRI: `${target}.policy` }));
    expect(await clauses(f.pod.policies.get(`${target}.policy`) as string)).toEqual(
      await clauses(restricted),
    );
  }
});

it("does not trust a cached Restore intent without its discovery", async () => {
  const f = await fixture(false);
  const entries = (await f.trash()).done;
  const client = f.open();
  const read = client.readRdf;
  let archiveRead = false;
  f.pod.after(async (url, method, response) => {
    if (url.endsWith("/.access.json") && method === "GET") archiveRead = true;
    return response;
  });
  client.readRdf = async (url) => {
    const result = await read(url);
    if (url !== INDEX || !archiveRead || !result) return result;
    const { verifyHeaders: _missing, ...rest } = result;
    return rest;
  };
  const result = await restoreItems(client, DRIVE, entries);
  expect(archiveRead).toBe(true);
  expect(result.failed).toHaveLength(1);
  expect(await f.content(`${entries[0]?.url}a`)).toBe("a");
  expect(f.pod.calls).not.toContainEqual({ url: `${entries[0]?.url}a`, method: "DELETE" });
});

it.each([
  ["no copy version", `${TO}b`],
  ["no source version", `${PRIVATE}b`],
  ["no rule version", `${TO}.policy`],
  ["empty rules", `${TO}.policy`],
] as const)("stops if the second proof comes back with %s", async (fault, address) => {
  const f = await fixture(false);
  let changed = false;
  f.afterFirst(PRIVATE, () => {
    f.pod.after(async (url, _method, response) => {
      if (!changed && url === address && response.ok) {
        changed = true;
        if (fault === "empty rules") return new Response(null, { headers: response.headers });
        response.headers.delete("etag");
      }
      return response;
    });
  });
  await expect(f.client.move(PRIVATE, TO, { kind: "confirm-move" })).rejects.toMatchObject({
    kind: "partial-failure",
    deletedSources: [`${PRIVATE}a`],
  });
  expect(changed).toBe(true);
  expect(f.originals()).toEqual([`${PRIVATE}a`]);
  expect(await f.content(`${PRIVATE}b`)).toBe("b");
  expect(await f.content(`${TO}a`)).toBe("a");
});

it.each([
  ["HEAD", `${TO}b`],
  ["HEAD", PRIVATE],
  ["HEAD", TO],
  ["GET", `${PRIVATE}.policy`],
  ["GET", `${TO}.policy`],
  ["HEAD", `${PRIVATE}b.policy`],
  ["HEAD", `${TO}b.policy`],
  ["HEAD", `${PRIVATE}b`],
  ["DELETE", `${PRIVATE}b`],
])("keeps the second original when %s %s fails in the deletion check", async (method, refused) => {
  const f = await fixture(false);
  let blocked = false;
  f.afterFirst(PRIVATE, () => {
    f.pod.intercept(async (url, init) => {
      if (!blocked && url === refused && (init?.method ?? "GET") === method) {
        blocked = true;
        return new Response(null, { status: 403 });
      }
      return undefined;
    });
  });
  await expect(f.client.move(PRIVATE, TO, { kind: "confirm-move" })).rejects.toMatchObject({
    kind: "partial-failure",
    deletedSources: [`${PRIVATE}a`],
  });
  expect(blocked).toBe(true);
  expect(f.originals()).toEqual(
    method === "DELETE" ? [`${PRIVATE}a`, `${PRIVATE}b`] : [`${PRIVATE}a`],
  );
  expect(await f.content(`${TO}a`)).toBe("a");
  expect(await f.content(`${PRIVATE}b`)).toBe("b");
});

it.each([
  "replaced file",
  "changed link",
  "changed link without PUT discovery",
  "lost discovery after creation",
  "newly disclosed endpoint",
  "new policy",
  "widened parent",
  "refused ACL",
  "different ACL",
  "changed after installation",
] as const)("sends no bytes on a child's %s during protection", async (fault) => {
  const f = await fixture(false);
  const source = `${PRIVATE}b`;
  const target = `${TO}b`;
  const acl = `${target}.policy`;
  const foreign = await aclBody(target, true);
  f.pod.policies.set(`${source}.policy`, await aclBody(source));
  let stage = 0;
  let payloads = 0;
  let injected = false;
  f.pod.intercept(async (url, init) => {
    if (url === target && init?.method === "PUT" && init.body) payloads++;
    if (fault === "refused ACL" && url === acl && init?.method === "PUT") {
      injected = true;
      return new Response(null, { status: 403 });
    }
    return undefined;
  });
  f.pod.after(async (url, method, response) => {
    if (fault === "newly disclosed endpoint" && url === target && response.status === 404)
      response.headers.delete("link");
    if (!response.ok || injected) return response;
    if (url === target && method === "PUT") {
      stage = 1;
      switch (fault) {
        case "replaced file":
          await f.put(target, "new owner");
          break;
        case "changed link":
        case "changed link without PUT discovery":
          if (fault === "changed link without PUT discovery") response.headers.delete("link");
          f.pod.endpoints.set(target, `${TO}different.policy`);
          break;
        case "lost discovery after creation":
          response.headers.delete("link");
          f.pod.after(async (address, _method, answer) => {
            if (address === target) answer.headers.delete("link");
            return answer;
          });
          break;
        case "newly disclosed endpoint":
          // Neither 404 nor PUT named this policy. It first appears
          // after the protection requirement has been persisted.
          response.headers.delete("link");
          break;
        case "new policy":
          f.pod.policies.set(acl, foreign);
          break;
        case "widened parent":
          f.pod.policies.set(`${TO}.policy`, await aclBody(TO, true));
          break;
        default:
          return response;
      }
      injected = true;
    }
    if (stage === 1 && url === acl && method === "PUT") stage = 2;
    else if (stage >= 2 && url === acl && method === "GET") stage++;
    if (
      (fault === "different ACL" && stage === 2) ||
      (fault === "changed after installation" && stage === 4)
    ) {
      f.pod.policies.set(acl, foreign);
      injected = true;
    }
    return response;
  });
  await expect(f.client.move(PRIVATE, TO, { kind: "confirm-move" })).rejects.toThrow();
  expect(injected).toBe(true);
  expect(payloads).toBe(0);
  expect(f.originals()).toEqual([]);
  expect(await f.content(source)).toBe("b");
  if (fault === "replaced file") expect(await f.content(target)).toBe("new owner");
  if (fault === "new policy" || fault === "different ACL" || fault === "changed after installation")
    expect(f.pod.policies.get(acl)).toBe(foreign);
});

it.each([
  "Trash",
  "Restore",
] as const)("stops %s on the initial namespace walk before writing", async (stage) => {
  const f = await fixture(false);
  const previous = stage === "Restore" ? (await f.trash()).done : undefined;
  const at = f.pod.calls.length;
  const stop = new AbortController();
  const watch = {
    signal: stop.signal,
    onStage: ({ stage }: { stage: string }) => {
      if (stage === "storage") stop.abort();
    },
  };
  const result = previous
    ? await restoreItems(f.open(), DRIVE, previous, watch)
    : await trashItems(f.client, DRIVE, [await f.client.stat(PRIVATE)], { webId: OWNER, watch });
  expect(stop.signal.aborted).toBe(true);
  expect(result.failed[0]?.error).toMatchObject({ name: "AbortError" });
  expect(f.pod.calls.slice(at).every(({ method }) => method === "GET" || method === "HEAD")).toBe(
    true,
  );
});

it.each([
  false,
  true,
])("stops a Restore when another tab changes the intent (weak %s)", async (weak) => {
  const f = await fixture(weak);
  const entries = (await f.trash()).done;
  const entry = entries[0];
  if (!entry) throw new Error("No recovery entry");
  f.afterFirst(entry.url, f.takeover);
  const result = await restoreItems(f.open(), DRIVE, entries);
  expect(result.failed).toHaveLength(1);
  expect((await f.index()).records[0]?.leaseOwner).toBe(other);
  expect(await f.content(`${PRIVATE}a`)).toBe("a");
  expect(await f.content(`${entry.url}b`)).toBe("b");
  expect(await f.content(`${entry.url}secret`)).toBe("secret contents");
});

it("recovers siblings independently even when the progress display fails during cleanup", async () => {
  const f = await fixture(false);
  const stop = new AbortController();
  f.afterFirst(PRIVATE, () => stop.abort());
  const halted = await trashItems(f.client, DRIVE, [await f.client.stat(PRIVATE)], {
    webId: OWNER,
    watch: {
      signal: stop.signal,
      onStage: ({ stage }) => {
        if (stage === "securing") throw new Error("Display closed");
      },
    },
  });
  expect(halted.failed[0]?.error).toMatchObject({
    kind: "partial-failure",
    cause: { name: "AbortError" },
  });
  const client = f.open();
  const entries = await listTrash(client, DRIVE);
  const entry = entries[0];
  if (!entry) throw new Error("No recovery entry");
  let first = 0;
  let at = 0;
  f.afterFirst(entry.url, () => {
    first = f.pod.calls.length;
  });
  const resumed = await restoreItems(client, DRIVE, entries, {
    onStage: ({ stage, done }) => {
      if (stage === "recovering" && done === 1) at = f.pod.calls.length;
    },
  });
  expect(resumed.failed).toEqual([]);
  // The individual move of a missing file still checks its own survivor
  // after retirement. That check must end by the time the next item starts.
  expect(first).toBeGreaterThan(0);
  expect(at).toBeGreaterThan(first);
  expect(f.pod.calls.slice(first, at)).toContainEqual({ url: `${PRIVATE}a`, method: "HEAD" });
  const end = f.pod.calls.findIndex(
    ({ url, method }) => url === `${entry.url}b` && method === "DELETE",
  );
  expect(end).toBeGreaterThan(at);
  expect(f.pod.calls.slice(at, end).some(({ url }) => url.startsWith(`${PRIVATE}a`))).toBe(false);
  expect(await f.content(`${PRIVATE}a`)).toBe("a");
});
