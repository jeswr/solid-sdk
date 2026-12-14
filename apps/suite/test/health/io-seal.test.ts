// AUTHORED-BY Claude Opus 5.5
// A Health folder left without an access document of its own across sessions: a first run made
// it, its owner-only setup failed, and the tab closed. The next run only verifies an existing
// folder, so it is refused for good. `inspectFolder` tells that state apart, and `sealFolder`
// seals it on the owner's confirmation, only while it is still empty or holds only Health's own
// empty folders and has no access document of its own.
import { NS } from "@jeswr/suite-vocab";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { assert, expect, it } from "vitest";
import { createHealthStore, parseHealth } from "../../src/apps/health/lib/model/io.js";
import { BASE, OWNER, podFixture, STORAGE } from "./pod-fixture.js";

const unwritten = { name: "HealthPrivacyError", unwritten: true };
/** The first run: the folder was made, then its owner-only setup failed. */
function leftUnsealed() {
  const pod = podFixture();
  pod.resources.set(BASE, { body: "", type: "text/turtle", etag: '"0"', container: true });
  const store = createHealthStore(pod.fetch, STORAGE, OWNER);
  const folder = (path: string) =>
    pod.resources.set(`${BASE}${path}`, {
      body: "",
      type: "text/turtle",
      etag: '"0"',
      container: true,
    });
  return { ...pod, store, folder };
}
async function rules(pod: ReturnType<typeof podFixture>) {
  const acl = pod.resources.get(`${BASE}.acl`);
  assert(acl);
  return [
    ...new AclResource(await parseHealth(acl.body, `${BASE}.acl`), DataFactory).authorizations,
  ];
}

it("seals an empty folder left without its own policy, once the owner confirms", async () => {
  const pod = leftUnsealed();
  await expect(pod.store.initialize()).rejects.toMatchObject(unwritten);
  expect(pod.resources.has(`${BASE}.acl`)).toBe(false);
  const writes = () => pod.calls.filter((call) => !["GET", "HEAD"].includes(call.method)).length;
  const before = writes();
  await expect(pod.store.inspectFolder()).resolves.toEqual({ state: "repairable" });
  // Inspecting writes nothing.
  expect(writes()).toBe(before);
  expect(pod.resources.has(`${BASE}.acl`)).toBe(false);
  await pod.store.sealFolder();
  const sealed = await rules(pod);
  expect(sealed.map((rule) => [...rule.agent])).toEqual([[OWNER]]);
  expect(sealed.every((rule) => rule.agentClass.size === 0)).toBe(true);
  await expect(pod.store.inspectFolder()).resolves.toEqual({ state: "private" });
  await pod.store.initialize();
});

it("treats Health's own empty folders as Health's, and anything else as contents", async () => {
  const pod = leftUnsealed();
  pod.folder("observations/");
  pod.folder("diary/");
  await expect(pod.store.inspectFolder()).resolves.toEqual({ state: "repairable" });
  for (const arrange of [
    (p: ReturnType<typeof leftUnsealed>) => p.put("diary-settings.ttl", ""),
    (p: ReturnType<typeof leftUnsealed>) => p.folder("shared/"),
    (p: ReturnType<typeof leftUnsealed>) => {
      p.folder("observations/");
      p.put("observations/2025-01.ttl", "");
    },
  ]) {
    const other = leftUnsealed();
    arrange(other);
    await expect(other.store.inspectFolder()).resolves.toEqual({
      state: "not-repairable",
      reason: "contents",
    });
    await expect(other.store.sealFolder()).rejects.toMatchObject(unwritten);
    expect(other.resources.has(`${BASE}.acl`)).toBe(false);
  }
});

it("never rewrites a folder with a policy of its own", async () => {
  const pod = leftUnsealed();
  const policy = `@prefix acl: <${NS.ACL}>. <#public> a acl:Authorization; acl:agentClass <${NS.FOAF}Agent>; acl:accessTo <${BASE}>; acl:default <${BASE}>; acl:mode acl:Read.`;
  pod.put(".acl", policy);
  await expect(pod.store.inspectFolder()).resolves.toEqual({
    state: "not-repairable",
    reason: "own-policy",
  });
  await expect(pod.store.sealFolder()).rejects.toMatchObject(unwritten);
  expect(pod.resources.get(`${BASE}.acl`)?.body).toBe(policy);
});

it("reads any uncertainty as unknown, never repairable", async () => {
  const scenarios: ((pod: ReturnType<typeof leftUnsealed>) => void)[] = [
    // Storage discovery fails.
    (pod) => pod.faults.set(`HEAD ${STORAGE}`, () => new Response(null, { status: 503 })),
    // The folder advertises no access document.
    (pod) =>
      pod.faults.set(
        `HEAD ${BASE}`,
        () => new Response(null, { status: 200, headers: { "content-type": "text/turtle" } }),
      ),
    // Its access document cannot be read.
    (pod) => pod.faults.set(`HEAD ${BASE}.acl`, () => new Response(null, { status: 403 })),
    // Its listing cannot be read.
    (pod) => pod.faults.set(`GET ${BASE}`, () => new Response(null, { status: 500 })),
  ];
  for (const arrange of scenarios) {
    const pod = leftUnsealed();
    arrange(pod);
    await expect(pod.store.inspectFolder()).resolves.toEqual({
      state: "not-repairable",
      reason: "unknown",
    });
  }
});

it("reports a seal that could not be confirmed", async () => {
  const pod = leftUnsealed();
  pod.faults.set(`PUT ${BASE}.acl`, () => new Response(null, { status: 403 }));
  await expect(pod.store.sealFolder()).rejects.toMatchObject(unwritten);
  expect(pod.resources.has(`${BASE}.acl`)).toBe(false);
});
