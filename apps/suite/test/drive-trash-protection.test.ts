// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { expect, it } from "vitest";
import { privateAcl, samePolicy } from "../src/apps/drive/lib/client/access";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { protectionLedger } from "../src/apps/drive/lib/client/protection-ledger";
import { trashItems } from "../src/apps/drive/lib/operations/operations";
import {
  ACL,
  aclBody,
  DRIVE,
  OWNER,
  PRIVATE,
  policyTag,
  ROOT,
  WacFields,
  wacPod,
} from "./drive-wac-pod";

const trash = `${DRIVE}.trash/`;
const index = `${trash}index.ttl`;
const source = `${PRIVATE}secret`;

it.each([
  "origin",
  "unknownCondition",
])("a matching owner and folder scope with an extra %s is not proof of identical rules", async (condition) => {
  const expected = privateAcl(trash, OWNER);
  const actual = await parseRdf(await aclBody(trash), "text/turtle");
  expect(samePolicy(expected, actual)).toBe(true);
  const owner = new WacFields(`${trash}#owner`, actual, DataFactory);
  owner.iris(`${ACL}${condition}`).add("https://app.example");
  expect(samePolicy(expected, actual)).toBe(false);
  expect(samePolicy(actual, expected)).toBe(false);
});

async function existing() {
  const pod = await wacPod();
  const client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  await pod.pod.fetch(index, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  for (const url of [trash, index]) pod.policies.set(`${url}.policy`, await aclBody(url));
  const item = await client.stat(source);
  const move = () => trashItems(client, DRIVE, [item], { webId: OWNER });
  const puts = (target: string) =>
    pod.calls.filter((call) => call.url === target && call.method === "PUT");
  const ledger = protectionLedger(pod.fetch);
  return { ...pod, client, move, puts, ledger };
}

it("checks the existing own policies but writes neither one for a private Trash and index", async () => {
  const f = await existing();
  f.audit([trash]);
  expect((await f.move()).failed).toEqual([]);
  expect(f.puts(index)).toHaveLength(2);
  for (const resource of [trash, index]) {
    const url = `${resource}.policy`;
    expect(f.puts(url)).toEqual([]);
    expect(
      f.calls.filter((call) => call.url === url && call.method === "GET").length,
    ).toBeGreaterThan(1);
    expect(await f.ledger.get(resource)).toBeUndefined();
    expect((await f.anonymous(resource)).status).toBe(403);
  }
  expect(f.exposures).toEqual([]);
});

it.each([
  "*",
  '"first", "second"',
  "no-quotes",
])("cannot use %s to certify an existing private ACL", async (etag) => {
  const f = await existing();
  const url = `${trash}.policy`;
  f.intercept(async (address, init) => {
    if (address === url && init?.method !== "PUT")
      return new Response(init?.method === "HEAD" ? null : f.policies.get(url), {
        headers: { "content-type": "text/turtle", etag },
      });
  });
  expect((await f.move()).failed).toHaveLength(1);
  expect(f.puts(url)).toHaveLength(0);
  expect(f.puts(index)).toHaveLength(0);
  expect(f.calls).not.toContainEqual({ url: source, method: "DELETE" });
});

it.each([
  "public listing",
  "no defaults",
  "absent own rules",
  "public index",
  "another owner",
])("installs fresh owner-only rules for %s", async (change) => {
  const f = await existing();
  const url = change === "public index" ? index : trash;
  const acl = `${url}.policy`;
  if (change === "absent own rules") f.policies.delete(acl);
  else
    f.policies.set(
      acl,
      await aclBody(
        url,
        change === "another owner" ? `${ROOT}other#me` : change !== "no defaults",
        change !== "no defaults",
      ),
    );
  expect((await f.move()).failed).toEqual([]);
  expect(f.puts(acl)).toHaveLength(1);
  expect((await f.anonymous(url)).status).toBe(403);
  expect(await f.ledger.get(url)).toBeUndefined();
});

it.each(
  [trash, index].flatMap((resource) =>
    ["removed", "changed", "resource", "endpoint", "unavailable"].map((failure) => ({
      resource,
      failure,
    })),
  ),
)("does not write through a $failure change while confirming $resource", async ({
  resource,
  failure,
}) => {
  const f = await existing();
  const acl = `${resource}.policy`;
  const widened = await aclBody(resource, true);
  let checked = false;
  let captured = false;
  f.intercept(async (url, init) => {
    if (url === acl && (init?.method ?? "GET") === "GET") {
      if (!captured) captured = true;
      else if (!checked && new Headers(init?.headers).has("if-match")) {
        checked = true;
        if (failure === "removed") f.policies.delete(acl);
        if (failure === "changed") f.policies.set(acl, widened);
        if (failure === "unavailable") return new Response(null, { status: 503 });
      }
    }
    return undefined;
  });
  f.after(async (url, method, response) => {
    if (checked && url === resource && method === "HEAD") {
      if (failure === "resource") response.headers.set("etag", '"concurrent"');
      if (failure === "endpoint") response.headers.set("link", `<${url}changed.policy>; rel="acl"`);
    }
    return response;
  });
  const result = await f.move();
  expect(checked).toBe(true);
  expect(result.failed).toHaveLength(1);
  expect(f.puts(acl)).toHaveLength(0);
  expect(f.puts(index)).toHaveLength(0);
  expect(f.pod.has(source)).toBe(true);
  expect(await f.ledger.get(resource)).toBeUndefined();
});

it.each([
  trash,
  index,
])("preserves a pending repair and refuses to adopt the replacement at %s", async (resource) => {
  const f = await existing();
  const acl = `${resource}.policy`;
  const pending = {
    acl,
    from: resource,
    turtle: await aclBody(resource),
    etag: '"no-longer-current"',
    ownAcl: { url: acl, etag: null },
  };
  await f.ledger.set(resource, pending);
  expect((await f.move()).failed).toHaveLength(1);
  expect(f.puts(acl)).toEqual([]);
  expect(f.puts(index)).toEqual([]);
  expect(f.pod.has(source)).toBe(true);
  expect(await f.ledger.get(resource)).toEqual(pending);
});

it("does not adopt a removed index policy even if inheritance is still private", async () => {
  const f = await existing();
  const acl = `${index}.policy`;
  let checked = false;
  let changed = false;
  f.intercept(async (url, init) => {
    if (
      url === acl &&
      (init?.method ?? "GET") === "GET" &&
      new Headers(init?.headers).has("if-match")
    )
      checked = true;
    if (
      !changed &&
      checked &&
      url === index &&
      init?.method === "HEAD" &&
      !new Headers(init.headers).has("if-match")
    ) {
      changed = true;
      f.policies.delete(acl);
    }
    return undefined;
  });
  const result = await f.move();
  expect(changed).toBe(true);
  expect(result.failed).toHaveLength(1);
  expect(f.puts(index)).toHaveLength(0);
  expect(f.pod.has(source)).toBe(true);
});

it("does not replace a pending repair that appears after capturing the ACL", async () => {
  const f = await existing();
  const acl = `${trash}.policy`;
  const pending = { acl, from: trash, turtle: await aclBody(trash), etag: '"before"' };
  f.after(async (url, method, response) => {
    if (url === acl && method === "GET") await f.ledger.set(trash, pending);
    return response;
  });
  expect((await f.move()).failed).toHaveLength(1);
  expect(await f.ledger.get(trash)).toEqual(pending);
  expect(f.puts(acl)).toHaveLength(0);
  expect(f.puts(index)).toHaveLength(0);
  expect(f.pod.has(source)).toBe(true);
});

it("checks the rules themselves on confirmation even if the server repeats the ETag", async () => {
  const f = await existing();
  const acl = `${trash}.policy`;
  const wider = await aclBody(trash, true);
  let checked = false;
  f.intercept(async (url, init) => {
    if (
      url === acl &&
      (init?.method ?? "GET") === "GET" &&
      new Headers(init?.headers).has("if-match")
    ) {
      checked = true;
      return new Response(wider, {
        headers: { "content-type": "text/turtle", etag: policyTag(f.policies.get(acl)) },
      });
    }
  });
  expect((await f.move()).failed).toHaveLength(1);
  expect(checked).toBe(true);
  expect(f.puts(acl)).toHaveLength(0);
  expect(f.puts(index)).toHaveLength(0);
  expect(f.pod.has(source)).toBe(true);
});

it.each([
  trash,
  `${trash}.policy`,
])("does not use a weak validator to skip protection of %s", async (weak) => {
  const f = await existing();
  // Give the proxy a different opaque tag and translate the strong If-Match back on the way to the pod.
  f.intercept(async (url, init) => {
    if (url !== weak || !(init?.headers instanceof Headers)) return;
    const match = init.headers.get("if-match");
    if (match) init.headers.set("if-match", decodeURIComponent(match.slice(1, -1)));
  });
  f.after(async (url, _method, response) => {
    const tag = response.headers.get("etag");
    if (url === weak && tag) response.headers.set("etag", `W/"${encodeURIComponent(tag)}"`);
    return response;
  });
  const result = await f.move();
  expect(f.puts(`${trash}.policy`)).toHaveLength(1);
  expect(result.failed).toEqual([]);
});

it("does not create Trash on an inconclusive first check", async () => {
  const f = await existing();
  f.intercept(async (url, init) => {
    if (url === trash && init?.method === "HEAD") return new Response(null, { status: 503 });
  });
  expect((await f.move()).failed).toHaveLength(1);
  expect(f.puts(trash)).toHaveLength(0);
  expect(f.puts(index)).toHaveLength(0);
  expect(f.pod.has(source)).toBe(true);
});

it("refuses an unavailable Trash even after a successful storage scan in the same operation", async () => {
  const f = await existing();
  const owner = { kind: "owner-only", webId: OWNER } as const;
  let refused = false;
  await f.client.exclusive?.([trash], async (client) => {
    await client.prepareTrash(trash, owner);
    f.intercept(async (url, init) => {
      if (url === trash && init?.method === "HEAD") {
        refused = true;
        return new Response(null, { status: 503 });
      }
    });
    await expect(client.prepareTrash(trash, owner)).rejects.toThrow();
  });
  expect(refused).toBe(true);
  expect(f.puts(trash)).toEqual([]);
  expect(f.puts(`${trash}.policy`)).toEqual([]);
  expect(f.pod.has(source)).toBe(true);
});

it.each([
  404, 503,
])("never replaces a missing or unreadable index between writes (%d)", async (status) => {
  const f = await existing();
  const owner = { kind: "owner-only", webId: OWNER } as const;
  const contentType = "text/turtle";
  let refused = false;
  await f.client.exclusive?.([index], async (client) => {
    const initial = await client.stat(index);
    if (!initial.etag) throw new Error("Expected a version for the initial index");
    const { etag } = await client.write(index, "", { contentType, ifMatch: initial.etag }, owner);
    if (!etag) throw new Error("Expected a version for the pending index");
    f.intercept(async (url, init) => {
      if (url === index && init?.method === "HEAD") {
        refused = true;
        return new Response(null, { status });
      }
    });
    await expect(
      client.write(index, "", { contentType, ifMatch: etag }, owner),
    ).rejects.toMatchObject({
      kind: "conflict",
      status: 412,
    });
  });
  expect(refused).toBe(true);
  expect(f.puts(index)).toHaveLength(1);
  expect(f.puts(`${index}.policy`)).toEqual([]);
  expect(f.pod.has(source)).toBe(true);
});

it.each([
  "gone",
  "new endpoint",
  "changed rules",
])("never adopts an index that changed after the original was deleted (%s)", async (change) => {
  const f = await existing();
  const acl = `${index}.policy`;
  const foreign = `${index}other.policy`;
  const replacement = await aclBody(index, true);
  let removed = false;
  f.after(async (url, method, response) => {
    if (url === source && method === "DELETE" && response.ok) {
      removed = true;
      if (change === "gone") await f.pod.fetch(index, { method: "DELETE" });
      if (change === "changed rules") f.policies.set(acl, replacement);
      if (change === "new endpoint") {
        f.endpoints.set(index, foreign);
        f.policies.set(foreign, replacement);
      }
    }
    return response;
  });
  const result = await f.move();
  expect(removed).toBe(true);
  expect(result.done).toHaveLength(1);
  expect(result.warnings?.length).toBeGreaterThan(0);
  expect(f.puts(index)).toHaveLength(1);
  expect(f.puts(acl)).toEqual([]);
  expect(f.puts(foreign)).toEqual([]);
  expect(await (await f.pod.fetch(result.done[0]?.url as string)).text()).toBe("secret contents");
});
