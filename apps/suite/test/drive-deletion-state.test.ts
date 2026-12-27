// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import {
  DriveDeletePendingError,
  deletionControl,
  rethrowPendingDeletion,
} from "../src/apps/drive/lib/client/deletion";
import { deletionLedger } from "../src/apps/drive/lib/client/protection-ledger";
import { bridgeServerGaps } from "../src/apps/drive/lib/client/server-gaps";
import { DRIVE, OWNER, PRIVATE, ROOT, wacPod } from "./drive-wac-pod";

const { IDBFactory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };

afterEach(() => vi.unstubAllGlobals());

it("retires a guard on a failed preflight without claiming the server is deleting", async () => {
  const source = `${PRIVATE}preflight`;
  const failure = new TypeError("Connection lost before DELETE");
  const http = vi.fn<typeof fetch>(async () => {
    throw failure;
  });
  const control = deletionControl(http, (status) => new Error(String(status)));
  await expect(control.remove(source, '"1"', undefined, { verifyHeaders: () => {} })).rejects.toBe(
    failure,
  );
  expect(http.mock.calls.map(([, init]) => init?.method)).toEqual(["HEAD"]);
  expect(await deletionLedger(http).keys()).toEqual([]);
  expect(() => rethrowPendingDeletion(failure)).not.toThrow();
});

it.each([
  ['W/"one"', 'W/"two"'],
  ['W/"one"', '"two"'],
  ['"one"', 'W/"two"'],
  ['"one"', "*"],
  ['"one"', '"one", "two"'],
])("keeps both guards for an accepted DELETE when %s becomes %s", async (before, after) => {
  const source = `${PRIVATE}file`;
  const recovery = `${PRIVATE}saved`;
  let accepted = false;
  let removed = false;
  const writes: (string | null)[] = [];
  const http = bridgeServerGaps(async (_input, init) => {
    if (init?.method === "DELETE") {
      const condition = new Headers(init.headers).get("if-match");
      writes.push(condition);
      // A pod with weak versions only accepts the unconditional retry.
      if (condition && before.startsWith("W/")) return new Response(null, { status: 412 });
      accepted = true;
      return new Response(null, { status: 202 });
    }
    if (removed) return new Response(null, { status: 404 });
    return new Response(null, { headers: { etag: accepted ? after : before } });
  });
  const tag = (await http(source, { method: "HEAD" })).headers.get("etag");
  if (!tag) throw new Error("Missing source version");
  const control = deletionControl(http, (status) => new Error(String(status)));
  await expect(
    control.remove(source, tag, recovery, { verifyHeaders: () => undefined }),
  ).rejects.toBeInstanceOf(DriveDeletePendingError);
  expect(accepted).toBe(true);
  expect(writes).toEqual(before.startsWith("W/") ? ['"one"', null] : ['"one"']);
  expect(await control.recheck(ROOT)).toEqual([source]);
  for (const endpoint of [source, recovery])
    await expect(control.guard(endpoint)).rejects.toBeInstanceOf(DriveDeletePendingError);
  removed = true;
  expect(await control.recheck(ROOT)).toEqual([]);
  expect(await deletionLedger(http).keys()).toEqual([]);
});

it("pending source and recovery requirements survive module reload and transport recreation", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  const f = await wacPod();
  const source = `${PRIVATE}secret`;
  const recovery = `${DRIVE}public/recovery`;
  let deferred: RequestInit | undefined;
  f.intercept(async (url, init) => {
    if (url === source && init?.method === "DELETE") {
      deferred = init;
      return new Response(null, { status: 202 });
    }
    return undefined;
  });
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: f.fetch, webId: OWNER });
  await expect(client.move(source, recovery, { kind: "preserve-source" })).rejects.toMatchObject({
    kind: "partial-failure",
  });
  expect(await deletionLedger(f.fetch).get(source)).toEqual({
    sources: [source],
    recovery,
    etag: expect.any(String),
  });
  vi.resetModules();
  const { createSolidDriveClient: create } = await import("../src/apps/drive/lib/client/client");
  const { deletionLedger: freshLedger } = await import(
    "../src/apps/drive/lib/client/protection-ledger"
  );
  const transport: typeof fetch = (input, init) => f.fetch(input, init);
  const fresh = create({ storageUrl: ROOT, fetch: transport, webId: OWNER });
  expect(await freshLedger(transport).get(recovery)).toEqual({ sources: [source] });
  await expect(fresh.remove(recovery)).rejects.toMatchObject({ kind: "delete-pending" });
  await expect(
    fresh.write(source, "new bytes", { contentType: "text/plain" }, { kind: "protect-ancestors" }),
  ).rejects.toMatchObject({ kind: "delete-pending" });
  expect(f.pod.has(recovery)).toBe(true);
  if (!deferred) throw new Error("No deferred request");
  f.intercept(undefined);
  await f.fetch(source, deferred);
  await fresh.move(recovery, source, { kind: "preserve-source" });
  expect(await (await fresh.read(source)).text()).toBe("secret contents");
  expect(await freshLedger(transport).get(recovery)).toBeUndefined();
  expect(await freshLedger(transport).get(source)).toBeUndefined();
});

it.each([202, 302, 408])("a non-terminal DELETE %s is pending until confirmed", async (status) => {
  const url = "https://delete.test/file";
  const http = vi.fn<typeof fetch>(
    async (_input, init) =>
      new Response(null, {
        status: init?.method === "DELETE" ? status : 200,
        headers: { etag: '"original"' },
      }),
  );
  const control = deletionControl(http, (status) => new Error(String(status)));
  await expect(
    control.remove(url, '"original"', undefined, { verifyHeaders: () => undefined }),
  ).rejects.toBeInstanceOf(DriveDeletePendingError);
  expect(await deletionLedger(http).get(url)).toBeDefined();
  expect(http.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  await expect(
    control.remove(url, '"original"', undefined, { verifyHeaders: () => undefined }),
  ).rejects.toMatchObject({ kind: "delete-pending" });
  expect(http.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
});

it("absence confirmation retires deletion state without discarding a provisioner's ACL archive", async () => {
  const { protectionLedger } = await import("../src/apps/drive/lib/client/protection-ledger");
  const url = "https://delete.test/folder/";
  const http: typeof fetch = async () => new Response(null, { status: 404 });
  const requirement = { acl: `${url}.acl`, from: url, turtle: "archive" };
  await protectionLedger(http).set(url, requirement);
  // Use one module identity after the preceding reload regression.
  const { deletionControl: control } = await import("../src/apps/drive/lib/client/deletion");
  const { deletionLedger: pending } = await import(
    "../src/apps/drive/lib/client/protection-ledger"
  );
  await pending(http).set(url, { sources: [url] });
  await control(http, () => new Error()).guard(url);
  expect(await pending(http).get(url)).toBeUndefined();
  expect(await protectionLedger(http).get(url)).toEqual(requirement);
});

it.each([
  503,
])("an uncertain DELETE %s retains both guards and its error as the cause", async (status) => {
  const url = "https://delete.test/source";
  const recovery = "https://delete.test/recovery";
  const http: typeof fetch = async (_url, init) =>
    new Headers(init?.headers).has("if-match") && init?.method === "HEAD"
      ? new Response(null, { headers: { etag: '"original"' } })
      : new Response(null, { status });
  const control = deletionControl(http, (status) => new Error(`Rejected ${status}`));
  await expect(
    control.remove(url, '"original"', recovery, { verifyHeaders: () => undefined }),
  ).rejects.toMatchObject({
    kind: "delete-pending",
    cause: { message: `Rejected ${status}` },
  });
  expect(await deletionLedger(http).get(url)).toEqual({
    sources: [url],
    etag: '"original"',
    recovery,
  });
  expect(await deletionLedger(http).get(recovery)).toEqual({ sources: [url] });
  await expect(
    control.remove(url, '"original"', undefined, { verifyHeaders: () => undefined }),
  ).rejects.toMatchObject({ kind: "delete-pending" });
});
