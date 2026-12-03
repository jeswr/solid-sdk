// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it, vi } from "vitest";
import {
  buildPod,
  OWNER,
  POD,
  PREFIXES,
  RECORDS,
  REQUESTER,
} from "../../test/requests/fixtures.js";
import { decide, grantsWithRoles, type RoleGrant, readGrants, setGrants } from "../roles/index.js";
import { listRequests } from "./index.js";
import { MAX_RECEIPT_RECORDS, MAX_RECEIPT_SCANNED } from "./receipts.js";

const ALICE = `${POD}contacts/alice.ttl`;
const PURPOSE = "https://w3id.org/dpv#ServiceProvision";
const EXPIRY = new Date("2027-01-01T00:00:00.000Z");
const hex = (digit: string) => digit.repeat(64);

async function approved(expiresAt: Date | null = EXPIRY) {
  const pod = buildPod();
  const options = {
    fetch: pod.fetch,
    webId: OWNER,
    storage: POD,
    now: () => new Date("2026-11-01T12:00:00.000Z"),
  };
  const entry = (await listRequests(options))[0] as { id: string };
  // The roles entry point runs the Solid pipeline when `storage` is a URL.
  const result = await decide(
    entry,
    { approve: true, role: "viewer", ...(expiresAt && { expiresAt }) },
    options,
  );
  expect(result).toMatchObject({ status: "approved", expiryEnforced: false });
  const grantUrl = result.grantUrl as string;
  return { pod, grantUrl, receiptUrl: result.receiptUrl };
}
const read = (pod: ReturnType<typeof buildPod>, url = ALICE, storage = POD) =>
  grantsWithRoles(url, { fetch: pod.fetch, root: POD, receipts: { storage } });
const requester = (rows: RoleGrant[]) =>
  rows.find((row) => row.agent.type === "webid" && row.agent.id === REQUESTER);

/** A grant record and its receipt as decide() writes them, with overridable parts. */
function record(
  pod: ReturnType<typeof buildPod>,
  id: string,
  {
    agent = REQUESTER,
    target = ALICE,
    created = "2026-12-01T00:00:00.000Z",
    purpose = "<https://purposes.example/newer>",
    expiry = undefined as string | undefined,
    grantRef = `${RECORDS}grant-${id}.ttl`,
    recipient = agent,
    status = "dpv:ConsentGiven",
    type = "dpv:ConsentRecord",
    extraReceipt = "",
    grantBody = undefined as string | undefined,
  } = {},
) {
  const grant = `${RECORDS}grant-${id}.ttl`;
  const receipt = `${RECORDS}receipt-${id}.ttl`;
  pod.seed(
    grant,
    grantBody ??
      `${PREFIXES}<${grant}> a odrl:Agreement ; odrl:uid <${grant}> ; odrl:assigner <${OWNER}> ; odrl:assignee <${agent}> ;
  odrl:permission [ odrl:action odrl:read ; odrl:target <${target}> ; odrl:assignee <${agent}> ] .`,
  );
  pod.seed(
    receipt,
    `${PREFIXES}@prefix dct: <http://purl.org/dc/terms/> .
<${receipt}> a ${type} ; dpv:hasRecipient <${recipient}> ; dpv:hasConsentStatus ${status} ;
  accm:grantRef <${grantRef}> ${created ? `; dct:created "${created}"^^<http://www.w3.org/2001/XMLSchema#dateTime>` : ""}
  ${purpose ? `; dpv:hasPurpose ${purpose}` : ""} ${expiry ? `; dpv:hasExpiryTime "${expiry}"` : ""} ${extraReceipt} .`,
  );
  return { grant, receipt };
}

describe("receipt purpose and expiry on Solid role rows", () => {
  it("shows the approved request's purpose and unenforced expiry on the requester's direct row only when asked", async () => {
    const { pod } = await approved();
    const plain = await grantsWithRoles(ALICE, { fetch: pod.fetch, root: POD });
    expect(requester(plain)).toEqual({
      agent: { type: "webid", id: REQUESTER },
      role: "viewer",
      inherited: false,
      source: `${ALICE}.acl`,
    });
    const rows = await read(pod);
    expect(requester(rows)).toEqual({ ...requester(plain), purpose: PURPOSE, expiresAt: EXPIRY });
    // Every other row is untouched, and a storage root without its slash is accepted.
    expect(rows.filter((row) => row !== requester(rows))).toEqual(
      plain.filter((row) => row !== requester(plain)),
    );
    expect(requester(await read(pod, ALICE, POD.slice(0, -1)))).toMatchObject({ purpose: PURPOSE });
    // The expiry is display metadata: the access rule itself is unchanged and still applies.
    expect(pod.body(`${ALICE}.acl`)).not.toContain("2027");
    // Without an owner expiry only the purpose is shown.
    const open = await approved(null);
    const shown = requester(await read(open.pod));
    expect(shown).toMatchObject({ purpose: PURPOSE });
    expect(shown).not.toHaveProperty("expiresAt");
  });

  it("reads no records for inherited rows and annotates only resources a receipt names", async () => {
    const { pod } = await approved();
    const before = pod.log.length;
    const rows = await read(pod, `${POD}docs/`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.inherited)).toBe(true);
    expect(pod.log.slice(before).some((entry) => entry.url.startsWith(RECORDS))).toBe(false);
    // Direct rows on a resource no receipt names stay as they are.
    const report = await read(pod, `${POD}docs/report.ttl`);
    expect(report.some((row) => !row.inherited && row.agent.type === "webid")).toBe(true);
    expect(report.every((row) => row.purpose === undefined && row.expiresAt === undefined)).toBe(
      true,
    );
  });

  it("ignores revoked, withdrawn, missing, mismatched and malformed records", async () => {
    const cases: [string, (ctx: Awaited<ReturnType<typeof approved>>) => void][] = [
      [
        "a revoked grant record",
        ({ pod, grantUrl }) =>
          pod.seed(
            grantUrl,
            `${pod.body(grantUrl)}\n<${grantUrl}> <https://jeswr.org/ns/accm#revokedAt> "2026-11-02T00:00:00Z" .`,
          ),
      ],
      [
        "a revoked receipt",
        ({ pod, receiptUrl }) =>
          pod.seed(
            receiptUrl,
            `${pod.body(receiptUrl)}\n<${receiptUrl}> <https://jeswr.org/ns/accm#revokedAt> "2026-11-02T00:00:00Z" .`,
          ),
      ],
      [
        "a withdrawn consent",
        ({ pod, receiptUrl }) =>
          pod.seed(
            receiptUrl,
            `${pod.body(receiptUrl)}\n<${receiptUrl}> <https://w3id.org/dpv#hasConsentStatus> <https://w3id.org/dpv#ConsentWithdrawn> .`,
          ),
      ],
      ["a missing receipt", ({ pod, receiptUrl }) => pod.delete(receiptUrl)],
      [
        "a grant record that cannot be read",
        ({ pod, grantUrl }) => {
          pod.intercept = (method, url) =>
            method === "GET" && url === grantUrl ? new Response(null, { status: 404 }) : undefined;
        },
      ],
      [
        "a grant record that fails to load",
        ({ pod, grantUrl }) => {
          pod.intercept = (method, url) =>
            method === "GET" && url === grantUrl ? new Response(null, { status: 500 }) : undefined;
        },
      ],
      [
        "a grant record that is not a policy",
        ({ pod, grantUrl }) =>
          pod.seed(grantUrl, `<${grantUrl}> <http://purl.org/dc/terms/title> "x" .`),
      ],
      [
        "a policy without permissions",
        ({ pod, grantUrl }) =>
          pod.seed(
            grantUrl,
            `${PREFIXES}<${grantUrl}> a odrl:Agreement ; odrl:uid <${grantUrl}> ; odrl:assignee <${REQUESTER}> .`,
          ),
      ],
      [
        "a policy that names another document",
        ({ pod, grantUrl }) =>
          pod.seed(
            grantUrl,
            (pod.body(grantUrl) as string).replaceAll(grantUrl, `${RECORDS}grant-x.ttl`),
          ),
      ],
      [
        "a grant for another resource",
        ({ pod, grantUrl }) =>
          pod.seed(
            grantUrl,
            (pod.body(grantUrl) as string).replaceAll(ALICE, `${POD}contacts/else.ttl`),
          ),
      ],
      [
        "a grant for another agent",
        ({ pod, grantUrl }) =>
          pod.seed(
            grantUrl,
            (pod.body(grantUrl) as string).replaceAll(REQUESTER, "https://other.example/#me"),
          ),
      ],
      [
        "a receipt for another recipient",
        ({ pod, receiptUrl }) =>
          pod.seed(
            receiptUrl,
            (pod.body(receiptUrl) as string).replaceAll(REQUESTER, "https://other.example/#me"),
          ),
      ],
      [
        "a receipt that points at another grant",
        ({ pod, receiptUrl, grantUrl }) =>
          pod.seed(
            receiptUrl,
            (pod.body(receiptUrl) as string).replaceAll(grantUrl, `${RECORDS}grant-y.ttl`),
          ),
      ],
      [
        "a receipt that is not a consent record",
        ({ pod, receiptUrl }) =>
          pod.seed(
            receiptUrl,
            (pod.body(receiptUrl) as string).replaceAll("ConsentRecord", "Other"),
          ),
      ],
      [
        "an unreadable records folder",
        ({ pod }) => {
          pod.intercept = (method, url) =>
            method === "GET" && url === RECORDS ? new Response(null, { status: 403 }) : undefined;
        },
      ],
      [
        "a missing records folder",
        ({ pod }) => {
          pod.intercept = (method, url) =>
            method === "GET" && url === RECORDS ? new Response(null, { status: 404 }) : undefined;
        },
      ],
    ];
    for (const [name, mutate] of cases) {
      const ctx = await approved();
      expect(requester(await read(ctx.pod)), name).toMatchObject({ purpose: PURPOSE });
      mutate(ctx);
      const row = requester(await read(ctx.pod));
      expect(row, name).toMatchObject({ role: "viewer" });
      expect(row, name).not.toHaveProperty("purpose");
      expect(row, name).not.toHaveProperty("expiresAt");
    }
    // A resource outside the receipts storage is never annotated.
    const ctx = await approved();
    const outside = requester(await read(ctx.pod, ALICE, `${POD}contacts/alice.ttl/nested/`));
    expect(outside).not.toHaveProperty("purpose");
  });

  it("lets the newest live receipt win and tolerates sparse or odd records", async () => {
    const { pod } = await approved();
    // Newer than the real approval (decided 2026-11-01): it wins.
    record(pod, hex("a"), { expiry: "2028-02-02T00:00:00Z" });
    expect(requester(await read(pod))).toMatchObject({
      purpose: "https://purposes.example/newer",
      expiresAt: new Date("2028-02-02T00:00:00Z"),
    });
    // Older, undated, two-recipient and non-record members never displace it.
    record(pod, hex("b"), { created: "2020-01-01T00:00:00.000Z", purpose: '"old"' });
    record(pod, hex("c"), { created: "", purpose: '"undated"' });
    record(pod, hex("d"), {
      created: "2029-01-01T00:00:00.000Z",
      grantBody: `${PREFIXES}<${RECORDS}grant-${hex("d")}.ttl> a odrl:Agreement ; odrl:uid <${RECORDS}grant-${hex("d")}.ttl> ;
  odrl:permission [ odrl:action odrl:read ; odrl:target <${ALICE}> ; odrl:assignee <${REQUESTER}> ] ,
    [ odrl:action odrl:read ; odrl:target <${ALICE}> ; odrl:assignee <https://other.example/#me> ] .`,
    });
    pod.seed(`${RECORDS}grant-short.ttl`, "");
    pod.seed(`${RECORDS}notes.ttl`, "");
    expect(requester(await read(pod))).toMatchObject({ purpose: "https://purposes.example/newer" });
    // The newest receipt has no purpose and an unreadable expiry: nothing is shown.
    record(pod, hex("e"), {
      created: "2030-01-01T00:00:00.000Z",
      purpose: "",
      expiry: "soon",
    });
    const bare = requester(await read(pod));
    expect(bare).not.toHaveProperty("purpose");
    expect(bare).not.toHaveProperty("expiresAt");
    // A policy-level assignee is honoured when the rule names none.
    record(pod, hex("f"), {
      created: "2031-01-01T00:00:00.000Z",
      purpose: '"policy level"',
      grantBody: `${PREFIXES}<${RECORDS}grant-${hex("f")}.ttl> a odrl:Agreement ; odrl:uid <${RECORDS}grant-${hex("f")}.ttl> ;
  odrl:assignee <${REQUESTER}> ; odrl:permission [ odrl:action odrl:read ; odrl:target <${ALICE}> ] .`,
    });
    expect(requester(await read(pod))).toMatchObject({ purpose: "policy level" });
  });

  it("ignores listing entries that are not records in the folder itself", async () => {
    const { pod } = await approved();
    const listing = `<${RECORDS}> <http://www.w3.org/ns/ldp#contains> <${POD}elsewhere/grant-${hex("a")}.ttl>, "grant-${hex("a")}.ttl", <${RECORDS}nested/grant-${hex("a")}.ttl> .`;
    pod.intercept = (method, url) =>
      method === "GET" && url === RECORDS
        ? new Response(listing, { headers: { "content-type": "text/turtle" } })
        : undefined;
    expect(requester(await read(pod))).not.toHaveProperty("purpose");
  });

  // Review M3: a receipt describes one consented role; it never labels other access.
  it("M3: stops annotating a row whose role no longer matches what the receipt consented to", async () => {
    const { pod } = await approved();
    const options = { fetch: pod.fetch, root: POD, webId: OWNER };
    expect(requester(await read(pod))).toMatchObject({ role: "viewer", purpose: PURPOSE });
    // The owner later raises the requester to editor by hand: the viewer consent does not cover it.
    const rows = (await grantsWithRoles(ALICE, options)).filter((row) => !row.inherited);
    const raised = rows.map((row) => (row === requester(rows) ? { ...row, role: "editor" } : row));
    const result = await setGrants([ALICE], raised as RoleGrant[], options);
    expect(result.failed).toEqual([]);
    const editor = requester(await read(pod));
    expect(editor).toMatchObject({ role: "editor" });
    expect(editor).not.toHaveProperty("purpose");
    expect(editor).not.toHaveProperty("expiresAt");
    // An editor consent annotates the editor row, and only that role's newest receipt is used.
    const write = (id: string) =>
      `${PREFIXES}<${RECORDS}grant-${id}.ttl> a odrl:Agreement ; odrl:uid <${RECORDS}grant-${id}.ttl> ; odrl:assignee <${REQUESTER}> ;
  odrl:permission [ odrl:action odrl:read ; odrl:target <${ALICE}> ], [ odrl:action odrl:write ; odrl:target <${ALICE}> ] .`;
    record(pod, hex("a"), {
      created: "2020-01-01T00:00:00.000Z",
      purpose: '"edit together"',
      grantBody: write(hex("a")),
    });
    expect(requester(await read(pod))).toMatchObject({ role: "editor", purpose: "edit together" });
    // Consent to add data only maps to no role and annotates nothing.
    record(pod, hex("b"), {
      created: "2031-01-01T00:00:00.000Z",
      purpose: '"append only"',
      grantBody: `${PREFIXES}<${RECORDS}grant-${hex("b")}.ttl> a odrl:Agreement ; odrl:uid <${RECORDS}grant-${hex("b")}.ttl> ; odrl:assignee <${REQUESTER}> ;
  odrl:permission [ odrl:action acl:Append ; odrl:target <${ALICE}> ] .`,
    });
    expect(requester(await read(pod))).toMatchObject({ purpose: "edit together" });
  });

  it("M3: does not spend the record budget on revoked records, and reports truncation", async () => {
    const other = "https://other.example/#me";
    const early = (n: number) => `${"0".repeat(60)}${n.toString(16).padStart(4, "0")}`;
    const revokedBody = (id: string) =>
      `${PREFIXES}<${RECORDS}grant-${id}.ttl> a odrl:Agreement ; odrl:uid <${RECORDS}grant-${id}.ttl> ; odrl:assignee <${other}> ;
  accm:revokedAt "2026-11-02T00:00:00Z" ; odrl:permission [ odrl:action odrl:read ; odrl:target <${ALICE}> ] .`;
    const onTruncated = vi.fn();
    const snapshot = (pod: ReturnType<typeof buildPod>) =>
      readGrants(ALICE, { fetch: pod.fetch, root: POD, receipts: { storage: POD, onTruncated } });
    // More revoked history than the budget, all listed before the live approval.
    const history = await approved();
    for (let n = 0; n < MAX_RECEIPT_RECORDS + 5; n += 1)
      history.pod.seed(`${RECORDS}grant-${early(n)}.ttl`, revokedBody(early(n)));
    const kept = await snapshot(history.pod);
    expect(requester(kept.grants)).toMatchObject({ purpose: PURPOSE });
    expect(kept).not.toHaveProperty("receiptsTruncated");
    expect(onTruncated).not.toHaveBeenCalled();
    // More live records than the budget: the cut is reported instead of passing silently.
    const busy = await approved();
    for (let n = 0; n < MAX_RECEIPT_RECORDS; n += 1) record(busy.pod, early(n), { agent: other });
    const cut = await snapshot(busy.pod);
    expect(cut.receiptsTruncated).toBe(true);
    expect(onTruncated).toHaveBeenCalledTimes(1);
    expect(requester(cut.grants)).not.toHaveProperty("purpose");
    // grantsWithRoles callers get the same signal; without a callback nothing else changes.
    await grantsWithRoles(ALICE, {
      fetch: busy.pod.fetch,
      root: POD,
      receipts: { storage: POD, onTruncated },
    });
    expect(onTruncated).toHaveBeenCalledTimes(2);
    expect(requester(await read(busy.pod))).toMatchObject({ role: "viewer" });
    // A listing longer than the scan bound is reported even when every record is revoked.
    const huge = await approved();
    for (let n = 0; n < MAX_RECEIPT_SCANNED; n += 1)
      huge.pod.seed(`${RECORDS}grant-${early(n)}.ttl`, revokedBody(early(n)));
    expect((await snapshot(huge.pod)).receiptsTruncated).toBe(true);
  });
});
