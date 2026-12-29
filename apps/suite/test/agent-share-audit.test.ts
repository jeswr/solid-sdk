// AUTHORED-BY Claude Opus 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { agentPaths } from "../src/apps/agent/lib/paths";
import {
  AUDIT_SHARE_ROLES,
  AuditShareError,
  AuditSharingAdapter,
  auditShareCapabilities,
  auditShareTargets,
  auditSharingAdapter,
} from "../src/apps/agent/lib/share-audit";
import { DriveSharingAdapter } from "../src/apps/drive/lib/sharing/share-adapter";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed } from "../src/lib/demo-pod/seed";
import { ShareError, type SharingAdapter, type SharingState } from "../src/shell/share";

const ACL = "http://www.w3.org/ns/auth/acl#";
const AUDITOR = "https://auditor.example/profile#me";
const OWNER = "https://owner.example/profile#me";
const signal = new AbortController().signal;
const paths = agentPaths(`${DEMO_ROOT}agent/`);
const targets = auditShareTargets(paths);
const urls = targets.map((target) => target.url);

/** Every authorization naming `agent`, as { modes, accessTo, default }. */
async function rulesFor(fetch: typeof globalThis.fetch, container: string, agent: string) {
  const response = await fetch(`${container}.acl`);
  expect(response.status).toBe(200);
  const dataset = await parseRdf(await response.text(), "text/turtle", {
    baseIRI: `${container}.acl`,
  });
  const set = (auth: unknown, predicate: string) =>
    [
      ...SetFrom.subjectPredicate(
        auth as never,
        ACL + predicate,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ),
    ].sort();
  return [...new AclResource(dataset, DataFactory).authorizations]
    .filter((auth) => auth.agent.has(agent))
    .map((auth) => ({
      modes: [...auth.mode].sort(),
      accessTo: set(auth, "accessTo"),
      default: set(auth, "default"),
    }));
}

describe("share with an auditor on the demo pod", () => {
  it("grants view access on the four containers, nothing more, and removes all of it", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
    const session = { fetch: pod.fetch, storageUrl: DEMO_ROOT, webId: DEMO_WEBID, mode: "demo" };
    const adapter = auditSharingAdapter(session, paths);
    expect(adapter.url).toBe(paths.audit);
    const before = await adapter.load(adapter.url, signal);
    expect(before).toMatchObject({ canManage: true, general: { mode: "restricted" } });
    expect(before.people.map((person) => person.role)).toEqual(["owner"]);
    await adapter.setPerson(adapter.url, AUDITOR, "viewer");
    const after = await adapter.load(adapter.url, signal);
    expect(after.people).toContainEqual({ webId: AUDITOR, role: "viewer" });
    expect(after.updateWarning).toBeUndefined();
    for (const url of urls)
      expect(await rulesFor(pod.fetch, url, AUDITOR)).toEqual([
        { modes: [`${ACL}Read`], accessTo: [url], default: [url] },
      ]);
    // Nothing outside the four containers was shared.
    expect(pod.has(`${DEMO_ROOT}agent/inbox/.acl`)).toBe(false);
    await adapter.setPerson(adapter.url, AUDITOR, null);
    expect((await adapter.load(adapter.url, signal)).people.map((p) => p.webId)).toEqual([
      DEMO_WEBID,
    ]);
    for (const url of urls) expect(await rulesFor(pod.fetch, url, AUDITOR)).toEqual([]);
  });
  it("also takes the access off a record inside that kept a copy of it", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
    const session = { fetch: pod.fetch, storageUrl: DEMO_ROOT, webId: DEMO_WEBID, mode: "demo" };
    const adapter = auditSharingAdapter(session, paths);
    await adapter.load(adapter.url, signal);
    await adapter.setPerson(adapter.url, AUDITOR, "viewer");
    const record = `${paths.proposals}copied.txt`;
    const body = { method: "PUT", headers: { "content-type": "text/plain" }, body: "text" };
    expect((await pod.fetch(record, body)).ok).toBe(true);
    const own = new DriveSharingAdapter(session);
    await own.load(record, signal);
    await own.setPerson(record, OWNER, "viewer");
    expect(await rulesFor(pod.fetch, record, AUDITOR)).toHaveLength(1);
    await adapter.setPerson(adapter.url, AUDITOR, null);
    const agent = { type: "webid" as const, id: AUDITOR };
    expect((await adapter.clearInside(adapter.url, agent)).changed).toEqual([record]);
    expect(await rulesFor(pod.fetch, record, AUDITOR)).toEqual([]);
  });
});

/** A scripted per-container adapter: each URL has its own state and optional failures. */
function fake(states: Record<string, Partial<SharingState>> = {}) {
  const calls: string[] = [];
  const fail = new Map<string, unknown>();
  const people = new Map(
    urls.map((url) => [
      url,
      new Map(
        (states[url]?.people ?? [{ webId: OWNER, role: "owner" as const }]).map((p) => [
          p.webId,
          p.role,
        ]),
      ),
    ]),
  );
  const inner: SharingAdapter = {
    async load(url) {
      return {
        canManage: true,
        general: { mode: "restricted" },
        ...states[url],
        people: [...(people.get(url) ?? [])].map(([webId, role]) => ({ webId, role })),
      };
    },
    async setPerson(url, webId, role, opts) {
      calls.push(`${url} ${webId} ${role}${opts?.narrowOnly ? " narrow" : ""}`);
      const key = `${url} ${role}`;
      if (fail.has(key)) throw fail.get(key);
      if (role) people.get(url)?.set(webId, role);
      else people.get(url)?.delete(webId);
    },
    async setGeneral(url, general, opts) {
      calls.push(`${url} general ${general.mode}${opts?.narrowOnly ? " narrow" : ""}`);
      if (fail.has(`${url} general`)) throw fail.get(`${url} general`);
    },
  };
  return { inner, calls, fail, people };
}
const [audit, mandates, proposals, approvals] = urls as [string, string, string, string];

describe("AuditSharingAdapter", () => {
  it("offers only view access, without public links", async () => {
    expect(AUDIT_SHARE_ROLES).toEqual(["viewer"]);
    expect(auditShareCapabilities.publicLinks).toBe(false);
    expect(targets.map((target) => target.label)).toEqual([
      "activity records",
      "permissions",
      "proposals",
      "approvals",
    ]);
    expect(() => new AuditSharingAdapter([], fake().inner)).toThrow(ShareError);
    const adapter = new AuditSharingAdapter(targets, fake().inner);
    // Without a session the records inside can't be checked, so it never says they were.
    await expect(
      adapter.clearInside(adapter.url, { type: "webid", id: AUDITOR }),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(adapter.supportsCommenter).toBe(false);
    expect(adapter.supportsGeneralCommenter).toBe(false);
  });

  it("refuses other URLs, roles, end dates, purposes and link access", async () => {
    const { inner, calls } = fake();
    const adapter = new AuditSharingAdapter(targets, inner);
    await expect(adapter.load(mandates, signal)).rejects.toMatchObject({ code: "unsupported" });
    await expect(adapter.setPerson(mandates, AUDITOR, "viewer")).rejects.toBeInstanceOf(ShareError);
    for (const role of ["editor", "commenter", "manager"] as const)
      await expect(adapter.setPerson(audit, AUDITOR, role)).rejects.toMatchObject({
        code: "unsupported",
      });
    await expect(
      adapter.setPerson(audit, AUDITOR, "viewer", { expires: new Date() }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      adapter.setPerson(audit, AUDITOR, "viewer", { purpose: "audit" }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(adapter.setGeneral(audit, { mode: "link", role: "viewer" })).rejects.toMatchObject(
      { code: "unsupported" },
    );
    expect(calls).toEqual([]);
  });

  it("grants in order and revokes every container, narrowing only", async () => {
    const { inner, calls } = fake();
    const adapter = new AuditSharingAdapter(targets, inner);
    await adapter.load(audit, signal);
    await adapter.setPerson(audit, AUDITOR, "viewer");
    await adapter.setPerson(audit, AUDITOR, null);
    await adapter.setGeneral(audit, { mode: "restricted" });
    expect(calls).toEqual([
      ...urls.map((url) => `${url} ${AUDITOR} viewer`),
      ...urls.map((url) => `${url} ${AUDITOR} null narrow`),
      ...urls.map((url) => `${url} general restricted narrow`),
    ]);
  });

  it("rolls a failed grant back, including the failed container, and says nothing was shared", async () => {
    const { inner, calls, fail, people } = fake({
      [mandates]: {
        people: [
          { webId: OWNER, role: "owner" },
          { webId: AUDITOR, role: "viewer" },
        ],
      },
    });
    fail.set(`${proposals} viewer`, new ShareError("conflict"));
    const adapter = new AuditSharingAdapter(targets, inner);
    await adapter.load(audit, signal);
    const error = await adapter.setPerson(audit, AUDITOR, "viewer").catch((e) => e);
    expect(error).toBeInstanceOf(AuditShareError);
    expect(error).toMatchObject({
      code: "conflict",
      message: "Couldn't share proposals. Nothing was shared. Try again.",
    });
    // The failed container is cleared too, in case its write landed; mandates keep view access.
    expect(calls.slice(3)).toEqual([
      `${proposals} ${AUDITOR} null narrow`,
      `${audit} ${AUDITOR} null narrow`,
    ]);
    expect(people.get(audit)?.has(AUDITOR)).toBe(false);
    expect(people.get(mandates)?.get(AUDITOR)).toBe("viewer");
  });

  it("never re-grants a wider role during rollback and says where access is now view only", async () => {
    const { inner, calls, fail, people } = fake({
      [audit]: {
        people: [
          { webId: OWNER, role: "owner" },
          { webId: AUDITOR, role: "editor" },
        ],
      },
      [proposals]: {
        people: [
          { webId: OWNER, role: "owner" },
          { webId: AUDITOR, role: "commenter" },
        ],
      },
    });
    fail.set(`${approvals} viewer`, new ShareError("conflict"));
    const adapter = new AuditSharingAdapter(targets, inner);
    await adapter.load(audit, signal);
    await expect(adapter.setPerson(audit, AUDITOR, "viewer")).rejects.toMatchObject({
      code: "conflict",
      message: `Couldn't share approvals. ${AUDITOR} now has view access only to activity records and proposals. Try again.`,
    });
    // Every rollback write is a narrow-only removal; nothing above view is ever written.
    expect(calls.slice(4)).toEqual([
      `${approvals} ${AUDITOR} null narrow`,
      `${mandates} ${AUDITOR} null narrow`,
    ]);
    expect(calls.filter((call) => /(editor|commenter|manager|owner)$/.test(call))).toEqual([]);
    expect(people.get(audit)?.get(AUDITOR)).toBe("viewer");
    expect(people.get(proposals)?.get(AUDITOR)).toBe("viewer");
  });

  it("says when the failed container's access can't be confirmed", async () => {
    const { inner, fail } = fake({
      [mandates]: {
        people: [
          { webId: OWNER, role: "owner" },
          { webId: AUDITOR, role: "editor" },
        ],
      },
    });
    fail.set(`${mandates} viewer`, new ShareError("network"));
    fail.set(`${audit} null`, new ShareError("network"));
    const adapter = new AuditSharingAdapter(targets, inner);
    await adapter.load(audit, signal);
    // A wider role where the write threw: it may or may not have been narrowed.
    await expect(adapter.setPerson(audit, AUDITOR, "viewer")).rejects.toMatchObject({
      code: "network",
      message: `Couldn't share permissions. ${AUDITOR} can still read activity records. Couldn't confirm ${AUDITOR}'s access to permissions. Remove their access and try again.`,
    });
    const second = fake();
    second.fail.set(`${proposals} viewer`, new Error("lost response"));
    second.fail.set(`${proposals} null`, new Error("offline"));
    await expect(
      new AuditSharingAdapter(targets, second.inner).setPerson(audit, AUDITOR, "viewer"),
    ).rejects.toMatchObject({
      code: "network",
      message: `Couldn't share proposals. Couldn't confirm ${AUDITOR}'s access to proposals. Remove their access and try again.`,
    });
  });

  it("refuses to change or remove the owner's own access", async () => {
    const { inner, calls } = fake();
    const adapter = new AuditSharingAdapter(targets, inner);
    await adapter.load(audit, signal);
    for (const role of ["viewer", null] as const)
      await expect(adapter.setPerson(audit, OWNER, role)).rejects.toMatchObject({
        code: "forbidden",
        message: `${OWNER} owns these records. Their access can't be changed here.`,
      });
    expect(calls).toEqual([]);
  });

  it("names what an auditor can still read when the rollback fails too", async () => {
    const { inner, fail } = fake();
    fail.set(`${approvals} viewer`, new Error("offline"));
    fail.set(`${mandates} null`, new ShareError("network"));
    const adapter = new AuditSharingAdapter(targets, inner);
    await expect(adapter.setPerson(audit, AUDITOR, "viewer")).rejects.toMatchObject({
      code: "network",
      message: `Couldn't share approvals. ${AUDITOR} can still read permissions. Remove their access and try again.`,
    });
  });

  it("tries every container when removing access and names the ones that failed", async () => {
    const { inner, calls, fail } = fake();
    fail.set(`${mandates} null`, new ShareError("forbidden"));
    fail.set(`${approvals} null`, new ShareError("network"));
    const adapter = new AuditSharingAdapter(targets, inner);
    await expect(adapter.setPerson(audit, AUDITOR, null)).rejects.toMatchObject({
      code: "forbidden",
      message: `Couldn't remove all access. ${AUDITOR} can still read permissions and approvals. Try again.`,
    });
    expect(calls).toHaveLength(4);
    fail.set(`${proposals} general`, new Error("down"));
    await expect(adapter.setGeneral(audit, { mode: "restricted" })).rejects.toMatchObject({
      code: "network",
      message:
        "Couldn't restrict all access. Anyone with the link can still read proposals. Try again.",
    });
  });

  it("shows partial and unexpected access so it can be removed", async () => {
    const other = "https://other.example/profile#me";
    const { inner } = fake({
      [audit]: {
        people: [
          { webId: OWNER, role: "owner" },
          { webId: AUDITOR, role: "viewer" },
          { webId: other, role: "editor" },
        ],
        groups: ["https://pod.example/groups#a"],
        warning: "members-sync",
        grantDisabledReason: "Paused",
      },
      [mandates]: {
        people: [
          { webId: OWNER, role: "owner" },
          { webId: AUDITOR, role: "viewer" },
          { webId: other, role: "owner" },
        ],
        general: { mode: "link", role: "viewer" },
        readOnly: "offline",
        pendingAccess: true,
        groups: ["https://pod.example/groups#a"],
        updateWarning: "Check linked files.",
      },
    });
    const state = await new AuditSharingAdapter(targets, inner).load(audit, signal);
    expect(state.people).toEqual([
      { webId: OWNER, role: "owner" },
      { webId: AUDITOR, role: "viewer" },
      { webId: other, role: "editor" },
    ]);
    expect(state).toMatchObject({
      general: { mode: "link", role: "viewer" },
      readOnly: "offline",
      pendingAccess: true,
      groups: ["https://pod.example/groups#a"],
      warning: "members-sync",
      grantDisabledReason: "Paused",
      updateWarning: [
        `${AUDITOR} can read only activity records and permissions. Remove their access and share again.`,
        `${other} has access that differs between activity records, permissions, proposals, and approvals. Remove their access and share again.`,
        "Anyone with the link can read some of activity records, permissions, proposals, and approvals. Set it to Restricted.",
        "Check linked files.",
      ].join(" "),
    });
    const { inner: blocked } = fake({ [approvals]: { readOnly: "forbidden", canManage: false } });
    expect(await new AuditSharingAdapter(targets, blocked).load(audit, signal)).toMatchObject({
      readOnly: "forbidden",
      canManage: false,
    });
  });
});
