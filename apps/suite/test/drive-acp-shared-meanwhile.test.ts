// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// ACP adds the rules of every folder above to a folder's own. Reads of them are shared for a
// moment, so a folder shared from another device while a file is saved could go unnoticed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { restoreItems, trashItems } from "../src/apps/drive/lib/operations/operations";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

const WORK = `${ROOT}work/`;
const PRIVATE = `${WORK}private/`;
const FILE = `${PRIVATE}salary.txt`;
const rules = (folder: string, ...readers: string[]) => `
  @prefix acl: <http://www.w3.org/ns/auth/acl#>.
  <#o> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${folder}>; acl:default <${folder}>;
    acl:mode acl:Read, acl:Write, acl:Control.
  ${readers.map((who) => `<#r> a acl:Authorization; acl:agent <${who}>; acl:accessTo <${folder}>; acl:default <${folder}>; acl:mode acl:Read.`).join("\n")}`;

beforeEach(() => vi.stubGlobal("fetch", async () => new Response(null, { status: 401 })));
afterEach(() => vi.unstubAllGlobals());

async function setup(receipts = false) {
  const { pod, session, ready, requests } = createWacPod();
  await ready;
  const put = (url: string, body: string, type = "text/turtle") =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
  await put(FILE, "last year", "text/plain");
  await put(`${WORK}.acl`, rules(WORK));
  await put(`${PRIVATE}.acl`, rules(PRIVATE));
  const send = session().fetch;
  const acp = overAcp(async (input, init) => {
    const response = await send(input, init);
    // Model servers which return a receipt on each PUT, including an ACP write.
    if (receipts && response.ok && init?.method === "PUT") {
      const saved = await pod.fetch(input, { method: "HEAD" });
      response.headers.set("etag", saved.headers.get("etag") as string);
    }
    return response;
  });
  /** Runs while the pod is taking in the new contents. */
  let meanwhile = async () => {};
  let replacement: "missing" | "readable" | "unavailable" | undefined;
  let old: Response | undefined;
  const client = createSolidDriveClient({
    storageUrl: ROOT,
    webId: ALICE,
    fetch: async (input, init) => {
      if (String(input) === FILE && init?.method === "PUT") {
        const run = meanwhile;
        meanwhile = async () => {};
        await run();
      }
      const url = String(input);
      if (replacement && url === `${WORK}.acr`)
        return old?.clone() ?? new Response(null, { status: 404 });
      if (replacement === "unavailable" && url === WORK) return new Response(null, { status: 403 });
      const response = await acp(
        replacement && url === `${WORK}new.acr` ? `${WORK}.acr` : input,
        init,
      );
      if (replacement && url === WORK) response.headers.set("link", `<${WORK}new.acr>; rel="acl"`);
      return response;
    },
  });
  const save = async (text: string) =>
    client.write(
      FILE,
      text,
      { contentType: "text/plain", ifMatch: (await client.stat(FILE)).etag as string },
      { kind: "protect-ancestors" },
    );
  const share = () => put(`${WORK}.acl`, rules(WORK, BOB)).then(() => {});
  return {
    save,
    share,
    replaceAccess: async (state: NonNullable<typeof replacement>) => {
      if (state !== "missing") old = await acp(`${WORK}.acr`);
      await share();
      replacement = state;
    },
    client,
    acp,
    other: session(BOB).fetch,
    pod,
    requests,
    during: (run: () => Promise<void>) => (meanwhile = run),
  };
}

it("saves a file in a folder with its own rules", async () => {
  const { save } = await setup();
  await expect(save("this year")).resolves.toBeDefined();
});

it.each([
  "archive",
  "file",
  "deletion",
])("retains a private original or recovery on ACP after losing the %s response and the connection", async (step) => {
  const { acp, pod, other } = await setup(true);
  let stopped = false;
  let copy = "";
  const client = createSolidDriveClient({
    storageUrl: ROOT,
    webId: ALICE,
    fetch: async (input, init) => {
      if (stopped) throw new TypeError("Connection lost");
      const url = String(input);
      const result = await acp(input, init);
      if (!result.ok) return result;
      const put = init?.method === "PUT" && url.startsWith(`${WORK}.trash/`);
      if (put && url.endsWith("/salary.txt")) copy = url;
      if (
        (step === "archive" && put && url.endsWith("/.access.json") && init?.body) ||
        (step === "file" && put && url === copy && init?.body) ||
        (step === "deletion" && init?.method === "DELETE" && url === FILE)
      ) {
        stopped = true;
        throw new TypeError("No acknowledgement");
      }
      return result;
    },
  });
  const result = await trashItems(client, WORK, [await client.stat(FILE)], { webId: ALICE });
  expect(stopped).toBe(true);
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
  expect(copy).toContain(`${WORK}.trash/`);
  expect(pod.has(FILE)).toBe(step !== "deletion");
  expect(await (await pod.fetch(step === "deletion" ? copy : FILE)).text()).toBe("last year");
  const archive = new URL(".access.json", copy).href;
  expect((await (await pod.fetch(archive)).text()).length).toBeGreaterThan(0);
  for (const url of [copy, archive, `${WORK}.trash/index.ttl`]) {
    expect(pod.has(url), url).toBe(true);
    expect((await other(url)).status, url).toBe(403);
  }
});

it.each([
  false,
  true,
])("only removes the original on ACP after protecting Trash (receipts=%s)", async (receipts) => {
  const { client, pod, requests } = await setup(receipts);
  const result = await trashItems(client, WORK, [await client.stat(FILE)], { webId: ALICE });
  if (!receipts) {
    expect(result.done).toEqual([]);
    expect(result.failed).toHaveLength(1);
    expect(requests.filter(({ url, method }) => url === FILE && method === "DELETE")).toEqual([]);
    expect(await (await pod.fetch(FILE)).text()).toBe("last year");
    return;
  }
  expect(result.failed).toEqual([]);
  expect(result.done).toHaveLength(1);
  expect(pod.has(FILE)).toBe(false);
  const restored = await restoreItems(client, WORK, result.done);
  expect(restored.failed).toEqual([]);
  expect(await (await pod.fetch(FILE)).text()).toBe("last year");
});

it("does not report a file saved when a folder above was shared while it was sent", async () => {
  const { save, share, during } = await setup();
  during(share);
  await expect(save("this year")).rejects.toThrow("partial-failure");
});

it.each([
  "missing",
  "readable",
  "unavailable",
] as const)("stops when an ACP ancestor changes access documents (old view %s)", async (state) => {
  const { client, pod, replaceAccess, requests } = await setup(true);
  let changed = false;
  const move = client.move(
    FILE,
    `${PRIVATE}copy.txt`,
    { kind: "preserve-source" },
    {
      beforeDelete: async () => {
        if (!changed) await replaceAccess(state);
        changed = true;
      },
    },
  );
  await expect(move).rejects.toThrow();
  expect(changed).toBe(true);
  expect(requests.filter(({ url, method }) => url === FILE && method === "DELETE")).toEqual([]);
  expect(await (await pod.fetch(FILE)).text()).toBe("last year");
});

it.each([
  false,
  true,
])("rechecks inherited ACP access before source deletion (changed=%s)", async (changed) => {
  const { client, pod, share, requests } = await setup(true);
  const copy = `${PRIVATE}renamed.txt`;
  let ready = false;
  const move = client.move(
    FILE,
    copy,
    { kind: "preserve-source" },
    {
      beforeDelete: async () => {
        if (changed && !ready) await share();
        ready = true;
      },
    },
  );
  if (changed) {
    await expect(move).rejects.toThrow();
    expect(requests.filter(({ url, method }) => url === FILE && method === "DELETE")).toEqual([]);
    expect(await (await pod.fetch(FILE)).text()).toBe("last year");
  } else {
    await move;
    expect(pod.has(FILE)).toBe(false);
    expect(await (await pod.fetch(copy)).text()).toBe("last year");
  }
  expect(ready).toBe(true);
});
