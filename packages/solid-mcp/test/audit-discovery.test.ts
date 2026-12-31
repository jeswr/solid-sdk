// AUTHORED-BY Codex GPT-6
import { createMemoryPodPort } from "@jeswr/pkg-memory/testing";
import { DataFactory as df, Parser, Store } from "n3";
import { expect, it, vi } from "vitest";
import { auditSpecialRead } from "../src/audit.js";
import { serializeBoundedTurtle } from "../src/bounded-rdf.js";
import { MemoryNode } from "../src/memory-context.js";
import { PERSONAL_DATA_DENIED, personalDataRoot } from "../src/personal-data.js";
import { POD_READ_TIMEOUT_MS, withPodReadLimits } from "../src/pod-operation.js";
import { createFetchPodPort, type PodConditions } from "../src/pod-port.js";
import { createPodToolRegistry } from "../src/tools.js";
import { containerTurtle } from "./fake-pod.js";

const ROOT = "https://example.org/pod/";
const OWNER = `${ROOT}profile/card#me`;
const ACL = "http://www.w3.org/ns/auth/acl#";
const FIRST = `${ROOT}private/`;
const LOG = () => `${ROOT}private/pkg/audit/${new Date().toISOString().slice(0, 7)}.ttl`;
const targets = () => [
  `${ROOT}private/`,
  `${ROOT}private/pkg/`,
  `${ROOT}private/pkg/audit/`,
  LOG(),
];
const policy = (target: string) =>
  `${ROOT}private/pkg/permissions/${target.slice(ROOT.length).replaceAll("/", "_")}`;

/** A WAC server seam that advertises its real ACL even before a resource exists. */
function fixture(link: (target: string) => string = (target) => `<${policy(target)}>; rel="acl"`) {
  const memory = createMemoryPodPort({ root: ROOT, webId: OWNER });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input, init);
    const target = request.url;
    try {
      if (request.method === "PUT") {
        const cond: PodConditions = {};
        const ifMatch = request.headers.get("if-match");
        if (ifMatch) cond.ifMatch = ifMatch;
        if (request.headers.get("if-none-match") === "*") cond.ifNoneMatch = "*";
        const receipt = await memory.write(
          target,
          new Uint8Array(await request.arrayBuffer()),
          request.headers.get("content-type") ?? "text/turtle",
          cond,
        );
        return new Response(null, { status: 201, headers: { etag: receipt.etag ?? "" } });
      }
      const read = await memory.read(target);
      const body = target.endsWith("/")
        ? containerTurtle(
            target,
            (await memory.list(target)).map(({ url, isContainer }) => ({
              name: url.slice(target.length),
              container: isContainer,
            })),
          )
        : new Uint8Array(read.body);
      return new Response(request.method === "HEAD" ? null : body, {
        headers: { link: link(target), "content-type": read.contentType, etag: read.etag ?? "" },
      });
    } catch (error) {
      if (!(error instanceof Error) || !("status" in error)) throw error;
      return new Response(null, { status: Number(error.status), headers: { link: link(target) } });
    }
  });
  const pod = createFetchPodPort({ fetch, podRoot: ROOT, webId: OWNER, readOnly: false });
  const audit = () =>
    auditSpecialRead(pod, false, "urn:client", "Personalisation", [
      "https://w3id.org/dpv/pd#MedicalHealth",
    ]);
  const writes = () =>
    fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url));
  return { pod, memory, fetch, audit, writes };
}

const medical = {
  text: "Fictional medical fact",
  fact: {
    template: "condition",
    value: { id: "https://example.org/condition", name: "Fictional condition" },
  },
  quote: "I have a fictional condition",
};
function remember(pod: Parameters<typeof createPodToolRegistry>[0]) {
  const tool = createPodToolRegistry(pod, false, { clientId: "urn:client" }).find(
    (entry) => entry.name === "memory_remember",
  );
  if (!tool) throw new Error("Missing memory_remember");
  return tool.handler(medical);
}

function acpFixture() {
  const f = fixture((target) => `<${target}.acr>; rel="acl"`);
  const audience = vi.fn<NonNullable<typeof f.pod.audience>>(async () => "private");
  f.pod.audience = audience;
  const remove = vi.fn(f.memory.delete);
  f.pod.delete = remove;
  return { ...f, audience, remove };
}

it("uses the current port for every ACP check including the log append and memory lock", async () => {
  const { pod, audit, audience, writes, fetch } = acpFixture();
  await audit();
  expect(writes()).toEqual(targets());
  expect(audience.mock.calls).toEqual(
    targets().flatMap((url) => [
      [url, OWNER],
      [url, OWNER],
    ]),
  );
  audience.mockClear();
  await audit();
  expect(audience.mock.calls).toEqual([
    [new URL(".", LOG()).href, OWNER],
    [LOG(), OWNER],
    [LOG(), OWNER],
  ]);
  expect(writes()).toEqual([...targets(), LOG()]);
  audience.mockClear();
  expect((await remember(pod)).isError).not.toBe(true);
  const saved = writes().slice(5);
  expect(saved.some((target) => target.endsWith(".write-lock"))).toBe(true);
  expect(saved.some((target) => target.endsWith(".trig"))).toBe(true);
  expect(audience.mock.calls).toEqual(
    saved.flatMap((url) => [
      [url, OWNER],
      [url, OWNER],
    ]),
  );
  expect(fetch.mock.calls.some(([url]) => /\.ac[lr]$/.test(String(url)))).toBe(false);
});

it.each([
  "shared",
  "unverifiable",
  "absent",
  "error",
  "public",
  "malformed",
  "mixed",
])("withholds every audit write on %s evidence and never discloses the backend diagnostic", async (kind) => {
  for (const rejected of targets()) {
    const { pod, audit, audience, writes } = acpFixture();
    const head = pod.head;
    if (!head) throw new Error("Expected HEAD");
    pod.head = async (url) => {
      const metadata = await head(url);
      if (url !== rejected) return metadata;
      if (kind === "public") return { ...metadata, wacAllow: 'user="read",public="read"' };
      if (kind === "malformed") return { ...metadata, wacAllow: "PRIVATE" };
      if (kind === "mixed") return { ...metadata, acl: policy(url), acr: [`${url}.acr`] };
      return metadata;
    };
    audience.mockImplementation(async (url) => {
      if (url !== rejected) return "private";
      if (kind === "error") throw new Error("PRIVATE");
      if (kind === "shared" || kind === "unverifiable") return kind;
      return "private";
    });
    if (kind === "absent") pod.audience = undefined;
    await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
    expect(writes()).toEqual(
      kind === "absent" ? [] : targets().slice(0, targets().indexOf(rejected)),
    );
  }
});

it("stops when the current owner changes after selecting the memory port", async () => {
  const { pod, writes, audience } = acpFixture();
  const head = pod.head;
  if (!head) throw new Error("Expected HEAD");
  pod.head = async (target) => {
    const metadata = await head(target);
    Object.assign(pod, { webId: "https://other.example/profile#me" });
    return metadata;
  };
  const result = await remember(pod);
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).toContain("Memory protection unavailable. Ask the pod owner");
  expect(audience).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
});

it.each(["audit", "memory"])("stops a WAC %s write when the active account changes during ACL discovery", async (kind) => {
  const { pod, audit, writes } = fixture();
  const head = pod.head;
  if (!head) throw new Error("Expected HEAD");
  pod.head = async (url) => {
    const metadata = await head(url);
    Object.assign(pod, { webId: "https://other.example/profile#me" });
    return metadata;
  };
  if (kind === "audit") await expect(audit()).rejects.toThrow(/protection unavailable/);
  else expect((await remember(pod)).isError).toBe(true);
  expect(writes()).toEqual([]);
});

it.each(["audit", "memory"])("does not send the %s to a different owner after an ACP check", async (kind) => {
  const { pod, audit, writes, audience } = acpFixture();
  audience.mockImplementation(async (url) => {
    if (kind === "audit" ? url === LOG() : url.endsWith(".trig"))
      Object.assign(pod, { webId: "https://other.example/profile#me" });
    return "private";
  });
  if (kind === "audit") await expect(audit()).rejects.toThrow(/protection unavailable/);
  else expect((await remember(pod)).isError).toBe(true);
  expect(writes().some(at => at === LOG() || at.endsWith(".trig"))).toBe(false);
});

it("refuses a public WAC log GET before appending more data", async () => {
  const { pod, audit, writes } = fixture();
  await audit();
  const before = writes();
  const read = pod.read;
  pod.read = async (url, options) => ({
    ...(await read(url, options)),
    ...(url === LOG() && { wacAllow: 'user="read",public="read"' }),
  });
  await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
  expect(writes()).toEqual(before);
});

it("preserves evidence of public access on memory folder GETs", async () => {
  const { pod, writes, memory } = acpFixture();
  const folder = `${ROOT}private/pkg/mcp/`;
  for (const url of [FIRST, `${FIRST}pkg/`, folder])
    await memory.write(url, new Uint8Array(), "text/turtle", {});
  const read = pod.read;
  pod.read = async (url, options) => ({
    ...(await read(url, options)),
    wacAllow: url === folder ? 'user="read",public="read"' : 'user="read",public=""',
  });
  const result = await remember(pod);
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).toContain("Memory protection unavailable. Ask the pod owner");
  expect(writes()).toEqual([]);
});

it("rejects a public GET even when the HEAD and ACP rules for an existing log look private", async () => {
  const { pod, audit, writes } = acpFixture();
  await audit();
  const read = pod.read;
  pod.read = async (url, options) => ({
    ...(await read(url, options)),
    wacAllow: url === LOG() ? 'user="read",public="read"' : 'user="read",public=""',
  });
  await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
  expect(writes()).toEqual(targets());
});

it.each([
  "create",
  "append",
])("withholds an audit %s when readback contradicts ACP", async (kind) => {
  const { pod, audit, writes, remove, memory } = acpFixture();
  if (kind === "append") await audit();
  const prior = writes().length;
  const read = pod.read;
  pod.read = async (url, options) => {
    const raw = await read(url, options);
    return url === LOG() && writes().slice(prior).includes(url)
      ? { ...raw, wacAllow: 'user="read",public="read"' }
      : raw;
  };
  await expect(audit()).rejects.toThrow(
    kind === "create" ? /Others may have read.*removed/ : /Others may have read.*Check your pod/,
  );
  if (kind === "create") {
    expect(remove).toHaveBeenCalledExactlyOnceWith(LOG(), { ifMatch: '"4"' });
    await expect(memory.read(LOG())).rejects.toMatchObject({ status: 404 });
  } else {
    expect(remove).not.toHaveBeenCalled();
    expect((await memory.read(LOG())).etag).toBe('"5"');
  }
});

it.each([
  "create",
  "append",
])("withholds an audit %s when readback contradicts WAC", async (kind) => {
  const { pod, memory, audit, writes } = fixture();
  const remove = vi.fn(memory.delete);
  pod.delete = remove;
  if (kind === "append") await audit();
  const start = writes().length;
  const read = pod.read;
  pod.read = async (url, options) => {
    const raw = await read(url, options);
    return url === LOG() && writes().slice(start).includes(url)
      ? { ...raw, wacAllow: 'user="read",public="read"' }
      : raw;
  };
  await expect(audit()).rejects.toThrow(
    kind === "create" ? /Others may have read.*removed/ : /Others may have read.*Check your pod/,
  );
  if (kind === "create") {
    expect(remove).toHaveBeenCalledExactlyOnceWith(LOG(), { ifMatch: expect.any(String) });
    await expect(memory.read(LOG())).rejects.toMatchObject({ status: 404 });
  } else {
    expect(remove).not.toHaveBeenCalled();
    expect((await memory.read(LOG())).body.length).toBeGreaterThan(0);
  }
});

it("rechecks a new ACP folder before writing its first child", async () => {
  for (const folder of targets().slice(0, 3)) {
    const { audit, writes, audience, remove } = acpFixture();
    audience.mockImplementation(async (target) =>
      target === folder && writes().includes(target) ? "shared" : "private",
    );
    await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
    expect(writes()).toEqual(targets().slice(0, targets().indexOf(folder) + 1));
    expect(remove).not.toHaveBeenCalled();
  }
});

it.each([
  "removed",
  "no receipt",
  "weak",
  "changed",
  "unconfirmed",
  "denied",
  "append",
])("refuses disclosure when the ACP proof fails after an audit write (%s)", async (kind) => {
  const { pod, audit, writes, audience, remove, memory } = acpFixture();
  if (kind === "append") await audit();
  const prior = writes().length;
  const write = pod.write;
  pod.write = async (url, ...args) => {
    const receipt = await write(url, ...args);
    if (url !== LOG()) return receipt;
    if (kind === "no receipt") return {};
    if (kind === "weak") return { etag: 'W/"changed"' };
    if (kind === "changed") await memory.write(url, new Uint8Array(), "text/turtle", {});
    return receipt;
  };
  if (kind === "unconfirmed") remove.mockResolvedValue(undefined);
  if (kind === "denied") remove.mockRejectedValue(new Error("PRIVATE"));
  audience.mockImplementation(async (url) =>
    url === LOG() && writes().slice(prior).includes(url) ? "shared" : "private",
  );
  await expect(audit()).rejects.toThrow(
    kind === "removed" ? /Others may have read.*removed/ : /Others may have read.*Check your pod/,
  );
  if (["append", "no receipt", "weak"].includes(kind)) expect(remove).not.toHaveBeenCalled();
  else expect(remove).toHaveBeenCalledExactlyOnceWith(LOG(), { ifMatch: '"4"' });
  if (kind === "removed") await expect(memory.read(LOG())).rejects.toMatchObject({ status: 404 });
  else
    expect((await memory.read(LOG())).etag).toBe(
      ["changed", "append"].includes(kind) ? '"5"' : '"4"',
    );
});

async function sharedAcl(
  memory: ReturnType<typeof createMemoryPodPort>,
  target: string,
  kind: string,
) {
  const dataset = new Store();
  const node = new MemoryNode("urn:example:owner", dataset, df);
  for (const [predicate, value] of [
    ["http://www.w3.org/1999/02/22-rdf-syntax-ns#type", `${ACL}Authorization`],
    [`${ACL}agent`, OWNER],
    [`${ACL}accessTo`, target],
    [`${ACL}mode`, `${ACL}Control`],
  ] as const)
    node.terms(predicate).add(df.namedNode(value));
  if (kind === "unscoped") node.terms(`${ACL}accessTo`).clear();
  else if (kind === "ACP")
    node.terms("http://www.w3.org/ns/solid/acp#accessControl").add(df.namedNode(target));
  else if (kind !== "dedicated") node.terms(ACL + kind).add(df.namedNode(`${ROOT}PRIVATE-other/`));
  await memory.write(
    policy(target),
    new TextEncoder().encode(serializeBoundedTurtle(dataset)),
    "text/turtle",
    {},
  );
}

it("remembers medical facts using non-default WAC URLs through the projected port", async () => {
  const { pod, writes } = fixture();
  expect((await remember(pod)).isError).not.toBe(true);
  const urls = writes();
  for (const target of urls.filter((url) => !url.startsWith(`${ROOT}private/pkg/permissions/`))) {
    expect(urls).toContain(policy(target));
    expect(urls.indexOf(policy(target))).toBeLessThan(urls.indexOf(target));
  }
  expect(urls.some((url) => url.endsWith(".trig"))).toBe(true);
  expect(urls.some((url) => url.endsWith(".acl"))).toBe(false);
});

it("refuses memory and audit ACLs advertised outside the protected personal area", async () => {
  for (const operation of ["memory", "audit"]) {
    const { pod, audit, writes, fetch } = fixture(
      (target) => `<${ROOT}permissions/${target.slice(ROOT.length)}>; rel="acl"`,
    );
    if (operation === "audit")
      await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
    else {
      const result = await remember(pod);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain("Memory protection unavailable");
      expect(JSON.stringify(result)).not.toContain("permissions/");
    }
    expect(writes()).toEqual([]);
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith(`${ROOT}permissions/`))).toBe(
      false,
    );
  }
});

it("denies generic pod_write on the advertised memory and audit ACLs", async () => {
  const { pod, memory, audit, writes } = fixture();
  expect((await remember(pod)).isError).not.toBe(true);
  await audit();
  const registry = createPodToolRegistry(pod, false, { clientId: "urn:client" });
  const recall = registry.find((entry) => entry.name === "memory_recall");
  if (!recall) throw new Error("Missing memory_recall");
  const { content } = await recall.handler({ purpose: "ServiceProvision" });
  expect(content).toEqual([{ type: "text", text: JSON.stringify({ facts: [], withheld: true }) }]);
  const aclUrls = writes().filter((url) => url.startsWith(`${personalDataRoot(pod)}permissions/`));
  expect(aclUrls.some((url) => url.endsWith(".trig"))).toBe(true);
  const tool = registry.find((entry) => entry.name === "pod_write");
  if (!tool) throw new Error("Missing pod_write");
  for (const url of aclUrls) {
    const before = await memory.read(url);
    const count = writes().length;
    const result = await tool.handler({
      url,
      content: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
        <#public> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>;
          acl:mode acl:Read; acl:accessTo <${ROOT}private/pkg/mcp/>.`,
      contentType: "text/turtle",
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain(PERSONAL_DATA_DENIED);
    expect(writes()).toHaveLength(count);
    expect(await memory.read(url)).toEqual(before);
  }
});

it.each([
  "",
  '<a>; rel="http://www.w3.org/ns/solid/acp#accessControl"',
  '<https://outside.example/PRIVATE>; rel="acl"',
  '<https://example.org/outside/PRIVATE>; rel="acl"',
  `<${ROOT}permissions/PRIVATE>; rel="acl"`,
  '<a>; rel="acl", <b>; rel="acl"',
])("refuses medical memory writes with unusable advertised access control: %s", async (link) => {
  const { pod, writes, fetch } = fixture(() => link);
  const result = await remember(pod);
  expect(result.isError).toBe(true);
  expect(writes()).toEqual([]);
  expect(fetch.mock.calls.every(([target]) => String(target).startsWith(ROOT))).toBe(true);
});

it("refuses memory writes through a custom port without HEAD metadata", async () => {
  const pod = createMemoryPodPort({ root: ROOT, webId: OWNER });
  const write = vi.spyOn(pod, "write");
  expect((await remember(pod)).isError).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

it.each([
  "audit",
  "memory",
])("reports possible disclosure when ACP replaces WAC during a %s write", async (kind) => {
  const { pod, audit, writes, memory } = fixture();
  const head = pod.head;
  if (!head) throw new Error("Missing fixture HEAD");
  const data = (target: string) =>
    kind === "audit"
      ? target === LOG()
      : target.startsWith(`${ROOT}private/pkg/mcp/`) && target.endsWith(".trig");
  pod.head = async (target) =>
    data(target) && writes().includes(target)
      ? { acr: [`${target}.acr`], exists: true }
      : head(target);
  pod.delete = memory.delete;
  if (kind === "audit") await expect(audit()).rejects.toThrow(/others may have read.*removed/i);
  else {
    const result = await remember(pod);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toMatch(/others may have read.*removed/i);
    expect(JSON.stringify(result)).not.toContain(medical.text);
  }
  const saved = writes().find(data);
  if (!saved) throw new Error("Missing data write");
  await expect(memory.read(saved)).rejects.toMatchObject({ status: 404 });
});

it.each([
  "audit",
  "memory",
])("reports possible access after a timed out %s post-check", async (kind) => {
  const { pod, audit, writes } = fixture();
  const head = pod.head;
  if (!head) throw new Error("Missing fixture HEAD");
  let stalled = false;
  pod.head = async (url) => {
    const data =
      kind === "audit"
        ? url === LOG()
        : url.startsWith(`${ROOT}private/pkg/mcp/`) && url.endsWith(".trig");
    if (data && writes().includes(url)) {
      stalled = true;
      return new Promise(() => {});
    }
    return head(url);
  };
  vi.useFakeTimers();
  try {
    const result =
      kind === "audit" ? withPodReadLimits(audit).catch((error) => error.message) : remember(pod);
    await vi.advanceTimersByTimeAsync(POD_READ_TIMEOUT_MS + 1);
    expect(stalled).toBe(true);
    expect(JSON.stringify(await result)).toMatch(/others may have read.*check/i);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  "audit",
  "memory",
])("refuses a publicly readable %s destination despite the ACL write", async (kind) => {
  const { pod, audit, writes } = fixture();
  const head = pod.head;
  if (!head) throw new Error("Missing fixture HEAD");
  pod.head = async (target) => ({
    ...(await head(target)),
    wacAllow:
      target === FIRST && writes().includes(policy(FIRST))
        ? 'user="read write",public="read"'
        : 'user="read write",public=""',
  });
  if (kind === "audit") await expect(audit()).rejects.toThrow("Audit protection unavailable");
  else expect((await remember(pod)).isError).toBe(true);
  expect(writes()).toEqual([policy(FIRST)]);
});

it("retains an existing audit log and warns when access changes during an append", async () => {
  const { pod, audit, writes, memory } = fixture();
  await audit();
  const head = pod.head;
  if (!head) throw new Error("Missing fixture HEAD");
  pod.head = async (target) =>
    target === LOG() && writes().filter((url) => url === target).length === 2
      ? { acl: `${target}.acr` }
      : head(target);
  const remove = vi.spyOn(pod, "delete");
  await expect(audit()).rejects.toThrow(/others may have read.*check/i);
  expect(remove).not.toHaveBeenCalled();
  expect((await memory.read(LOG())).body.length).toBeGreaterThan(0);
});

it.each([
  "audit",
  "memory",
])("does not trust an accepted but rewritten ACL before a %s write", async (kind) => {
  const { pod, audit, writes, memory } = fixture();
  const write = pod.write;
  pod.write = async (...args) => {
    const result = await write(...args);
    if (args[0] === policy(FIRST)) await sharedAcl(memory, FIRST, "ACP");
    return result;
  };
  if (kind === "audit") await expect(audit()).rejects.toThrow("Audit protection unavailable");
  else expect((await remember(pod)).isError).toBe(true);
  expect(writes()).toEqual([policy(FIRST)]);
});

it.each([
  { aclError: true },
  { acr: [`${ROOT}private/.acr`] },
])("denies memory and audit when a WAC link comes with contradictory metadata %j", async (evidence) => {
  const { pod, writes, audit } = fixture();
  const head = pod.head;
  if (!head) throw new Error("Missing fixture HEAD");
  pod.head = async (url) => ({ ...(await head(url)), ...evidence });
  const result = await remember(pod);
  const check = audit();
  await expect(check).rejects.toThrow(/^Audit protection unavailable$/);
  expect(result.isError).toBe(true);
  expect(writes()).toEqual([]);
});

it.each([
  "accessTo",
  "default",
  "defaultForNew",
  "unscoped",
  "ACP",
])("refuses a shared or unproven %s ACL without any write", async (kind) => {
  for (const operation of ["audit", "memory"]) {
    const { memory, audit, writes, pod } = fixture();
    const target = operation === "audit" ? FIRST : `${ROOT}private/pkg/mcp/`;
    if (operation === "memory")
      for (const ancestor of [FIRST, `${ROOT}private/pkg/`])
        await memory.write(ancestor, new Uint8Array(), "text/turtle", {});
    await sharedAcl(memory, target, kind);
    const before = await memory.read(policy(target));
    if (operation === "audit")
      await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
    else expect((await remember(pod)).isError).toBe(true);
    expect(writes()).toEqual([]);
    expect(await memory.read(policy(target))).toEqual(before);
  }
});

it.each([
  "accessTo",
  "default",
  "defaultForNew",
])("preserves shared %s grants on the monthly ACL", async (kind) => {
  const { memory, audit, writes } = fixture();
  await audit();
  await sharedAcl(memory, LOG(), kind);
  const before = await memory.read(policy(LOG()));
  const log = await memory.read(LOG());
  const count = writes().filter((url) => url === policy(LOG())).length;
  await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
  expect(writes().filter((url) => url === policy(LOG()))).toHaveLength(count);
  expect(await memory.read(policy(LOG()))).toEqual(before);
  expect(await memory.read(LOG())).toEqual(log);
});

it("refuses a sensitive read on a read-only server before touching the log", async () => {
  const { pod, fetch } = fixture();
  await expect(
    auditSpecialRead(pod, true, "urn:client", "Personalisation", [
      "https://w3id.org/dpv/pd#MedicalHealth",
    ]),
  ).rejects.toThrow(/requires a writable server/);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  "ACL",
  "log",
])("keeps an existing audit %s with an unexpected media type", async (kind) => {
  const { memory, audit, writes } = fixture();
  await audit();
  const target = kind === "ACL" ? policy(LOG()) : LOG();
  const before = await memory.read(target);
  await memory.write(target, before.body, "text/plain", {});
  const count = writes().length;
  await expect(audit()).rejects.toThrow(kind === "ACL" ? /protection unavailable/ : /media type/);
  expect(writes()).toHaveLength(count);
  expect((await memory.read(target)).contentType).toBe("text/plain");
});

it("refuses a sensitive read if the pod acknowledged the log update but kept the old entry", async () => {
  const { pod, audit, memory } = fixture();
  await audit();
  const before = await memory.read(LOG());
  const write = pod.write;
  pod.write = async (url, ...rest) => (url === LOG() ? { etag: before.etag } : write(url, ...rest));
  await expect(audit()).rejects.toThrow("Audit entry not persisted");
  expect(await memory.read(LOG())).toEqual(before);
});

it.each(["prior log", "verification", "ACL"])("rejects an alias during audit %s", async (phase) => {
  const { pod, audit, memory, writes } = fixture();
  await audit();
  const before = await memory.read(LOG());
  const read = pod.read;
  const target = phase === "ACL" ? policy(LOG()) : LOG();
  const alias = `${ROOT}private/pkg/unrelated.ttl`;
  let hits = 0;
  pod.read = async (url, options) => {
    if (url === alias || (url === target && ++hits === (phase === "verification" ? 2 : 1))) {
      // Two distinct documents can both be at the same revision number.
      const copy = await memory.read(target);
      return { ...copy, url: alias, body: phase === "prior log" ? new Uint8Array() : copy.body };
    }
    return read(url, options);
  };
  const priorWrites = writes().filter((url) => url === target);
  await expect(audit()).rejects.toThrow();
  if (phase !== "verification") {
    expect(writes().filter((url) => url === target)).toEqual(priorWrites);
    expect(await memory.read(LOG())).toEqual(before);
  }
});

it.each([
  undefined,
  'W/"unchanged"',
])("reuses identical audit ACLs without a strong validator (%s)", async (etag) => {
  const { pod, audit, writes } = fixture();
  await audit();
  const read = pod.read;
  pod.read = async (target, options) => ({
    ...(await read(target, options)),
    ...(target.startsWith(`${ROOT}private/pkg/permissions/`) ? { etag } : {}),
  });
  const start = writes().length;
  await audit();
  expect(writes().slice(start)).toEqual([LOG()]);
});

it("conditionally replaces dedicated audit ACLs and creates missing ACLs only once", async () => {
  const { memory, pod, audit, fetch } = fixture();
  await sharedAcl(memory, FIRST, "dedicated");
  const previous = await memory.read(policy(FIRST));
  await audit();
  const first = fetch.mock.calls.find(
    ([url, init]) => String(url) === policy(FIRST) && init?.method === "PUT",
  );
  expect(new Headers(first?.[1]?.headers).get("if-match")).toBe(previous.etag);
  const created = fetch.mock.calls.find(
    ([url, init]) => String(url) === policy(LOG()) && init?.method === "PUT",
  );
  expect(new Headers(created?.[1]?.headers).get("if-none-match")).toBe("*");
  expect((await pod.read(LOG())).body.length).toBeGreaterThan(0);
});

it.each([
  undefined,
  'W/"acl"',
  "invalid",
  '"bad\r\nheader"',
])("requires a strong read ETag on an existing audit ACL: %s", async (etag) => {
  const { memory, pod, audit, writes } = fixture();
  await sharedAcl(memory, FIRST, "dedicated");
  const read = pod.read;
  pod.read = async (target, options) => ({
    ...(await read(target, options)),
    ...(target === policy(FIRST) ? { etag } : {}),
  });
  await expect(audit()).rejects.toThrow("Strong ETag");
  expect(writes()).toEqual([]);
});

it("rechecks ACL scope after a conditional conflict and preserves the concurrent owner's grants", async () => {
  const { memory, pod, audit, writes } = fixture();
  await sharedAcl(memory, FIRST, "dedicated");
  const write = pod.write;
  let raced = false;
  pod.write = async (target, ...rest) => {
    if (target === policy(FIRST) && !raced) {
      raced = true;
      await sharedAcl(memory, FIRST, "accessTo");
    }
    return write(target, ...rest);
  };
  await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
  expect(writes()).toEqual([policy(FIRST)]);
  const dataset = new Store(
    new Parser().parse(new TextDecoder().decode((await memory.read(policy(FIRST))).body)),
  );
  expect(
    dataset.getObjects(null, df.namedNode(`${ACL}accessTo`), null).map((term) => term.value),
  ).toContain(`${ROOT}PRIVATE-other/`);
});

it("protects new and existing audit targets at server-advertised non-default ACL URLs", async () => {
  const { pod, audit, writes } = fixture();
  await audit();
  await audit();
  for (const target of targets()) {
    expect(writes()).toContain(policy(target));
    expect(writes()).not.toContain(`${target}.acl`);
    const dataset = new Store(
      new Parser().parse(new TextDecoder().decode((await pod.read(policy(target))).body)),
    );
    expect(
      dataset.getObjects(null, df.namedNode(`${ACL}agent`), null).map((term) => term.value),
    ).toEqual([OWNER]);
    expect(
      dataset.getObjects(null, df.namedNode(`${ACL}accessTo`), null).map((term) => term.value),
    ).toEqual([target]);
    expect(dataset.getObjects(null, df.namedNode(`${ACL}agentClass`), null)).toEqual([]);
    expect(writes().indexOf(policy(target))).toBeLessThan(writes().indexOf(target));
  }
  const entries = new Store(
    new Parser().parse(new TextDecoder().decode((await pod.read(LOG())).body)),
  );
  expect(
    entries.getSubjects(null, df.namedNode("http://www.w3.org/ns/prov#Activity"), null),
  ).toHaveLength(2);
});

it.each([
  "",
  '<policy>; rel="http://www.w3.org/ns/solid/acp#accessControl"',
  '<https://outside.example/PRIVATE>; rel="acl"',
  '<https://example.org/elsewhere/PRIVATE>; rel="acl"',
  `<${ROOT}permissions/PRIVATE>; rel="acl"`,
  '<https://example.org/pod/>; rel="acl"',
  '<policy?PRIVATE>; rel="acl"',
  '<policy#PRIVATE>; rel="acl"',
  '<a>; rel="acl", <b>; rel="acl"',
])("refuses an audit when any target advertises unusable access control: %s", async (invalid) => {
  for (const rejected of targets()) {
    const { audit, writes, fetch } = fixture((target) =>
      target === rejected ? invalid : `<${policy(target)}>; rel="acl"`,
    );
    await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
    expect(writes()).not.toContain(LOG());
    expect(writes().some((target) => target.endsWith(".acl"))).toBe(false);
    expect(fetch.mock.calls.every(([target]) => String(target).startsWith(ROOT))).toBe(true);
  }
});

it.each([
  "ACP",
  "changed ACL",
])("rechecks after ACL provisioning switches to %s", async (change) => {
  for (const target of targets()) {
    const { audit, writes } = fixture((url) => {
      const changed = url === target && writes().includes(policy(target));
      if (!changed) return `<${policy(url)}>; rel="acl"`;
      return change === "ACP"
        ? '<.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"'
        : `<${policy(url)}-other>; rel="acl"`;
    });
    await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
    expect(writes()).toContain(policy(target));
    expect(writes()).not.toContain(target);
    expect(writes()).not.toContain(LOG());
  }
});

it("refuses an ACL link back to its protected target", async () => {
  const { audit, writes } = fixture((target) => `<${target}>; rel="acl"`);
  await expect(audit()).rejects.toThrow(/^Audit protection unavailable$/);
  expect(writes()).toEqual([]);
});

it("refuses custom ports that do not expose WAC discovery", async () => {
  const pod = createMemoryPodPort({ root: ROOT, webId: OWNER });
  const write = vi.spyOn(pod, "write");
  await expect(
    auditSpecialRead(pod, false, "urn:client", "Personalisation", [
      "https://w3id.org/dpv/pd#MedicalHealth",
    ]),
  ).rejects.toThrow(/^Audit protection unavailable$/);
  expect(write).not.toHaveBeenCalled();
});
