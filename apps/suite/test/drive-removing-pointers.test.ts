// AUTHORED-BY Codex GPT-6
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { expect, it, vi } from "vitest";
import { createSolidDriveClient, type DriveItem } from "@/apps/drive/lib/client/client";
import { readShortcut, removePlacement } from "@/apps/drive/lib/documents/shortcuts";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";

const target = `${DEMO_ROOT}docs/plan.ttl`;
const other = `${DEMO_ROOT}docs/new.ttl`;
const path = "drive/team/Plan.shortcut.ttl";
const url = DEMO_ROOT + path;
const item: DriveItem = { url, name: "Plan", app: "docs", target, kind: "file" };
const contentType = "text/turtle";
async function fixture() {
  const body = await serializeBookmark(url, { url: target, created: new Date() });
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      { path, contentType, body },
      { path: "docs/plan.ttl", contentType, body: "" },
    ],
  });
  const replace = async (address: string) =>
    pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: await serializeBookmark(url, { url: address, created: new Date() }),
    });
  const fetch = vi.fn<typeof globalThis.fetch>((input, init) => pod.fetch(input, init));
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch });
  const deleted = () =>
    fetch.mock.calls.flatMap(([input, init]) =>
      init?.method === "DELETE"
        ? [{ url: String(input), match: new Headers(init.headers).get("if-match") }]
        : [],
    );
  return { client, pod, replace, fetch, deleted };
}

it("only deletes the shortcut and uses the version and discovery of its typed bookmark read", async () => {
  const { client, pod, deleted } = await fixture();
  const etag = (await pod.fetch(url)).headers.get("etag");
  const verifyHeaders = vi.fn(() => undefined);
  await removePlacement(client, { ...item, verifyHeaders });
  expect(deleted()).toEqual([{ url, match: etag }]);
  expect(verifyHeaders).toHaveBeenCalled();
  expect((await pod.fetch(url)).status).toBe(404);
  expect((await pod.fetch(target)).ok).toBe(true);
});

it.each([
  "before the read",
  "after the read",
  "at the DELETE",
])("leaves a different bookmark put there %s", async (when) => {
  const { client, pod, fetch, replace } = await fixture();
  if (when === "before the read") await replace(other);
  let replaced = false;
  fetch.mockImplementation(async (input, init) => {
    if (String(input) !== url || replaced) return pod.fetch(input, init);
    if (when === "at the DELETE" && init?.method === "DELETE") {
      await replace(other);
      replaced = true;
    }
    const response = await pod.fetch(input, init);
    if (when === "after the read" && (init?.method ?? "GET") === "GET") {
      await replace(other);
      replaced = true;
    }
    return response;
  });
  await expect(removePlacement(client, item)).rejects.toThrow();
  expect(await readShortcut(client, url)).toBe(other);
});

it.each([
  "read",
  "missing",
  "wrong version",
  "no validator",
  "no discovery",
  "discovery changed",
  "refused",
])("leaves the document and pointer on failure (%s)", async (step) => {
  const { client, pod, fetch, deleted } = await fixture();
  const read = await client.readRdf(url);
  if (!read) throw new Error("Missing pointer");
  const again = vi.spyOn(client, "readRdf");
  if (step === "read") again.mockRejectedValueOnce(new Error("offline"));
  if (step === "missing") again.mockResolvedValueOnce(undefined);
  if (step === "no validator") again.mockResolvedValueOnce({ ...read, etag: 'W/"weak"' });
  if (step === "no discovery")
    again.mockResolvedValueOnce({ dataset: read.dataset, etag: read.etag as string });
  if (step === "refused")
    fetch.mockImplementation((input, init) =>
      init?.method === "DELETE"
        ? Promise.resolve(new Response(null, { status: 403 }))
        : pod.fetch(input, init),
    );
  await expect(
    removePlacement(client, {
      ...item,
      ...(step === "wrong version" ? { etag: '"stale"' } : {}),
      ...(step === "discovery changed"
        ? {
            verifyHeaders: () => {
              throw new Error("changed");
            },
          }
        : {}),
    }),
  ).rejects.toThrow();
  expect(deleted().length).toBe(step === "refused" ? 1 : 0);
  expect((await pod.fetch(url)).ok).toBe(true);
  expect((await pod.fetch(target)).ok).toBe(true);
});

it.each([
  true,
  false,
])("checks a weak version again before deletion (changed %s)", async (changed) => {
  const { client, pod, fetch, replace, deleted } = await fixture();
  const version = (await pod.fetch(url)).headers.get("etag");
  // Simulate a proxy weakening the server's actual validator. Even a
  // replacement which claims the same weak version must pass the graph check.
  let reads = 0;
  fetch.mockImplementation(async (input, init) => {
    if (String(input) !== url) return pod.fetch(input, init);
    if ((init?.method ?? "GET") === "GET" && ++reads === 2 && changed) await replace(other);
    const response = await pod.fetch(input, init);
    if (response.ok) response.headers.set("etag", `W/${version}`);
    return response;
  });
  const removal = removePlacement(client, item);
  if (changed) {
    await expect(removal).rejects.toThrow();
    expect(deleted()).toHaveLength(0);
    expect(await readShortcut(client, url)).toBe(other);
  } else {
    await removal;
    expect(deleted()).toHaveLength(1);
    expect(deleted()).toEqual([{ url, match: version }]);
    expect((await pod.fetch(url)).status).toBe(404);
  }
  expect((await pod.fetch(target)).ok).toBe(true);
  expect(reads).toBeGreaterThanOrEqual(2);
});

it.each([
  true,
  false,
])("rechecks after a server refuses a weak validator (changed %s)", async (changed) => {
  const { client, pod, fetch, replace } = await fixture();
  const attempts: Array<string | null> = [];
  let newer = false;
  fetch.mockImplementation(async (input, init) => {
    if (String(input) !== url) return pod.fetch(input, init);
    if (init?.method === "DELETE") {
      const match = new Headers(init.headers).get("if-match");
      attempts.push(match);
      if (match) {
        if (changed) {
          await replace(other);
          newer = true;
        }
        return new Response(null, { status: 412 });
      }
    }
    const response = await pod.fetch(input, init);
    if (response.ok) response.headers.set("etag", newer ? 'W/"two"' : 'W/"one"');
    return response;
  });
  const removal = removePlacement(client, item);
  if (changed) {
    await expect(removal).rejects.toThrow();
    expect(attempts).toEqual(['"one"']);
    expect(await readShortcut(client, url)).toBe(other);
  } else {
    await removal;
    expect(attempts).toEqual(['"one"', null]);
    expect((await pod.fetch(url)).status).toBe(404);
  }
  expect((await pod.fetch(target)).ok).toBe(true);
});

it("won't remove a document, foreign shortcut or foreign target as a placement", async () => {
  const { client, fetch } = await fixture();
  const foreign = "https://neighbour.example/";
  for (const change of [
    { url: target },
    { url: foreign + path },
    { target: `${foreign}docs/a.ttl` },
  ])
    await expect(removePlacement(client, { ...item, ...change })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
