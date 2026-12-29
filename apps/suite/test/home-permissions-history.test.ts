// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// The Permissions History over an in-memory WAC pod: the owner's access records as
// `@jeswr/pod-access/requests-solid` writes them, and revocation through the real
// `@jeswr/pod-access/roles` removeGrant against the pod's ACL documents.
import { parseRdf } from "@jeswr/fetch-rdf";
import * as roles from "@jeswr/pod-access/roles";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  type ActiveHistoryEntry,
  checkRevokedFolders,
  HistoryChangedError,
  type HistoryEntry,
  HistoryRevokeError,
  HistoryUnfinishedError,
  historyFrom,
  IncompleteFolderCheckError,
  isActiveGrant,
  MAX_COPY_BATCHES,
  placesText,
  readAccessHistory,
  recipientHref,
  recipientLabel,
  revokeHistoryGrant,
  statusText,
} from "../src/apps/home/lib/permissions/history";
import { UnsupportedAccessError } from "../src/apps/home/lib/permissions/vocab";

const ROOT = "https://pod.test/alice/";
const OWNER = `${ROOT}profile/card#me`;
const BOB = "https://bob.test/profile#me";
const CAROL = "https://carol.test/profile#me";
const RECORDS = `${ROOT}settings/access-records/`;
const GRANT = `${RECORDS}grant-1.ttl`;
const RECEIPT = `${RECORDS}receipt-1.ttl`;
const DENIAL = `${RECORDS}receipt-2.ttl`;
const FOLDER = `${ROOT}activity/`;
const FILE = `${ROOT}notes/plan.ttl`;
const NOW = new Date("2026-11-12T10:00:00.000Z");

const PREFIXES = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix odrl: <http://www.w3.org/ns/odrl/2/>.
@prefix dpv: <https://w3id.org/dpv#>.
@prefix accm: <https://jeswr.org/ns/accm#>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix ldp: <http://www.w3.org/ns/ldp#>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
`;
const ownerRule = (target: string, folder: boolean) =>
  `<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <${target}>; ${
    folder ? `acl:default <${target}>; ` : ""
  }acl:mode acl:Read, acl:Write, acl:Control.`;
const bobRule = (target: string, folder: boolean, write = false) =>
  `<#bob> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <${target}>; ${
    folder ? `acl:default <${target}>; ` : ""
  }acl:mode acl:Read${write ? ", acl:Write" : ""}.`;
const carolRule = (target: string) =>
  `<#carol> a acl:Authorization; acl:agent <${CAROL}>; acl:accessTo <${target}>; acl:mode acl:Read.`;

function grantBody(targets = [FOLDER, FILE], extra = "") {
  const rules = targets
    .map(
      (target) =>
        `[ a odrl:Permission; odrl:action ${target === FILE ? "odrl:write" : "odrl:read"}; odrl:target <${target}>; odrl:assignee <${BOB}> ]`,
    )
    .join(", ");
  return `${PREFIXES} <${GRANT}> a odrl:Agreement; odrl:assigner <${OWNER}>; odrl:assignee <${BOB}>;
    odrl:permission ${rules}; accm:grantId "1"; dct:created "2026-11-01T09:00:00Z"^^xsd:dateTime ${extra}.`;
}
function receiptBody(status = "dpv:ConsentGiven", extra = "") {
  return `${PREFIXES} <${RECEIPT}> a dpv:ConsentRecord; dpv:hasDataSubject <${OWNER}>;
    dpv:hasRecipient <${BOB}>; dpv:hasConsentStatus ${status}; dpv:hasPurpose dpv:ServiceProvision;
    accm:grantRef <${GRANT}>; dct:created "2026-11-01T09:00:00Z"^^xsd:dateTime ${extra}.`;
}
const denialBody = `${PREFIXES} <${DENIAL}> a dpv:ConsentRecord; dpv:hasRecipient <${CAROL}>;
  dpv:hasConsentStatus dpv:ConsentRefused; dct:created "2026-10-01T09:00:00Z"^^xsd:dateTime.`;

/** An in-memory WAC pod with strong ETags, conditional PUTs and advertised ACLs. */
function pod() {
  const docs = new Map<string, { body: string; etag: string }>();
  const links = new Map<string, string>();
  const failures = new Map<string, number[]>();
  let version = 0;
  const put = (url: string, body: string) => docs.set(url, { body, etag: `"${++version}"` });
  const resource = (url: string, body: string, acl?: string) => {
    put(url, body);
    links.set(url, `${url}.acl`);
    if (acl !== undefined) put(`${url}.acl`, acl);
  };
  resource(ROOT, `${PREFIXES} <> a ldp:Container.`, `${PREFIXES} ${ownerRule(ROOT, true)}`);
  resource(
    FOLDER,
    `${PREFIXES} <> a ldp:Container.`,
    `${PREFIXES} ${ownerRule(FOLDER, true)} ${bobRule(FOLDER, true)}`,
  );
  resource(`${ROOT}notes/`, `${PREFIXES} <> a ldp:Container.`);
  resource(
    FILE,
    `${PREFIXES} <> dct:title "Plan".`,
    `${PREFIXES} ${ownerRule(FILE, false)} ${bobRule(FILE, false, true)} ${carolRule(FILE)}`,
  );
  put(
    RECORDS,
    `${PREFIXES} <> a ldp:Container; ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <receipt-2.ttl>, <.acl>, <old/>.`,
  );
  put(GRANT, grantBody());
  put(RECEIPT, receiptBody());
  put(DENIAL, denialBody);
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init = {}) => {
    const url = String(input);
    expect(url.startsWith(ROOT)).toBe(true);
    expect(init.redirect).toBe("error");
    const method = init.method ?? "GET";
    const failure = failures.get(`${method} ${url}`)?.shift();
    if (failure) return new Response(null, { status: failure });
    const doc = docs.get(url);
    if (method === "HEAD") {
      if (!doc && !links.has(url)) return new Response(null, { status: 404 });
      const link = links.get(url);
      return new Response(null, { headers: link ? { link: `<${link}>; rel="acl"` } : {} });
    }
    if (method === "PUT") {
      const headers = new Headers(init.headers);
      if (doc ? headers.get("if-match") !== doc.etag : headers.get("if-none-match") !== "*")
        return new Response(null, { status: 412 });
      put(url, String(init.body));
      return new Response(null, { status: 205 });
    }
    return doc
      ? new Response(doc.body, { headers: { "content-type": "text/turtle", etag: doc.etag } })
      : new Response(null, { status: 404 });
  });
  return {
    docs,
    links,
    fetch,
    put,
    resource,
    fail(method: string, url: string, ...statuses: number[]) {
      failures.set(`${method} ${url}`, statuses);
    },
    writes: () =>
      fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url)),
  };
}

/** Agents an authorization in the target's own ACL gives access to the target itself. */
async function agentsOn(memory: ReturnType<typeof pod>, target: string): Promise<string[]> {
  const doc = memory.docs.get(`${target}.acl`);
  const dataset = new Store([
    ...(await parseRdf(doc?.body ?? "", "text/turtle", { baseIRI: `${target}.acl` })),
  ]);
  const acl = (name: string) => DataFactory.namedNode(`http://www.w3.org/ns/auth/acl#${name}`);
  const rules = new Set(
    [...dataset.match(null, acl("accessTo"), DataFactory.namedNode(target))].map(
      (quad) => quad.subject.value,
    ),
  );
  return [...dataset.match(null, acl("agent"))]
    .filter((quad) => rules.has(quad.subject.value))
    .map((quad) => quad.object.value);
}
async function terms(memory: ReturnType<typeof pod>, url: string, predicate: string) {
  const dataset = await parseRdf(memory.docs.get(url)?.body ?? "", "text/turtle", { baseIRI: url });
  return [...dataset.match(DataFactory.namedNode(url), DataFactory.namedNode(predicate))].map(
    (quad) => quad.object.value,
  );
}
const options = (memory: ReturnType<typeof pod>) => ({
  fetch: memory.fetch,
  webId: OWNER,
  storage: ROOT,
  now: () => NOW,
});
async function active(memory: ReturnType<typeof pod>): Promise<ActiveHistoryEntry> {
  const entry = (await readAccessHistory(memory.fetch, ROOT)).find(isActiveGrant);
  if (!entry) throw new Error("No active grant");
  return entry;
}

describe("access history", () => {
  it("lists one entry per receipt, newest first, joined to the grant it records", async () => {
    const memory = pod();
    const entries = await readAccessHistory(memory.fetch, ROOT);
    expect(entries).toEqual([
      {
        receipt: RECEIPT,
        status: "granted",
        recipient: BOB,
        purpose: { iri: "https://w3id.org/dpv#ServiceProvision", label: "Provide the service" },
        decidedAt: "2026-11-01T09:00:00.000Z",
        grant: {
          url: GRANT,
          targets: [FOLDER, FILE],
          role: "editor",
          targetRoles: { [FOLDER]: "viewer", [FILE]: "editor" },
        },
      },
      {
        receipt: DENIAL,
        status: "denied",
        recipient: CAROL,
        decidedAt: "2026-10-01T09:00:00.000Z",
      },
    ]);
    expect(entries.map(isActiveGrant)).toEqual([true, false]);
    // Folders and access documents in the records folder are never read as records.
    expect(memory.fetch).not.toHaveBeenCalledWith(`${RECORDS}old/`, expect.anything());
    expect(memory.fetch).not.toHaveBeenCalledWith(`${RECORDS}.acl`, expect.anything());
    expect(memory.writes()).toEqual([]);
  });

  it("reads an absent records folder as no history", async () => {
    const memory = pod();
    memory.docs.delete(RECORDS);
    expect(await readAccessHistory(memory.fetch, ROOT)).toEqual([]);
  });

  it("projects partial and odd records conservatively", async () => {
    const memory = pod();
    const dataset = await parseRdf(
      `${PREFIXES}
      <${RECEIPT}> a dpv:ConsentRecord; dpv:hasConsentStatus dpv:ConsentGiven; accm:grantRef <${GRANT}>;
        dct:created "not a date".
      <${GRANT}> a odrl:Agreement; accm:revokedAt "2026-11-05T00:00:00Z"^^xsd:dateTime;
        odrl:permission [ odrl:action odrl:read; odrl:target <${FOLDER}> ].
      <${DENIAL}> a dpv:ConsentRecord; dpv:hasRecipient <mailto:carol@example.org>;
        dpv:hasConsentStatus dpv:SomethingElse; accm:grantRef <${FILE}>.
      <${RECORDS}receipt-3.ttl> a dpv:ConsentRecord; accm:expiresAt "2027-01-01T00:00:00Z";
        dct:created "2026-09-01T00:00:00Z".
      <${RECORDS}receipt-4.ttl> a dpv:ConsentRecord; dpv:hasExpiryTime "2027-02-01T00:00:00Z";
        dct:created "2026-08-01T00:00:00Z".
      _:anonymous a dpv:ConsentRecord.`,
      "text/turtle",
      { baseIRI: RECORDS },
    );
    const entries = historyFrom(dataset);
    expect(entries).toHaveLength(4);
    // Dated entries come first; a receipt's own expiry wins over other record metadata.
    expect(entries.slice(0, 2)).toEqual([
      {
        receipt: `${RECORDS}receipt-3.ttl`,
        status: "unknown",
        decidedAt: "2026-09-01T00:00:00.000Z",
        expiresAt: "2027-01-01T00:00:00.000Z",
      },
      {
        receipt: `${RECORDS}receipt-4.ttl`,
        status: "unknown",
        decidedAt: "2026-08-01T00:00:00.000Z",
        expiresAt: "2027-02-01T00:00:00.000Z",
      },
    ]);
    // Undated entries tie, and fall back to their receipt URLs.
    const [second, first] = entries.slice(2) as [HistoryEntry, HistoryEntry];
    // A revoked grant whose receipt still says given has ended.
    expect(first).toMatchObject({ receipt: DENIAL, status: "unknown" });
    expect(first.grant).toBeUndefined();
    expect(second).toEqual({
      receipt: RECEIPT,
      status: "revoked",
      revokedAt: "2026-11-05T00:00:00.000Z",
      grant: {
        url: GRANT,
        targets: [FOLDER],
        role: "viewer",
        targetRoles: { [FOLDER]: "viewer" },
        revokedAt: "2026-11-05T00:00:00.000Z",
      },
    });
    expect(entries.some(isActiveGrant)).toBe(false);
    expect(recipientLabel(first)).toBe("Someone");
    expect(recipientLabel(second)).toBe("Someone");
    expect(recipientLabel({ recipient: BOB })).toBe("bob.test");
    expect(memory.writes()).toEqual([]);
  });

  it("words statuses and counts", () => {
    expect(["granted", "denied", "revoked", "unknown"].map((s) => statusText(s as never))).toEqual([
      "Shared",
      "Denied",
      "Approval revoked",
      "Status unknown",
    ]);
    expect(placesText(1)).toBe("1 place");
    expect(placesText(3)).toBe("3 places");
  });

  it("links a recipient to Permissions only when it is a web address", () => {
    expect(recipientHref({ recipient: BOB })).toMatch(/^\/permissions\/a\/[A-Za-z0-9_-]+$/);
    expect(recipientHref({})).toBeUndefined();
    expect(recipientHref({ recipient: "urn:example:bob" })).toBeUndefined();
  });
});

describe("an approval that is still being applied", () => {
  const Decision = `${RECORDS}decision-1.ttl`;
  const decisionBody = (outcome: string) =>
    `${PREFIXES} <${Decision}> accm:requestRef <${ROOT}inbox/request-1.ttl>; accm:outcome "${outcome}"; accm:grantId "1"; accm:snapshot "{}".`;

  it("is listed as not finished and cannot be revoked, until the decision is settled", async () => {
    const memory = pod();
    memory.put(Decision, decisionBody("approving"));
    memory.put(
      RECORDS,
      `${PREFIXES} <> a ldp:Container; ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <decision-1.ttl>.`,
    );
    const [entry] = await readAccessHistory(memory.fetch, ROOT);
    expect(entry).toMatchObject({ receipt: RECEIPT, status: "approving" });
    expect(isActiveGrant(entry as HistoryEntry)).toBe(false);
    expect(statusText("approving")).toBe("Not finished");
    // A stale "active" entry handed to revoke is refused before any access is changed.
    const stale = { ...entry, status: "granted" } as ActiveHistoryEntry;
    await expect(revokeHistoryGrant(stale, options(memory))).rejects.toBeInstanceOf(
      HistoryUnfinishedError,
    );
    expect(memory.writes()).toEqual([]);
    expect(await agentsOn(memory, FOLDER)).toContain(BOB);
    // Once the approval has been finished, it is an ordinary active grant again.
    memory.put(Decision, decisionBody("approved"));
    const [settled] = await readAccessHistory(memory.fetch, ROOT);
    expect(settled).toMatchObject({ status: "granted" });
    expect(isActiveGrant(settled as HistoryEntry)).toBe(true);
    await revokeHistoryGrant(settled as ActiveHistoryEntry, options(memory));
    expect(await agentsOn(memory, FOLDER)).toEqual([OWNER]);
  });
});

describe("reading grants and unfinished approvals", () => {
  it("keeps the strongest role for a place named by several permissions", async () => {
    const dataset = await parseRdf(
      `${PREFIXES}
      <${RECEIPT}> a dpv:ConsentRecord; dpv:hasRecipient <${BOB}>; dpv:hasConsentStatus dpv:ConsentGiven;
        accm:grantRef <${GRANT}>.
      <${GRANT}> a odrl:Agreement; odrl:assignee <${BOB}>; odrl:permission
        [ odrl:action odrl:read; odrl:target <${FILE}>, <${FOLDER}> ],
        [ odrl:action odrl:write; odrl:target <${FILE}> ],
        [ odrl:action odrl:read; odrl:target <${FILE}>, <${FOLDER}> ].
      [] accm:outcome "approving"; accm:grantId "1".`,
      "text/turtle",
      { baseIRI: RECORDS },
    );
    const [entry] = historyFrom(dataset);
    // An unnamed decision record can't be tied to a grant, so it never holds the grant back.
    expect(entry).toMatchObject({ status: "granted" });
    expect(entry?.grant).toEqual({
      url: GRANT,
      targets: [FOLDER, FILE],
      role: "editor",
      targetRoles: { [FOLDER]: "viewer", [FILE]: "editor" },
    });
  });
});

describe("revoking from the history", () => {
  it("removes the recipient's role from every recorded place, then marks the records", async () => {
    const memory = pod();
    await revokeHistoryGrant(await active(memory), options(memory));
    expect(await agentsOn(memory, FOLDER)).toEqual([OWNER]);
    // Only the recipient loses access: other people keep theirs.
    expect((await agentsOn(memory, FILE)).sort()).toEqual([CAROL, OWNER].sort());
    expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      NOW.toISOString(),
    ]);
    expect(await terms(memory, RECEIPT, "https://w3id.org/dpv#hasConsentStatus")).toEqual([
      "https://w3id.org/dpv#ConsentWithdrawn",
    ]);
    expect(await terms(memory, RECEIPT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      NOW.toISOString(),
    ]);
    // Unrelated record data is kept.
    expect(await terms(memory, RECEIPT, "https://w3id.org/dpv#hasRecipient")).toEqual([BOB]);
    for (const [url, init] of memory.fetch.mock.calls.filter(([, i]) => i?.method === "PUT"))
      expect(new Headers(init?.headers).get("if-match") ?? url).toMatch(/^"\d+"$/);
    const [entry] = await readAccessHistory(memory.fetch, ROOT);
    expect(entry).toMatchObject({ status: "revoked", revokedAt: NOW.toISOString() });
    expect(isActiveGrant(entry as HistoryEntry)).toBe(false);
  });

  it("keeps the grant active and names the places that kept access when one fails", async () => {
    const memory = pod();
    const entry = await active(memory);
    memory.fail("PUT", `${FILE}.acl`, 500);
    const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
    expect(error).toBeInstanceOf(HistoryRevokeError);
    expect((error as HistoryRevokeError).removed).toEqual([FOLDER]);
    expect((error as HistoryRevokeError).failed.map((failure) => failure.url)).toEqual([FILE]);
    expect(await agentsOn(memory, FILE)).toContain(BOB);
    expect(memory.writes()).not.toContain(GRANT);
    expect(memory.writes()).not.toContain(RECEIPT);
    // Trying again finishes the job: the folder is already clear, so it's a no-op there.
    await revokeHistoryGrant(entry, options(memory));
    expect(await agentsOn(memory, FILE)).not.toContain(BOB);
    expect(memory.writes().filter((url) => url === `${FOLDER}.acl`)).toHaveLength(1);
  });

  it("treats a deleted place as already revoked and still removes the others", async () => {
    for (const status of [404, 410]) {
      const memory = pod();
      const entry = await active(memory);
      memory.fail("HEAD", FILE, status);
      const outcome = await revokeHistoryGrant(entry, options(memory));
      expect(outcome).toEqual({
        removed: [FOLDER],
        alreadyGone: [FILE],
        copiesRemoved: [],
        stillHeld: [],
        keptForOther: [],
        endedForOther: [],
        unfinished: [],
        insideOther: [],
      });
      expect(await agentsOn(memory, FOLDER)).toEqual([OWNER]);
      expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
        NOW.toISOString(),
      ]);
      expect(await terms(memory, RECEIPT, "https://w3id.org/dpv#hasConsentStatus")).toEqual([
        "https://w3id.org/dpv#ConsentWithdrawn",
      ]);
    }
  });

  it("leaves a place another active approval gives the same recipient (sst-1ugk)", async () => {
    const memory = pod();
    const Grant2 = `${RECORDS}grant-2.ttl`;
    const Receipt2 = `${RECORDS}receipt-3.ttl`;
    memory.put(
      RECORDS,
      `${PREFIXES} <> a ldp:Container; ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <receipt-2.ttl>, <grant-2.ttl>, <receipt-3.ttl>.`,
    );
    memory.put(
      Grant2,
      `${PREFIXES} <${Grant2}> a odrl:Agreement; odrl:assigner <${OWNER}>; odrl:assignee <${BOB}>;
        odrl:permission [ a odrl:Permission; odrl:action odrl:write; odrl:target <${FILE}>; odrl:assignee <${BOB}> ];
        accm:grantId "2"; dct:created "2026-11-02T09:00:00Z"^^xsd:dateTime.`,
    );
    memory.put(
      Receipt2,
      `${PREFIXES} <${Receipt2}> a dpv:ConsentRecord; dpv:hasDataSubject <${OWNER}>;
        dpv:hasRecipient <${BOB}>; dpv:hasConsentStatus dpv:ConsentGiven; dpv:hasPurpose dpv:ServiceProvision;
        accm:grantRef <${Grant2}>; dct:created "2026-11-02T09:00:00Z"^^xsd:dateTime.`,
    );
    const entries = (await readAccessHistory(memory.fetch, ROOT)).filter(isActiveGrant);
    const first = entries.find((entry) => entry.grant.url === GRANT);
    const second = entries.find((entry) => entry.grant.url === Grant2);
    if (!first || !second) throw new Error("Expected both approvals");
    const outcome = await revokeHistoryGrant(first, options(memory));
    expect(outcome).toEqual({
      removed: [FOLDER],
      alreadyGone: [],
      copiesRemoved: [],
      stillHeld: [],
      keptForOther: [FILE],
      endedForOther: [],
      unfinished: [],
      insideOther: [],
    });
    expect(await agentsOn(memory, FILE)).toContain(BOB);
    expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      NOW.toISOString(),
    ]);
    // Once the other approval is revoked as well, nothing relies on it and the access goes.
    const last = await revokeHistoryGrant(second, options(memory));
    expect(last.removed).toEqual([FILE]);
    expect(last.keptForOther).toEqual([]);
    expect(await agentsOn(memory, FILE)).not.toContain(BOB);
  });

  // PR 865 review: approvals only raise a role, so the place holds the strongest role any of
  // them gave. Revoking keeps it only for another approval at least as strong; otherwise the
  // role is removed in full, and revoking the other approval afterwards still succeeds.
  describe.each([
    ["editor", "viewer"],
    ["viewer", "editor"],
    ["viewer", "viewer"],
    ["editor", "editor"],
  ] as const)("first approval %s, second %s on the same place", (firstRole, secondRole) => {
    const Grant2 = `${RECORDS}grant-2.ttl`;
    const Receipt2 = `${RECORDS}receipt-3.ttl`;
    const action = (role: string) => (role === "editor" ? "odrl:write" : "odrl:read");
    function twoApprovals() {
      const memory = pod();
      memory.put(
        RECORDS,
        `${PREFIXES} <> a ldp:Container; ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <grant-2.ttl>, <receipt-3.ttl>.`,
      );
      for (const [grant, receipt, id, role] of [
        [GRANT, RECEIPT, "1", firstRole],
        [Grant2, Receipt2, "2", secondRole],
      ] as const) {
        memory.put(
          grant,
          `${PREFIXES} <${grant}> a odrl:Agreement; odrl:assigner <${OWNER}>; odrl:assignee <${BOB}>;
            odrl:permission [ a odrl:Permission; odrl:action ${action(role)}; odrl:target <${FILE}>; odrl:assignee <${BOB}> ];
            accm:grantId "${id}"; dct:created "2026-11-0${id}T09:00:00Z"^^xsd:dateTime.`,
        );
        memory.put(
          receipt,
          `${PREFIXES} <${receipt}> a dpv:ConsentRecord; dpv:hasDataSubject <${OWNER}>;
            dpv:hasRecipient <${BOB}>; dpv:hasConsentStatus dpv:ConsentGiven; dpv:hasPurpose dpv:ServiceProvision;
            accm:grantRef <${grant}>; dct:created "2026-11-0${id}T09:00:00Z"^^xsd:dateTime.`,
        );
      }
      const strongest = firstRole === "editor" || secondRole === "editor";
      memory.put(
        `${FILE}.acl`,
        `${PREFIXES} ${ownerRule(FILE, false)} ${bobRule(FILE, false, strongest)}`,
      );
      return memory;
    }
    async function bobWrites(memory: ReturnType<typeof pod>) {
      const body = memory.docs.get(`${FILE}.acl`)?.body ?? "";
      const dataset = new Store([
        ...(await parseRdf(body, "text/turtle", { baseIRI: `${FILE}.acl` })),
      ]);
      const acl = (name: string) => DataFactory.namedNode(`http://www.w3.org/ns/auth/acl#${name}`);
      const bobRules = [...dataset.match(null, acl("agent"), DataFactory.namedNode(BOB))].map(
        (quad) => quad.subject,
      );
      return bobRules.some((rule) => dataset.countQuads(rule, acl("mode"), acl("Write"), null) > 0);
    }
    const rank = { viewer: 0, editor: 1 } as const;

    for (const order of ["first", "second"] as const) {
      it(`revoking the ${order} approval, then the other`, async () => {
        const memory = twoApprovals();
        const entries = (await readAccessHistory(memory.fetch, ROOT)).filter(isActiveGrant);
        const first = entries.find((entry) => entry.grant.url === GRANT);
        const second = entries.find((entry) => entry.grant.url === Grant2);
        if (!first || !second) throw new Error("Expected both approvals");
        const [revoked, other] = order === "first" ? [first, second] : [second, first];
        const [revokedRole, otherRole] =
          order === "first" ? [firstRole, secondRole] : [secondRole, firstRole];
        const writesBefore = await bobWrites(memory);
        const outcome = await revokeHistoryGrant(revoked, options(memory));
        if (rank[otherRole] >= rank[revokedRole]) {
          // The other approval is at least as strong: Bob keeps exactly the role he had.
          expect(outcome).toMatchObject({ removed: [], keptForOther: [FILE], endedForOther: [] });
          expect(await agentsOn(memory, FILE)).toContain(BOB);
          expect(await bobWrites(memory)).toBe(writesBefore);
        } else {
          // The other approval is weaker: never leave the stronger role behind.
          expect(outcome).toMatchObject({
            removed: [FILE],
            keptForOther: [],
            endedForOther: [FILE],
            unfinished: [],
            insideOther: [],
          });
          expect(await agentsOn(memory, FILE)).not.toContain(BOB);
        }
        expect(
          await terms(memory, revoked.grant.url, "https://jeswr.org/ns/accm#revokedAt"),
        ).toEqual([NOW.toISOString()]);
        // Revoking the remaining approval always succeeds and leaves Bob nothing.
        const last = await revokeHistoryGrant(other, options(memory));
        expect(last.keptForOther).toEqual([]);
        expect(last.endedForOther).toEqual([]);
        expect(await agentsOn(memory, FILE)).not.toContain(BOB);
        expect(await terms(memory, other.grant.url, "https://jeswr.org/ns/accm#revokedAt")).toEqual(
          [NOW.toISOString()],
        );
      });
    }
  });

  it("counts a 404 as gone only when the access document and folder listing agree (sst-67pi)", async () => {
    const Notes = `${ROOT}notes/`;
    // The file is deleted, so it answers 404 but still advertises its access document.
    const deleted = (memory: ReturnType<typeof pod>) => {
      memory.docs.delete(FILE);
      const inner = memory.fetch.getMockImplementation() as typeof globalThis.fetch;
      memory.fetch.mockImplementation(async (input, init = {}) =>
        String(input) === FILE && init.method === "HEAD"
          ? new Response(null, { status: 404, headers: { link: `<${FILE}.acl>; rel="acl"` } })
          : inner(input, init),
      );
    };
    const refused = async (memory: ReturnType<typeof pod>, entry: ActiveHistoryEntry) => {
      const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
      expect(error).toBeInstanceOf(HistoryRevokeError);
      expect((error as HistoryRevokeError).gone).toEqual([]);
      expect((error as HistoryRevokeError).failed.map((failure) => failure.url)).toEqual([FILE]);
      expect(memory.writes()).not.toContain(GRANT);
      expect(memory.writes()).not.toContain(RECEIPT);
    };

    // An orphan access document still answers, so the rule naming Bob may apply again.
    let memory = pod();
    let entry = await active(memory);
    deleted(memory);
    await refused(memory, entry);

    // The folder above still lists it: a concealing 404, not a deletion.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.docs.delete(`${FILE}.acl`);
    memory.put(Notes, `${PREFIXES} <> a ldp:Container; ldp:contains <plan.ttl>.`);
    await refused(memory, entry);

    // The folder above can't be read, so nothing corroborates the 404.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.docs.delete(`${FILE}.acl`);
    memory.fail("GET", Notes, 403);
    await refused(memory, entry);

    // The folder above answers 404 to a read but its HEAD says it is there.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.docs.delete(`${FILE}.acl`);
    memory.fail("GET", Notes, 404);
    await refused(memory, entry);

    // The access document can't be checked (500): not corroborated either.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.fail("HEAD", `${FILE}.acl`, 500);
    await refused(memory, entry);

    // Everything up to the storage root is gone: the root itself never counts as gone.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.docs.delete(`${FILE}.acl`);
    memory.docs.delete(Notes);
    memory.links.delete(Notes);
    memory.fail("GET", ROOT, 404);
    memory.fail("HEAD", ROOT, 404);
    await refused(memory, entry);

    // Access document gone and the folder no longer lists it: already revoked.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.docs.delete(`${FILE}.acl`);
    expect((await revokeHistoryGrant(entry, options(memory))).alreadyGone).toEqual([FILE]);

    // The whole folder was deleted too: corroborated by the storage root's listing.
    memory = pod();
    entry = await active(memory);
    deleted(memory);
    memory.docs.delete(`${FILE}.acl`);
    memory.docs.delete(Notes);
    memory.links.delete(Notes);
    expect((await revokeHistoryGrant(entry, options(memory))).alreadyGone).toEqual([FILE]);
  });

  it("reports an unreadable place as not removed, removes the rest, and can be retried", async () => {
    for (const status of [403, 500, 503]) {
      const memory = pod();
      const entry = await active(memory);
      memory.fail("HEAD", FOLDER, status);
      const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
      expect(error).toBeInstanceOf(HistoryRevokeError);
      expect((error as HistoryRevokeError).failed.map((failure) => failure.url)).toEqual([FOLDER]);
      expect((error as HistoryRevokeError).removed).toEqual([FILE]);
      // Never "Access removed": the grant stays active and the unreadable place keeps its role.
      expect(memory.writes()).not.toContain(GRANT);
      expect(memory.writes()).not.toContain(RECEIPT);
      expect(await agentsOn(memory, FOLDER)).toContain(BOB);
      expect(await agentsOn(memory, FILE)).not.toContain(BOB);
      expect(isActiveGrant(await active(memory))).toBe(true);
      const outcome = await revokeHistoryGrant(entry, options(memory));
      expect(outcome.removed).toEqual([FOLDER]);
      expect(await agentsOn(memory, FOLDER)).toEqual([OWNER]);
      expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
        NOW.toISOString(),
      ]);
    }
  });

  it("reports a place whose check fails on the network or its access document", async () => {
    const memory = pod();
    const entry = await active(memory);
    const offline = new TypeError("Failed to fetch");
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) =>
      String(input) === FOLDER && init?.method === "HEAD"
        ? Promise.reject(offline)
        : memory.fetch(input, init),
    );
    const error = await revokeHistoryGrant(entry, { ...options(memory), fetch }).catch(
      (caught) => caught,
    );
    expect(error).toBeInstanceOf(HistoryRevokeError);
    expect((error as HistoryRevokeError).failed).toEqual([{ url: FOLDER, error: offline }]);
    expect((error as HistoryRevokeError).removed).toEqual([FILE]);
    expect(await agentsOn(memory, FOLDER)).toContain(BOB);

    // The place itself answers, but its access document can't be read: not removed either.
    const unreadable = pod();
    const again = await active(unreadable);
    unreadable.fail("GET", `${FILE}.acl`, 500, 500, 500);
    const failure = await revokeHistoryGrant(again, options(unreadable)).catch((caught) => caught);
    expect(failure).toBeInstanceOf(HistoryRevokeError);
    expect((failure as HistoryRevokeError).failed.map(({ url }) => url)).toEqual([FILE]);
    expect((failure as HistoryRevokeError).failed[0]?.error).not.toBeInstanceOf(
      HistoryChangedError,
    );
    expect((failure as HistoryRevokeError).removed).toEqual([FOLDER]);
    expect(await agentsOn(unreadable, FILE)).toContain(BOB);
    expect(unreadable.writes()).not.toContain(GRANT);

    // The role reads, but the raw policy check that follows can't: unknown, so not removed.
    const halfway = pod();
    const third = await active(halfway);
    const acl = `${FILE}.acl`;
    let reads = 0;
    const flaky = vi.fn<typeof globalThis.fetch>((input, init) =>
      String(input) === acl && (init?.method ?? "GET") === "GET" && ++reads > 1
        ? Promise.resolve(new Response(null, { status: 500 }))
        : halfway.fetch(input, init),
    );
    const partial = await revokeHistoryGrant(third, { ...options(halfway), fetch: flaky }).catch(
      (caught) => caught,
    );
    expect(reads).toBeGreaterThan(1);
    expect(partial).toBeInstanceOf(HistoryRevokeError);
    expect((partial as HistoryRevokeError).failed.map(({ url }) => url)).toEqual([FILE]);
    expect((partial as HistoryRevokeError).failed[0]?.error).toMatchObject({
      name: "TargetUnreadableError",
    });
    expect(await agentsOn(halfway, FILE)).toContain(BOB);
  });

  it("refuses when the recipient's role on a place changed after the approval", async () => {
    const memory = pod();
    const entry = await active(memory);
    // Someone raised Bob to editor on the folder in Permissions after approving viewer.
    memory.put(
      `${FOLDER}.acl`,
      `${PREFIXES} ${ownerRule(FOLDER, true)} ${bobRule(FOLDER, true, true)}`,
    );
    const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
    expect(error).toBeInstanceOf(HistoryChangedError);
    expect((error as Error).message).toContain("changed after this approval");
    expect(memory.writes()).toEqual([]);
    expect(await agentsOn(memory, FOLDER)).toContain(BOB);
    expect(await agentsOn(memory, FILE)).toContain(BOB);
  });

  it("refuses when the recipient holds access on a place that fits no role", async () => {
    const memory = pod();
    const entry = await active(memory);
    // Read and Append on the folder: no role, so only the raw policy shows Bob still has access.
    memory.put(
      `${FOLDER}.acl`,
      `${PREFIXES} ${ownerRule(FOLDER, true)} <#bob> a acl:Authorization; acl:agent <${BOB}>;
        acl:accessTo <${FOLDER}>; acl:default <${FOLDER}>; acl:mode acl:Read, acl:Append.`,
    );
    await expect(revokeHistoryGrant(entry, options(memory))).rejects.toBeInstanceOf(
      HistoryChangedError,
    );
    expect(memory.writes()).toEqual([]);
    expect(await agentsOn(memory, FOLDER)).toContain(BOB);
  });

  it("refuses a grant record that no longer says what was shown, before any change", async () => {
    const memory = pod();
    const entry = await active(memory);
    memory.put(GRANT, grantBody([FOLDER, FILE, `${ROOT}photos/`]));
    await expect(revokeHistoryGrant(entry, options(memory))).rejects.toBeInstanceOf(
      HistoryChangedError,
    );
    memory.put(GRANT, grantBody().replace(`odrl:assignee <${BOB}>;`, `odrl:assignee <${CAROL}>;`));
    await expect(revokeHistoryGrant(entry, options(memory))).rejects.toBeInstanceOf(
      HistoryChangedError,
    );
    memory.put(GRANT, grantBody().replace("a odrl:Agreement", "a odrl:Offer"));
    await expect(revokeHistoryGrant(entry, options(memory))).rejects.toBeInstanceOf(
      HistoryChangedError,
    );
    expect(memory.writes()).toEqual([]);
  });

  it("refuses to touch the storage root, settings or the owner's own access", async () => {
    for (const targets of [[ROOT], [`${ROOT}settings/prefs.ttl`], ["https://elsewhere.test/x"]]) {
      const memory = pod();
      memory.put(GRANT, grantBody(targets));
      const entry = await active(memory);
      await expect(revokeHistoryGrant(entry, options(memory))).rejects.toBeInstanceOf(
        UnsupportedAccessError,
      );
      expect(memory.writes()).toEqual([]);
    }
    const memory = pod();
    const entry = await active(memory);
    await expect(
      revokeHistoryGrant(entry, { ...options(memory), webId: BOB }),
    ).rejects.toBeInstanceOf(UnsupportedAccessError);
    expect(memory.writes()).toEqual([]);
  });

  it("finishes a revocation whose grant was already marked, without changing access again", async () => {
    const memory = pod();
    const entry = await active(memory);
    memory.put(
      GRANT,
      grantBody([FOLDER, FILE], `; accm:revokedAt "2026-11-10T00:00:00Z"^^xsd:dateTime`),
    );
    await revokeHistoryGrant(entry, options(memory));
    expect(memory.writes()).toEqual([RECEIPT]);
    expect(await agentsOn(memory, FOLDER)).toContain(BOB);
    // A receipt already withdrawn is left as it is.
    await revokeHistoryGrant(entry, options(memory));
    expect(memory.writes()).toEqual([RECEIPT]);
  });

  it("revokes folder-only grants, and leaves a grant another revoker already marked", async () => {
    const memory = pod();
    memory.put(GRANT, grantBody([FOLDER]));
    const entry = await active(memory);
    const real = memory.fetch.getMockImplementation() as typeof globalThis.fetch;
    memory.fetch.mockImplementation(async (input, init) => {
      const response = await real(input, init);
      // Someone else finishes marking the grant while this revoker removes access.
      if (String(input) === `${FOLDER}.acl` && init?.method === "PUT")
        memory.put(
          GRANT,
          grantBody([FOLDER], `; accm:revokedAt "2026-11-11T00:00:00Z"^^xsd:dateTime`),
        );
      return response;
    });
    await revokeHistoryGrant(entry, options(memory));
    expect(await agentsOn(memory, FOLDER)).toEqual([OWNER]);
    expect(memory.writes()).toEqual([`${FOLDER}.acl`, RECEIPT]);
    expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      "2026-11-11T00:00:00Z",
    ]);
  });

  it("re-reads a record after a lost race, and stops after repeated conflicts", async () => {
    const memory = pod();
    memory.fail("PUT", RECEIPT, 412);
    await revokeHistoryGrant(await active(memory), options(memory));
    expect(await terms(memory, RECEIPT, "https://w3id.org/dpv#hasConsentStatus")).toEqual([
      "https://w3id.org/dpv#ConsentWithdrawn",
    ]);
    const stuck = pod();
    stuck.fail("PUT", GRANT, 412, 412, 412);
    await expect(revokeHistoryGrant(await active(stuck), options(stuck))).rejects.toThrow(
      "The access record couldn't be saved (412)",
    );
    const broken = pod();
    broken.fail("PUT", GRANT, 500);
    await expect(revokeHistoryGrant(await active(broken), options(broken))).rejects.toThrow(
      "The access record couldn't be saved (500)",
    );
  });

  it("needs a strong ETag before changing a record", async () => {
    const memory = pod();
    const entry = await active(memory);
    const weak = memory.fetch.getMockImplementation() as typeof globalThis.fetch;
    memory.fetch.mockImplementation(async (input, init) => {
      const response = await weak(input, init);
      if (String(input) !== GRANT || (init?.method ?? "GET") !== "GET") return response;
      return new Response(await response.text(), {
        headers: { "content-type": "text/turtle", etag: 'W/"1"' },
      });
    });
    await expect(
      revokeHistoryGrant(entry, { fetch: memory.fetch, webId: OWNER, storage: ROOT }),
    ).rejects.toThrow("A strong ETag is required");
    expect(memory.writes()).not.toContain(GRANT);
  });
});

// Int8 finding 610a-F1: on WAC, sharing an item inside a shared folder copies the folder's rules
// (the recipient's included) into the item's own ACL. Revoking the folder alone left them there.
describe("revoking a folder approval whose rules were copied into items inside it", () => {
  const Run = `${FOLDER}run.ttl`;
  const MaterializedFrom = "https://jeswr.org/ns/pod-access#materializedFrom";
  const copied = (target: string, from: string) =>
    `<#bob-copy> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <${target}>; acl:mode acl:Read; <${MaterializedFrom}> <${from}>.`;
  function withItem(rules: string, listing = "<run.ttl>") {
    const memory = pod();
    memory.put(FOLDER, `${PREFIXES} <> a ldp:Container; ldp:contains ${listing}.`);
    memory.resource(
      Run,
      `${PREFIXES} <> dct:title "Run".`,
      `${PREFIXES} ${ownerRule(Run, false)} ${carolRule(Run)} ${rules}`,
    );
    return memory;
  }

  async function legacy(listing = "<manual.ttl>, <run.ttl>") {
    const memory = withItem(copied(Run, `${FOLDER}.acl`), listing);
    const manual = `${FOLDER}manual.ttl`;
    memory.resource(
      manual,
      PREFIXES,
      `${PREFIXES} ${ownerRule(manual, false)} ${bobRule(manual, false)}`,
    );
    memory.put(`${FOLDER}.acl`, `${PREFIXES} ${ownerRule(FOLDER, true)}`);
    memory.put(GRANT, grantBody([FOLDER], '; accm:revokedAt "2026-11-02T09:00:00Z"^^xsd:dateTime'));
    memory.put(RECEIPT, receiptBody("dpv:ConsentWithdrawn"));
    const [entry] = await readAccessHistory(memory.fetch, ROOT);
    if (!entry) throw Error("Expected a revoked entry");
    const check = (ownerOnly = async () => true) =>
      checkRevokedFolders(entry, { ...options(memory), ownerOnly, maxResources: 1 });
    return { memory, check, manual, entry };
  }

  it("checks legacy revocations in batches without changing manual access or the audit trail", async () => {
    const { memory, check, manual } = await legacy();
    expect(await check()).toMatchObject({ removed: [Run], remaining: [manual], partial: false });
    expect(await agentsOn(memory, Run)).toEqual(expect.arrayContaining([OWNER, CAROL]));
    expect(await agentsOn(memory, Run)).not.toContain(BOB);
    expect(await agentsOn(memory, manual)).toContain(BOB);
    expect((await check()).removed).toEqual([]);
    expect(memory.writes()).toEqual([`${Run}.acl`]);
  });

  it("rejects active approvals and the owner's own access before reading any folder", async () => {
    const { memory, entry } = await legacy();
    const opts = { ...options(memory), ownerOnly: async () => true };
    memory.fetch.mockClear();
    await expect(checkRevokedFolders({ ...entry, status: "granted" }, opts)).rejects.toBeInstanceOf(
      HistoryChangedError,
    );
    await expect(checkRevokedFolders({ ...entry, recipient: OWNER }, opts)).rejects.toBeInstanceOf(
      UnsupportedAccessError,
    );
    expect(memory.fetch).not.toHaveBeenCalled();
  });

  it("can check a revoked grant while its receipt still records consent", async () => {
    const { memory, entry, manual } = await legacy();
    memory.put(RECEIPT, receiptBody());
    const result = await checkRevokedFolders(entry, {
      ...options(memory),
      ownerOnly: async () => true,
    });
    expect(result).toEqual({ partial: false, removed: [Run], remaining: [manual], skipped: [] });
    expect(memory.writes()).toEqual([`${Run}.acl`]);
  });

  it("stops before the next batch if the root folder's access changed", async () => {
    const { memory, entry, manual } = await legacy();
    const result = await checkRevokedFolders(entry, {
      ...options(memory),
      ownerOnly: async () => true,
      maxResources: 1,
      fetch: async (input, init) => {
        const response = await memory.fetch(input, init);
        if (String(input) === manual)
          memory.put(
            `${FOLDER}.acl`,
            `${PREFIXES} ${ownerRule(FOLDER, true)} ${bobRule(FOLDER, true)}`,
          );
        return response;
      },
    });
    expect(result).toEqual({ partial: true, removed: [], remaining: [manual], skipped: [] });
    expect(memory.writes()).toEqual([]);
    expect(await agentsOn(memory, Run)).toContain(BOB);
  });

  it("bounds the total number of pending folder checks across batches", async () => {
    // Every batch queues ten more inheriting folders. Rechecking 10 + 20 + ... + 450
    // hits the budget before the next batch can reach run.ttl.
    const folders = Array.from({ length: 450 }, (_, i) => `${FOLDER}${i}/`);
    const { memory, entry } = await legacy([...folders, Run].map((url) => `<${url}>`).join(", "));
    for (const url of folders) memory.resource(url, PREFIXES);
    const inherited = await roles.readAccessModes(FOLDER, {
      fetch: memory.fetch,
      root: ROOT,
      kind: "folder",
    });
    const checks = vi.spyOn(roles, "readAccessModes").mockImplementation(async (url) => ({
      ...inherited,
      url,
    }));
    try {
      const result = await checkRevokedFolders(entry, {
        ...options(memory),
        ownerOnly: async () => true,
        maxResources: 10,
      });
      expect(checks).toHaveBeenCalledTimes(10_000);
      expect(result).toMatchObject({ partial: true, removed: [] });
      expect(memory.writes()).toEqual([]);
      expect(await agentsOn(memory, Run)).toContain(BOB);
    } finally {
      checks.mockRestore();
    }
  });

  it.each([
    "direct only",
    "changed once",
    "keeps changing",
  ])("uses the pending folder's current defaults when access is %s", async (change) => {
    const { memory, entry } = await legacy();
    const nested = `${FOLDER}a/`;
    const child = `${nested}child.ttl`;
    const rules = (inherit: boolean) =>
      `${PREFIXES} ${ownerRule(nested, true)} ${bobRule(nested, inherit, true)}`;
    memory.put(FOLDER, `${PREFIXES} <> a ldp:Container; ldp:contains <a/>, <run.ttl>.`);
    memory.resource(
      nested,
      `${PREFIXES} <> a ldp:Container; ldp:contains <child.ttl>.`,
      rules(false),
    );
    memory.resource(
      child,
      PREFIXES,
      `${PREFIXES} ${ownerRule(child, false)} ${copied(child, `${FOLDER}.acl`)}`,
    );
    let reads = 0;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const response = await memory.fetch(input, init);
      if (String(input) === `${nested}.acl` && (init?.method ?? "GET") === "GET") {
        reads++;
        // The cursor describes the ACL as read by the walk. Change it before revalidation.
        if (change !== "direct only" && reads === 1) memory.put(`${nested}.acl`, rules(true));
        if (change === "keeps changing" && reads === 3) memory.put(`${nested}.acl`, rules(false));
      }
      return response;
    };
    const result = await checkRevokedFolders(entry, {
      ...options(memory),
      fetch,
      ownerOnly: async () => true,
      maxResources: 1,
    });
    expect(reads).toBeGreaterThan(1);
    expect(result.partial).toBe(change === "keeps changing");
    expect(await agentsOn(memory, nested)).toContain(BOB);
    if (change === "direct only") {
      expect(result.removed).toEqual([Run, child]);
      expect(await agentsOn(memory, child)).not.toContain(BOB);
    } else {
      expect(await agentsOn(memory, child)).toContain(BOB);
      if (change === "changed once") {
        expect(result.removed).toEqual([Run]);
        expect(result.remaining).toEqual([nested, child]);
      } else expect(memory.writes()).toEqual([]);
    }
  });

  it("refuses a revocation present only in another record", async () => {
    const { memory, check } = await legacy();
    memory.put(GRANT, grantBody([FOLDER]));
    memory.put(
      DENIAL,
      `${denialBody} <${GRANT}> accm:revokedAt "2026-11-02T09:00:00Z"^^xsd:dateTime.`,
    );
    await expect(check()).rejects.toBeInstanceOf(HistoryChangedError);
    expect(memory.writes()).toEqual([]);
  });

  it("stops on cancellation and safely restarts from the beginning", async () => {
    const { memory, entry, manual, check } = await legacy();
    const controller = new AbortController();
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const response = await memory.fetch(input, init);
      if (String(input) === manual) controller.abort();
      return response;
    };
    const result = await checkRevokedFolders(entry, {
      ...options(memory),
      fetch,
      ownerOnly: async () => true,
      signal: controller.signal,
      maxResources: 1,
    });
    expect(result.partial).toBe(true);
    expect(memory.writes()).toEqual([]);
    expect(await check()).toMatchObject({ partial: false, removed: [Run] });
  });

  it("remembers interruptions in a resumed walk, and lets the owner start a fresh check after a stale validator", async () => {
    const { memory, check, manual } = await legacy();
    memory.fail("HEAD", manual, 403);
    memory.fail("PUT", `${Run}.acl`, 412);
    expect((await check()).partial).toBe(true);
    expect(memory.writes()).toEqual([`${Run}.acl`]);
    expect(await agentsOn(memory, Run)).toContain(BOB);
    memory.fail("HEAD", manual, 403);
    expect(await check()).toMatchObject({ partial: true, removed: [Run] });
    expect((await check()).partial).toBe(false);
  });

  it("rechecks privacy, refuses changed records and skips a folder shared by a newer approval", async () => {
    const { memory, check } = await legacy();
    await expect(check(async () => false)).rejects.toThrow(/private/);
    memory.put(RECEIPT, receiptBody().replace(BOB, CAROL));
    await expect(check()).rejects.toBeInstanceOf(HistoryChangedError);
    memory.put(RECEIPT, receiptBody("dpv:ConsentWithdrawn"));
    memory.put(
      RECORDS,
      `${PREFIXES} <> ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <other.ttl>, <other-receipt.ttl>.`,
    );
    memory.put(`${RECORDS}other.ttl`, grantBody([FOLDER]).replace(GRANT, `${RECORDS}other.ttl`));
    memory.put(
      `${RECORDS}other-receipt.ttl`,
      receiptBody()
        .replace(GRANT, `${RECORDS}other.ttl`)
        .replace(RECEIPT, `${RECORDS}other-receipt.ttl`),
    );
    expect(await check()).toMatchObject({ partial: true, skipped: [FOLDER] });
    memory.put(
      `${RECORDS}other.ttl`,
      grantBody([Run.replace("activity", "Activity")]).replace(GRANT, `${RECORDS}other.ttl`),
    );
    expect(await check()).toMatchObject({ partial: true, skipped: [FOLDER] });
    memory.put(
      `${RECORDS}other.ttl`,
      grantBody([Run.replace("activity", "%61ctivity")]).replace(GRANT, `${RECORDS}other.ttl`),
    );
    await expect(check()).rejects.toBeInstanceOf(HistoryChangedError);
    expect(memory.writes()).toEqual([]);
    expect(await agentsOn(memory, Run)).toContain(BOB);
    memory.put(
      `${RECORDS}other.ttl`,
      grantBody([`${ROOT}notes/`]).replace(GRANT, `${RECORDS}other.ttl`),
    );
    expect(await check()).toMatchObject({ partial: false, skipped: [], removed: [Run] });
    expect(memory.writes()).toEqual([`${Run}.acl`]);
  });

  it("removes the copies, keeps everyone else, and marks the approval revoked", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const outcome = await revokeHistoryGrant(await active(memory), options(memory));
    expect(outcome).toEqual({
      removed: [FOLDER, FILE],
      alreadyGone: [],
      copiesRemoved: [Run],
      stillHeld: [],
      keptForOther: [],
      endedForOther: [],
      unfinished: [],
      insideOther: [],
    });
    expect((await agentsOn(memory, Run)).sort()).toEqual([CAROL, OWNER].sort());
    expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      NOW.toISOString(),
    ]);
  });

  it("leaves access shared with the recipient directly, and names it", async () => {
    const memory = withItem(bobRule(Run, false).replace("<#bob>", "<#bob-direct>"));
    const outcome = await revokeHistoryGrant(await active(memory), options(memory));
    expect(outcome.copiesRemoved).toEqual([]);
    expect(outcome.stillHeld).toEqual([Run]);
    expect(await agentsOn(memory, Run)).toContain(BOB);
    expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      NOW.toISOString(),
    ]);
  });

  it("keeps the approval active when a copy can't be removed, names it, and a retry finishes it", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const entry = await active(memory);
    memory.fail("PUT", `${Run}.acl`, 500);
    const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
    expect(error).toBeInstanceOf(HistoryRevokeError);
    expect((error as HistoryRevokeError).removed).toEqual([FOLDER, FILE]);
    expect((error as HistoryRevokeError).failed.map(({ url }) => url)).toEqual([Run]);
    expect(await agentsOn(memory, Run)).toContain(BOB);
    expect(memory.writes()).not.toContain(GRANT);
    // The approval is still active in History, so revoking again finishes the copies.
    const [retry] = (await readAccessHistory(memory.fetch, ROOT))
      .filter(isActiveGrant)
      .filter((other) => other.receipt === RECEIPT);
    const outcome = await revokeHistoryGrant(retry as ActiveHistoryEntry, options(memory));
    expect(outcome).toMatchObject({ copiesRemoved: [Run], unfinished: [] });
    expect(await agentsOn(memory, Run)).not.toContain(BOB);
    expect(await terms(memory, GRANT, "https://jeswr.org/ns/accm#revokedAt")).toEqual([
      NOW.toISOString(),
    ]);
  });

  it("fails a folder that can't be checked all the way down, after cleaning up what it reached", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`), "<run.ttl>, <https://elsewhere.test/x>");
    const error = await revokeHistoryGrant(await active(memory), options(memory)).catch(
      (caught) => caught,
    );
    expect(error).toBeInstanceOf(HistoryRevokeError);
    const failures = (error as HistoryRevokeError).failed;
    expect(failures.map(({ url }) => url)).toContain(FOLDER);
    for (const { error: cause } of failures)
      expect(cause).toBeInstanceOf(IncompleteFolderCheckError);
    // What could be reached was still cleaned up; the approval stays active.
    expect(await agentsOn(memory, Run)).not.toContain(BOB);
    expect(memory.writes()).not.toContain(GRANT);
  });

  it("resumes a walk a limit stopped until it is done (sst-56ff)", async () => {
    const items = Array.from({ length: 5 }, (_, i) => `${FOLDER}item-${i}.ttl`);
    const memory = withItem(
      copied(Run, `${FOLDER}.acl`),
      ["<run.ttl>", ...items.map((url) => `<${url}>`)].join(", "),
    );
    for (const url of items)
      memory.resource(
        url,
        PREFIXES,
        `${PREFIXES} ${ownerRule(url, false)} ${copied(url, `${FOLDER}.acl`)}`,
      );
    const walk = vi.spyOn(roles, "removeCopiedGrants");
    try {
      const outcome = await revokeHistoryGrant(await active(memory), {
        ...options(memory),
        maxResources: 2,
      });
      expect(walk.mock.calls.length).toBeGreaterThan(2);
      expect([...outcome.copiesRemoved].sort()).toEqual([...items, Run].sort());
      expect(outcome.unfinished).toEqual([]);
      for (const url of [...items, Run]) expect(await agentsOn(memory, url)).not.toContain(BOB);
      expect(memory.writes()).toContain(GRANT);
    } finally {
      walk.mockRestore();
    }
  });

  it(`stops resuming after ${MAX_COPY_BATCHES} calls and names the folder unfinished`, async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const walk = vi.spyOn(roles, "removeCopiedGrants").mockResolvedValue({
      model: "wac",
      removed: [],
      remaining: [],
      failed: [],
      incomplete: true,
      unchecked: [],
      status: "more",
      next: { folder: FOLDER, agent: BOB, pending: [], sources: [] },
    });
    try {
      const outcome = await revokeHistoryGrant(await active(memory), options(memory));
      expect(walk).toHaveBeenCalledTimes(MAX_COPY_BATCHES);
      expect(outcome.unfinished).toEqual([FOLDER]);
    } finally {
      walk.mockRestore();
    }
  });

  it("keeps an item a folder approval still covers, and leaves the inside of a folder holding another approval's item (sst-ce28)", async () => {
    // Approval 1 shares the folder (view); approval 2 shares run.ttl inside it (view), whose own
    // ACL holds a copy of the folder's rule.
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const Grant2 = `${RECORDS}grant-2.ttl`;
    const Receipt2 = `${RECORDS}receipt-3.ttl`;
    memory.put(
      RECORDS,
      `${PREFIXES} <> a ldp:Container; ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <grant-2.ttl>, <receipt-3.ttl>.`,
    );
    memory.put(GRANT, grantBody([FOLDER]));
    const grant2 = `${PREFIXES} <${Grant2}> a odrl:Agreement; odrl:assigner <${OWNER}>; odrl:assignee <${BOB}>;
        odrl:permission [ a odrl:Permission; odrl:action odrl:read; odrl:target <${Run}>; odrl:assignee <${BOB}> ];
        accm:grantId "2"; dct:created "2026-11-02T09:00:00Z"^^xsd:dateTime.`;
    const receipt2 = `${PREFIXES} <${Receipt2}> a dpv:ConsentRecord; dpv:hasDataSubject <${OWNER}>;
        dpv:hasRecipient <${BOB}>; dpv:hasConsentStatus dpv:ConsentGiven; dpv:hasPurpose dpv:ServiceProvision;
        accm:grantRef <${Grant2}>; dct:created "2026-11-02T09:00:00Z"^^xsd:dateTime.`;
    memory.put(Grant2, grant2);
    memory.put(Receipt2, receipt2);
    const entries = (await readAccessHistory(memory.fetch, ROOT)).filter(isActiveGrant);
    const folderApproval = entries.find((entry) => entry.grant.url === GRANT);
    const itemApproval = entries.find((entry) => entry.grant.url === Grant2);
    if (!folderApproval || !itemApproval) throw new Error("Expected both approvals");
    // Revoking the item's approval leaves the access the folder's approval gives there.
    const item = await revokeHistoryGrant(itemApproval, options(memory));
    expect(item).toMatchObject({ removed: [], keptForOther: [Run] });
    expect(await agentsOn(memory, Run)).toContain(BOB);
    // Put the item's approval back as active (as if it were approved again).
    memory.put(Grant2, grant2);
    memory.put(Receipt2, receipt2);
    // Revoking the folder's approval while the item's is active leaves the inside alone.
    const reread = (await readAccessHistory(memory.fetch, ROOT)).filter(isActiveGrant);
    const folder = await revokeHistoryGrant(
      reread.find((entry) => entry.grant.url === GRANT) as ActiveHistoryEntry,
      options(memory),
    );
    expect(folder).toMatchObject({ removed: [FOLDER], copiesRemoved: [], insideOther: [FOLDER] });
    expect(await agentsOn(memory, Run)).toContain(BOB);
  });

  it("compares another approval's folder folded, as the folder checks do (L1)", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const Grant2 = `${RECORDS}grant-2.ttl`;
    const Receipt2 = `${RECORDS}receipt-3.ttl`;
    memory.put(
      RECORDS,
      `${PREFIXES} <> a ldp:Container; ldp:contains <grant-1.ttl>, <receipt-1.ttl>, <grant-2.ttl>, <receipt-3.ttl>.`,
    );
    // The folder approval names the folder percent-encoded; the item approval names run.ttl.
    memory.put(GRANT, grantBody([FOLDER.replace("activity", "%61ctivity")]));
    memory.put(
      Grant2,
      `${PREFIXES} <${Grant2}> a odrl:Agreement; odrl:assigner <${OWNER}>; odrl:assignee <${BOB}>;
        odrl:permission [ a odrl:Permission; odrl:action odrl:read; odrl:target <${Run}>; odrl:assignee <${BOB}> ];
        accm:grantId "2"; dct:created "2026-11-02T09:00:00Z"^^xsd:dateTime.`,
    );
    memory.put(
      Receipt2,
      `${PREFIXES} <${Receipt2}> a dpv:ConsentRecord; dpv:hasDataSubject <${OWNER}>;
        dpv:hasRecipient <${BOB}>; dpv:hasConsentStatus dpv:ConsentGiven; dpv:hasPurpose dpv:ServiceProvision;
        accm:grantRef <${Grant2}>; dct:created "2026-11-02T09:00:00Z"^^xsd:dateTime.`,
    );
    const item = (await readAccessHistory(memory.fetch, ROOT))
      .filter(isActiveGrant)
      .find((entry) => entry.grant.url === Grant2);
    if (!item) throw new Error("Expected the item approval");
    expect(await revokeHistoryGrant(item, options(memory))).toMatchObject({
      removed: [],
      keptForOther: [Run],
    });
    expect(await agentsOn(memory, Run)).toContain(BOB);
  });

  it("reports a folder whose copies can't be looked for at all", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const entry = await active(memory);
    // The folder's own rule is removed; after that its access can't be read any more.
    let cleared = false;
    const inner = memory.fetch.getMockImplementation() as typeof globalThis.fetch;
    memory.fetch.mockImplementation(async (input, init = {}) => {
      if (cleared && String(input) === FOLDER && init.method === "HEAD")
        return new Response(null, { status: 500 });
      const response = await inner(input, init);
      if (String(input) === `${FOLDER}.acl` && init.method === "PUT") cleared = true;
      return response;
    });
    const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
    expect(error).toBeInstanceOf(HistoryRevokeError);
    const failures = (error as HistoryRevokeError).failed.filter(({ url }) => url === FOLDER);
    expect(failures.length).toBeGreaterThan(0);
    for (const { error: cause } of failures)
      expect(cause).toBeInstanceOf(IncompleteFolderCheckError);
    expect(memory.writes()).not.toContain(GRANT);
  });

  it("fails on an unreadable folder listing and keeps the approval active", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const entry = await active(memory);
    // Once the folder's own rule is removed, its listing can't be read any more.
    let cleared = false;
    const inner = memory.fetch.getMockImplementation() as typeof globalThis.fetch;
    memory.fetch.mockImplementation(async (input, init = {}) => {
      if (cleared && String(input) === FOLDER && (init.method ?? "GET") === "GET")
        return new Response(null, { status: 500 });
      const response = await inner(input, init);
      if (String(input) === `${FOLDER}.acl` && init.method === "PUT") cleared = true;
      return response;
    });
    const error = await revokeHistoryGrant(entry, options(memory)).catch((caught) => caught);
    expect(error).toBeInstanceOf(HistoryRevokeError);
    expect((error as HistoryRevokeError).failed).toEqual([
      { url: FOLDER, error: expect.any(IncompleteFolderCheckError) },
    ]);
    expect(memory.writes()).not.toContain(GRANT);
  });

  it("fails a walk that ends partial after an earlier batch's failure, naming the folder once", async () => {
    const memory = withItem(copied(Run, `${FOLDER}.acl`));
    const next = { folder: FOLDER, agent: BOB, pending: [], sources: [] };
    const base = { model: "wac" as const, removed: [], remaining: [], incomplete: false };
    const walk = vi
      .spyOn(roles, "removeCopiedGrants")
      .mockResolvedValueOnce({
        ...base,
        failed: [{ url: Run, error: new Error("boom") }],
        unchecked: [`${FOLDER}sub/`],
        status: "more",
        next: { ...next, partial: true },
      })
      .mockResolvedValueOnce({ ...base, failed: [], unchecked: [], status: "partial" });
    try {
      const error = await revokeHistoryGrant(await active(memory), options(memory)).catch(
        (caught) => caught,
      );
      expect(walk).toHaveBeenCalledTimes(2);
      expect((error as HistoryRevokeError).failed.map(({ url }) => url)).toEqual([
        Run,
        `${FOLDER}sub/`,
      ]);
      expect(memory.writes()).not.toContain(GRANT);
      // A walk that ends partial with nothing named still fails, naming the folder.
      walk.mockResolvedValueOnce({ ...base, failed: [], unchecked: [], status: "partial" });
      const bare = await revokeHistoryGrant(await active(memory), options(memory)).catch(
        (caught) => caught,
      );
      expect((bare as HistoryRevokeError).failed).toEqual([
        { url: FOLDER, error: expect.any(IncompleteFolderCheckError) },
      ]);
    } finally {
      walk.mockRestore();
    }
  });
});
