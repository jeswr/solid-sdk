// AUTHORED-BY Claude Opus 5.6
// A Community Solid Server puts the media type in its ETags and reads it back only up to the first
// hyphen, so it answered 304 to Drive's own version check of every Office file: the upload failed
// and left an empty file behind.
import { expect, it } from "vitest";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { askVersion } from "../src/apps/drive/lib/client/commit";
import {
  deleteForever,
  listTrash,
  restoreItems,
  trashItems,
} from "../src/apps/drive/lib/operations/operations";
import { moveWithValidator } from "../src/apps/drive/state/undo";
import { rdfPod } from "./drive-rdf-pod";
import { DRIVE, OWNER, PRIVATE, ROOT } from "./drive-wac-pod";

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function office() {
  const f = await rdfPod();
  const from = `${PRIVATE}plan.docx`;
  const refused: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    if (
      String(input).endsWith(".docx") &&
      (method === "GET" || method === "HEAD") &&
      new Headers(init?.headers).has("if-match")
    ) {
      refused.push(method);
      return new Response(null, { status: 304 });
    }
    return f.fetch(input, init);
  };
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch, webId: OWNER });
  const put = (text: string, ifMatch?: string) =>
    client.write(
      from,
      new Blob([text]),
      { contentType: WORD, ...(ifMatch ? { ifMatch } : { ifNoneMatch: "*" as const }) },
      { kind: "protect-ancestors" },
    );
  return { f, from, fetch, client, put, refused };
}

it("keeps a Word file, and its next version", async () => {
  const { from, client, put, refused } = await office();
  await put("first");
  const { etag } = await client.stat(from);
  await put("second", etag);
  expect(await (await client.read(from)).text()).toBe("second");
  expect(refused).not.toHaveLength(0);
});

it("still refuses to replace a version it hasn't seen", async () => {
  const { from, client, put } = await office();
  await put("first");
  const { etag } = await client.stat(from);
  await put("theirs", etag);
  await expect(put("mine", etag)).rejects.toThrow();
  expect(await (await client.read(from)).text()).toBe("theirs");
});

it("undoes a move of a Word file", async () => {
  const { f, from, fetch, client, put } = await office();
  await put("first");
  const approved = await client.stat(from);
  const to = `${PRIVATE}moved.docx`;
  await moveWithValidator(
    { storageUrl: ROOT, fetch, webId: OWNER },
    from,
    to,
    approved.etag as string,
    undefined,
    approved.verifyHeaders,
  );
  expect(f.pod.has(from)).toBe(false);
  expect(await (await client.read(to)).text()).toBe("first");
});

it("brings a Word file back from Trash, and deletes one forever", async () => {
  const { f, from, client, put } = await office();
  await put("first");
  const bin = async () => {
    await trashItems(client, DRIVE, [await client.stat(from)], { webId: OWNER });
    const [entry] = await listTrash(client, DRIVE);
    if (!entry) throw new Error("Nothing in Trash");
    return entry;
  };
  await restoreItems(client, DRIVE, [await bin()]);
  expect(await (await client.read(from)).text()).toBe("first");
  const entry = await bin();
  await deleteForever(client, DRIVE, [entry]);
  expect([f.pod.has(from), f.pod.has(entry.url)]).toEqual([false, false]);
});

it("won't act on a Word file that changed since it was looked at", async () => {
  const { from, client, put } = await office();
  await put("first");
  const { etag } = await client.stat(from);
  await put("theirs", etag);
  await expect(client.stat(from, { ifMatch: etag as string })).rejects.toThrow();
  await expect(client.remove(from, { ifMatch: etag as string })).rejects.toThrow();
  expect(await (await client.read(from)).text()).toBe("theirs");
});

it.each([
  ["a real 304", { "if-none-match": '"a"' }],
  ["one that names both", { "if-match": '"a"', "if-none-match": '"a"' }],
])("asks once for %s", async (_name, headers) => {
  let asked = 0;
  const response = await askVersion(
    async () => {
      asked += 1;
      return new Response(null, { status: 304 });
    },
    new Headers(headers as Record<string, string>),
  );
  expect([response.status, asked]).toEqual([304, 1]);
});

it("asks again without the version when a server takes that for an unchanged file", async () => {
  const asked: (string | null)[] = [];
  const response = await askVersion(
    async (headers) => {
      const named = new Headers(headers).get("if-match");
      asked.push(named);
      return new Response(null, { status: named ? 304 : 200 });
    },
    new Headers({ "if-match": '"a"' }),
  );
  expect([response.status, asked]).toEqual([200, ['"a"', null]]);
});
