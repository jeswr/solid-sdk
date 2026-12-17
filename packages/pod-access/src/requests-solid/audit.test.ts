// AUTHORED-BY Claude Opus 5.5
// sst-2b0c: approvals pinned under the class-widening rule that sst-03f1 removed.
import type { Term } from "@rdfjs/types";
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  BOB,
  buildPod,
  CONTACTS_CLASS,
  decisionUrl,
  grantIdFor,
  INBOX,
  OWNER,
  POD,
  RECORDS,
  REQUEST,
  REQUESTER,
  recordTurtle,
} from "../../test/requests/fixtures.js";
import { addGrant, removeGrant } from "../roles/client.js";
import { properties } from "../roles/rdf.js";
import { ensureOwnerOnlyContainer } from "./acl.js";
import { project } from "./inbox.js";
import { ACCM, ACL, auditClassApprovals, decide, MAX_AUDIT_RECORDS, ODRL, RDF } from "./index.js";
import { turtle } from "./rdf.js";

const ALICE = `${POD}contacts/alice.ttl`;
const CAROL = `${POD}contacts/carol.ttl`;
const REPORT = `${POD}docs/report.ttl`;
const CALENDAR = "http://www.w3.org/2002/12/cal/ical#Vevent";
const EDITOR = ["append", "read", "write"];
const nn = DataFactory.namedNode;
const opts = (pod: ReturnType<typeof buildPod>) => ({
  fetch: pod.fetch,
  webId: OWNER,
  storage: POD,
});
const writes = (pod: ReturnType<typeof buildPod>, from = 0) =>
  pod.log.slice(from).filter(({ method }) => method !== "GET" && method !== "HEAD");

async function offer(rules: [string, string[]][], classes: string[], id = REQUEST) {
  const dataset = new Store();
  const root = properties(nn(id), dataset);
  root.add(RDF.type, ODRL.Offer);
  for (const type of classes) root.add(ACCM.dataClass, type);
  for (const [target, modes] of rules) {
    for (const mode of modes) {
      const permission = properties(DataFactory.blankNode(), dataset);
      permission.add(`${ODRL.ns}assignee`, REQUESTER);
      permission.add(`${ODRL.ns}target`, target);
      permission.add(`${ODRL.ns}action`, mode === "append" ? ACL.Append : ODRL.ns + mode);
      root.terms(`${ODRL.ns}permission`).add(permission as Term);
    }
  }
  return turtle(dataset);
}

const WIDENING: [string, string[]][] = [
  [REPORT, ["write"]],
  [CONTACTS_CLASS, ["read"]],
];
// What the pre-sst-03f1 projection asked per class for WIDENING: the explicit report Write
// spread onto both declared classes (worked by hand from the removed rule).
const LEGACY_ASKED = { [CONTACTS_CLASS]: ["read", "write"], [CALENDAR]: ["write"] };

/**
 * Seal the records folder and plant exactly what the old decide() pinned and applied for
 * WIDENING approved in full: Editor on every contact and on the calendar's report.
 */
async function legacyApproval(
  pod = buildPod(),
  { snapshotChange = {}, apply = true }: { snapshotChange?: object; apply?: boolean } = {},
) {
  pod.seed(REQUEST, await offer(WIDENING, [CONTACTS_CLASS, CALENDAR]));
  await ensureOwnerOnlyContainer(RECORDS, POD, OWNER, pod.fetch);
  const url = await decisionUrl(pod, { asked: LEGACY_ASKED });
  const targets = [ALICE, CAROL, REPORT];
  const snapshot = {
    grantId: await grantIdFor(url, targets),
    targets,
    agent: REQUESTER,
    modes: EDITOR,
    targetModes: Object.fromEntries(targets.map((target) => [target, EDITOR])),
    targetDataTypes: { [ALICE]: [CONTACTS_CLASS], [CAROL]: [CONTACTS_CLASS], [REPORT]: [CALENDAR] },
    dataTypes: [CALENDAR, CONTACTS_CLASS],
    schemaVersion: "1",
    model: "wac",
    decidedAt: "2026-12-01T00:00:00.000Z",
    chosen: { dataTypes: [CALENDAR, CONTACTS_CLASS], viewer: false, role: null },
    ...snapshotChange,
  };
  pod.seed(url, await recordTurtle(url, { outcome: "approved", snapshot }));
  if (apply)
    for (const target of targets) {
      const result = await addGrant(
        [target],
        {
          agent: { type: "webid", id: REQUESTER },
          role: "editor",
          inherited: false,
          source: target,
        },
        { fetch: pod.fetch, webId: OWNER, root: POD, model: "wac", kind: "resource" },
      );
      expect(result.failed).toEqual([]);
    }
  return { pod, url, grantId: snapshot.grantId };
}

describe("auditClassApprovals (sst-2b0c)", () => {
  it("reproduces the removed rule's projection, which the current projection no longer spreads", async () => {
    const parsed = project(
      REQUEST,
      new Store(
        new Parser({ baseIRI: REQUEST }).parse(await offer(WIDENING, [CONTACTS_CLASS, CALENDAR])),
      ),
      null,
    );
    const sorted = (asked: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(asked).map(([type, modes]) => [type, [...modes].sort()]));
    expect(sorted(parsed.legacyModesByType)).toEqual(LEGACY_ASKED);
    expect(parsed.entry).toMatchObject({ modesByType: { [CONTACTS_CLASS]: ["read"] } });
    // Without declared classes nothing ever spread: both projections agree.
    const plain = project(
      REQUEST,
      new Store(new Parser({ baseIRI: REQUEST }).parse(await offer(WIDENING, []))),
      null,
    );
    expect(plain.legacyModesByType).toEqual((plain.entry as { modesByType: object }).modesByType);
  });

  it("flags each widened target with the narrower role its classes allow, and writes nothing", async () => {
    const { pod, url, grantId } = await legacyApproval();
    const before = pod.log.length;
    const audit = await auditClassApprovals(opts(pod));
    expect(writes(pod, before)).toEqual([]);
    expect(audit.truncated).toBe(false);
    expect(audit.findings).toHaveLength(1);
    const [finding] = audit.findings;
    expect(finding).toMatchObject({
      record: url,
      requestId: REQUEST,
      requester: REQUESTER,
      outcome: "approved",
      status: "widened",
      legacy: true,
      revoked: false,
      grantUrl: `${RECORDS}grant-${grantId}.ttl`,
    });
    expect(finding?.reason).toBeUndefined();
    const byUrl = Object.fromEntries((finding?.targets ?? []).map((t) => [t.url, t]));
    for (const contact of [ALICE, CAROL])
      expect(byUrl[contact]).toEqual({
        url: contact,
        grantedRole: "editor",
        allowedRole: "viewer",
        narrowTo: "viewer",
        dataTypes: [CONTACTS_CLASS],
        excessModes: ["append", "write"],
        currentModes: expect.arrayContaining(["read", "write"]),
        status: "widened",
      });
    // The calendar class asked for nothing of its own: no access was ever requested there.
    expect(byUrl[REPORT]).toMatchObject({
      grantedRole: "editor",
      allowedRole: null,
      narrowTo: null,
      dataTypes: [CALENDAR],
      excessModes: ["append", "read", "write"],
      status: "widened",
    });
  });

  it("reports a target narrowed once the requester no longer holds the excess", async () => {
    const { pod } = await legacyApproval();
    const options = { fetch: pod.fetch, webId: OWNER, root: POD, model: "wac" as const };
    const requester = { type: "webid" as const, id: REQUESTER };
    expect((await removeGrant([ALICE, REPORT], requester, options)).failed).toEqual([]);
    await addGrant(
      [ALICE],
      { agent: requester, role: "viewer", inherited: false, source: ALICE },
      { ...options, kind: "resource" },
    );
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    const byUrl = Object.fromEntries((finding?.targets ?? []).map((t) => [t.url, t]));
    expect(byUrl[ALICE]).toMatchObject({ status: "narrowed", currentModes: ["read"] });
    expect(byUrl[REPORT]).toMatchObject({ status: "narrowed", currentModes: [] });
    expect(byUrl[CAROL]?.status).toBe("widened");
    expect(finding?.status).toBe("widened");
    expect((await removeGrant([CAROL], requester, options)).failed).toEqual([]);
    expect((await auditClassApprovals(opts(pod))).findings[0]?.status).toBe("narrowed");
  });

  it("treats a target whose current access can't be read as still widened", async () => {
    const { pod } = await legacyApproval();
    pod.intercept = (method, url) =>
      method === "GET" && url === `${CAROL}.acl`
        ? new Response("boom", { status: 500 })
        : undefined;
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    expect(finding?.targets.find((t) => t.url === CAROL)).toMatchObject({
      status: "widened",
      currentModes: null,
    });
  });

  it("leaves approvals decided under the current rule unaffected and keeps their roles in narrowTo", async () => {
    const { pod } = await legacyApproval();
    // A second, class-only request approved today: Editor on the contacts is genuinely asked.
    const second = `${POD}inbox/request-2.ttl`;
    pod.seed(second, await offer([[CONTACTS_CLASS, ["write", "read"]]], [CONTACTS_CLASS], second));
    const typeIndex = new Store();
    const reg = properties(DataFactory.blankNode(), typeIndex);
    reg.add(RDF.type, "http://www.w3.org/ns/solid/terms#TypeRegistration");
    reg.add("http://www.w3.org/ns/solid/terms#forClass", CONTACTS_CLASS);
    for (const target of [ALICE, CAROL])
      reg.add("http://www.w3.org/ns/solid/terms#instance", target);
    const result = await decide({ id: second }, { approve: true }, { ...opts(pod), typeIndex });
    expect(result.choices?.role).toBe("editor");
    const { findings } = await auditClassApprovals(opts(pod));
    expect(findings).toHaveLength(2);
    const current = findings.find((f) => f.requestId === second);
    expect(current).toMatchObject({ status: "unaffected", legacy: false, revoked: false });
    expect(
      current?.targets.every((t) => t.excessModes.length === 0 && t.currentModes === null),
    ).toBe(true);
    const legacy = findings.find((f) => f.requestId === REQUEST);
    const byUrl = Object.fromEntries((legacy?.targets ?? []).map((t) => [t.url, t]));
    // Narrowing ALICE to Viewer would cut the Editor role the second approval grants.
    expect(byUrl[ALICE]).toMatchObject({ allowedRole: "viewer", narrowTo: "editor" });
    expect(byUrl[REPORT]?.narrowTo).toBeNull();
  });

  it("keeps a revoked approval's roles out of narrowTo and reports it revoked", async () => {
    const { pod, grantId } = await legacyApproval();
    const grant = `${RECORDS}grant-${grantId}.ttl`;
    pod.seed(
      grant,
      `<${grant}> <${ACCM.revokedAt}> "2026-12-02T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .`,
    );
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    expect(finding).toMatchObject({ revoked: true, status: "widened" });
    expect(finding?.targets.map((t) => t.narrowTo)).toEqual([null, null, null]);
  });

  it("fails closed when the request is gone, changed or unreadable", async () => {
    const missing = await legacyApproval();
    missing.pod.delete(REQUEST);
    const [gone] = (await auditClassApprovals(opts(missing.pod))).findings;
    expect(gone).toMatchObject({
      status: "unverifiable",
      reason: "request-missing",
      requester: REQUESTER,
      outcome: "approved",
    });
    // Nothing proves any access was asked: every granted mode counts as excess.
    expect(gone?.targets.map((t) => [t.url, t.allowedRole, t.status])).toEqual([
      [ALICE, null, "widened"],
      [CAROL, null, "widened"],
      [REPORT, null, "widened"],
    ]);

    const changed = await legacyApproval();
    changed.pod.seed(
      REQUEST,
      await offer([[CONTACTS_CLASS, ["read"]]], [CONTACTS_CLASS, CALENDAR]),
    );
    expect((await auditClassApprovals(opts(changed.pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-changed",
    });
    // Even when no newer than the record, a request that matches neither projection is changed.
    changed.pod.seed(changed.url, changed.pod.body(changed.url) as string);
    expect((await auditClassApprovals(opts(changed.pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-changed",
    });

    const unreadable = await legacyApproval();
    unreadable.pod.seed(REQUEST, `<${REQUEST}> a <${ODRL.Offer}> .`);
    expect((await auditClassApprovals(opts(unreadable.pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-unreadable",
    });
  });

  // dec16 review M1: the requester rewrites (or appends to) their request so that today's
  // projection equals what the old rule spread; the record then matches the current-rule slot.
  const Rewritten: [string, string[]][] = [
    [REPORT, ["write"]],
    [CONTACTS_CLASS, ["read", "write"]],
    [CALENDAR, ["write"]],
  ];
  const requestAcl = (extra: string) =>
    `<#owner> a <${ACL.Authorization}>; <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${REQUEST}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}>, <${ACL.Control}> .\n${extra}`;

  it("reports an approval unverifiable while anyone but the owner can change its request", async () => {
    const { pod, url } = await legacyApproval();
    pod.seed(REQUEST, await offer(Rewritten, [CONTACTS_CLASS, CALENDAR]));
    // Rewritten after the decision: whoever wrote it, it is not the request that was decided
    // (dec16 delta review N1). Owner-only access today does not make it trusted.
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-changed",
    });
    // Written before the record's last write, owner-only, it is trusted.
    pod.seed(url, pod.body(url) as string);
    const trusted = (await auditClassApprovals(opts(pod))).findings[0];
    expect(trusted).toMatchObject({ status: "unaffected", legacy: false });
    const grants = [
      `<#req> a <${ACL.Authorization}>; <${ACL.agent}> <${REQUESTER}>; <${ACL.accessTo}> <${REQUEST}>; <${ACL.mode}> <${ACL.Append}> .`,
      `<#req> a <${ACL.Authorization}>; <${ACL.agentClass}> <http://xmlns.com/foaf/0.1/Agent>; <${ACL.accessTo}> <${REQUEST}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}> .`,
      `<#req> a <${ACL.Authorization}>; <${ACL.agent}> <${BOB}>; <${ACL.accessTo}> <${REQUEST}>; <${ACL.mode}> <${ACL.Control}> .`,
    ];
    for (const grant of grants) {
      pod.seed(`${REQUEST}.acl`, requestAcl(grant));
      const [finding] = (await auditClassApprovals(opts(pod))).findings;
      expect(finding).toMatchObject({
        status: "unverifiable",
        reason: "request-writable",
        requester: REQUESTER,
        legacy: false,
      });
      // Treated as fully widened, and nothing it pinned raises narrowTo.
      expect(finding?.targets.map((t) => [t.url, t.allowedRole, t.narrowTo, t.status])).toEqual([
        [ALICE, null, null, "widened"],
        [CAROL, null, null, "widened"],
        [REPORT, null, null, "widened"],
      ]);
    }
    // Owner-only again, but anyone may delete and recreate it through the inbox.
    pod.seed(`${REQUEST}.acl`, requestAcl(""));
    pod.seed(
      `${INBOX}.acl`,
      `<#owner> a <${ACL.Authorization}>; <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${INBOX}>; <${ACL.default}> <${INBOX}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}>, <${ACL.Control}> .
<#public> a <${ACL.Authorization}>; <${ACL.agentClass}> <http://xmlns.com/foaf/0.1/Agent>; <${ACL.accessTo}> <${INBOX}>; <${ACL.mode}> <${ACL.Write}> .`,
    );
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      reason: "request-writable",
    });
    // A public Append on the inbox only creates new notifications: a request no newer than the
    // record stays trusted (one re-created at the same URL is newer: see the next test).
    pod.seed(
      `${INBOX}.acl`,
      (pod.body(`${INBOX}.acl`) as string).replace(
        `<${ACL.mode}> <${ACL.Write}> .`,
        `<${ACL.mode}> <${ACL.Append}> .`,
      ),
    );
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      status: "unaffected",
    });
  });

  it("reports a widened approval unverifiable once its request is deleted and re-created at its old URL (dec16 delta N1)", async () => {
    const { pod } = await legacyApproval();
    // The usual LDN inbox: the owner holds everything, the public may only append.
    pod.seed(
      `${INBOX}.acl`,
      `<#owner> a <${ACL.Authorization}>; <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${INBOX}>; <${ACL.default}> <${INBOX}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}>, <${ACL.Control}> .
<#public> a <${ACL.Authorization}>; <${ACL.agentClass}> <http://xmlns.com/foaf/0.1/Agent>; <${ACL.accessTo}> <${INBOX}>; <${ACL.mode}> <${ACL.Append}> .`,
    );
    // 1. The legacy approval is found.
    const [first] = (await auditClassApprovals(opts(pod))).findings;
    expect(first).toMatchObject({ status: "widened", legacy: true });
    expect(first?.targets.map((t) => t.allowedRole)).toEqual(["viewer", "viewer", null]);
    // 2. The owner deletes the processed notification.
    pod.delete(REQUEST);
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-missing",
    });
    // 3. The requester posts a new notification to the same URL asking what the old rule spread.
    // Before the fix this read `unaffected`, legacy: false, Editor allowed and kept everywhere.
    pod.seed(REQUEST, await offer(Rewritten, [CONTACTS_CLASS, CALENDAR]));
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    expect(finding).toMatchObject({
      status: "unverifiable",
      reason: "request-changed",
      requester: REQUESTER,
    });
    expect(finding?.targets.map((t) => [t.url, t.allowedRole, t.narrowTo, t.status])).toEqual([
      [ALICE, null, null, "widened"],
      [CAROL, null, null, "widened"],
      [REPORT, null, null, "widened"],
    ]);
  });

  it("reports an approval unverifiable when the server shows no usable modification time", async () => {
    const { pod, url } = await legacyApproval();
    // Without a time on either side, or with one that does not parse, nothing shows the request
    // predates the decision.
    for (const [target, value] of [
      [REQUEST, null],
      [url, null],
      [REQUEST, "yesterday"],
      [url, "not a date"],
    ] as const) {
      const fetchFn: typeof fetch = async (input, init) => {
        const response = await pod.fetch(input, init);
        if (String(input) !== target || (init?.method ?? "GET") !== "GET") return response;
        const headers = new Headers(response.headers);
        if (value === null) headers.delete("last-modified");
        else headers.set("last-modified", value);
        return new Response(await response.text(), { status: response.status, headers });
      };
      expect(
        (await auditClassApprovals({ ...opts(pod), fetch: fetchFn })).findings[0],
      ).toMatchObject({ status: "unverifiable", reason: "request-changed" });
    }
    // With the times intact, the request predates the record.
    expect((await auditClassApprovals(opts(pod))).findings[0]?.status).toBe("widened");
  });

  it("reports an approval unverifiable when a non-owner holds Control on an ancestor or a rule is untyped (dec16 delta N3)", async () => {
    const rootAcl = (extra: string) =>
      `<#owner> a <${ACL.Authorization}>; <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${POD}>; <${ACL.default}> <${POD}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}>, <${ACL.Control}> .\n${extra}`;
    for (const extra of [
      // Control on the root itself only: it can rewrite the root ACL to reach the request.
      `<#req> a <${ACL.Authorization}>; <${ACL.agent}> <${REQUESTER}>; <${ACL.accessTo}> <${POD}>; <${ACL.mode}> <${ACL.Control}> .`,
      `<#grp> a <${ACL.Authorization}>; <${ACL.agentGroup}> <${POD}groups#g>; <${ACL.accessTo}> <${POD}>; <${ACL.mode}> <${ACL.Control}> .`,
      `<#pub> a <${ACL.Authorization}>; <${ACL.agentClass}> <http://xmlns.com/foaf/0.1/Agent>; <${ACL.accessTo}> <${POD}>; <${ACL.mode}> <${ACL.Control}> .`,
      // No rdf:type: ignored by the roles reader, honoured by a lenient server.
      `<#untyped> <${ACL.agent}> <${REQUESTER}>; <${ACL.default}> <${POD}>; <${ACL.mode}> <${ACL.Write}> .`,
    ]) {
      const { pod } = await legacyApproval();
      pod.seed(`${POD}.acl`, rootAcl(extra));
      expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
        status: "unverifiable",
        reason: "request-writable",
      });
    }
    // An inbox ACL of untyped rules only shows no access model at all.
    const { pod } = await legacyApproval();
    pod.seed(
      `${INBOX}.acl`,
      `<#untyped> <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${INBOX}>; <${ACL.mode}> <${ACL.Read}> .`,
    );
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      reason: "request-writable",
    });
    // The owner's own Control rules, however many, change nothing.
    pod.seed(
      `${INBOX}.acl`,
      `<#a> a <${ACL.Authorization}>; <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${INBOX}>; <${ACL.default}> <${INBOX}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}>, <${ACL.Control}> .
<#b> a <${ACL.Authorization}>; <${ACL.agent}> <${OWNER}>; <${ACL.accessTo}> <${INBOX}>; <${ACL.mode}> <${ACL.Control}> .
<#c> a <${ACL.Authorization}>; <${ACL.agentClass}> <http://xmlns.com/foaf/0.1/Agent>; <${ACL.accessTo}> <${INBOX}>; <${ACL.mode}> <${ACL.Append}> .`,
    );
    expect((await auditClassApprovals(opts(pod))).findings[0]?.status).toBe("widened");
  });

  it("reports the reviewer's widened approval unverifiable once the requester can rewrite it", async () => {
    const { pod } = await legacyApproval();
    pod.seed(
      `${REQUEST}.acl`,
      requestAcl(
        `<#req> a <${ACL.Authorization}>; <${ACL.agent}> <${REQUESTER}>; <${ACL.accessTo}> <${REQUEST}>; <${ACL.mode}> <${ACL.Read}>, <${ACL.Write}> .`,
      ),
    );
    pod.seed(REQUEST, await offer(Rewritten, [CONTACTS_CLASS, CALENDAR]));
    // Before the fix this read `unaffected`, legacy: false, narrowTo Editor on every target.
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    expect(finding?.status).toBe("unverifiable");
    expect(finding?.targets.every((t) => t.narrowTo === null && t.status === "widened")).toBe(true);
  });

  it("reports an approval unverifiable when its request's access can't be read", async () => {
    const { pod } = await legacyApproval();
    pod.intercept = (method, url) =>
      method === "GET" && url === `${REQUEST}.acl`
        ? new Response("boom", { status: 500 })
        : undefined;
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-writable",
    });
  });

  it("reports a record whose grant or receipt record can't be read unverifiable, and keeps auditing (dec16 L1)", async () => {
    const { pod, grantId } = await legacyApproval();
    // A second approval, decided today, must still be reported.
    const second = `${POD}inbox/request-2.ttl`;
    pod.seed(second, await offer([[CONTACTS_CLASS, ["write", "read"]]], [CONTACTS_CLASS], second));
    const typeIndex = new Store();
    const reg = properties(DataFactory.blankNode(), typeIndex);
    reg.add(RDF.type, "http://www.w3.org/ns/solid/terms#TypeRegistration");
    reg.add("http://www.w3.org/ns/solid/terms#forClass", CONTACTS_CLASS);
    reg.add("http://www.w3.org/ns/solid/terms#instance", ALICE);
    await decide({ id: second }, { approve: true }, { ...opts(pod), typeIndex });
    const grant = `${RECORDS}grant-${grantId}.ttl`;
    const receipt = `${RECORDS}receipt-${grantId}.ttl`;
    for (const broken of [
      () => pod.seed(grant, "this is not turtle <"),
      () => {
        pod.delete(grant);
        pod.intercept = (method, url) =>
          method === "GET" && url === receipt ? new Response("boom", { status: 500 }) : undefined;
      },
    ]) {
      broken();
      const { findings } = await auditClassApprovals(opts(pod));
      expect(findings).toHaveLength(2);
      const legacy = findings.find((f) => f.requestId === REQUEST);
      expect(legacy).toMatchObject({
        status: "unverifiable",
        reason: "grant-unreadable",
        legacy: true,
        grantUrl: grant,
      });
      expect(legacy?.revoked).toBeUndefined();
      expect(legacy?.targets.every((t) => t.allowedRole === null && t.status === "widened")).toBe(
        true,
      );
      expect(findings.find((f) => f.requestId === second)).toMatchObject({ status: "unaffected" });
    }
  });

  it("fails closed on legacy records without per-target class provenance", async () => {
    const { pod } = await legacyApproval(buildPod(), {
      snapshotChange: { targetDataTypes: undefined },
    });
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    expect(finding).toMatchObject({
      status: "unverifiable",
      reason: "no-provenance",
      legacy: true,
      revoked: false,
    });
    expect(finding?.targets.every((t) => t.allowedRole === null && t.status === "widened")).toBe(
      true,
    );
  });

  it("fails closed on records whose snapshot does not validate or does not parse", async () => {
    const { pod, url } = await legacyApproval(buildPod(), {
      // A grant wider than even the old projection allowed.
      snapshotChange: { targets: [ALICE], targetModes: { [ALICE]: ["control"] } },
      apply: false,
    });
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      record: url,
      status: "unverifiable",
      reason: "invalid-record",
      legacy: true,
    });
    pod.seed(url, await recordTurtle(url, { outcome: "approved", snapshot: "{not json" }));
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      record: url,
      status: "unverifiable",
      reason: "invalid-record",
      targets: [],
    });
  });

  it("skips denials and members that are not decision records", async () => {
    const { pod, url } = await legacyApproval(buildPod(), { apply: false });
    pod.seed(url, await recordTurtle(url, { outcome: "denied" }));
    pod.seed(`${RECORDS}notes.ttl`, `<${RECORDS}notes.ttl> a <${ODRL.Offer}> .`);
    expect(await auditClassApprovals(opts(pod))).toEqual({ findings: [], truncated: false });
  });

  it("returns nothing for a pod without sealed records and rejects a shared records folder", async () => {
    const pod = buildPod();
    expect(await auditClassApprovals(opts(pod))).toEqual({ findings: [], truncated: false });
    const { pod: shared } = await legacyApproval();
    shared.seed(
      `${RECORDS}.acl`,
      `${shared.body(`${RECORDS}.acl`)}\n<#public> a <${ACL.Authorization}>; <${ACL.agentClass}> <http://xmlns.com/foaf/0.1/Agent>; <${ACL.accessTo}> <${RECORDS}>; <${ACL.mode}> <${ACL.Read}> .`,
    );
    await expect(auditClassApprovals(opts(shared))).rejects.toThrow("shared");
  });

  it("marks the audit truncated beyond MAX_AUDIT_RECORDS decision records", async () => {
    const { pod } = await legacyApproval(buildPod(), { apply: false });
    for (let n = 0; n < MAX_AUDIT_RECORDS; n++) {
      const name = `${RECORDS}decision-${n.toString(16).padStart(64, "0")}.ttl`;
      pod.seed(name, await recordTurtle(name, { outcome: "denied" }));
    }
    const audit = await auditClassApprovals(opts(pod));
    expect(audit.truncated).toBe(true);
  });

  it("accepts a storage URL without its trailing slash and audits a Viewer-only legacy approval", async () => {
    // The owner chose Viewer: the old rule spread only Write, which Viewer drops, so the pinned
    // Viewer roles on the contacts are exactly what the contacts class asked for. An older WAC
    // record without a model is read as WAC.
    const targets = [ALICE, CAROL];
    const { pod } = await legacyApproval(buildPod(), {
      snapshotChange: {
        targets,
        modes: ["read"],
        targetModes: { [ALICE]: ["read"], [CAROL]: ["read"] },
        targetDataTypes: { [ALICE]: [CONTACTS_CLASS], [CAROL]: [CONTACTS_CLASS] },
        dataTypes: [CONTACTS_CLASS],
        chosen: { dataTypes: [CALENDAR, CONTACTS_CLASS], viewer: true, role: "viewer" },
        model: undefined,
      },
      apply: false,
    });
    const url = await decisionUrl(pod, { asked: LEGACY_ASKED });
    const snapshot = JSON.parse(
      new Store(new Parser({ baseIRI: url }).parse(pod.body(url) as string)).getObjects(
        url,
        `${ACCM.ns}snapshot`,
        null,
      )[0]?.value as string,
    );
    snapshot.grantId = await grantIdFor(url, targets);
    pod.seed(url, await recordTurtle(url, { outcome: "approving", snapshot }));
    const [finding] = (await auditClassApprovals({ ...opts(pod), storage: POD.slice(0, -1) }))
      .findings;
    expect(finding).toMatchObject({ status: "unaffected", legacy: true, outcome: "approving" });
    // dec16 review nit: an unfinished approval keeps no role in narrowTo.
    expect(finding?.targets.map((t) => [t.allowedRole, t.narrowTo, t.currentModes])).toEqual([
      ["viewer", null, null],
      ["viewer", null, null],
    ]);
  });

  it("reads a current-rule record without class provenance as unaffected", async () => {
    const pod = buildPod();
    await ensureOwnerOnlyContainer(RECORDS, POD, OWNER, pod.fetch);
    // No declared classes: the target itself is the data type and both projections agree.
    pod.seed(REQUEST, await offer([[CONTACTS_CLASS, ["read"]]], []));
    const url = await decisionUrl(pod);
    const snapshot = {
      grantId: await grantIdFor(url, [ALICE]),
      targets: [ALICE],
      agent: REQUESTER,
      modes: ["read"],
      targetModes: { [ALICE]: ["read"] },
      dataTypes: [CONTACTS_CLASS],
      schemaVersion: "1",
      decidedAt: "2026-11-01T00:00:00.000Z",
      chosen: { dataTypes: [CONTACTS_CLASS], viewer: false },
    };
    pod.seed(url, await recordTurtle(url, { outcome: "approved", snapshot }));
    const [finding] = (await auditClassApprovals(opts(pod))).findings;
    expect(finding).toMatchObject({ status: "unaffected", legacy: false });
    expect(finding?.targets).toEqual([
      expect.objectContaining({
        url: ALICE,
        dataTypes: [],
        allowedRole: "viewer",
        narrowTo: "viewer",
      }),
    ]);
  });

  it("lists only what a malformed snapshot can show when its request is gone", async () => {
    for (const [snapshot, listed] of [
      [null, []],
      [
        { targets: [ALICE, CAROL], targetModes: { [ALICE]: ["append"], [CAROL]: ["read"] } },
        [CAROL],
      ],
    ] as const) {
      const { pod, url } = await legacyApproval(buildPod(), { apply: false });
      pod.seed(url, await recordTurtle(url, { outcome: "approved", snapshot }));
      pod.delete(REQUEST);
      const [finding] = (await auditClassApprovals(opts(pod))).findings;
      expect(finding).toMatchObject({ status: "unverifiable", reason: "request-missing" });
      expect(finding?.requester).toBeUndefined();
      expect(finding?.targets.map((t) => t.url)).toEqual(listed);
      // dec16 review L2: without a requester nothing shows the excess gone.
      expect(finding?.targets.every((t) => t.status === "widened" && t.currentModes === null)).toBe(
        true,
      );
    }
  });

  it("reports a request that fails to load as unreadable, and records without a request reference as invalid", async () => {
    const { pod, url } = await legacyApproval();
    pod.intercept = (method, target) =>
      method === "GET" && target === REQUEST ? new Response("boom", { status: 500 }) : undefined;
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      status: "unverifiable",
      reason: "request-unreadable",
    });
    pod.intercept = undefined;
    pod.seed(url, `<${url}> <${ACCM.ns}outcome> "approved" .`);
    expect((await auditClassApprovals(opts(pod))).findings[0]).toMatchObject({
      record: url,
      reason: "invalid-record",
    });
  });

  it("skips records and listings that disappear while the audit reads them", async () => {
    const { pod, url } = await legacyApproval();
    let reads = 0;
    pod.intercept = (method, target) => {
      if (method !== "GET" || target !== url) return undefined;
      reads++;
      return reads === 2 ? new Response("gone", { status: 404 }) : undefined;
    };
    expect((await auditClassApprovals(opts(pod))).findings).toEqual([]);
    pod.intercept = (method, target) =>
      method === "GET" && target === url ? new Response("gone", { status: 404 }) : undefined;
    expect((await auditClassApprovals(opts(pod))).findings).toEqual([]);
    pod.intercept = (method, target) =>
      method === "GET" && target === RECORDS ? new Response("gone", { status: 404 }) : undefined;
    expect(await auditClassApprovals(opts(pod))).toEqual({ findings: [], truncated: false });
  });

  it("propagates cancellation", async () => {
    const { pod } = await legacyApproval();
    const controller = new AbortController();
    pod.intercept = (method, url) => {
      if (method === "GET" && url === REQUEST) controller.abort();
      return undefined;
    };
    await expect(
      auditClassApprovals({ ...opts(pod), signal: controller.signal }),
    ).rejects.toThrow();
  });
});
