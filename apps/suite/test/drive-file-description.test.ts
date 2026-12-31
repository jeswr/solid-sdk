// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { LiteralFrom, RequiredAs } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { accessControl } from "../src/apps/drive/lib/client/access";
import {
  createSolidDriveClient,
  DrivePartialFailureError,
} from "../src/apps/drive/lib/client/client";
import {
  DriveDescriptionError,
  fileDescriptions,
  verifyDescriptionLink,
} from "../src/apps/drive/lib/client/file-description";
import { deletionLedger } from "../src/apps/drive/lib/client/protection-ledger";
import { isomorphicGraph } from "../src/apps/drive/lib/client/rdf";
import { RDF_READ_BACK_LIMIT } from "../src/apps/drive/lib/client/read-back";
import { DCTERMS, LDP, POSIX, RDF } from "../src/apps/drive/lib/model/vocab";
import {
  moveItems,
  renameItem,
  restoreItems,
  trashItems,
} from "../src/apps/drive/lib/operations/operations";
import { trashIndexFrom } from "../src/apps/drive/lib/operations/trash-index";
import {
  ACL,
  aclBody,
  DRIVE,
  OWNER,
  PRIVATE,
  PUBLIC,
  ROOT,
  turtle,
  WacFields,
  wacPod,
} from "./drive-wac-pod";

const original = `${PRIVATE}secret`;
const renamed = `${PRIVATE}report.txt`;
const descriptionType = '<urn:npm:solid:community-server:meta:DescriptionResource>; rel="type"';
const format = "http://www.w3.org/ns/ma-ont#format";
const title = 'Lighthouse "_:inserts" — 2011';

class Fields extends WacFields {
  set modified(date: Date) {
    RequiredAs.object(this, DCTERMS.modified, date, LiteralFrom.dateTime);
  }
  text(predicate: string, value: string) {
    RequiredAs.object(this, predicate, value, LiteralFrom.string);
  }
  integer(predicate: string, value: number) {
    RequiredAs.object(this, predicate, value, LiteralFrom.integer);
  }
}

function extras(url: string, name = title) {
  const graph = new Store();
  const resource = new Fields(url, graph, DataFactory);
  resource.text(`${DCTERMS.ns}title`, name);
  resource.iris("urn:note").add(`${url}.meta#note`);
  const note = new Fields(`${url}.meta#note`, graph, DataFactory);
  note.iris("urn:about").add(`${url}#detail`);
  note.iris("urn:credit").add(OWNER);
  note.text(format, "keep this");
  return graph;
}

function generated(file: string, time: number) {
  const graph = new Store();
  const resource = new Fields(file, graph, DataFactory);
  resource.modified = new Date(time);
  resource.iris(RDF.type).add(LDP.Resource);
  resource.text(format, "text/plain");
  resource.text(POSIX.size, "15");
  return graph;
}

type Intercept = (url: string, method: string, init?: RequestInit) => Promise<Response | undefined>;

/** CSS exposes a virtual .meta, with no own ACL or ETag. Editing it can
 * change the file ETag. Deleting the file also removes the description. */
async function fixture(changeFileTag = true, includeParentReceipt = true) {
  const f = await wacPod();
  const data = new Map<string, Store>([[original, extras(original)]]);
  const times = new Map<string, number>();
  const link = new Map<string, string>();
  const weak = new Set<string>();
  const metaLink = new Map<string, string>();
  const facts = (file: string) => generated(file, times.get(file) ?? 1000);
  const patches: string[] = [];
  let before: Intercept | undefined;
  let ignore = false;
  let lostAcknowledgement = false;
  const attach = (file: string) => `<${file}.meta>; rel="describedby"`;
  f.after(async (url, method, response) => {
    if (lostAcknowledgement && method === "PATCH" && url.endsWith(".meta") && response.ok)
      throw new TypeError("The connection closed after writing");
    if (response.ok && !url.endsWith("/") && !url.endsWith(".policy") && !url.endsWith(".meta")) {
      const etag = response.headers.get("etag");
      if (etag && weak.has(url)) response.headers.set("etag", `W/${etag}`);
      if (method === "DELETE") data.delete(url);
      if (method === "GET" || method === "HEAD")
        response.headers.append("link", link.get(url) ?? attach(url));
    }
    return response;
  });
  f.intercept(async (url, init) => {
    const method = init?.method ?? "GET";
    const early = await before?.(url, method, init);
    if (early) return early;
    if (!url.endsWith(".meta")) return;
    const file = url.slice(0, -5);
    const current = await f.pod.fetch(file);
    if (!current.ok) return new Response(null, { status: 404 });
    const generated = facts(file);
    if (method === "GET") {
      const dataset = new Store([...generated, ...(data.get(file) ?? [])]);
      return new Response(await turtle(dataset), {
        headers: { link: metaLink.get(file) ?? descriptionType, "content-type": "text/turtle" },
      });
    }
    if (method !== "PATCH") throw new Error("Only insert patches are allowed");
    patches.push(file);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("content-type")).toBe("text/n3");
    // The two formula bodies are Turtle. Parse the bytes the client actually sent.
    const formulas = [...String(init?.body).matchAll(/\{\n([\s\S]*?)\n\}/g)];
    expect(formulas).toHaveLength(2);
    const [where, inserts] = await Promise.all(
      formulas.map(([, body]) => parseRdf(body as string, "text/turtle", { baseIRI: url })),
    );
    if (!isomorphicGraph(generated, where as Store)) return new Response(null, { status: 409 });
    if (!ignore) data.set(file, new Store([...(data.get(file) ?? []), ...(inserts as Store)]));
    times.set(file, (times.get(file) ?? 1000) + 100);
    if (!changeFileTag) return new Response(null, { status: 204 });
    const update = await f.pod.fetch(file, {
      method: "PUT",
      headers: { "content-type": current.headers.get("content-type") as string },
      body: await current.blob(),
    });
    expect(update.ok).toBe(true);
    const headers = new Headers();
    const receipt = update.headers.get("x-solid-drive-parent-validators");
    if (includeParentReceipt && receipt) headers.set("x-solid-drive-parent-validators", receipt);
    return new Response(null, { status: 205, headers });
  });
  const client = createSolidDriveClient({
    storageUrl: ROOT,
    fetch: f.fetch,
    webId: OWNER,
    confirmAccess: async () => "keep",
  });
  const rename = async () => renameItem(client, await client.stat(original), "report.txt");
  const assertOriginal = async () => {
    expect(await (await f.pod.fetch(original)).text()).toBe("secret contents");
    expect(isomorphicGraph(extras(original), data.get(original) as Store)).toBe(true);
    expect(f.calls).not.toContainEqual({ url: original, method: "DELETE" });
  };
  return {
    ...f,
    client,
    data,
    times,
    weak,
    link,
    metaLink,
    patches,
    rename,
    assertOriginal,
    before(callback: Intercept) {
      before = callback;
    },
    ignore() {
      ignore = true;
    },
    loseAcknowledgement() {
      lostAcknowledgement = true;
    },
  };
}

it("renames the file, relocates its description and fragments and keeps the destination's file facts", async () => {
  const f = await fixture();
  expect(await f.rename()).toBe(renamed);
  expect(f.data.has(original)).toBe(false);
  expect(isomorphicGraph(f.data.get(renamed) as Store, extras(renamed))).toBe(true);
  expect(f.patches).toEqual([renamed]);
  expect(f.calls.filter(({ method, url }) => method === "DELETE" && url.endsWith(".meta"))).toEqual(
    [],
  );
});

it("keeps distinct notes about the source and destination from becoming a single statement", async () => {
  const f = await fixture();
  const data = extras(original);
  const fields = new Fields(original, data, DataFactory);
  fields.iris("urn:refers-to").add(original);
  fields.iris("urn:refers-to").add(renamed);
  f.data.set(original, data);
  await expect(f.rename()).rejects.toThrow();
  expect(f.patches).toHaveLength(0);
  expect(f.data.get(original)).toBe(data);
  expect(f.calls).not.toContainEqual({ url: original, method: "DELETE" });
});

it.each([
  "text",
  "integer",
])("does not drop a user's stat:mtime (%s) on a server that only generates size", async (kind) => {
  const f = await fixture();
  const data = extras(original);
  const fields = new Fields(original, data, DataFactory);
  if (kind === "text") fields.text(POSIX.mtime, "recorded at sundown");
  else fields.integer(POSIX.mtime, 9999);
  f.data.set(original, data);
  await expect(f.rename()).rejects.toThrow();
  expect(f.data.get(original)).toBe(data);
  expect(f.calls).not.toContainEqual({ url: original, method: "DELETE" });
});

it("recognises the integer size and mtime generated together on disk", async () => {
  const f = await fixture();
  const facts = generated(original, 1000);
  const fields = new Fields(original, facts, DataFactory);
  fields.integer(POSIX.size, 15);
  fields.integer(POSIX.mtime, 1);
  const data = new Store([...facts, ...extras(original)]);
  f.before(async (url) =>
    url === `${original}.meta`
      ? new Response(await turtle(data), {
          headers: { "content-type": "text/turtle", link: descriptionType },
        })
      : undefined,
  );
  const descriptions = fileDescriptions(
    ROOT,
    f.fetch,
    accessControl(f.fetch, ROOT),
    () => new Error(),
  );
  const captured = await descriptions.capture(
    original,
    new Headers({ link: `<${original}.meta>; rel=describedby` }),
  );
  if (!captured) throw new Error("Missing description");
  expect(isomorphicGraph(captured.facts, facts)).toBe(true);
  expect(isomorphicGraph(captured.data, extras(original))).toBe(true);
});

it("keeps new destination notes on rollback when only the destination has a description", async () => {
  const f = await fixture(false);
  f.data.clear();
  f.link.set(original, "<other>; rel=type");
  const other = extras(renamed, "Written after the copy");
  let cancelled = false;
  await expect(
    f.client.move(
      original,
      renamed,
      { kind: "preserve-source" },
      {
        beforeDelete: async () => {
          cancelled = true;
          f.data.set(renamed, other);
          throw new Error("Cancel the move");
        },
      },
    ),
  ).rejects.toThrow();
  expect(cancelled).toBe(true);
  expect(f.calls).not.toContainEqual({ url: renamed, method: "DELETE" });
  expect(f.data.get(renamed)).toBe(other);
  expect(await (await f.pod.fetch(original)).text()).toBe("secret contents");
});

it.each([
  "*",
  '"old", "new"',
])("never accepts %s as the sole version of a described file", async (tag) => {
  const f = await fixture();
  let deletes = 0;
  f.before(async (url, method, init) => {
    if (url !== original) return;
    if (method === "DELETE") {
      deletes++;
      return new Response(null, { status: 412 });
    }
    if (method !== "GET" && method !== "HEAD") return;
    const response = await f.pod.fetch(url, { ...init, headers: {} });
    response.headers.set("etag", tag);
    response.headers.set("link", `<${original}.policy>; rel="acl"`);
    return response;
  });
  await expect(f.rename()).rejects.toThrow();
  expect(deletes).toBe(0);
  expect(f.patches).toEqual([]);
  await f.assertOriginal();
});

it.each([
  "move",
  "read",
  "insert",
  "changed",
  "missing parent receipt",
])("a folder move protects its child's description (%s)", async (step) => {
  const f = await fixture(true, step !== "missing parent receipt");
  const destination = `${PUBLIC}moved/`;
  const child = `${destination}secret`;
  f.before(async (url, method) => {
    if (step === "read" && url === `${original}.meta` && method === "GET")
      return new Response(null, { status: 403 });
    if (step === "insert" && url === `${child}.meta` && method === "PATCH")
      return new Response(null, { status: 412 });
    return undefined;
  });
  const result = f.client.move(
    PRIVATE,
    destination,
    { kind: "preserve-source" },
    {
      beforeDelete: async () => {
        if (step === "changed") f.data.set(child, extras(child, "Another note"));
      },
    },
  );
  if (step === "move") {
    const done = await result;
    expect(done.tree?.find(({ url }) => url === child)?.etag).toBe(
      (await f.client.stat(child)).etag,
    );
    expect((await f.anonymous(child)).status).toBe(403);
    expect(isomorphicGraph(f.data.get(child) as Store, extras(child))).toBe(true);
    expect(f.data.has(original)).toBe(false);
  } else {
    await expect(result).rejects.toThrow();
    await f.assertOriginal();
    expect(f.calls).not.toContainEqual({ method: "DELETE", url: PRIVATE });
    if (step === "read")
      expect(f.calls.every(({ method }) => ["GET", "HEAD"].includes(method))).toBe(true);
    if (step === "changed")
      expect(isomorphicGraph(f.data.get(child) as Store, extras(child, "Another note"))).toBe(true);
  }
});

it("installs the chosen private access before a move into a public folder, including the description", async () => {
  const f = await fixture();
  const to = `${PUBLIC}secret`;
  f.audit();
  f.before(async (url, method) => {
    if (url === `${to}.meta` && method === "PATCH")
      expect((await f.anonymous(to)).status).toBe(403);
    return undefined;
  });
  const result = await moveItems(f.client, [original], PUBLIC);
  expect(result.failed).toEqual([]);
  expect(f.exposures).toEqual([]);
  expect(isomorphicGraph(f.data.get(to) as Store, extras(to))).toBe(true);
  expect(result.done[0]?.identity.etag).toBe((await f.client.stat(to)).etag);
});

it.each([
  "source policy",
  "destination policy",
  "source link",
  "destination link",
  "description",
  "file",
])("rechecks the %s after preparing the insert and before sending any notes", async (change) => {
  const f = await fixture();
  const to = `${PUBLIC}secret`;
  let read = 0;
  f.before(async (url, method) => {
    if (url !== `${to}.meta` || method !== "GET" || ++read !== 2) return;
    if (change === "source policy")
      f.policies.set(`${PRIVATE}.policy`, await aclBody(PRIVATE, true));
    if (change === "destination policy") f.policies.set(`${to}.policy`, await aclBody(to, true));
    if (change === "source link") f.link.set(original, "<new.meta>; rel=describedby");
    if (change === "destination link") f.link.set(to, "<new.meta>; rel=describedby");
    if (change === "description") f.metaLink.set(to, `${descriptionType}, <private>; rel=acl`);
    if (change === "file")
      await f.pod.fetch(to, {
        method: "PUT",
        headers: { "content-type": "text/plain" },
        body: "A later version",
      });
    return undefined;
  });
  await expect(f.client.move(original, to, { kind: "preserve-source" })).rejects.toThrow();
  expect(read).toBeGreaterThanOrEqual(2);
  expect(f.calls).not.toContainEqual({ url: `${to}.meta`, method: "PATCH" });
  await f.assertOriginal();
  if (change === "file") expect(await (await f.pod.fetch(to)).text()).toBe("A later version");
  if (change === "destination policy")
    expect(f.policies.get(`${to}.policy`)).toBe(await aclBody(to, true));
});

it.each([
  ["Trash", "archive"],
  ["Trash", "payload"],
  ["Trash", "notes"],
  ["Trash", "deletion"],
  ["Trash", "promotion"],
  ["Restore", "payload"],
  ["Restore", "notes"],
  ["Restore", "deletion"],
] as const)("preserves a complete private file when %s stops just after the %s write", async (action, step) => {
  const f = await fixture();
  const item = await f.client.stat(original);
  const entry =
    action === "Restore"
      ? (await trashItems(f.client, DRIVE, [item], { webId: OWNER })).done[0]
      : undefined;
  if (action === "Restore" && !entry) throw new Error("Missing recovery file");
  const index = `${DRIVE}.trash/index.ttl`;
  const source = entry?.url ?? original;
  // Simulate losing the acknowledgement and all further access to the pod.
  // No rollback, marker write or recheck after that point may save the test.
  let stopped = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (stopped) throw new TypeError("Connection lost");
    const response = await f.fetch(input, init);
    const url = String(input);
    if (!response.ok) return response;
    const put = init?.method === "PUT" && !!init.body;
    if (
      (step === "archive" && put && url.endsWith("/.access.json")) ||
      (step === "payload" && put && url.endsWith("/secret")) ||
      (step === "notes" && init?.method === "PATCH" && url.endsWith("/secret.meta")) ||
      (step === "deletion" && init?.method === "DELETE" && url === source) ||
      (step === "promotion" && put && url === index && !f.pod.has(source))
    ) {
      stopped = true;
      throw new TypeError("Connection lost after the write");
    }
    return response;
  };
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch, webId: OWNER });
  const result = entry
    ? await restoreItems(client, DRIVE, [entry])
    : await trashItems(client, DRIVE, [item], { webId: OWNER });
  expect(stopped).toBe(true);
  expect([...result.failed, ...(result.warnings ?? [])].length).toBeGreaterThan(0);
  const records = trashIndexFrom(
    await parseRdf(await (await f.pod.fetch(index)).text(), "text/turtle"),
  ).records;
  expect(records).toHaveLength(1);
  const record = records[0];
  if (!record) throw new Error("Missing transfer record");
  expect(record.originalLocation).toBe(original);
  const stored = record.value;
  const moved = step === "deletion" || step === "promotion";
  const destination = entry ? original : stored;
  const intact = moved ? destination : source;
  expect(f.pod.has(source)).toBe(!moved);
  expect(await (await f.pod.fetch(intact)).text()).toBe("secret contents");
  expect(isomorphicGraph(f.data.get(intact) as Store, extras(intact))).toBe(true);
  const archive = new URL(".access.json", stored).href;
  expect((await (await f.pod.fetch(archive)).text()).length).toBeGreaterThan(0);
  for (const url of [index, archive, original, stored]) {
    if (f.pod.has(url)) expect((await f.anonymous(url)).status, url).toBe(403);
  }
  if (step === "deletion") {
    expect(await deletionLedger(fetch).get(source)).toMatchObject({
      sources: [source],
      recovery: destination,
    });
  }
});

it("preserves the description through Trash and Restore", async () => {
  const f = await fixture();
  const writes: string[] = [];
  f.before(async (url, method, init) => {
    if (url.startsWith(`${DRIVE}.trash/`) && method === "PUT" && init?.body) writes.push(url);
    if (method === "PATCH") {
      const file = url.slice(0, -5);
      expect(f.calls.at(-2)).toEqual({ url: file, method: "HEAD" });
      if (file !== original) {
        expect(writes.slice(-2)).toEqual([new URL(".access.json", file).href, file]);
        expect((await f.anonymous(file)).status).toBe(403);
      }
    }
    return undefined;
  });
  const result = await trashItems(f.client, DRIVE, [await f.client.stat(original)], {
    webId: OWNER,
  });
  expect(result.failed).toEqual([]);
  const [entry] = result.done;
  if (!entry) throw new Error("The move produced no receipt");
  expect(entry.etag).toBe((await f.client.stat(entry.url)).etag);
  expect(f.calls.filter(({ url, method }) => url === entry.url && method === "PUT")).toHaveLength(
    2,
  );
  expect(isomorphicGraph(f.data.get(entry.url) as Store, extras(entry.url))).toBe(true);
  expect((await f.anonymous(entry.url)).status).toBe(403);
  expect((await restoreItems(f.client, DRIVE, [entry])).failed).toEqual([]);
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
  expect(f.data.has(entry.url)).toBe(false);
  expect(f.patches).toEqual([entry.url, original]);
});

it.each([
  "redirected parent ACL",
  "new own ACL",
  "refused insert",
  "lost acknowledgement",
  "changed notes",
])("keeps the original when a staged Trash description has a %s", async (failure) => {
  // An edit of just the notes need not change the PUT validator.
  const f = await fixture(false);
  let destination = "";
  let reads = 0;
  let injected = false;
  f.before(async (url, method) => {
    if (!url.startsWith(`${DRIVE}.trash/`)) return;
    if (url.endsWith("/secret.meta")) {
      destination = url.slice(0, -5);
      if (method === "GET" && ++reads === 2) {
        // The insert has been built and the access walk has already passed.
        if (failure === "redirected parent ACL") {
          f.endpoints.set(PRIVATE, `${PRIVATE}new.policy`);
          injected = true;
        }
        if (failure === "new own ACL") {
          f.policies.set(`${original}.policy`, await aclBody(original, true));
          injected = true;
        }
      }
      if (method === "PATCH" && failure === "refused insert") {
        injected = true;
        return new Response(null, { status: 403 });
      }
      if (method === "PATCH" && failure === "lost acknowledgement") {
        injected = true;
        f.loseAcknowledgement();
      }
    }
    if (
      failure === "changed notes" &&
      !injected &&
      f.patches.length &&
      url.endsWith("/index.ttl") &&
      method === "GET"
    ) {
      injected = true;
      f.data.set(destination, extras(destination, "Newer notes"));
    }
    return undefined;
  });
  const result = await trashItems(f.client, DRIVE, [await f.client.stat(original)], {
    webId: OWNER,
  });
  expect(injected).toBe(true);
  expect(result.done).toEqual([]);
  expect(result.failed).toHaveLength(1);
  await f.assertOriginal();
  if (failure === "lost acknowledgement" || failure === "changed notes") {
    expect(f.patches).toEqual([destination]);
    expect(f.calls).not.toContainEqual({ url: destination, method: "DELETE" });
    expect((await f.anonymous(destination)).status).toBe(403);
    expect(
      isomorphicGraph(
        f.data.get(destination) as Store,
        extras(destination, failure === "changed notes" ? "Newer notes" : title),
      ),
    ).toBe(true);
  } else {
    expect(f.patches).toEqual([]);
    if (failure === "refused insert") expect(f.pod.has(destination)).toBe(false);
    else expect(f.calls).not.toContainEqual({ url: `${destination}.meta`, method: "PATCH" });
  }
});

it.each([
  "unchanged",
  "edited notes",
  "advanced file version",
])("cancelling after the staged insert only removes an owned copy (%s)", async (state) => {
  const f = await fixture(state === "advanced file version");
  const trash = `${DRIVE}.trash/`;
  await f.client.prepareTrash(trash, { kind: "owner-only", webId: OWNER });
  const to = `${trash}${crypto.randomUUID()}/secret`;
  const stop = new AbortController();
  const moved = f.client.move(
    original,
    to,
    { kind: "preserve-source" },
    {
      privateOwner: OWNER,
      watch: {
        signal: stop.signal,
        onProgress: ({ done }) => {
          if (!done) return;
          if (state === "edited notes") f.data.set(to, extras(to, "Edited"));
          stop.abort();
        },
      },
    },
  );
  if (state === "unchanged") {
    await expect(moved).rejects.toMatchObject({ name: "AbortError" });
    expect(f.pod.has(to)).toBe(false);
    expect(f.data.has(to)).toBe(false);
  } else {
    const failure = (await moved.catch((error: unknown) => error)) as DrivePartialFailureError;
    expect(failure).toBeInstanceOf(DrivePartialFailureError);
    if (state === "edited notes") {
      // The edited copy no longer certifies the original graph. Keep both the
      // edited version and a separate, private backup of what we tried to move.
      const [retained, file, notes] = failure.retainedDestinations;
      expect(failure.retainedDestinations).toHaveLength(3);
      expect(retained).toBe(to);
      if (!file || !notes) throw new Error("Missing private file or description backup");
      expect(file.startsWith(`${ROOT}.drive-recovery-`)).toBe(true);
      expect(notes).toBe(new URL("1-secret-description.ttl", file).href);
      for (const url of [file, notes]) expect((await f.anonymous(url)).status).toBe(403);
      expect(await (await f.pod.fetch(file)).text()).toBe("secret contents");
      const graph = await parseRdf(await (await f.pod.fetch(notes)).text(), "text/turtle");
      expect(isomorphicGraph(graph, extras(original))).toBe(true);
    } else expect(failure.retainedDestinations).toEqual([to]);
    expect(f.calls).not.toContainEqual({ url: to, method: "DELETE" });
    expect((await f.anonymous(to)).status).toBe(403);
    expect(
      isomorphicGraph(
        f.data.get(to) as Store,
        extras(to, state === "edited notes" ? "Edited" : title),
      ),
    ).toBe(true);
  }
  expect(stop.signal.aborted).toBe(true);
  expect(f.patches).toEqual([to]);
  await f.assertOriginal();
});

it("rolls back a refused Restore insert and can retry from the intact private copy", async () => {
  const f = await fixture();
  const { done } = await trashItems(f.client, DRIVE, [await f.client.stat(original)], {
    webId: OWNER,
  });
  const entry = done[0];
  if (!entry) throw new Error("Missing described Trash copy");
  f.before(async (url, method) =>
    url === `${original}.meta` && method === "PATCH"
      ? new Response(null, { status: 403 })
      : undefined,
  );
  const result = await restoreItems(f.client, DRIVE, [entry]);
  expect(result.failed).toHaveLength(1);
  expect(result.done).toEqual([]);
  expect(f.calls).toContainEqual({ url: `${original}.meta`, method: "PATCH" });
  expect(f.pod.has(original)).toBe(false);
  expect((await f.anonymous(entry.url)).status).toBe(403);
  expect(isomorphicGraph(f.data.get(entry.url) as Store, extras(entry.url))).toBe(true);
  f.before(async () => undefined);
  expect((await restoreItems(f.client, DRIVE, [entry])).failed).toEqual([]);
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
});

it("does not write server-maintained facts when there is no user data", async () => {
  const f = await fixture();
  f.data.clear();
  expect(await f.rename()).toBe(renamed);
  expect(f.patches).toEqual([]);
});

it.each([
  "declared",
  "streaming",
  "weak",
  "unreadable description",
])("stops reading an unverifiable described file before taking a full copy (%s)", async (kind) => {
  const f = await fixture();
  let pulls = 0;
  let cancelled = false;
  if (kind === "weak") f.weak.add(original);
  f.before(async (url, method) => {
    if (url === `${original}.meta` && kind === "unreadable description")
      return new Response(null, { status: 503 });
    if (url !== original || method !== "GET") return;
    const { headers } = await f.pod.fetch(original, { method: "HEAD" });
    headers.delete("x-solid-demo-access-control");
    headers.set("link", `<${original}.policy>; rel="acl"`);
    headers.set("content-type", "text/turtle");
    headers.delete("content-length");
    if (kind === "declared") headers.set("content-length", String(RDF_READ_BACK_LIMIT + 1));
    return new Response(
      new ReadableStream(
        {
          pull(controller) {
            if (++pulls === 1) controller.enqueue(new Uint8Array(RDF_READ_BACK_LIMIT + 1));
            else controller.close();
          },
          cancel() {
            cancelled = true;
            if (kind === "weak" || kind === "unreadable description")
              throw new Error("Connection closed");
          },
        },
        { highWaterMark: 0 },
      ),
      { headers },
    );
  });
  await expect(f.rename()).rejects.toBeInstanceOf(DriveDescriptionError);
  await f.assertOriginal();
  expect(f.calls.every(({ method }) => ["GET", "HEAD"].includes(method))).toBe(true);
  expect(cancelled).toBe(true);
  expect(pulls).toBe(kind === "streaming" ? 1 : 0);
});

it.each([
  "file",
  "too large",
  "copy",
])("keeps an unverifiable described file in place (%s)", async (kind) => {
  const f = await fixture();
  if (kind === "too large") {
    await f.pod.fetch(original, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: " ".repeat(RDF_READ_BACK_LIMIT + 1),
    });
  } else f.weak.add(kind === "file" ? original : renamed);
  await expect(f.rename()).rejects.toThrow();
  expect(f.patches).toHaveLength(0);
  if (kind !== "copy")
    expect(f.calls.every(({ method }) => ["GET", "HEAD"].includes(method))).toBe(true);
  expect(f.calls).not.toContainEqual({ method: "DELETE", url: original });
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
  if (kind === "too large")
    expect((await (await f.pod.fetch(original)).blob()).size).toBe(RDF_READ_BACK_LIMIT + 1);
  else await f.assertOriginal();
});

it("copies a description without deleting its source", async () => {
  const f = await fixture();
  await f.client.copy(original, renamed, { kind: "preserve-source" });
  await f.assertOriginal();
  expect(isomorphicGraph(f.data.get(renamed) as Store, extras(renamed))).toBe(true);
});

it.each([
  true,
  false,
])("keeps the original when the insert succeeded but the reply was lost (new ETag %s)", async (newTag) => {
  const f = await fixture(newTag);
  f.loseAcknowledgement();
  await expect(f.rename()).rejects.toBeInstanceOf(DrivePartialFailureError);
  await f.assertOriginal();
  expect(f.patches).toEqual([renamed]);
  expect(f.calls).not.toContainEqual({ url: renamed, method: "DELETE" });
  expect(isomorphicGraph(f.data.get(renamed) as Store, extras(renamed))).toBe(true);
  expect((await f.anonymous(renamed)).status).toBe(403);
});

it("preserves the original notes privately if the only copy changes just after the source is deleted", async () => {
  const f = await fixture();
  const later = extras(renamed, "Another writer's notes");
  f.before(async (url, method) => {
    if (url === `${renamed}.meta` && method === "GET" && !f.data.has(original))
      f.data.set(renamed, later);
    return undefined;
  });
  const reason = (await f.rename().catch((cause: unknown) => cause)) as DrivePartialFailureError;
  expect(reason).toBeInstanceOf(DrivePartialFailureError);
  expect(reason.deletedSources).toEqual([original]);
  expect(isomorphicGraph(f.data.get(renamed) as Store, later)).toBe(true);
  const backup = reason.retainedDestinations.find((url) => url.endsWith("-description.ttl"));
  if (!backup) throw new Error("Missing private backup of the original notes");
  expect((await f.anonymous(backup)).status).toBe(403);
  const contents = await parseRdf(await (await f.pod.fetch(backup)).text(), "text/turtle");
  expect(isomorphicGraph(contents, extras(original))).toBe(true);
});

it.each([
  '<https://other.example/secret.meta>; rel="describedby"',
  `<${original}.policy>; rel=describedby`,
  `<${original}.meta>; rel=describedby, <other>; rel=describedby`,
  `<${original}.meta>; rel=describedby; anchor="elsewhere"`,
  `<${original}.meta>; rel="describedby acl"`,
  `<${original}.meta>; rel=describedby; rel=type`,
])("never follows an unsafe source description link %s", async (link) => {
  const f = await fixture();
  f.link.set(original, link);
  await expect(f.rename()).rejects.toThrow();
  await f.assertOriginal();
  expect(f.calls.every(({ url }) => url.startsWith(ROOT) && !url.endsWith(".meta"))).toBe(true);
  expect(f.calls.every(({ method }) => ["GET", "HEAD"].includes(method))).toBe(true);
});

it("does not mistake an unrelated link's title for a description", async () => {
  const f = await fixture();
  f.link.set(original, '<other>; rel="alternate"; title="describedby"');
  f.data.clear();
  expect(await f.rename()).toBe(renamed);
  expect(f.calls.some(({ url }) => url.endsWith(".meta"))).toBe(false);
});

it("does not depend on a Link header or read descriptions from outside this pod", async () => {
  const f = await fixture();
  expect(verifyDescriptionLink(original, new Headers(), undefined)).toBeUndefined();
  const outside = "https://other.example/something";
  const descriptions = fileDescriptions(
    ROOT,
    f.fetch,
    accessControl(f.fetch, ROOT),
    () => new Error(),
  );
  await expect(
    descriptions.capture(outside, new Headers({ link: `<${outside}.meta>; rel=describedby` })),
  ).rejects.toBeInstanceOf(DriveDescriptionError);
  const query = `${original}?name=photo`;
  await expect(
    descriptions.capture(query, new Headers({ link: `<${query}.meta>; rel=describedby` })),
  ).rejects.toBeInstanceOf(DriveDescriptionError);
  expect(f.calls).toEqual([]);
});

it("protects an advertised description that is also a custom access endpoint", async () => {
  const f = await fixture();
  f.endpoints.set(`${PUBLIC}placeholder`, `${original}.meta`);
  await expect(f.rename()).rejects.toThrow();
  await f.assertOriginal();
  expect(f.calls.some(({ url }) => url.endsWith(".meta"))).toBe(false);
});

it.each([
  '<urn:unrelated>; rel="type"',
  `${descriptionType}, <custom>; rel="acl"`,
  `${descriptionType}, <access.acr>; rel="acl"`,
  `${descriptionType}; anchor="another"`,
])("retains the original when the description has unknown access or type %s", async (link) => {
  const f = await fixture();
  f.metaLink.set(original, link);
  await expect(f.rename()).rejects.toThrow();
  await f.assertOriginal();
  expect(f.patches).toEqual([]);
});

it.each([
  401,
  403,
  404,
  500,
  "network",
  "invalid",
  "partial",
  "redirect",
] as const)("stops on a %s reading the description before the first write", async (failure) => {
  const f = await fixture();
  f.before(async (url) => {
    if (url !== `${original}.meta`) return;
    if (failure === "network") throw new TypeError("offline");
    if (typeof failure === "number") return new Response(null, { status: failure });
    const response = new Response(
      failure === "invalid" ? "broken" : await turtle(generated(original, 1000)),
      {
        status: failure === "partial" ? 206 : 200,
        headers: { "content-type": "text/turtle", link: descriptionType },
      },
    );
    if (failure === "redirect") Object.defineProperty(response, "url", { value: `${PUBLIC}other` });
    return response;
  });
  const result = f.rename();
  if (failure === 403 || failure === 401)
    await expect(result).rejects.toMatchObject({ status: failure });
  else await expect(result).rejects.toBeInstanceOf(DriveDescriptionError);
  await f.assertOriginal();
  expect(f.calls.every(({ method }) => ["GET", "HEAD"].includes(method))).toBe(true);
});

it.each([
  "blank node",
  "policy",
  "missing date",
  "wrong date",
  "format IRI",
  "format text",
  "size text",
  "time text",
  "invalid integer",
  "typed format",
  "two sizes",
])("refuses unsupported metadata without dropping statements (%s)", async (kind) => {
  const f = await fixture();
  const other = new Store();
  const fields = new Fields(
    kind === "blank node" ? DataFactory.blankNode() : DataFactory.namedNode(original),
    other,
    DataFactory,
  );
  if (kind === "policy") fields.iris(`${ACL}agent`).add(OWNER);
  if (kind === "blank node") fields.text("urn:note", "Footnote");
  if (kind === "format IRI") fields.iris(format).add(OWNER);
  if (kind === "two sizes") fields.text(POSIX.size, "99");
  if (kind === "wrong date") fields.text(DCTERMS.modified, "yesterday");
  if (!kind.includes("date")) other.addQuads([...generated(original, 1000)]);
  if (kind === "format text") fields.text(format, "my favourite");
  if (kind === "size text") fields.text(POSIX.size, "fits in a pocket");
  if (kind === "time text") {
    fields.integer(POSIX.size, 15);
    fields.text(POSIX.mtime, "at sunset");
  }
  if (kind === "invalid integer") fields.integer(POSIX.size, -1);
  if (kind === "typed format") fields.integer(format, 123);
  f.before(async (url) =>
    url === `${original}.meta`
      ? new Response(await turtle(other), {
          headers: { "content-type": "text/turtle", link: descriptionType },
        })
      : undefined,
  );
  await expect(f.rename()).rejects.toBeInstanceOf(DriveDescriptionError);
  await f.assertOriginal();
  expect(f.patches).toEqual([]);
});

it.each([
  "absent",
  "access",
  "unreadable",
  "already edited",
  "stale",
  "refused",
  "pending",
  "redirect",
  "lost",
  "not stored",
  "changed file",
  "changed metadata",
] as const)("keeps the source on a destination description failure (%s)", async (failure) => {
  const f = await fixture();
  const target = `${renamed}.meta`;
  if (failure === "absent") f.link.set(renamed, '<somewhere>; rel="alternate"');
  if (failure === "access") f.metaLink.set(renamed, `${descriptionType}, <private>; rel=acl`);
  if (failure === "already edited") f.data.set(renamed, extras(renamed, "Someone else's change"));
  if (failure === "not stored") f.ignore();
  let changed = false;
  f.before(async (url, method) => {
    if (url === target && method === "GET" && failure === "unreadable")
      return new Response(null, { status: 403 });
    if (url === target && method === "PATCH") {
      if (failure === "stale") f.times.set(renamed, 3000);
      if (failure === "refused") return new Response(null, { status: 403 });
      if (failure === "pending") return new Response(null, { status: 202 });
      if (failure === "redirect")
        return Object.defineProperty(new Response(null, { status: 205 }), "url", { value: PUBLIC });
      if (failure === "lost") throw new TypeError("offline");
    }
    if (
      !changed &&
      f.patches.length &&
      (failure === "changed file" || failure === "changed metadata")
    ) {
      changed = true;
      if (failure === "changed file")
        await f.pod.fetch(renamed, {
          method: "PUT",
          headers: { "content-type": "text/plain" },
          body: "Changed elsewhere",
        });
      else f.data.set(renamed, extras(renamed, "Changed elsewhere"));
    }
    return undefined;
  });
  const operation = f.rename();
  if (failure === "stale")
    await expect(operation).rejects.toMatchObject({ kind: "conflict", status: 412, url: target });
  else if (failure === "refused")
    await expect(operation).rejects.toMatchObject({ status: 403, url: renamed });
  else await expect(operation).rejects.toThrow();
  await f.assertOriginal();
  if (["absent", "access", "unreadable", "already edited"].includes(failure))
    expect(f.patches).toEqual([]);
  if (failure === "already edited")
    expect(
      isomorphicGraph(f.data.get(renamed) as Store, extras(renamed, "Someone else's change")),
    ).toBe(true);
  if (failure === "changed file")
    expect(await (await f.pod.fetch(renamed)).text()).toBe("Changed elsewhere");
  if (failure === "changed metadata")
    expect(
      isomorphicGraph(f.data.get(renamed) as Store, extras(renamed, "Changed elsewhere")),
    ).toBe(true);
});

it.each([
  "source data",
  "source facts",
  "destination data",
  "source link",
  "destination link",
])("checks %s again after copying but before deleting anything", async (change) => {
  const f = await fixture();
  let ran = false;
  await expect(
    f.client.move(
      original,
      renamed,
      { kind: "preserve-source" },
      {
        beforeDelete: async () => {
          ran = true;
          if (change === "source data") f.data.set(original, extras(original, "A later title"));
          if (change === "destination data") f.data.set(renamed, extras(renamed, "A later title"));
          if (change === "source facts") f.times.set(original, 2000);
          if (change === "source link") f.link.set(original, "<another>; rel=type");
          if (change === "destination link") f.link.set(renamed, "<another>; rel=type");
        },
      },
    ),
  ).rejects.toThrow();
  expect(ran).toBe(true);
  expect(f.calls).not.toContainEqual({ method: "DELETE", url: original });
  expect(await (await f.pod.fetch(original)).text()).toBe("secret contents");
  expect(
    isomorphicGraph(
      f.data.get(original) as Store,
      extras(original, change === "source data" ? "A later title" : title),
    ),
  ).toBe(true);
});

it("keeps both the original and its description on a refused source DELETE", async () => {
  const f = await fixture();
  f.before(async (url, method) =>
    url === original && method === "DELETE" ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(f.rename()).rejects.toBeInstanceOf(DrivePartialFailureError);
  expect(f.calls).toContainEqual({ url: original, method: "DELETE" });
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
  expect(await (await f.pod.fetch(original)).text()).toBe("secret contents");
});

it.each([
  false,
  true,
])("rolls back a cancelled copy only while its notes are unchanged (edited %s)", async (edited) => {
  const f = await fixture(false);
  const changed = extras(renamed, "Someone else's notes");
  let cancelled = false;
  await expect(
    f.client.move(
      original,
      renamed,
      { kind: "preserve-source" },
      {
        beforeDelete: async () => {
          cancelled = true;
          if (edited) f.data.set(renamed, changed);
          throw new Error("Move cancelled");
        },
      },
    ),
  ).rejects.toThrow();
  expect(cancelled).toBe(true);
  await f.assertOriginal();
  if (edited) {
    expect(isomorphicGraph(f.data.get(renamed) as Store, changed)).toBe(true);
    expect(f.calls).not.toContainEqual({ method: "DELETE", url: renamed });
  } else {
    expect(f.data.has(renamed)).toBe(false);
    expect((await f.pod.fetch(renamed)).status).toBe(404);
  }
});

it.each([
  "same",
  "different",
  "empty",
  "unavailable",
  "changed link",
  "edited after removal",
  "generated only",
])("compares the description of a partial Restore before discarding an identical file (%s)", async (state) => {
  const f = await fixture();
  await f.pod.fetch(renamed, {
    method: "PUT",
    body: "secret contents",
    headers: { "content-type": "text/plain" },
  });
  if (state !== "empty")
    f.data.set(renamed, extras(renamed, state === "different" ? "A different note" : title));
  if (state === "generated only") f.data.clear();
  const survivor = await f.client.stat(renamed);
  const removeOptions = {
    ifMatch: (await f.client.stat(original)).etag as string,
    commit: { survivors: [{ ...survivor, url: renamed, etag: survivor.etag as string }] },
  };
  f.before(async (url, method) => {
    if (url === `${renamed}.meta` && method === "GET") {
      if (state === "unavailable") return new Response(null, { status: 403 });
      if (state === "changed link") f.link.set(renamed, "<other>; rel=type");
      if (state === "edited after removal" && !f.data.has(original))
        f.data.set(renamed, extras(renamed, "Another update"));
    }
    return undefined;
  });
  const operation = f.client.remove(original, removeOptions);
  if (state === "same" || state === "generated only") {
    await operation;
    expect((await f.pod.fetch(original)).status).toBe(404);
    if (state === "same")
      expect(isomorphicGraph(f.data.get(renamed) as Store, extras(renamed))).toBe(true);
  } else if (state === "edited after removal") {
    const error = (await operation.catch((reason: unknown) => reason)) as DrivePartialFailureError;
    expect(error).toBeInstanceOf(DrivePartialFailureError);
    expect(error.deletedSources).toEqual([original]);
    const backup = error.retainedDestinations.find((url) => url.endsWith("-description.ttl"));
    expect(backup).toBeDefined();
    if (!backup) throw new Error("The recovery copy has no description");
    const notes = await parseRdf(await (await f.pod.fetch(backup)).text(), "text/turtle");
    expect(isomorphicGraph(notes, extras(original))).toBe(true);
    expect((await f.anonymous(backup)).status).toBe(403);
    expect(isomorphicGraph(f.data.get(renamed) as Store, extras(renamed, "Another update"))).toBe(
      true,
    );
  } else {
    await expect(operation).rejects.toThrow();
    await f.assertOriginal();
  }
  expect(await (await f.pod.fetch(renamed)).text()).toBe("secret contents");
});

it.each([
  "normal",
  "no data",
  "refused",
])("carries notes when Restore rewrites the body (%s)", async (state) => {
  const f = await fixture();
  if (state === "no data") f.data.clear();
  if (state === "refused")
    f.before(async (url, method) =>
      url === `${renamed}.meta` && method === "PATCH"
        ? new Response(null, { status: 403 })
        : undefined,
    );
  const source = await f.client.stat(original);
  const operation = f.client.write(
    renamed,
    "content with rewritten links",
    {
      contentType: "text/plain",
      restoreFrom: { ...source, etag: source.etag as string },
    },
    { kind: "protect-ancestors" },
  );
  if (state === "refused") {
    await expect(operation).rejects.toThrow();
    await f.assertOriginal();
    expect((await f.pod.fetch(renamed)).status).toBe(404);
  } else {
    const result = await operation;
    expect(result.etag).toBe((await f.client.stat(renamed)).etag);
    expect(await (await f.pod.fetch(renamed)).text()).toBe("content with rewritten links");
    if (state === "normal")
      expect(isomorphicGraph(f.data.get(renamed) as Store, extras(renamed))).toBe(true);
    else expect(f.patches).toEqual([]);
  }
});

it("a refused source DELETE leaves even a previously shared copy private after its description advanced the ETag", async () => {
  const f = await fixture();
  const to = `${PUBLIC}secret`;
  f.policies.set(`${PRIVATE}.policy`, await aclBody(PRIVATE, true));
  let shared = false;
  f.before(async (url, method) => {
    if (url === original && method === "DELETE") {
      shared = (await f.anonymous(to)).ok;
      return new Response(null, { status: 403 });
    }
    return undefined;
  });
  await expect(f.client.move(original, to, { kind: "confirm-move" })).rejects.toBeInstanceOf(
    DrivePartialFailureError,
  );
  expect(shared).toBe(true);
  expect((await f.anonymous(to)).status).toBe(403);
  expect(isomorphicGraph(f.data.get(to) as Store, extras(to))).toBe(true);
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
});

it.each([
  "access",
  "bytes",
  "note",
  "description link",
])("private recovery does not overwrite a concurrent change to %s after PATCH", async (change) => {
  const f = await fixture();
  const to = `${PUBLIC}secret`;
  const updatedPolicy = await aclBody(to, `${ROOT}another-person`);
  let policy = "";
  let at = -1;
  f.before(async (url, method) => {
    if (url === original && method === "DELETE") {
      if (change === "access") f.policies.set(`${to}.policy`, updatedPolicy);
      if (change === "bytes") await f.pod.fetch(to, { method: "PUT", body: "A replacement" });
      if (change === "note") f.data.set(to, extras(to, "Changed during the move"));
      if (change === "description link") f.link.set(to, "<different>; rel=describedby");
      policy = f.policies.get(`${to}.policy`) as string;
      at = f.calls.length;
      return new Response(null, { status: 403 });
    }
    return undefined;
  });
  const reason = (await f.client
    .move(original, to, { kind: "preserve-source" })
    .catch((error: unknown) => error)) as DrivePartialFailureError;
  expect(at).toBeGreaterThan(0);
  expect(reason).toBeInstanceOf(DrivePartialFailureError);
  expect(
    f.calls
      .slice(at)
      .filter(
        ({ url, method }) => url.startsWith(to) && ["PUT", "DELETE", "PATCH"].includes(method),
      ),
  ).toEqual([]);
  expect(f.policies.get(`${to}.policy`)).toBe(policy);
  expect(await (await f.pod.fetch(to)).text()).toBe(
    change === "bytes" ? "A replacement" : "secret contents",
  );
  expect(
    isomorphicGraph(
      f.data.get(to) as Store,
      extras(to, change === "note" ? "Changed during the move" : title),
    ),
  ).toBe(true);
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
  const recovery = reason.retainedDestinations.find((url) => url.endsWith("-description.ttl"));
  expect(recovery).toBeDefined();
  if (!recovery) throw new Error("The notes weren't backed up");
  expect((await f.anonymous(recovery)).status).toBe(403);
  expect(
    isomorphicGraph(
      await parseRdf(await (await f.pod.fetch(recovery)).text(), "text/turtle"),
      extras(original),
    ),
  ).toBe(true);
});

it.each([
  false,
  true,
])("a changed access rule on a new file permits clearing our bytes only when there are no notes (edited %s)", async (edited) => {
  const f = await fixture();
  const to = `${PUBLIC}secret`;
  const policy = await aclBody(to, true);
  f.data.clear();
  let changed = false;
  await expect(
    f.client.move(
      original,
      to,
      { kind: "preserve-source" },
      {
        beforeDelete: async () => {
          f.policies.set(`${to}.policy`, policy);
          if (edited) f.data.set(to, extras(to, "Not ours"));
          changed = true;
          throw new Error("Move cancelled");
        },
      },
    ),
  ).rejects.toBeInstanceOf(DrivePartialFailureError);
  expect(changed).toBe(true);
  expect(f.policies.get(`${to}.policy`)).toBe(policy);
  expect(f.calls).not.toContainEqual({ url: to, method: "DELETE" });
  expect(await (await f.pod.fetch(original)).text()).toBe("secret contents");
  expect(await (await f.pod.fetch(to)).text()).toBe(edited ? "secret contents" : "");
  if (edited) expect(isomorphicGraph(f.data.get(to) as Store, extras(to, "Not ours"))).toBe(true);
});

it("keeps a text file's description when CSS replaces it on PUT", async () => {
  const f = await fixture();
  const { etag, verifyHeaders } = await f.client.stat(original);
  f.before(async (url, method) => {
    if (url === original && method === "PUT") f.data.delete(original);
    return undefined;
  });
  const result = await f.client.write(
    original,
    "New notes",
    {
      contentType: "text/plain",
      ifMatch: etag as string,
      verifyHeaders: verifyHeaders as NonNullable<typeof verifyHeaders>,
    },
    { kind: "protect-ancestors" },
  );
  expect(f.patches).toEqual([original]);
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
  expect(await (await f.pod.fetch(original)).text()).toBe("New notes");
  expect((await f.client.stat(original)).etag).toBe(result.etag);
  expect(f.calls.filter(({ method }) => method === "DELETE")).toEqual([]);
});

it("leaves a preserved description alone", async () => {
  const f = await fixture();
  const { etag } = await f.client.stat(original);
  await f.client.write(
    original,
    "New notes",
    { contentType: "text/plain", ifMatch: etag as string },
    { kind: "protect-ancestors" },
  );
  expect(f.patches).toEqual([]);
  expect(isomorphicGraph(f.data.get(original) as Store, extras(original))).toBe(true);
});

it("does not replace a file whose description cannot be kept", async () => {
  const f = await fixture();
  f.metaLink.set(original, '<https://other.example/acl>; rel="acl"');
  const { etag } = await f.client.stat(original);
  await expect(
    f.client.write(
      original,
      "New notes",
      { contentType: "text/plain", ifMatch: etag as string },
      { kind: "protect-ancestors" },
    ),
  ).rejects.toBeInstanceOf(DriveDescriptionError);
  await f.assertOriginal();
  expect(f.calls).not.toContainEqual({ url: original, method: "PUT" });
});

it.each([
  "PUT reply lost",
  "PATCH refused",
  "changed description",
])("keeps a private recovery copy of the description on an interrupted edit (%s)", async (failure) => {
  const f = await fixture();
  const { etag } = await f.client.stat(original);
  const later = extras(original, "A second writer");
  f.before(async (url, method, init) => {
    if (url === original && method === "PUT") {
      f.data.delete(original);
      if (failure === "PUT reply lost") {
        const written = await f.pod.fetch(url, init);
        expect(written.ok).toBe(true);
        throw new TypeError("Connection lost after PUT");
      }
      if (failure === "changed description") f.data.set(original, later);
    }
    if (method === "PATCH" && failure === "PATCH refused")
      return new Response(null, { status: 403 });
    return undefined;
  });
  const reason = (await f.client
    .write(
      original,
      "New notes",
      { contentType: "text/plain", ifMatch: etag as string },
      { kind: "protect-ancestors" },
    )
    .catch((error: unknown) => error)) as DrivePartialFailureError;
  expect(reason).toBeInstanceOf(DrivePartialFailureError);
  expect(await (await f.pod.fetch(original)).text()).toBe("New notes");
  if (failure === "changed description") expect(f.data.get(original)).toBe(later);
  const [backup] = reason.retainedDestinations;
  if (!backup) throw new Error("Missing the original description");
  expect((await f.anonymous(backup)).status).toBe(403);
  const recovered = await parseRdf(await (await f.pod.fetch(backup)).text(), "text/turtle");
  expect(isomorphicGraph(recovered, extras(original))).toBe(true);
});

it.each([
  "weak",
  "too large",
])("refuses an unverifiable edit before changing the file (%s)", async (reason) => {
  const f = await fixture();
  if (reason === "weak") f.weak.add(original);
  const { etag } = await f.client.stat(original);
  await expect(
    f.client.write(
      original,
      reason === "weak" ? "New notes" : " ".repeat(RDF_READ_BACK_LIMIT + 1),
      { contentType: "text/turtle", ifMatch: etag as string },
      { kind: "protect-ancestors" },
    ),
  ).rejects.toBeInstanceOf(DriveDescriptionError);
  await f.assertOriginal();
});

it("leaves no recovery file for a refused conditional overwrite", async () => {
  const f = await fixture();
  const { etag } = await f.client.stat(original);
  f.before(async (url, method) =>
    url === original && method === "PUT" ? new Response(null, { status: 412 }) : undefined,
  );
  await expect(
    f.client.write(
      original,
      "New notes",
      { contentType: "text/plain", ifMatch: etag as string },
      { kind: "protect-ancestors" },
    ),
  ).rejects.toMatchObject({ status: 412 });
  await f.assertOriginal();
  expect(f.calls.filter(({ method }) => method === "PUT")).toEqual([
    { url: original, method: "PUT" },
  ]);
});

it("checks an initially empty description again before overwriting the file", async () => {
  const f = await fixture();
  f.data.clear();
  const { etag } = await f.client.stat(original);
  let reads = 0;
  f.before(async (url, method) => {
    if (url === `${original}.meta` && method === "GET" && ++reads === 2)
      f.data.set(original, extras(original));
    return undefined;
  });
  await expect(
    f.client.write(
      original,
      "New notes",
      { contentType: "text/plain", ifMatch: etag as string },
      { kind: "protect-ancestors" },
    ),
  ).rejects.toBeInstanceOf(DriveDescriptionError);
  expect(f.calls).not.toContainEqual({ url: original, method: "PUT" });
  await f.assertOriginal();
});

it("writes folder metadata on the container itself, without looking for a file description", async () => {
  const f = await fixture();
  const { etag } = await f.client.stat(PRIVATE);
  const fields = new Store();
  new Fields(PRIVATE, fields, DataFactory).text(`${DCTERMS.ns}title`, "Sea birds");
  const saved = await f.client.write(
    PRIVATE,
    await turtle(fields),
    { contentType: "text/turtle", ifMatch: etag as string },
    { kind: "protect-ancestors" },
  );
  expect((await f.client.stat(PRIVATE)).etag).toBe(saved.etag);
  expect(f.calls.some(({ url }) => url.endsWith(".meta"))).toBe(false);
  await f.assertOriginal();
});
