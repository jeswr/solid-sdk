// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { createSolidDriveClient, type DriveClient } from "../src/apps/drive/lib/client/client";
import { holdsBytes, storedValidator } from "../src/apps/drive/lib/client/read-back";
import {
  alreadyBridged,
  bridgedTransport,
  bridgeServerGaps,
  folderReceipt,
  isCheckedTag,
} from "../src/apps/drive/lib/client/server-gaps";
import * as ops from "../src/apps/drive/lib/operations/operations";
import { moveWithValidator } from "../src/apps/drive/state/undo";
import { DRIVE, OWNER, PRIVATE, ROOT, wacPod } from "./drive-wac-pod";

type Pod = Awaited<ReturnType<typeof wacPod>>;
interface Server {
  /** Only weak ETags, which never pass If-Match. */
  readonly weak?: boolean;
  /** PUT says which version it made. */
  readonly receipts?: boolean;
}
const FOLDER = "https://pod.test/f/";
const SECRET = `${PRIVATE}secret`;

/** A pod behind a server that leaves out what `server` doesn't name. */
async function serve(server: Server) {
  const f: Pod = await wacPod();
  const writes: { url: string; method: string; ifMatch: string | null }[] = [];
  // The pod's own ETags for access documents are whole documents, which no header may hold.
  const versions = new Map<string, string>();
  const short = (etag: string) => {
    if (!versions.has(etag)) versions.set(etag, `"acl-${versions.size}"`);
    return versions.get(etag) as string;
  };
  /** Runs before each request, and may change what is stored behind the client's back. */
  let before: ((url: string, method: string) => Promise<void>) | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    const url = String(input);
    const method = init?.method ?? "GET";
    await before?.(url, method);
    if (method === "PUT" || method === "DELETE")
      writes.push({ url, method, ifMatch: headers.get("if-match") });
    if (server.weak && headers.has("if-match")) return new Response(null, { status: 412 });
    const access = url.endsWith(".policy");
    const ifMatch = headers.get("if-match");
    if (access && ifMatch)
      headers.set(
        "if-match",
        [...versions].find(([, name]) => name === ifMatch)?.[0] ?? "another version",
      );
    const response = await f.fetch(input, { ...init, headers });
    const sent = new Headers(response.headers);
    const own = sent.get("etag");
    if (access && own) sent.set("etag", short(own));
    sent.delete("x-solid-drive-parent-validators");
    if (method === "PUT" && !server.receipts) sent.delete("etag");
    const etag = sent.get("etag");
    if (etag && server.weak) sent.set("etag", `W/${etag}`);
    return new Response(response.body, { status: response.status, headers: sent });
  };
  const options = { storageUrl: ROOT, fetch, webId: OWNER };
  return {
    f,
    writes,
    options,
    client: createSolidDriveClient(options),
    onRequest: (next: typeof before) => {
      before = next;
    },
    text: async (url: string) => (await f.pod.fetch(url)).text(),
  };
}
const trash = async (client: DriveClient, url: string) =>
  ops.trashItems(client, DRIVE, [await client.stat(url)], { webId: OWNER });

const undo = (
  options: Parameters<typeof moveWithValidator>[0],
  renamed: string,
  moved: Awaited<ReturnType<DriveClient["move"]>> | undefined,
) =>
  moveWithValidator(options, renamed, SECRET, moved?.etag ?? "", moved?.tree, moved?.verifyHeaders);

describe.each([
  ["weak ETags", { weak: true, receipts: true }],
  ["weak ETags and no version in answers to writes", { weak: true }],
  ["no version in answers to writes, like Community Solid Server", {}],
] as [string, Server][])("a server with %s", (_name, server) => {
  it("makes folders, uploads, copies and renames", async () => {
    const { client, text, f } = await serve(server);
    const folder = await ops.createFolder(client, PRIVATE, "New");
    await ops.uploadFile(client, folder, new Blob(["hello"]), "a.txt");
    const file = `${folder}a.txt`;
    const copy = await ops.copyItem(client, await client.stat(file));
    const renamed = await ops.renameItem(client, await client.stat(file), "b.txt");
    expect(await text(copy)).toBe("hello");
    expect(await text(renamed)).toBe("hello");
    expect(f.pod.has(file)).toBe(false);
  });

  // Deleting used to be refused outright by every one of these servers.
  it("moves a file to the trash, brings it back and deletes it for ever", async () => {
    const { client, text, f } = await serve(server);
    const first = await trash(client, SECRET);
    expect(first.failed).toEqual([]);
    expect(f.pod.has(SECRET)).toBe(false);
    expect((await ops.listTrash(client, DRIVE)).map(({ name }) => name)).toEqual(["secret"]);
    const restored = await ops.restoreItems(client, DRIVE, first.done);
    expect(restored.failed).toEqual([]);
    expect(await text(SECRET)).toBe("secret contents");
    const second = await trash(client, SECRET);
    expect((await ops.deleteForever(client, DRIVE, second.done)).failed).toEqual([]);
    expect(await ops.listTrash(client, DRIVE)).toEqual([]);
  });

  it("moves a folder to the trash with everything in it", async () => {
    const { client, f } = await serve(server);
    const result = await trash(client, PRIVATE);
    expect(result.failed).toEqual([]);
    expect(f.pod.has(SECRET)).toBe(false);
  });

  it("undoes a rename", async () => {
    const { client, options, text } = await serve(server);
    let identity: Awaited<ReturnType<DriveClient["move"]>> | undefined;
    const renamed = await ops.renameItem(client, await client.stat(SECRET), "b", (moved) => {
      identity = moved;
    });
    await undo(options, renamed, identity);
    expect(await text(SECRET)).toBe("secret contents");
  });

  it("refuses to undo a rename once the file has changed", async () => {
    const { client, options, text, f } = await serve(server);
    let identity: Awaited<ReturnType<DriveClient["move"]>> | undefined;
    const renamed = await ops.renameItem(client, await client.stat(SECRET), "b", (moved) => {
      identity = moved;
    });
    await f.pod.fetch(renamed, { method: "PUT", body: "newer" });
    await expect(undo(options, renamed, identity)).rejects.toThrow();
    expect(await text(renamed)).toBe("newer");
  });

  it("keeps an original that changed after it was copied", async () => {
    const { client, onRequest, text, f } = await serve(server);
    const item = await client.stat(SECRET);
    let changed = false;
    onRequest(async (url, method) => {
      if (changed || method !== "PUT" || !url.includes("/.trash/") || !url.endsWith("secret"))
        return;
      changed = true;
      await f.pod.fetch(SECRET, { method: "PUT", body: "a later edit" });
    });
    const result = await ops.trashItems(client, DRIVE, [item], { webId: OWNER });
    expect(changed).toBe(true);
    expect(result.done).toEqual([]);
    expect(await text(SECRET)).toBe("a later edit");
  });
});

describe("weak ETags that stay the same while the bytes change", () => {
  /** The original or its copy changes without its ETag changing, once the copy is complete. */
  const swap = async (which: "original" | "copy") => {
    const server = await serve({ weak: true, receipts: true });
    let copy: string | undefined;
    const pod = server.f.pod.fetch;
    server.onRequest(async (url, method) => {
      if (method === "PUT" && url.includes("/.trash/") && url.endsWith("/secret")) copy = url;
    });
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const response = await server.options.fetch(input, init);
      const target = which === "original" ? SECRET : copy;
      const stored = copy && (await (await pod(copy)).text());
      return (init?.method ?? "GET") === "GET" &&
        String(input) === target &&
        stored === "secret contents"
        ? new Response("other contents!", { headers: response.headers })
        : response;
    };
    return { ...server, client: createSolidDriveClient({ ...server.options, fetch }) };
  };
  it.each(["original", "copy"] as const)("never deletes when the %s differs", async (which) => {
    const { client, writes, f } = await swap(which);
    const result = await trash(client, SECRET);
    expect(result.done).toEqual([]);
    expect(f.pod.has(SECRET)).toBe(true);
    expect(writes).not.toContainEqual(expect.objectContaining({ url: SECRET, method: "DELETE" }));
  });
});

describe("the bridge", () => {
  const Url_ = "https://pod.test/a.txt";
  const Folder = "https://pod.test/f/";
  /** Answers in turn, and notes what was asked. */
  const script = (...answers: (Response | Error)[]) => {
    const asked: [string, string, string | null][] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : undefined;
      asked.push([
        init?.method ?? request?.method ?? "GET",
        request?.url ?? String(input),
        new Headers(init?.headers ?? request?.headers).get("if-match"),
      ]);
      const next = answers.shift();
      if (!next) throw new Error("unexpected request");
      if (next instanceof Error) throw next;
      return next;
    };
    return { fetch: bridgeServerGaps(fetch), raw: fetch, asked, answers };
  };
  const answer = (etag?: string, status = 200, body: string | null = null, more = {}) =>
    new Response(body, { status, headers: { ...(etag ? { etag } : {}), ...more } });
  const Checked = '"drive-checked:1"';
  const listing = (etag: string, ...members: string[]) =>
    answer(
      etag,
      200,
      `<${Folder}> a <http://www.w3.org/ns/ldp#Container>. ${members
        .map((m) => `<${Folder}> <http://www.w3.org/ns/ldp#contains> <${Folder}${m}>.`)
        .join(" ")}`,
      { "content-type": "text/turtle" },
    );

  it("is made once for each transport", () => {
    const { fetch, raw } = script();
    expect(bridgeServerGaps(raw)).toBe(fetch);
    expect(bridgeServerGaps(fetch)).toBe(fetch);
    expect(bridgedTransport(fetch)).toBe(raw);
    expect(bridgedTransport(raw)).toBe(raw);
    const wrapped = alreadyBridged(async (input, init) => fetch(input, init), fetch);
    expect(bridgeServerGaps(wrapped)).toBe(wrapped);
    expect(bridgedTransport(wrapped)).toBe(raw);
  });

  it("shows a weak ETag as a checked one, on clones too, and leaves others alone", async () => {
    const { fetch } = script(answer('W/"1"'), answer('"1"'), answer());
    const weak = await fetch(Url_);
    expect(weak.headers.get("etag")).toBe(Checked);
    expect(weak.clone().headers.get("etag")).toBe(Checked);
    expect(isCheckedTag(weak.headers.get("etag"))).toBe(true);
    const strong = (await fetch(Url_)).headers.get("etag");
    expect(strong).toBe('"1"');
    expect(isCheckedTag(strong)).toBe(false);
    expect((await fetch(Url_)).headers.get("etag")).toBeNull();
    expect(isCheckedTag(undefined)).toBe(false);
  });

  it("checks a conditional read itself", async () => {
    const { fetch, asked } = script(answer('W/"1"'), answer('W/"2"', 200, "x"));
    const init = { headers: { "if-match": Checked } };
    expect((await fetch(Url_, init)).status).toBe(200);
    expect((await fetch(Url_, init)).status).toBe(412);
    expect(asked.map(([, , ifMatch]) => ifMatch)).toEqual([null, null]);
  });

  it("lets the server check when only a proxy made the ETag weak", async () => {
    const { fetch, asked } = script(answer('W/"1"'), answer(undefined, 204));
    const sent = await fetch(Url_, { method: "DELETE", headers: { "if-match": Checked } });
    expect(sent.status).toBe(204);
    expect(asked).toEqual([
      ["HEAD", Url_, null],
      ["DELETE", Url_, '"1"'],
    ]);
  });

  it("writes without the server's check only after its own, and remembers that server", async () => {
    const { fetch, asked } = script(
      answer('W/"1"'),
      answer(undefined, 412),
      answer('W/"1"'),
      answer(undefined, 204),
      answer('W/"1"'),
      answer(undefined, 204),
    );
    const init = () => ({ method: "DELETE", headers: { "if-match": Checked } });
    await fetch(new Request(Url_, init()));
    await fetch(Url_, init());
    expect(asked).toEqual([
      ["HEAD", Url_, null],
      ["DELETE", Url_, '"1"'],
      ["HEAD", Url_, null],
      ["DELETE", Url_, null],
      ["HEAD", Url_, null],
      ["DELETE", Url_, null],
    ]);
  });

  it.each([
    ["changed", "PUT", answer('W/"2"'), 412],
    ["was removed", "PUT", answer(undefined, 404), 412],
    ["was already deleted", "DELETE", answer(undefined, 404), 404],
    ["can't be read", "DELETE", answer(undefined, 503), 503],
  ])("sends nothing when the item %s", async (_what, method, current, status) => {
    const { fetch, asked } = script(current);
    const init = { method, headers: { "if-match": Checked } };
    expect((await fetch(Url_, init)).status).toBe(status);
    expect(asked).toHaveLength(1);
  });

  it("stops when the item changed while the server was refusing", async () => {
    const { fetch, asked } = script(answer('W/"1"'), answer(undefined, 412), answer('W/"2"'));
    const init = { method: "DELETE", headers: { "if-match": Checked } };
    expect((await fetch(Url_, init)).status).toBe(412);
    expect(asked).toHaveLength(3);
  });

  it("sends the body of a request again", async () => {
    const { fetch, answers } = script(answer('W/"1"'), answer(undefined, 412), answer('W/"1"'));
    answers.push(answer('W/"2"', 201));
    const request = new Request(Url_, {
      method: "PUT",
      body: "text",
      headers: { "if-match": Checked },
    });
    expect((await fetch(request)).headers.get("etag")).toBe('"drive-checked:2"');
  });

  it("reads back only what this transport made", async () => {
    const type = { "content-type": "text/plain" };
    const { fetch, asked } = script(
      answer(undefined, 201),
      answer('"1"', 200, "", type),
      answer(undefined, 205),
      answer('"2"', 200, "text", type),
      answer(undefined, 205),
    );
    const put = (body: string, condition: Record<string, string>) =>
      fetch(Url_, { method: "PUT", body, headers: { ...type, ...condition } });
    expect((await put("", { "if-none-match": "*" })).headers.get("etag")).toBe('"1"');
    expect((await put("text", { "if-match": '"1"' })).headers.get("etag")).toBe('"2"');
    // Somebody else's version: its replacement is never taken for ours.
    expect((await put("text", { "if-match": '"9"' })).headers.get("etag")).toBeNull();
    expect(asked).toHaveLength(5);
  });

  it("takes no version for a new file sent without its kind", async () => {
    const { fetch } = script(
      answer(undefined, 201),
      answer('"1"', 200, "a", { "content-type": "text/plain" }),
    );
    const init = { method: "PUT", body: new Blob(["a"]), headers: { "if-none-match": "*" } };
    expect((await fetch(Url_, init)).headers.get("etag")).toBeNull();
  });

  it("reads back an access document the server named", async () => {
    const type = { "content-type": "text/plain" };
    const { fetch } = script(
      answer('"1"', 200, null, { link: `<a.txt.acl>; rel="acl", <http://[>; rel="acl"` }),
      answer(undefined, 205),
      answer('"2"', 200, "rules", type),
    );
    await fetch(Url_, { method: "HEAD" });
    const saved = await fetch(`${Url_}.acl`, {
      method: "PUT",
      body: new Blob(["rules"]),
      headers: { ...type, "if-match": '"1"' },
    });
    expect(saved.headers.get("etag")).toBe('"2"');
  });

  const writeIn = async (before: Response | Error, ...answers: (Response | Error)[]) => {
    const made = script(before, answer('"1"'), ...answers);
    await made.fetch(Folder, { method: "HEAD", headers: { "if-match": '"1"' } });
    const saved = await made.fetch(`${Folder}new`, {
      method: "PUT",
      headers: { "if-none-match": "*" },
    });
    return folderReceipt(saved.headers, Folder);
  };
  it("says which version our write gave the folder", async () => {
    expect(
      await writeIn(listing('"1"', "old"), answer('"n"', 201), listing('"2"', "old", "new")),
    ).toBe('"2"');
  });
  it.each<[string, [Response | Error, ...(Response | Error)[]]]>([
    ["had changed before", [listing('"0"'), answer('"n"', 201)]],
    ["could not be listed before", [new Error("offline"), answer('"n"', 201)]],
    ["had no version", [listing("", "old"), answer('"n"', 201)]],
    ["is the same version", [listing('"1"'), answer('"n"', 201), listing('"1"', "new")]],
    [
      "changed in another way too",
      [listing('"1"'), answer('"n"', 201), listing('"2"', "new", "other")],
    ],
    ["could not be listed after", [listing('"1"'), answer('"n"', 201), new Error("offline")]],
  ])("claims nothing about a folder that %s", async (_what, answers) => {
    expect(await writeIn(...answers)).toBeUndefined();
  });

  it("keeps the server's own word on the folder", async () => {
    const said = { "x-solid-drive-parent-validators": JSON.stringify({ [FOLDER]: '"7"' }) };
    expect(await writeIn(listing('"1"'), answer('"n"', 201, null, said))).toBe('"7"');
  });
  it("ignores a folder receipt that isn't one", () => {
    const receipt = (value: string) =>
      folderReceipt(new Headers({ "x-solid-drive-parent-validators": value }), Folder);
    for (const value of ["no json", "3", "{}", JSON.stringify({ [Folder]: 'W/"1"' })])
      expect(receipt(value)).toBeUndefined();
  });

  it("passes on a refused write as it was answered", async () => {
    const { fetch } = script(answer(undefined, 403));
    const refused = await fetch(Url_, { method: "PUT", headers: { "if-none-match": "*" } });
    expect(refused.status).toBe(403);
  });
});

describe("reading back", () => {
  const Folder = "https://pod.test/f/";
  const stored = (body: string, sent = "", type = "text/turtle", url = Folder) =>
    storedValidator(
      async () => new Response(body, { headers: { etag: '"1"', "content-type": type } }),
      url,
      sent,
      type,
    );
  it("takes a new folder's version only while it is empty", async () => {
    const own = `<${Folder}> a <http://www.w3.org/ns/ldp#Container>.`;
    expect(await stored(own)).toBe('"1"');
    expect(
      await stored(`${own} <${Folder}> <http://www.w3.org/ns/ldp#contains> <${Folder}x>.`),
    ).toBeUndefined();
    expect(await stored(`${own} <${Folder}> <urn:a> <urn:b>.`)).toBeUndefined();
  });
  it("takes no version it can't be sure of", async () => {
    const url = `${FOLDER}a.txt`;
    expect(await stored("text", "text", "text/plain", url)).toBe('"1"');
    expect(await stored("next", "text", "text/plain", url)).toBeUndefined();
    expect(await stored("", "x".repeat(5 * 1024 * 1024 + 1), "text/turtle", url)).toBeUndefined();
    const reply = (init: ResponseInit) =>
      storedValidator(async () => new Response("text", init), url, "text", "text/plain");
    expect(await reply({ status: 404 })).toBeUndefined();
    expect(await reply({ headers: { "content-type": "text/plain" } })).toBeUndefined();
    expect(
      await storedValidator(() => Promise.reject(new Error("offline")), url, "text", "text/plain"),
    ).toBeUndefined();
    expect(await stored("<urn:a> <urn:b> 1 .", "<urn:a> <urn:b> 1 .", "text/turtle", url)).toBe(
      '"1"',
    );
    expect(
      await stored("<urn:a> <urn:b> 1 .", "<urn:a> <urn:b> 2 .", "text/turtle", url),
    ).toBeUndefined();
  });
  it("compares every byte", async () => {
    const holds = (body: string | null, status = 200) =>
      holdsBytes(async () => new Response(body, { status }), Folder, new Blob(["abc"]));
    expect(await holds("abc")).toBe(true);
    for (const other of ["abd", "abcd", "ab", null]) expect(await holds(other)).toBe(false);
    expect(await holds("abc", 500)).toBe(false);
  });
});
