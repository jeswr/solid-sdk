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
  discoverPrivateAccess,
  discoverWacAcl,
  NanopubStore,
  ownerOnlyWacAcl,
  type PodPort,
  PrivateWriteError,
  removePrivateCopy,
  verifyOwnerOnlyFile,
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

function acpFixture() {
  const { memory, pod, write } = fixture();
  const exists = (url: string) =>
    memory.read(url).then(
      () => true,
      () => false,
    );
  pod.head = async (url) => ({ acl: `${url}.acr`, exists: await exists(url) });
  const audience = vi.fn(
    async (_url: string, _owner: string): Promise<"private" | "shared" | "unverifiable"> =>
      "private",
  );
  const remove = vi.spyOn(pod, "delete");
  const store = new NanopubStore(pod, { ...boundary, acpAudience: audience });
  return { pod, memory, write, remove, store, exists, audience };
}

it("checks inherited or dedicated file protection without granting anyone access", async () => {
  const { memory, pod, write, store } = fixture();
  const file = store.policyUrl;
  const parent = new URL(".", file).href;
  const seed = async (url: string, inherit = false) => {
    const owner = ownerOnlyWacAcl(url, options.owner, policy(url), inherit);
    await memory.write(policy(url), encode(await serialize([...owner])), "text/turtle", {});
  };
  await seed(parent);
  await expect(verifyOwnerOnlyFile(pod, file)).rejects.toThrow("WAC protection unavailable");
  await seed(parent, true);
  const access = await verifyOwnerOnlyFile(pod, file);
  expect(access.model).toBe("wac");
  await access.confirm();
  await expect(access.confirm({ wacAllow: 'public="read"' })).rejects.toThrow(
    "WAC protection unavailable",
  );
  await seed(file);
  await access.confirm({ wacAllow: 'user="read write"' });
  await memory.write(policy(file), encode("invalid"), "text/turtle", {});
  await expect(access.confirm()).rejects.toThrow("WAC protection unavailable");
  await seed(file);
  await expect(
    verifyOwnerOnlyFile(pod, file, boundary, { wacAllow: 'public="read"' }),
  ).rejects.toThrow();
  const owner = pod.webId;
  Object.assign(pod, { webId: `${ROOT}other#me` });
  await expect(access.confirm()).rejects.toThrow();
  Object.assign(pod, { webId: owner, root: `${ROOT}other/` });
  await expect(access.confirm()).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
});

it("never treats refused or ambiguous file ACL reads as inheritance", async () => {
  const { pod, memory, store } = fixture();
  const file = store.policyUrl;
  const folder = new URL(".", file).href;
  const owner = ownerOnlyWacAcl(folder, options.owner, policy(folder), true);
  await memory.write(policy(folder), encode(await serialize([...owner])), "text/turtle", {});
  for (const error of [{ status: 403 }, new Error("Expected HTTP 404")]) {
    pod.read = (url) => (url === policy(file) ? Promise.reject(error) : memory.read(url));
    await expect(verifyOwnerOnlyFile(pod, file)).rejects.toThrow("WAC protection unavailable");
  }
  pod.read = (url) =>
    url === policy(file)
      ? Promise.reject(new Error(`failed to read ${url}: HTTP 404 Not Found`))
      : memory.read(url);
  const access = await verifyOwnerOnlyFile(pod, file);
  await access.confirm();
  pod.head = async (target) => ({ acl: policy(target), exists: false });
  await expect(verifyOwnerOnlyFile(pod, file, boundary, {})).rejects.toThrow();
  await expect(access.confirm()).rejects.toThrow();
  delete pod.head;
  await expect(verifyOwnerOnlyFile(pod, file)).rejects.toThrow();
  await expect(access.confirm()).rejects.toThrow();
});

it("requires a pod-scoped file and a valid owner, and rechecks ACP after creation", async () => {
  const { pod, store, write, audience, memory } = acpFixture();
  const file = store.policyUrl;
  const access = await verifyOwnerOnlyFile(pod, file, { acpAudience: audience });
  expect(access.model).toBe("acp");
  await memory.write(file, encode(""), "text/turtle", {});
  await access.confirm();
  audience.mockResolvedValue("shared");
  await expect(access.confirm()).rejects.toThrow();
  for (const invalid of [FIRST, "https://other.example/file", `${file}?alias`])
    await expect(verifyOwnerOnlyFile(pod, invalid)).rejects.toThrow("WAC protection unavailable");
  await expect(verifyOwnerOnlyFile({ ...pod, webId: "not a WebID" }, file)).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
});

it("checks the exact owner and target both sides of every ACP creation without writing access rules", async () => {
  const { pod, store, write, audience, exists } = acpFixture();
  const checks: [string, boolean][] = [];
  audience.mockImplementation(async (url, owner) => {
    expect(owner).toBe(options.owner);
    checks.push([url, await exists(url)]);
    return "private";
  });
  const read = vi.spyOn(pod, "read");
  await store.writeDefaultPolicy();
  const resources = await store.put(await medicalFact());
  const targets = [
    FIRST,
    `${FIRST}pkg/`,
    store.container,
    store.policyUrl,
    `${store.container}.write-lock`,
    ...resources,
  ];
  expect(write.mock.calls.map(([url]) => url)).toEqual(targets);
  expect(checks).toEqual(
    targets.flatMap((url) => [
      [url, false],
      [url, true],
    ]),
  );
  expect(write.mock.calls.every(([, , , cond]) => cond.ifNoneMatch === "*")).toBe(true);
  expect(read.mock.calls.some(([at]) => /\.(?:acl|acr)$/.test(at))).toBe(false);
});

it.each([
  "ancestor",
  "container",
  "lock",
  "policy",
  "nanopub",
])("refuses a shared ACP %s before writing", async (kind) => {
  const { store, audience, write, exists } = acpFixture();
  const value = await medicalFact();
  const lock = `${store.container}.write-lock`;
  const target = {
    ancestor: FIRST,
    container: store.container,
    lock,
    policy: store.policyUrl,
    nanopub: store.url(value.nanopubs[0]!.id),
  }[kind]!;
  audience.mockImplementation(async (url) => (url === target ? "shared" : "private"));
  await expect(kind === "policy" ? store.writeDefaultPolicy() : store.put(value)).rejects.toThrow(
    /^Memory protection unavailable$/,
  );
  expect(write.mock.calls.some(([at]) => at === target || at.endsWith(".trig"))).toBe(false);
  expect(await exists(lock)).toBe(false);
});

it.each([
  "ancestor",
  "container",
  "lock",
  "policy",
  "nanopub",
])("stops on a lost ACP proof after creating a %s and removes only its own file", async (kind) => {
  const { store, audience, exists, remove, write } = acpFixture();
  const value = await medicalFact();
  const lock = `${store.container}.write-lock`;
  const target = {
    ancestor: FIRST,
    container: store.container,
    lock,
    policy: store.policyUrl,
    nanopub: store.url(value.nanopubs[0]!.id),
  }[kind]!;
  audience.mockImplementation(async (url) =>
    url === target && (await exists(url)) ? "unverifiable" : "private",
  );
  const attempt = kind === "policy" ? store.writeDefaultPolicy() : store.put(value);
  if (kind === "policy" || kind === "nanopub")
    await expect(attempt).rejects.toEqual(new PrivateWriteError(true));
  else await expect(attempt).rejects.toThrow(/^Memory protection unavailable$/);
  expect(write.mock.calls.at(-1)?.[0]).toBe(target);
  expect(await exists(lock)).toBe(false);
  expect(await exists(target)).toBe(target.endsWith("/"));
  expect(remove.mock.calls.every(([url, cond]) => !url.endsWith("/") && !!cond?.ifMatch)).toBe(
    true,
  );
});

it.each([
  ["wac", "policy"],
  ["acp", "policy"],
  ["wac", "nanopub"],
  ["wac", "alias"],
  ["acp", "alias"],
])("checks the exact %s %s readback before accepting the write", async (model, kind) => {
  const { pod, memory, store } = model === "acp" ? acpFixture() : fixture();
  const value = await medicalFact();
  const file = kind === "policy" ? store.policyUrl : store.url(value.nanopubs[0]!.id);
  const remove = vi.spyOn(pod, "delete");
  pod.read = async (url) => {
    const raw = await memory.read(url);
    if (url !== file) return raw;
    return kind === "alias"
      ? { ...raw, url: `${file}-other` }
      : { ...raw, wacAllow: 'user="read",public="read"' };
  };
  const attempt = kind === "policy" ? store.writeDefaultPolicy() : store.put(value);
  await expect(attempt).rejects.toEqual(new PrivateWriteError(true));
  expect(remove).toHaveBeenCalledWith(file, { ifMatch: expect.any(String) });
  await expect(memory.read(file)).rejects.toMatchObject({ status: 404 });
});

it("does not accept a missing WAC target after a successful policy GET", async () => {
  const { pod, store, memory } = fixture();
  pod.head = async (url) => ({ acl: policy(url), exists: false });
  await expect(store.writeDefaultPolicy()).rejects.toEqual(new PrivateWriteError(true));
  await expect(memory.read(store.policyUrl)).rejects.toMatchObject({ status: 404 });
});

it("requests a fresh exact read for the ACL, policy and stored bytes", async () => {
  const { store, pod } = fixture();
  const read = vi.spyOn(pod, "read");
  await store.writeDefaultPolicy();
  const [file] = await store.put(await medicalFact());
  for (const target of [store.policyUrl, policy(store.policyUrl), file!, policy(file!)])
    expect(read).toHaveBeenCalledWith(target, { redirect: "error" });
});

it("rejects a contradictory concurrent WAC policy without deleting the winner", async () => {
  const { pod, store, write, memory } = fixture();
  const file = store.policyUrl;
  write.mockImplementation(async (url, body, type, cond) => {
    if (url === file) await memory.write(url, body, type, cond);
    return memory.write(url, body, type, cond);
  });
  pod.read = async (url) => ({
    ...(await memory.read(url)),
    ...(url === file && { wacAllow: 'user="read",public="read"' }),
  });
  await expect(store.writeDefaultPolicy()).rejects.toThrow(/^Memory protection unavailable$/);
  expect((await memory.read(file)).body.length).toBeGreaterThan(0);
});

it("stops before a byte-preserving replacement if the private proof changes", async () => {
  const { store, write, memory, remove, audience } = acpFixture();
  const value = await medicalFact();
  const file = store.url(value.nanopubs[0]!.id);
  let checks = 0;
  audience.mockImplementation(async (url) =>
    url === file && ++checks === 3 ? "shared" : "private",
  );
  write.mockImplementation(async (url, bytes, type, cond) =>
    memory.write(url, type === "application/trig" ? encode("converted") : bytes, type, cond),
  );
  await expect(store.put(value)).rejects.toEqual(new PrivateWriteError(false));
  expect(write.mock.calls.filter(([at]) => at === file)).toHaveLength(1);
  expect(remove.mock.calls.map(([url]) => url)).toEqual([`${store.container}.write-lock`]);
  expect(decode((await memory.read(file)).body)).toBe("converted");
});

it("does not treat a replacement response as a creation receipt", async () => {
  const { pod, store, write, memory, remove, audience } = acpFixture();
  const value = await medicalFact();
  const file = store.url(value.nanopubs[0]!.id);
  write.mockImplementation(async (url, bytes, type, cond) => {
    if (url === file && cond.ifMatch) audience.mockResolvedValue("shared");
    return memory.write(url, type === "application/trig" ? encode("converted") : bytes, type, cond);
  });
  await expect(store.put(value)).rejects.toEqual(new PrivateWriteError(false));
  expect(remove.mock.calls.map(([url]) => url)).toEqual([`${store.container}.write-lock`]);
  expect((await pod.read(file)).contentType).toBe("application/octet-stream");
});

it("checks an absent ACP resource again after a 415 and checks the stored bytes under its own rules", async () => {
  const { store, write, memory, audience } = acpFixture();
  write.mockImplementation(async (url, bytes, type, condition) => {
    if (type === "application/trig") throw Object.assign(new Error(), { status: 415 });
    return memory.write(url, bytes, type, condition);
  });
  const [url] = await store.put(await medicalFact());
  expect(audience.mock.calls.filter(([at]) => at === url)).toHaveLength(3);
  expect((await memory.read(url!)).contentType).toBe("application/octet-stream");
});

it("refuses a retry after a 415 if someone else now has access and releases the lock", async () => {
  const { store, write, memory, audience, exists } = acpFixture();
  const value = await medicalFact();
  const file = store.url(value.nanopubs[0]!.id);
  write.mockImplementation(async (url, bytes, type, condition) => {
    if (type === "application/trig") {
      audience.mockResolvedValue("shared");
      throw Object.assign(new Error(), { status: 415 });
    }
    return memory.write(url, bytes, type, condition);
  });
  await expect(store.put(value)).rejects.toThrow(/^Memory protection unavailable$/);
  expect(write.mock.calls.filter(([at]) => at === file)).toHaveLength(1);
  expect(await exists(file)).toBe(false);
  expect(await exists(`${store.container}.write-lock`)).toBe(false);
});

it.each([
  "application/trig",
  "application/octet-stream",
])("takes back a new %s fact when its readback contradicts the ACP check", async (mediaType) => {
  const { store, pod, write, memory, remove, exists } = acpFixture();
  const value = await medicalFact();
  const file = store.url(value.nanopubs[0]!.id);
  write.mockImplementation(async (url, bytes, type, condition) => {
    if (url === file && type !== mediaType) throw Object.assign(new Error(), { status: 415 });
    return memory.write(url, bytes, type, condition);
  });
  pod.read = async (url) => ({
    ...(await memory.read(url)),
    wacAllow: url === file ? 'user="read",public="read"' : 'user="read",public=""',
  });
  await expect(store.put(value)).rejects.toEqual(new PrivateWriteError(true));
  expect(remove.mock.calls.map(([at]) => at)).toEqual([file, `${store.container}.write-lock`]);
  expect(await exists(file)).toBe(false);
});

it("refuses a public GET of the memory folder even if its ACP HEAD looks private", async () => {
  const { store, pod, write, memory } = acpFixture();
  await seedAncestors(memory);
  await memory.write(store.container, encode(""), "text/turtle", {});
  pod.read = async (url) => ({
    ...(await memory.read(url)),
    wacAllow: url === store.container ? 'user="read",public="read"' : 'user="read",public=""',
  });
  await expect(store.writeDefaultPolicy()).rejects.toThrow(/^Memory protection unavailable$/);
  expect(write).not.toHaveBeenCalled();
});

it.each([
  "private",
  "shared",
])("rechecks a %s concurrent ACP policy without overwriting it", async (kind) => {
  const { store, write, memory, remove, audience } = acpFixture();
  write.mockImplementation(async (url, bytes, type, condition) => {
    if (url === store.policyUrl) {
      await memory.write(url, bytes, type, condition);
      if (kind === "shared") audience.mockResolvedValue("shared");
    }
    return memory.write(url, bytes, type, condition);
  });
  const attempt = store.writeDefaultPolicy();
  if (kind === "shared") await expect(attempt).rejects.toThrow(/^Memory protection unavailable$/);
  else expect((await attempt).id).toBe(store.policyUrl);
  expect(write.mock.calls.filter(([at]) => at === store.policyUrl)).toHaveLength(1);
  expect(remove).not.toHaveBeenCalled();
  expect((await memory.read(store.policyUrl)).body.length).toBeGreaterThan(0);
});

it("cannot use a private ACP parent to bypass a WAC association or failed WAC provisioning", async () => {
  const { pod, memory, audience } = acpFixture();
  const config = { ...boundary, acpAudience: audience };
  pod.head = async (url) => ({ acl: policy(url) });
  expect(await discoverPrivateAccess(pod, FIRST, config)).toEqual({
    model: "wac",
    acl: policy(FIRST),
  });
  await seedAncestors(memory);
  const store = new NanopubStore(pod, config);
  await memory.write(policy(store.container), encode("not an ACL"), "text/turtle", {});
  await expect(store.writeDefaultPolicy()).rejects.toThrow("Memory protection unavailable");
  expect(audience).not.toHaveBeenCalled();
});

it("accepts explicit ACP, CSS, ESS and silent absent members only with a live private proof", async () => {
  const { pod, audience } = acpFixture();
  const config = { acpAudience: audience };
  for (const metadata of [
    { acr: [`${ROOT}rules`] },
    { acl: `${FIRST}.acr`, wacAllow: 'user="read write",public=""' },
    { acl: `${FIRST}?ext=acr` },
    { exists: false },
  ]) {
    pod.head = async () => metadata;
    const access = await discoverPrivateAccess(pod, FIRST, config);
    if (access.model !== "acp") throw new Error("Expected ACP");
    pod.head = async () => ({ acl: `${FIRST}.acr`, exists: true });
    await access.confirm();
    for (const changed of [
      { acl: policy(FIRST) },
      { acl: `${FIRST}.acr`, exists: false },
      { aclError: true },
      {},
    ]) {
      pod.head = async () => changed;
      await expect(access.confirm()).rejects.toThrow(/^WAC protection unavailable$/);
    }
    pod.head = async () => {
      throw new Error("PRIVATE");
    };
    await expect(access.confirm()).rejects.toThrow(/^WAC protection unavailable$/);
  }
  expect(audience).toHaveBeenCalledTimes(8);
});

it.each(["head", "owner", "root"])("does not transfer an access decision across a changed %s", async (change) => {
  const { pod, audience } = acpFixture();
  const other = "https://other.example/card#me";
  if (change === "head")
    pod.head = async () => {
      Object.assign(pod, { webId: other });
      return { acl: policy(FIRST) };
    };
  audience.mockImplementation(async () => {
    Object.assign(pod, change === "owner" ? { webId: other } : { root: `${ROOT}other/` });
    return "private";
  });
  await expect(discoverPrivateAccess(pod, FIRST, { acpAudience: audience })).rejects.toThrow(
    "WAC protection unavailable",
  );
});

it("uses the caller's exact HEAD once and checks the owner again on a fresh HEAD", async () => {
  const { audience } = acpFixture();
  const metadata = { acl: `${FIRST}.acr`, exists: true };
  const pod = { root: ROOT, webId: options.owner, head: vi.fn(async () => metadata) };
  const access = await discoverPrivateAccess(pod, FIRST, { acpAudience: audience }, { metadata });
  if (access.model !== "acp") throw new Error("Expected ACP");
  expect(pod.head).not.toHaveBeenCalled();
  await access.confirm();
  expect(pod.head).toHaveBeenCalledExactlyOnceWith(FIRST);
  pod.webId = "https://other.example/#me";
  await expect(access.confirm()).rejects.toThrow(/^WAC protection unavailable$/);
  expect(audience).toHaveBeenCalledTimes(2);
});

it("rejects contradictory, ambiguous, failed and unsafe discovery even with a private callback", async () => {
  const { pod, audience } = acpFixture();
  const config = { ...boundary, acpAudience: audience };
  const acr = `${FIRST}.acr`;
  for (const metadata of [
    {},
    { exists: true },
    { exists: false, acl: "" },
    { aclError: true, acl: acr },
    { acl: `${FIRST}.acl` },
    { acr: [acr], acl: `${FIRST}.acl` },
    { acr: [acr], acl: "" },
    { acr: [acr, acr] },
    { acr: [""] },
    { acr: [ROOT] },
    { acr: [`${FIRST}../rules.acr`] },
    { acl: "invalid" },
    { acl: "https://elsewhere.example/.acr" },
    { acl: "https://example.org/elsewhere/.acr" },
    { acl: "https://user@example.org/pod/rules.acr" },
    { acl: "https://:password@example.org/pod/rules.acr" },
    { acr: [FIRST] },
    { acl: `${acr}#me` },
    { acl: `${FIRST}%2f.acr` },
    { acl: acr, wacAllow: 'user="read",public="read"' },
    { acl: acr, wacAllow: "malformed" },
  ]) {
    pod.head = async () => metadata;
    await expect(discoverPrivateAccess(pod, FIRST, config)).rejects.toThrow(
      /^WAC protection unavailable$/,
    );
  }
  pod.head = async () => ({ exists: false });
  for (const target of [
    ROOT,
    `${ROOT}../outside/`,
    `${FIRST}%2e%2e/rewritten.ttl`,
    "https://outside.example/pod/fact.trig",
    `${FIRST}other%2fdata`,
    `${FIRST}record#me`,
    `${FIRST}record?query`,
    `${FIRST}invalid path`,
  ])
    await expect(discoverPrivateAccess(pod, target, config)).rejects.toThrow(
      /^WAC protection unavailable$/,
    );
  await expect(
    discoverPrivateAccess({ ...pod, root: ROOT.slice(0, -1) }, FIRST, config),
  ).rejects.toThrow("WAC protection unavailable");
  for (const root of ["https://user@example.org/pod/", "https://:secret@example.org/pod/"])
    await expect(
      discoverPrivateAccess({ ...pod, root }, `${root}private/`, config),
    ).rejects.toThrow("WAC protection unavailable");
  await expect(discoverPrivateAccess({ ...pod, webId: "invalid" }, FIRST, config)).rejects.toThrow(
    "WAC protection unavailable",
  );
  await expect(discoverPrivateAccess(pod, FIRST, config, { existing: true })).rejects.toThrow(
    "WAC protection unavailable",
  );
  pod.head = async () => ({ acl: acr });
  await expect(discoverPrivateAccess({ ...pod, webId: "" }, FIRST, config)).rejects.toThrow(
    "WAC protection unavailable",
  );
  expect(audience).not.toHaveBeenCalled();
  audience.mockRejectedValue(new Error("PRIVATE backend diagnostic"));
  await expect(discoverPrivateAccess(pod, FIRST, config)).rejects.toThrow(
    /^WAC protection unavailable$/,
  );
});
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
  new Error("Network failed before an expected HTTP 404"),
  Object.assign(new Error("HTTP 404 Not Found"), { status: 503 }),
  null,
])("requires an explicit missing response when verifying a fetch-backed cleanup (%s)", async (failure) => {
  const read = vi.fn(async () => {
    throw failure;
  });
  const task = removePrivateCopy({ read, delete: async () => {} }, FIRST, '"created"');
  if (failure?.message === "HTTP 404 Not Found" && !("status" in failure))
    await expect(task).resolves.toBeUndefined();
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
