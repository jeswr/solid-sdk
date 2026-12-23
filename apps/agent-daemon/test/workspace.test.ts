// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { digestOf, recordFromTurtle, recordToTurtle } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { buildOwnerOnlyAclTurtle } from "@jeswr/agentic-legacy-bridge";
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { LiteralFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { expect, it, vi } from "vitest";
import { createMemoryPod } from "../src/testing.js";
import { PodWorkspace } from "../src/workspace.js";

const root = "https://pod.example/owner/";
const ownerWebId = `${root}profile#me`;
const privateTypeIndex = `${root}settings/privateTypeIndex.ttl`;
it("registers a private AgentWorkspace, preserves unrelated RDF, uses ETags, and is idempotent", async () => {
  const pod = createMemoryPod(root);
  const dataset = new Store();
  OptionalAs.object(
    new TermWrapper("urn:fixture:unrelated", dataset, DataFactory),
    "urn:predicate",
    "preserve",
    LiteralFrom.string,
  );
  const initial = await pod.storage.write(
    privateTypeIndex,
    await serialize([...dataset], { format: "text/turtle" }),
    { contentType: "text/turtle", ifMatch: "*" },
  );
  pod.requests.length = 0;
  const workspace = new PodWorkspace({
    io: pod.io,
    storage: pod.storage,
    root,
    ownerWebId,
    privateTypeIndex,
  });
  await workspace.initialize();
  const index = pod.resources.get(privateTypeIndex)?.body;
  expect(index).toContain("preserve");
  expect(index).toContain("https://jeswr.org/ns/agent#AgentWorkspace");
  expect(index).toContain(`${root}agent/`);
  expect(
    pod.requests
      .find((r) => r.url === privateTypeIndex && r.method === "PUT")
      ?.headers.get("if-match"),
  ).toBe(initial.etag);
  await workspace.initialize();
  expect(pod.requests.filter((r) => r.url === privateTypeIndex && r.method === "PUT")).toHaveLength(
    1,
  );
});
it("does not create or replace an unreadable or unvalidated index, and bounds conflicts", async () => {
  for (const status of [403, 200, 412]) {
    const pod = createMemoryPod(root);
    if (status !== 403) {
      await pod.storage.write(privateTypeIndex, "", { contentType: "text/turtle", ifMatch: "*" });
    }
    const read = pod.storage.read;
    vi.spyOn(pod.storage, "read").mockImplementation(async (url, opts) => {
      if (url !== privateTypeIndex) return read(url, opts);
      if (status === 403) throw new StorageError("forbidden", { method: "GET", url, status });
      const result = await read(url, opts);
      return status === 200 ? { ...result, etag: null } : result;
    });
    if (status === 412) {
      const write = pod.storage.write;
      vi.spyOn(pod.storage, "write").mockImplementation(async (url, body, opts) => {
        if (url === privateTypeIndex)
          throw new StorageError("precondition-failed", { method: "PUT", url, status });
        return write(url, body, opts);
      });
    }
    pod.requests.length = 0;
    const workspace = new PodWorkspace({
      io: pod.io,
      storage: pod.storage,
      root,
      ownerWebId,
      privateTypeIndex,
    });
    await expect(workspace.initialize()).rejects.toThrow(
      status === 412 ? "conflict limit" : status === 200 ? "validator" : "read failed",
    );
    expect(
      pod.requests.filter((r) => r.url === privateTypeIndex && r.method === "PUT"),
    ).toHaveLength(0);
  }
});
it("refuses foreign, sibling-prefix, credentialed, query and redirect destinations before writing content", async () => {
  const pod = createMemoryPod(root);
  for (const index of [
    "https://foreign.example/index",
    "https://pod.example/owner-evil/index",
    `${privateTypeIndex}?secret=fixture`,
    "https://user:fixture@pod.example/owner/index",
  ]) {
    expect(
      () =>
        new PodWorkspace({
          io: pod.io,
          storage: pod.storage,
          root,
          ownerWebId,
          privateTypeIndex: index,
        }),
    ).toThrow();
  }
  const workspace = new PodWorkspace({
    storage: pod.storage,
    io: async () => new Response(null, { status: 302 }),
    root,
    ownerWebId,
    privateTypeIndex,
  });
  await expect(workspace.io(root)).rejects.toThrow("redirect");
  await expect(workspace.io("https://foreign.example/")).rejects.toThrow("outside");
  expect(pod.requests).toHaveLength(0);
  expect(workspace.within("https://pod.example/owner/agent-evil/approvals/1")).toBe(false);
});
it("stamps local proposal destinations, refuses conflicting rewrites and serializes heartbeat RDF", async () => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({
    io: pod.io,
    storage: pod.storage,
    root,
    ownerWebId,
    privateTypeIndex,
  });
  await workspace.initialize();
  const original = exampleRecords["action-proposal"];
  const id = workspace.proposalLocation(original.id);
  expect(id).toBe(`${root}agent/proposals/${digestOf(original.id).slice(8)}.ttl`);
  const proposal = { ...original, id };
  await workspace.proposal(proposal);
  await workspace.proposal(proposal);
  expect(await recordFromTurtle(pod.resources.get(id)?.body ?? "", id)).toEqual(proposal);
  await expect(
    workspace.proposal({ ...proposal, renderedPreview: "Changed terms" }),
  ).rejects.toThrow("conflict");
  await expect(workspace.proposal(original)).rejects.toThrow("outside");
  await workspace.heartbeat(new Date("2026-11-01T12:00:00Z"));
  expect(pod.resources.get(`${root}agent/control/heartbeat.ttl`)?.body).toContain(
    "2026-11-01T12:00:00.000Z",
  );
  await expect(workspace.inbox("../escape", "fixture")).rejects.toThrow();
});
it("publishes exactly the agent's introduction at descriptors/agent.ttl and keeps it current", async () => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({
    io: pod.io,
    storage: pod.storage,
    root,
    ownerWebId,
    privateTypeIndex,
  });
  await workspace.initialize();
  const url = `${root}agent/descriptors/agent.ttl`;
  const triples = async () =>
    [...(await parseRdf(pod.resources.get(url)?.body ?? "", "text/turtle", { baseIRI: url }))]
      .map((q) => [q.subject.value, q.predicate.value, q.object.value])
      .sort();
  await workspace.introduce(`${root}profile/agent#me`);
  expect(await triples()).toEqual([
    [
      url,
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      "https://jeswr.org/ns/agent#ImplementationDescription",
    ],
    [url, "https://jeswr.org/ns/agent#describes", `${root}profile/agent#me`],
  ]);
  await workspace.introduce("https://agent.example/card#agent");
  expect(await triples()).toEqual([
    [
      url,
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      "https://jeswr.org/ns/agent#ImplementationDescription",
    ],
    [url, "https://jeswr.org/ns/agent#describes", "https://agent.example/card#agent"],
  ]);
  const writes = pod.requests.filter((r) => r.method === "PUT").length;
  for (const unsafe of [
    "urn:agent:me",
    "https://user:secret@agent.example/#me",
    "https://agent.example/?q#me",
  ])
    await expect(workspace.introduce(unsafe)).rejects.toThrow("Unsafe");
  expect(pod.requests.filter((r) => r.method === "PUT")).toHaveLength(writes);
});

it("provisions memory and pending under the owner-only ACL before content", async () => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({
    io: pod.io,
    storage: pod.storage,
    root,
    ownerWebId,
    privateTypeIndex,
  });
  await workspace.initialize();
  const creations = pod.requests.filter(({ method }) => method === "PUT" || method === "POST");
  const acl = creations.findIndex(({ url }) => url === `${root}agent/.acl`);
  const memory = creations.findIndex(({ url }) => url === `${root}agent/memory/`);
  const pending = creations.findIndex(({ url }) => url === `${root}agent/memory/pending/`);
  expect(acl).toBeGreaterThanOrEqual(0);
  expect(memory).toBeGreaterThan(acl);
  expect(pending).toBeGreaterThan(memory);
  expect(pending).toBeLessThan(creations.findIndex(({ url }) => url === privateTypeIndex));
  expect(creations[acl]?.body).toContain(ownerWebId);
  expect(creations[acl]?.body).toContain("default");
  expect(creations[acl]?.body).not.toContain("AgentClass");
});

it.each([".acl", "../access-policy"])("replaces permissive ACLs advertised as %s", async (link) => {
  const pod = createMemoryPod(root);
  const { storage } = await createPodClient({
    storage: root,
    async fetch(input, init) {
      const request = new Request(input, init);
      const response = await pod.io(request);
      if (request.url === root) {
        response.headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
        response.headers.set("updates-via", "wss://pod.example/socket");
      }
      return response;
    },
  });
  const workspace = new PodWorkspace({ ...pod, storage, root, ownerWebId, privateTypeIndex });
  const other = "https://other.example/profile#agent";
  const agent = await pod.storage.create(root, null, { name: "agent", kind: "container" });
  const memory = await pod.storage.create(agent.url, null, { name: "memory", kind: "container" });
  const pending = await pod.storage.create(memory.url, null, {
    name: "pending",
    kind: "container",
  });
  const containers = [agent.url, memory.url, pending.url];
  for (const url of containers) {
    pod.aclLinks.set(url, link);
    const acl = await buildOwnerOnlyAclTurtle(url, ownerWebId);
    const extra = await buildOwnerOnlyAclTurtle(url, other);
    await pod.storage.write(new URL(link, url).href, acl + extra, {
      contentType: "text/turtle",
      ifMatch: "*",
    });
  }
  await workspace.initialize();
  const wac = "http://www.w3.org/ns/auth/acl#";
  for (const url of containers) {
    const aclUrl = new URL(link, url).href;
    const body = await (await pod.storage.read(aclUrl)).text();
    const acl = new Store(await parseRdf(body, "text/turtle", { baseIRI: aclUrl }));
    const agents = acl.getQuads(null, DataFactory.namedNode(`${wac}agent`), null, null);
    expect(agents.map(({ object }) => object.value)).toEqual([ownerWebId]);
    if (link !== ".acl") expect(pod.resources.has(`${url}.acl`)).toBe(false);
    const authorization = agents[0]?.subject;
    for (const predicate of ["accessTo", "default"])
      expect(
        acl.getObjects(authorization ?? null, `${wac}${predicate}`, null).map((o) => o.value),
      ).toEqual([url]);
    expect(
      acl
        .getObjects(authorization ?? null, `${wac}mode`, null)
        .map((o) => o.value)
        .sort(),
    ).toEqual(["Control", "Read", "Write"].map((mode) => `${wac}${mode}`));
    expect(acl.getQuads(null, DataFactory.namedNode(`${wac}agentClass`), null, null)).toEqual([]);
    expect(acl.getQuads(null, DataFactory.namedNode(`${wac}agentGroup`), null, null)).toEqual([]);
  }
});

it.each([
  ["", null, /WAC ACL link/],
  ["memory/", null, /WAC ACL link/],
  ["memory/pending/", "https://other.example/policy", /another origin/],
] as const)("refuses invalid ACL discovery for %s (%s)", async (path, link, error) => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex });
  const url = workspace.url(path);
  pod.aclLinks.set(url, link);

  await expect(workspace.initialize()).rejects.toThrow(error);
  const writes = pod.requests.filter(({ method }) => method === "PUT").map(({ url }) => url);
  expect(writes).not.toContain(`${url}.acl`);
  expect(writes).not.toContain(privateTypeIndex);
  if (link !== null) expect(writes).not.toContain(link);
});

it("refuses to overwrite a workspace ACL shared with a memory container", async () => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex });
  const aclUrl = `${root}policy`;
  pod.aclLinks.set(workspace.url(""), aclUrl);
  pod.aclLinks.set(workspace.url("memory/"), "../../policy");

  await expect(workspace.initialize()).rejects.toThrow(/ACL.*collision/);
  const writes = pod.requests.filter(({ method }) => method === "PUT");
  const aclWrites = writes.filter(({ url }) => url === aclUrl);
  expect(aclWrites).toHaveLength(1);
  expect(aclWrites[0]?.body).toBe(await buildOwnerOnlyAclTurtle(workspace.url(""), ownerWebId));
  expect(writes.some(({ url }) => url === privateTypeIndex)).toBe(false);
});

it.each([
  privateTypeIndex,
  `${root}settings`,
  `${root}agent/memory/pending`,
  `${root}agent/control/heartbeat.ttl`,
  `${root}agent/descriptors/agent.ttl`,
  `${root}agent/proposals/item.ttl`,
])("refuses a container ACL at a workspace write destination (%s)", async (url) => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex });
  pod.aclLinks.set(workspace.url(""), url);

  await expect(workspace.initialize()).rejects.toThrow(/ACL.*collision/);
  expect(pod.requests.some((request) => request.url === url && request.method === "PUT")).toBe(
    false,
  );
});

it("secures a new private type index using its own advertised ACL before registration", async () => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex });
  const aclUrl = `${root}settings/index-policy`;
  pod.aclLinks.set(privateTypeIndex, "index-policy");

  await workspace.initialize();

  const acl = pod.resources.get(aclUrl)?.body ?? "";
  const dataset = new Store(await parseRdf(acl, "text/turtle", { baseIRI: aclUrl }));
  const authorization = `${aclUrl}#owner`;
  const wac = "http://www.w3.org/ns/auth/acl#";
  expect(dataset.getObjects(authorization, `${wac}agent`, null).map((term) => term.value)).toEqual([
    ownerWebId,
  ]);
  expect(
    dataset.getObjects(authorization, `${wac}accessTo`, null).map((term) => term.value),
  ).toEqual([privateTypeIndex]);
  expect(dataset.getObjects(authorization, `${wac}default`, null)).toEqual([]);
  const requests = pod.requests.filter(({ method }) => method === "PUT" || method === "HEAD");
  expect(requests.filter(({ url }) => url === privateTypeIndex || url === aclUrl)).toEqual([
    expect.objectContaining({ url: privateTypeIndex, method: "PUT", body: "" }),
    expect.objectContaining({ url: privateTypeIndex, method: "HEAD" }),
    expect.objectContaining({ url: aclUrl, method: "PUT" }),
    expect.objectContaining({
      url: privateTypeIndex,
      method: "PUT",
      body: expect.stringContaining("AgentWorkspace"),
    }),
  ]);
  expect(pod.resources.has(`${privateTypeIndex}.acl`)).toBe(false);
});

it.each([
  [null, /WAC ACL link/],
  ["https://other.example/policy", /another origin/],
  ["../../foreign-policy", /outside storage/],
  [privateTypeIndex, /ACL document/],
  [`${root}agent/.acl`, /ACL.*collision/],
] as const)("keeps an index empty across retries when ACL discovery fails (%s)", async (link, error) => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex });
  pod.aclLinks.set(privateTypeIndex, link);

  await expect(workspace.initialize()).rejects.toThrow(error);
  // A new process must also protect the empty index before adding a registration.
  await expect(
    new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex }).initialize(),
  ).rejects.toThrow(error);
  expect(pod.resources.get(privateTypeIndex)?.body).toBe("");
  expect(pod.resources.has(`${privateTypeIndex}.acl`)).toBe(false);
});

it("reads an account record only from accounts/, and writes the settings a heartbeat confirms", async () => {
  const pod = createMemoryPod(root);
  const workspace = new PodWorkspace({ ...pod, root, ownerWebId, privateTypeIndex });
  await workspace.initialize();
  const url = `${root}agent/accounts/work.ttl`;
  expect(await workspace.account(url)).toBeUndefined();
  const record = { ...exampleRecords.account, id: url };
  await pod.io(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
    body: await recordToTurtle(record),
  });
  expect(await workspace.account(url)).toEqual(record);
  for (const wrong of [`${root}agent/control/work.ttl`, `${root}agent/accounts/a/b.ttl`])
    await expect(workspace.account(wrong)).rejects.toThrow("Invalid account URL");
  const control = `${root}agent/control/1.trig`;
  await workspace.heartbeat(new Date("2026-11-01T12:00:00Z"), "running", [control]);
  const store = new Store(
    await parseRdf(
      pod.resources.get(`${root}agent/control/heartbeat.ttl`)?.body ?? "",
      "text/turtle",
    ),
  );
  expect(
    store
      .getObjects(null, "https://jeswr.org/ns/agent#appliedControl", null)
      .map(({ value }) => value),
  ).toEqual([control]);
});
