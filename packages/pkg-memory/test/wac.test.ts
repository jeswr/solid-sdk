// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/** biome-ignore-all lint/style/noNonNullAssertion: fixtures guarantee nanopubs and enumerated targets. */
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import { expect, it, vi } from "vitest";
import {
  buildNanopublications,
  confirmWacProtection,
  createFactAssertion,
  discoverWacAcl,
  NanopubStore,
  ownerOnlyWacAcl,
  type PodPort,
  removePrivateCopy,
  writeWithWac,
} from "../src/index.js";
import { NS, putGraph, RdfNode } from "../src/rdf.js";
import { createMemoryPodPort, exampleBuildOptions } from "../src/testing.js";

const options = exampleBuildOptions();
const ROOT = "https://example.org/pod/";
const FIRST = `${ROOT}private/`;
const ACL = "http://www.w3.org/ns/auth/acl#";
const encode = (body: string) => new TextEncoder().encode(body);
const decode = (body: Uint8Array) => new TextDecoder().decode(body);
const policy = (target: string) =>
  `${ROOT}private/pkg/permissions/${target.slice(ROOT.length).replaceAll("/", "_")}`;
const boundary = {
  allowAclUrl: (url: string) => url.startsWith(`${ROOT}private/pkg/`),
};

function fixture() {
  const memory = createMemoryPodPort({ root: ROOT, webId: options.owner });
  const pod: PodPort = {
    ...memory,
    async head(target) {
      return { acl: policy(target) };
    },
  };
  const write = vi.spyOn(pod, "write");
  return { pod, memory, write, store: new NanopubStore(pod, boundary) };
}
async function seedAncestors(memory: PodPort) {
  for (const target of [FIRST, `${ROOT}private/pkg/`])
    await memory.write(target, encode(""), "text/turtle", {});
}
function medicalFact(batch = "medical") {
  return buildNanopublications(
    {
      batch_id: batch,
      worker: { agent_id: "urn:example:client", agent_label: "Test" },
      claims: [
        {
          id: "one",
          epistemic: "SelfReportedExplicit",
          categories: ["pd:MedicalHealth"],
          assertion: createFactAssertion(options.owner, {
            template: "condition",
            value: { id: "https://example.org/condition", name: "Fictional condition" },
          }),
        },
      ],
    },
    options,
  );
}
async function aclBody(target: string, mutate?: (rule: RdfNode) => void) {
  const dataset = new Store();
  const rule = new RdfNode("urn:example:owner", dataset)
    .link(`${NS.rdf}type`, `${ACL}Authorization`)
    .link(`${ACL}agent`, options.owner)
    .link(`${ACL}accessTo`, target)
    .link(`${ACL}mode`, `${ACL}Control`);
  mutate?.(rule);
  return encode(await serialize([...dataset]));
}

it.each([
  "nanopub",
  "policy",
])("refuses %s writes when WAC discovery is unavailable", async (operation) => {
  for (const head of [
    undefined,
    async () => {
      throw new Error("PRIVATE backend diagnostic");
    },
    async () => ({}),
    async () => ({ acl: policy(FIRST), aclError: true }),
    async () => ({ acl: policy(FIRST), acr: [`${FIRST}.acr`] }),
    ...[
      "https://outside.example/PRIVATE",
      "https://example.org/elsewhere/PRIVATE",
      ROOT,
      FIRST,
      `${ROOT}permissions/one?PRIVATE`,
      `${ROOT}permissions/one#PRIVATE`,
      `${ROOT}permissions%2f..%2foutside`,
      `${ROOT}permissions/one.acr`,
      `${ROOT}permissions/one.ACR`,
      `${ROOT}permissions/one.acr/`,
    ].map((acl) => async () => ({ acl })),
  ]) {
    const { pod, store, write } = fixture();
    pod.head = head;
    await expect(
      operation === "nanopub" ? store.put(await medicalFact()) : store.writeDefaultPolicy(),
    ).rejects.toThrow(/^Memory protection unavailable$/);
    expect(write).not.toHaveBeenCalled();
  }
});

it("needs the exact owner-only ACL and no contradictory public access after a write", async () => {
  const { pod, memory } = fixture();
  const acl = policy(FIRST);
  const owner = ownerOnlyWacAcl(FIRST, pod.webId, acl, true);
  const serialized = encode(await serialize([...owner]));
  await memory.write(acl, serialized, "text/turtle", {});
  const confirm = () => confirmWacProtection(pod, FIRST, acl, owner);
  await expect(confirm()).resolves.toBeUndefined();
  pod.read = async (url) => ({ ...(await memory.read(url)), url: `${acl}-other` });
  await expect(confirm()).rejects.toThrow("WAC protection unavailable");
  pod.read = memory.read;
  await memory.write(acl, serialized, "text/plain", {});
  await expect(confirm()).rejects.toThrow("WAC protection unavailable");
  const other = ownerOnlyWacAcl(FIRST, "urn:example:other", acl, true);
  await memory.write(acl, encode(await serialize([...other])), "text/turtle", {});
  await expect(confirm()).rejects.toThrow("WAC protection unavailable");
  await memory.write(acl, serialized, "text/turtle", {});
  pod.head = async () => ({ acl, wacAllow: 'public="read"' });
  await expect(confirm()).rejects.toThrow("WAC protection unavailable");
  const options = { privateWacAllow: (header: string) => header === 'public=""' };
  await expect(confirmWacProtection(pod, FIRST, acl, owner, options)).rejects.toThrow(
    "WAC protection unavailable",
  );
  pod.head = async () => ({ acl, wacAllow: 'public=""' });
  await expect(confirmWacProtection(pod, FIRST, acl, owner, options)).resolves.toBeUndefined();
  pod.head = async () => ({ acl, wacAllow: 'user="append control read write"' });
  await expect(confirm()).resolves.toBeUndefined();
  pod.head = async () => ({ acl, wacAllow: 'user="read", public="read"' });
  await expect(confirm()).rejects.toThrow("WAC protection unavailable");
  for (const wacAllow of ['user="read write control",public=""', ' public = " " , user="read" ']) {
    pod.head = async () => ({ acl, wacAllow });
    await expect(confirm()).resolves.toBeUndefined();
  }
  for (const wacAllow of [
    'user="read", public="", public="read"',
    'user="read", user="read"',
    'public="read",user="read"',
    'user="read",public=""\n',
  ]) {
    pod.head = async () => ({ acl, wacAllow });
    await expect(confirm()).rejects.toThrow("WAC protection unavailable");
  }
  delete pod.head;
  await expect(confirm()).rejects.toThrow("WAC protection unavailable");
});

it.each([
  undefined,
  'W/"rules"',
  '"rules"',
])("can reuse exact owner rules without replacing an ACL with ETag %s", async (etag) => {
  const { pod, memory, store, write } = fixture();
  await store.put(await medicalFact());
  const target = policy(store.container);
  const lockRules = policy(`${store.container}.write-lock`);
  const read = vi.fn(async (url: string) => ({
    ...(await memory.read(url)),
    etag,
  }));
  pod.read = read;
  write.mockClear();
  const other = new NanopubStore(pod, { ...boundary, reuseOwnerOnlyAcl: true });
  await other.put(await medicalFact("second"));
  for (const url of [target, lockRules]) {
    expect(write.mock.calls.some(([at]) => at === url)).toBe(false);
    expect(read.mock.calls.filter(([at]) => at === url)).toHaveLength(2);
  }
});

it("rechecks the rules before reuse and still requires a validator to change them", async () => {
  const { pod, memory, store, write } = fixture();
  await store.put(await medicalFact());
  const target = policy(store.container);
  const changed = await aclBody(store.container);
  let reads = 0;
  pod.read = async (url) => {
    const value = await memory.read(url);
    if (url === target && ++reads > 1) return { ...value, body: changed, etag: undefined };
    return value;
  };
  write.mockClear();
  const other = new NanopubStore(pod, { ...boundary, reuseOwnerOnlyAcl: true });
  const second = await medicalFact("second");
  await expect(other.put(second)).rejects.toThrow("Memory protection unavailable");
  await expect(other.put(second)).rejects.toThrow("strong ETag");
  expect(write).not.toHaveBeenCalled();
});

it("refuses replacement when an existing policy ACL read is an alias", async () => {
  const { pod, store, memory, write } = fixture();
  const acl = policy(store.policyUrl);
  await memory.write(acl, await aclBody(store.policyUrl), "text/turtle", {});
  pod.read = async (url) => ({
    ...(await memory.read(url)),
    url: url === acl ? `${acl}-other` : url,
  });
  await expect(store.writeDefaultPolicy()).rejects.toThrow("Memory protection unavailable");
  expect(write.mock.calls.some(([target]) => target === acl || target === store.policyUrl)).toBe(
    false,
  );
});

it("does not request cleanup with a weak receipt", async () => {
  const { pod } = fixture();
  const remove = vi.spyOn(pod, "delete");
  await expect(removePrivateCopy(pod, FIRST, 'W/"v1"')).rejects.toThrow(
    "WAC protection unavailable",
  );
  expect(remove).not.toHaveBeenCalled();
});

it.each([
  new Error("HTTP 404 Not Found"),
  new Error("HTTP 403 Forbidden"),
  null,
])("requires an explicit missing response when verifying a fetch-backed cleanup (%s)", async (failure) => {
  const read = vi.fn(async () => {
    throw failure;
  });
  const task = removePrivateCopy({ read, delete: async () => {} }, FIRST, '"created"');
  if (failure?.message === "HTTP 404 Not Found") await expect(task).resolves.toBeUndefined();
  else await expect(task).rejects.toThrow("Removal could not be confirmed");
  expect(read).toHaveBeenCalledExactlyOnceWith(FIRST, { redirect: "error" });
});

it.each([
  "gone",
  "queued",
  "forbidden",
  "changed",
])("confirms private cleanup only on a missing copy (%s)", async (result) => {
  const { memory } = fixture();
  const { etag } = await memory.write(FIRST, encode("owned"), "text/plain", {});
  if (!etag) throw new Error("Expected an ETag");
  if (result === "changed") await memory.write(FIRST, encode("other"), "text/plain", {});
  const remove = vi.fn(result === "queued" ? async () => {} : memory.delete);
  const read = vi.fn(
    result === "forbidden"
      ? async () => {
          throw { status: 403 };
        }
      : memory.read,
  );
  const cleanup = removePrivateCopy({ read, delete: remove }, FIRST, etag);
  if (result === "gone") await expect(cleanup).resolves.toBeUndefined();
  else await expect(cleanup).rejects.toThrow();
  expect(remove).toHaveBeenCalledExactlyOnceWith(FIRST, { ifMatch: etag });
  if (result === "changed") {
    expect(read).not.toHaveBeenCalled();
    expect(decode((await memory.read(FIRST)).body)).toBe("other");
  } else expect(read).toHaveBeenCalledExactlyOnceWith(FIRST, { redirect: "error" });
});

it.each([
  202, 206, 207, 408,
])("checks for possible exposure after an uncertain HTTP %s", async (status) => {
  const cleanup = vi.fn();
  const confirm = vi.fn(async () => {
    throw new Error("Public");
  });
  await expect(
    writeWithWac(
      async () => {
        throw { status };
      },
      confirm,
      cleanup,
    ),
  ).rejects.toThrow(/others may have read/i);
  expect(confirm).toHaveBeenCalledOnce();
  expect(cleanup).not.toHaveBeenCalled();
});

it("keeps the deadline aware of lost replies, failed confirmations and cleanup failures", async () => {
  const finish = vi.fn();
  const begin = () => finish;
  const remove = vi.fn(async () => {
    throw new Error("not removed");
  });
  const deny = async () => {
    throw new Error("unavailable");
  };
  const accept = async () => {};
  const lost = async () => {
    throw new Error("lost reply");
  };
  const refusal = async () => {
    throw { status: 403 };
  };
  const failed = async () => {
    throw { status: 503 };
  };
  for (const write of [lost, failed]) {
    await expect(writeWithWac(write, deny, remove, begin)).rejects.toThrow(
      /others may have read.*check/i,
    );
  }
  await expect(writeWithWac(lost, accept, remove, begin)).rejects.toThrow("lost reply");
  await expect(writeWithWac(refusal, deny, remove, begin)).rejects.toMatchObject({ status: 403 });
  await expect(writeWithWac(async () => ({}), deny, remove, begin)).rejects.toThrow(
    /others may have read.*check/i,
  );
  await expect(
    writeWithWac(async () => ({ etag: 'W/"unsafe"' }), deny, remove, begin),
  ).rejects.toThrow(/others may have read.*check/i);
  const created = async () => ({ etag: '"new"' });
  await expect(writeWithWac(created, deny, undefined, begin)).rejects.toThrow(
    /others may have read.*check/i,
  );
  expect(remove).not.toHaveBeenCalled();
  await expect(writeWithWac(created, deny, remove, begin)).rejects.toThrow(
    /others may have read.*check/i,
  );
  await expect(writeWithWac(created, deny, async () => {}, begin)).rejects.toThrow(
    /others may have read.*removed/i,
  );
  expect(remove).toHaveBeenCalledExactlyOnceWith('"new"');
  await expect(writeWithWac(created, accept, remove, begin)).resolves.toEqual({ etag: '"new"' });
  expect(finish).toHaveBeenCalledTimes(10);
});

it("uses advertised non-default ACLs for every container, mutex, policy and nanopub", async () => {
  const { pod, store, write } = fixture();
  await store.writeDefaultPolicy();
  const first = await medicalFact();
  await store.put(first);
  // Replacements must also use discovery, and retain conditional ETags.
  await new NanopubStore(pod, boundary).put(await medicalFact("second"));
  for (const target of [
    FIRST,
    `${ROOT}private/pkg/`,
    store.container,
    store.policyUrl,
    `${store.container}.write-lock`,
    store.url(first.nanopubs[0]!.id),
  ]) {
    const body = await pod.read(policy(target));
    const dataset = await parseRdf(decode(body.body), "text/turtle", { baseIRI: policy(target) });
    const rule = new RdfNode(`${policy(target)}#owner`, dataset);
    expect(rule.oneIri(`${ACL}accessTo`)).toBe(target);
    expect(rule.oneIri(`${ACL}agent`)).toBe(options.owner);
    expect(write.mock.calls.findIndex(([url]) => url === policy(target))).toBeLessThan(
      write.mock.calls.findIndex(([url]) => url === target),
    );
  }
  expect(write.mock.calls.some(([url]) => url.endsWith(".acl"))).toBe(false);
  expect(
    write.mock.calls.some(([url, , , cond]) => url === policy(store.container) && !!cond.ifMatch),
  ).toBe(true);
});

it.each([
  "container",
  "mutex",
  "policy",
  "nanopub",
])("refuses an advertised %s ACL outside the caller's protected area without fallback", async (kind) => {
  const { pod, memory, store, write } = fixture();
  await seedAncestors(memory);
  const value = await medicalFact();
  const target = {
    container: store.container,
    mutex: `${store.container}.write-lock`,
    policy: store.policyUrl,
    nanopub: store.url(value.nanopubs[0]!.id),
  }[kind]!;
  const rejected = `${ROOT}permissions/PRIVATE`;
  pod.head = async (url) => ({ acl: url === target ? rejected : policy(url) });
  const read = vi.spyOn(pod, "read");
  await expect(kind === "policy" ? store.writeDefaultPolicy() : store.put(value)).rejects.toThrow(
    /^Memory protection unavailable$/,
  );
  expect(read.mock.calls.some(([url]) => url === rejected)).toBe(false);
  expect(write.mock.calls.some(([url]) => [target, rejected, `${target}.acl`].includes(url))).toBe(
    false,
  );
  expect(write.mock.calls.some(([, , type]) => type === "application/trig")).toBe(false);
});

it.each([
  "container",
  "mutex",
  "policy",
  "nanopub",
])("rechecks the %s binding if ACP replaces WAC while its ACL is written", async (kind) => {
  const { pod, store, write } = fixture();
  const value = await medicalFact();
  const target = {
    container: store.container,
    mutex: `${store.container}.write-lock`,
    policy: store.policyUrl,
    nanopub: store.url(value.nanopubs[0]!.id),
  }[kind]!;
  pod.head = async (url) =>
    url === target && write.mock.calls.some(([to]) => to === policy(url))
      ? { acr: [`${url}.acr`] }
      : { acl: policy(url) };
  await expect(kind === "policy" ? store.writeDefaultPolicy() : store.put(value)).rejects.toThrow(
    "Memory protection unavailable",
  );
  expect(write.mock.calls.map(([url]) => url)).toContain(policy(target));
  expect(write.mock.calls.map(([url]) => url)).not.toContain(target);
  expect(write.mock.calls.some(([, , type]) => type === "application/trig")).toBe(false);
});

it("refuses a different WAC association after an ACL write", async () => {
  const { pod, store, write } = fixture();
  pod.head = async (url) => ({ acl: policy(url) + (write.mock.calls.length ? "-other" : "") });
  await expect(store.writeDefaultPolicy()).rejects.toThrow("Memory protection unavailable");
  expect(write.mock.calls.map(([url]) => url)).toEqual([policy(FIRST)]);
});

it("fails closed when the caller's ACL predicate throws, without exposing its diagnostic", async () => {
  const { pod, write } = fixture();
  const options = {
    allowAclUrl() {
      throw new Error("PRIVATE predicate diagnostic");
    },
  };
  await expect(discoverWacAcl(pod, FIRST, options)).rejects.toThrow(/^WAC protection unavailable$/);
  await expect(new NanopubStore(pod, options).writeDefaultPolicy()).rejects.toThrow(
    /^Memory protection unavailable$/,
  );
  expect(write).not.toHaveBeenCalled();
});

it("preserves a nanopub ACL with a separate unrelated owner authorization", async () => {
  const { pod, memory, store, write } = fixture();
  await store.writeDefaultPolicy();
  const value = await medicalFact();
  const target = store.url(value.nanopubs[0]!.id);
  const dataset = await parseRdf(decode(await aclBody(target)), "text/turtle");
  new RdfNode("urn:example:other-owner-rule", dataset)
    .link(`${NS.rdf}type`, `${ACL}Authorization`)
    .link(`${ACL}agent`, options.owner)
    .link(`${ACL}accessTo`, `${ROOT}PRIVATE-other`)
    .link(`${ACL}mode`, `${ACL}Control`);
  await memory.write(policy(target), encode(await serialize([...dataset])), "text/turtle", {});
  const before = await memory.read(policy(target));
  write.mockClear();
  await expect(store.put(value)).rejects.toThrow(/^Memory protection unavailable$/);
  expect(write.mock.calls.some(([url]) => url === policy(target) || url === target)).toBe(false);
  expect(await pod.read(policy(target))).toEqual(before);
});

it.each([
  "container",
  "mutex",
  "policy",
  "nanopub",
])("refuses missing WAC metadata on the %s before its write", async (kind) => {
  const { pod, store, write } = fixture();
  const value = await medicalFact();
  const target = {
    container: store.container,
    mutex: `${store.container}.write-lock`,
    policy: store.policyUrl,
    nanopub: store.url(value.nanopubs[0]!.id),
  }[kind]!;
  pod.head = async (url) => (url === target ? {} : { acl: policy(url) });
  await expect(kind === "policy" ? store.writeDefaultPolicy() : store.put(value)).rejects.toThrow(
    /^Memory protection unavailable$/,
  );
  expect(write.mock.calls.some(([url]) => url === target)).toBe(false);
  expect(write.mock.calls.some(([, , type]) => type === "application/trig")).toBe(false);
});

it.each([
  "accessTo",
  "default",
  "defaultForNew",
  "unscoped",
  "unknown",
  "literal",
  "ACP",
  "empty",
  "malformed",
  "media type",
  "missing type",
  "missing modes",
  "missing audience",
  "invalid mode",
  "literal type",
  "extra type",
])("refuses an existing %s ACL without any write", async (kind) => {
  const { store, memory, write } = fixture();
  await seedAncestors(memory);
  const target = store.container;
  let body = await aclBody(target, (rule) => {
    if (["accessTo", "default", "defaultForNew"].includes(kind))
      rule.link(ACL + kind, `${ROOT}PRIVATE-other/`);
    if (kind === "unscoped") rule.terms(`${ACL}accessTo`).clear();
    if (kind === "unknown") rule.link("urn:example:unknown", target);
    if (kind === "literal") rule.text(`${ACL}default`, target);
    if (kind === "ACP") rule.link("http://www.w3.org/ns/solid/acp#accessControl", target);
    if (kind === "missing type") rule.terms(`${NS.rdf}type`).clear();
    if (kind === "missing modes") rule.terms(`${ACL}mode`).clear();
    if (kind === "missing audience") rule.terms(`${ACL}agent`).clear();
    if (kind === "invalid mode") rule.link(`${ACL}mode`, "urn:example:Read");
    if (kind === "literal type") {
      rule.terms(`${NS.rdf}type`).clear();
      rule.text(`${NS.rdf}type`, `${ACL}Authorization`);
    }
    if (kind === "extra type") rule.link(`${NS.rdf}type`, "urn:example:Other");
  });
  if (kind === "empty") body = encode("");
  if (kind === "malformed") body = encode("PRIVATE invalid Turtle");
  await memory.write(
    policy(target),
    body,
    kind === "media type" ? "text/plain" : "text/turtle",
    {},
  );
  const before = await memory.read(policy(target));
  await expect(store.put(await medicalFact())).rejects.toThrow(/^Memory protection unavailable$/);
  expect(write).not.toHaveBeenCalled();
  expect(await memory.read(policy(target))).toEqual(before);
});

it.each([
  undefined,
  'W/"one"',
  "invalid",
  '"bad\r\nheader"',
  '"one"\n',
])("requires a strong ETag for an existing ACL: %s", async (etag) => {
  const { pod, memory, store, write } = fixture();
  await seedAncestors(memory);
  await memory.write(policy(store.container), await aclBody(store.container), "text/turtle", {});
  pod.read = async (url) => ({ ...(await memory.read(url)), etag });
  await expect(store.put(await medicalFact())).rejects.toThrow("strong ETag");
  expect(write).not.toHaveBeenCalled();
});

it("builds and verifies owner-only ACLs with explicit inherited scope", async () => {
  const { ownerOnlyWacAcl, validateOwnerOnlyWacAcl } = await import("../src/index.js");
  const target = `${ROOT}context/`;
  const dataset = ownerOnlyWacAcl(target, options.owner, policy(target), true);
  expect(() => validateOwnerOnlyWacAcl(dataset, target, options.owner)).not.toThrow();
  expect(() => validateOwnerOnlyWacAcl(dataset, target, options.owner, true)).not.toThrow();
  const node = new RdfNode(`${policy(target)}#owner`, dataset);
  node.terms(`${ACL}default`).clear();
  expect(() => validateOwnerOnlyWacAcl(dataset, target, options.owner, true)).toThrow(
    "WAC protection unavailable",
  );
  node.link(`${ACL}defaultForNew`, target);
  expect(() => validateOwnerOnlyWacAcl(dataset, target, options.owner, true)).not.toThrow();
});

it.each([
  "stranger",
  "public",
  "authenticated",
  "group",
  "origin",
  "no owner",
  "read only",
  "access only",
  "default only",
])("checks effective %s mutation authority without reading external audiences", async (kind) => {
  const { ownerOnlyWacAcl, validateOwnerOnlyWacAcl } = await import("../src/index.js");
  const target = `${ROOT}context/`;
  const dataset = ownerOnlyWacAcl(target, options.owner, policy(target), true);
  const node = new RdfNode(`${policy(target)}#owner`, dataset);
  if (kind === "stranger") node.link(`${ACL}agent`, "https://outside.example/PRIVATE");
  if (kind === "public") node.link(`${ACL}agentClass`, "http://xmlns.com/foaf/0.1/Agent");
  if (kind === "authenticated") node.link(`${ACL}agentClass`, `${ACL}AuthenticatedAgent`);
  if (kind === "group") node.link(`${ACL}agentGroup`, `${ROOT}group`);
  if (kind === "origin") node.link(`${ACL}origin`, "https://outside.example/PRIVATE");
  if (kind === "no owner") node.terms(`${ACL}agent`).clear();
  if (kind === "read only") {
    node.terms(`${ACL}mode`).clear();
    node.link(`${ACL}mode`, `${ACL}Read`);
    node.link(`${ACL}agent`, "https://outside.example/PRIVATE");
  }
  if (kind === "access only") node.terms(`${ACL}default`).clear();
  if (kind === "default only") node.terms(`${ACL}accessTo`).clear();
  const check = () =>
    validateOwnerOnlyWacAcl(dataset, target, kind === "no owner" ? "" : options.owner);
  if (["read only", "access only"].includes(kind)) expect(check).not.toThrow();
  else expect(check).toThrow("WAC protection unavailable");
});

it("rejects named-graph ACL evidence", async () => {
  const { ownerOnlyWacAcl, validateOwnerOnlyWacAcl } = await import("../src/index.js");
  const dataset = new Store();
  const target = `${ROOT}context/`;
  putGraph(dataset, "urn:example:graph", ownerOnlyWacAcl(target, options.owner, policy(target)));
  expect(() => validateOwnerOnlyWacAcl(dataset, target, options.owner)).toThrow(
    "WAC protection unavailable",
  );
});

it("direct owner-only helper protects a dedicated connection container without changing shared ancestors", async () => {
  const { ensureOwnerOnlyContainer } = await import("../src/index.js");
  const { pod, memory, write } = fixture();
  await seedAncestors(memory);
  const target = `${ROOT}private/pkg/clients/`;
  await ensureOwnerOnlyContainer(pod, target, boundary);
  const rules = await parseRdf(decode((await pod.read(policy(target))).body), "text/turtle");
  const rule = new RdfNode(`${policy(target)}#owner`, rules);
  expect(rule.oneIri(`${ACL}agent`)).toBe(options.owner);
  expect(rule.oneIri(`${ACL}default`)).toBe(target);
  expect([...rule.terms(`${ACL}mode`)].map((term) => term.value).sort()).toEqual(
    ["Control", "Read", "Write"].map((mode) => ACL + mode),
  );
  expect(write.mock.calls.some(([url]) => url === FIRST)).toBe(false);
  await ensureOwnerOnlyContainer(pod, target, boundary);
  expect(write.mock.calls.some(([url, , , cond]) => url === policy(target) && !!cond.ifMatch)).toBe(
    true,
  );
});
it("does not replace an ancestor's existing rules just because the folder is missing", async () => {
  const { ensureOwnerOnlyContainer } = await import("../src/index.js");
  const { pod, memory, write } = fixture();
  await memory.write(policy(FIRST), await aclBody(FIRST), "text/turtle", { ifNoneMatch: "*" });
  const original = await memory.read(policy(FIRST));
  await ensureOwnerOnlyContainer(pod, `${FIRST}records/`, boundary);
  expect(write.mock.calls.some(([target]) => target === policy(FIRST))).toBe(false);
  expect(await memory.read(policy(FIRST))).toEqual(original);
});

it("does not treat a refused read of an ACL as a missing document", async () => {
  const { ensureOwnerOnlyContainer } = await import("../src/index.js");
  const { pod, memory, write } = fixture();
  pod.read = async (url) => {
    if (url === policy(FIRST)) throw Object.assign(new Error("denied"), { status: 403 });
    return memory.read(url);
  };
  await expect(ensureOwnerOnlyContainer(pod, FIRST)).rejects.toThrow("denied");
  expect(write).not.toHaveBeenCalled();
});

it("direct owner-only helper rejects unsafe targets and absent WAC before private writes", async () => {
  const { ensureOwnerOnlyContainer } = await import("../src/index.js");
  for (const target of [
    ROOT,
    "https://foreign.example/clients/",
    `${ROOT}private/pkg/clients`,
    `${ROOT}private/pkg/clients/?q=x`,
    `${ROOT}private/pkg/clients/#f`,
    `${ROOT}private/pkg/a%2fb/`,
  ]) {
    const { pod, write } = fixture();
    await expect(ensureOwnerOnlyContainer(pod, target)).rejects.toThrow(
      "WAC protection unavailable",
    );
    expect(write).not.toHaveBeenCalled();
  }
  const { memory, write } = fixture();
  await expect(ensureOwnerOnlyContainer(memory, `${ROOT}private/pkg/clients/`)).rejects.toThrow(
    "WAC protection unavailable",
  );
  expect(write).not.toHaveBeenCalled();
});
