// AUTHORED-BY Claude Opus 5.5
// SDK-APP-06: purpose and expiry from DPV receipts on role rows, only where they still apply (M3).
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { buildPod, OWNER, POD, RECORDS, REQUESTER } from "../../test/requests/fixtures.js";
import { readGrants, setGrants } from "../roles/index.js";
import { decide, listRequests, readGrantsWithReceipts } from "./index.js";
import { set, turtle } from "./rdf.js";
import { ACCM, DPV } from "./vocab.js";

const NOW = "2026-11-01T12:00:00.000Z";
const ALICE = `${POD}contacts/alice.ttl`;
const SERVICE = "https://w3id.org/dpv#ServiceProvision";
const EXPIRES = new Date("2027-01-01T00:00:00.000Z");

async function approved() {
  const pod = buildPod();
  const options = {
    fetch: pod.fetch,
    webId: OWNER,
    storage: POD,
    now: () => new Date(NOW),
    publicFetch: vi.fn(async () => new Response(null, { status: 404 })) as typeof fetch,
  };
  const [entry] = await listRequests(options);
  await decide(
    entry as NonNullable<typeof entry>,
    { approve: true, role: "viewer", expiresAt: EXPIRES },
    options,
  );
  const records = pod.log
    .filter((l) => l.method === "PUT" && /\/(grant|receipt)-[0-9a-f]{64}\.ttl$/.test(l.url))
    .map((l) => l.url);
  const grant = records.find((u) => u.includes("/grant-")) as string;
  const receipt = records.find((u) => u.includes("/receipt-")) as string;
  const roles = { fetch: pod.fetch, root: POD, storage: POD };
  return { pod, grant, receipt, roles };
}
async function edit(pod: ReturnType<typeof buildPod>, url: string, change: (store: Store) => void) {
  const store = new Store(new Parser({ baseIRI: url }).parse(pod.body(url) as string));
  change(store);
  pod.seed(url, await turtle(store));
}
const requesterRow = (grants: { agent: { type: string; id?: string } }[]) =>
  grants.find((g) => g.agent.type === "webid" && g.agent.id === REQUESTER);

describe("readGrantsWithReceipts", () => {
  it("shows purpose and recorded expiry on the approved row without changing the version", async () => {
    const { roles } = await approved();
    const plain = await readGrants(ALICE, roles);
    const annotated = await readGrantsWithReceipts(ALICE, roles);
    expect(annotated.version).toBe(plain.version);
    expect(annotated.truncated).toBe(false);
    expect(requesterRow(annotated.grants)).toEqual({
      agent: { type: "webid", id: REQUESTER },
      role: "viewer",
      inherited: false,
      source: `${ALICE}.acl`,
      purpose: SERVICE,
      expiresAt: EXPIRES,
    });
    // Other rows are untouched.
    expect(annotated.grants.filter((g) => g !== requesterRow(annotated.grants))).toEqual(
      plain.grants.filter((g) => g !== requesterRow(plain.grants)),
    );
  });

  it("drops the annotation once the role no longer matches the receipt (M3)", async () => {
    const { roles } = await approved();
    const snapshot = await readGrants(ALICE, roles);
    const rows = snapshot.grants.map((g) =>
      g === requesterRow(snapshot.grants) ? { ...g, role: "editor" as const } : g,
    );
    const result = await setGrants([ALICE], rows, { ...roles, webId: OWNER, expected: snapshot });
    expect(result.failed).toEqual([]);
    const annotated = await readGrantsWithReceipts(ALICE, roles);
    expect(requesterRow(annotated.grants)).toEqual(
      expect.not.objectContaining({ purpose: expect.anything() }),
    );
  });

  it.each([
    [
      "the grant is revoked",
      "grant",
      (s: Store, url: string) => set(s, url, ACCM.revokedAt, new Date(NOW)),
    ],
    [
      "the receipt is revoked",
      "receipt",
      (s: Store, url: string) => set(s, url, ACCM.revokedAt, new Date(NOW)),
    ],
    [
      "consent was withdrawn",
      "receipt",
      (s: Store, url: string) => set(s, url, DPV.hasConsentStatus, DPV.ConsentWithdrawn, true),
    ],
    [
      "the receipt points elsewhere",
      "receipt",
      (s: Store, url: string) => set(s, url, ACCM.grantRef, `${RECORDS}other.ttl`, true),
    ],
    [
      "the receipt names another recipient",
      "receipt",
      (s: Store, url: string) => set(s, url, DPV.hasRecipient, "https://other.example/#me", true),
    ],
  ] as const)("ignores the receipt when %s", async (_name, which, change) => {
    const { pod, grant, receipt, roles } = await approved();
    const url = which === "grant" ? grant : receipt;
    await edit(pod, url, (s) => change(s, url));
    const annotated = await readGrantsWithReceipts(ALICE, roles);
    expect(requesterRow(annotated.grants)).not.toHaveProperty("purpose");
  });

  it("ignores missing receipts, unrelated and foreign records, and odd names", async () => {
    const { pod, receipt, roles } = await approved();
    pod.seed(`${RECORDS}grant-${"0".repeat(64)}.ttl`, "<urn:x> <urn:y> <urn:z>.");
    pod.seed(`${RECORDS}grant-${"1".repeat(64)}.ttl`, "not turtle");
    pod.seed(`${RECORDS}grant-short.ttl`, "");
    pod.seed(`${RECORDS}notes.ttl`, "");
    const listing = await (await pod.fetch(RECORDS)).text();
    pod.seed(
      RECORDS,
      `${listing}\n<${RECORDS}> <http://www.w3.org/ns/ldp#contains> <https://evil.example/grant-${"2".repeat(64)}.ttl>, "x", <${RECORDS}grant-${"3".repeat(64)}.ttl>.`,
    );
    expect(requesterRow((await readGrantsWithReceipts(ALICE, roles)).grants)).toHaveProperty(
      "purpose",
      SERVICE,
    );
    pod.delete(receipt);
    expect(requesterRow((await readGrantsWithReceipts(ALICE, roles)).grants)).not.toHaveProperty(
      "purpose",
    );
  });

  it("reports truncation instead of silently dropping records", async () => {
    const { pod, roles } = await approved();
    for (let i = 0; i < 3; i++)
      pod.seed(`${RECORDS}grant-${String(i).repeat(64)}.ttl`, "<urn:x> <urn:y> <urn:z>.");
    expect((await readGrantsWithReceipts(ALICE, { ...roles, maxRecordReads: 2 })).truncated).toBe(
      true,
    );
    const capped = await readGrantsWithReceipts(ALICE, { ...roles, maxReceiptRecords: 0 });
    expect(capped.truncated).toBe(true);
    expect(requesterRow(capped.grants)).not.toHaveProperty("purpose");
    // Revoked and unrelated records never use the live budget.
    expect(
      requesterRow(
        (await readGrantsWithReceipts(ALICE, { ...roles, maxReceiptRecords: 1 })).grants,
      ),
    ).toHaveProperty("purpose");
  });

  it("an unreadable records folder leaves rows unannotated and says so", async () => {
    const { pod, roles } = await approved();
    pod.intercept = (_m, url) =>
      url === RECORDS ? new Response(null, { status: 500 }) : undefined;
    const result = await readGrantsWithReceipts(ALICE, roles);
    expect(result.truncated).toBe(true);
    expect(requesterRow(result.grants)).not.toHaveProperty("purpose");
    pod.intercept = (_m, url) =>
      url === RECORDS ? new Response(null, { status: 404 }) : undefined;
    expect((await readGrantsWithReceipts(ALICE, roles)).truncated).toBe(false);
    const controller = new AbortController();
    controller.abort();
    await expect(
      readGrantsWithReceipts(ALICE, { ...roles, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it("does no record I/O for a resource without direct WebID rows", async () => {
    const pod = buildPod();
    const result = await readGrantsWithReceipts(ALICE, {
      fetch: pod.fetch,
      root: POD,
      storage: POD,
    });
    expect(result.truncated).toBe(false);
    expect(pod.log.some((l) => l.url.startsWith(RECORDS))).toBe(false);
  });

  it("prefers the newest receipt, then the greater URL", async () => {
    const { pod, grant, receipt, roles } = await approved();
    const copy = async (hex: string, purpose: string, created: string) => {
      const g = `${RECORDS}grant-${hex}.ttl`;
      const r = `${RECORDS}receipt-${hex}.ttl`;
      pod.seed(g, pod.body(grant) as string);
      const store = new Store(new Parser({ baseIRI: receipt }).parse(pod.body(receipt) as string));
      const moved = new Store();
      for (const q of store)
        moved.add(
          DataFactory.quad(
            q.subject.value === receipt ? DataFactory.namedNode(r) : q.subject,
            q.predicate,
            q.object,
          ),
        );
      set(moved, r, ACCM.grantRef, g, true);
      set(moved, r, DPV.hasPurpose, purpose, true);
      set(moved, r, "http://purl.org/dc/terms/created", new Date(created));
      pod.seed(r, await turtle(moved));
    };
    await copy("a".repeat(64), "https://purpose.example/later", "2026-11-02T00:00:00Z");
    expect(requesterRow((await readGrantsWithReceipts(ALICE, roles)).grants)).toHaveProperty(
      "purpose",
      "https://purpose.example/later",
    );
    await copy("f".repeat(64), "https://purpose.example/tie", "2026-11-02T00:00:00Z");
    expect(requesterRow((await readGrantsWithReceipts(ALICE, roles)).grants)).toHaveProperty(
      "purpose",
      "https://purpose.example/tie",
    );
  });

  it("tolerates a failing record read and an undated receipt", async () => {
    const { pod, grant, receipt, roles } = await approved();
    await edit(pod, receipt, (s) => {
      set(s, receipt, "http://purl.org/dc/terms/created", undefined);
      set(s, receipt, DPV.hasExpiryTime, "not a date");
    });
    const annotated = await readGrantsWithReceipts(ALICE, roles);
    expect(requesterRow(annotated.grants)).toHaveProperty("purpose", SERVICE);
    expect(requesterRow(annotated.grants)).not.toHaveProperty("expiresAt");
    await edit(pod, receipt, (s) => set(s, receipt, DPV.hasExpiryTime, undefined));
    // A public row next to it is never annotated.
    const snapshot = await readGrants(ALICE, roles);
    await setGrants(
      [ALICE],
      [
        ...snapshot.grants,
        { agent: { type: "public" }, role: "viewer", inherited: false, source: "" },
      ],
      { ...roles, webId: OWNER, expected: snapshot },
    );
    const withPublic = await readGrantsWithReceipts(ALICE, roles);
    expect(withPublic.grants.find((g) => g.agent.type === "public")).not.toHaveProperty("purpose");
    expect(requesterRow(withPublic.grants)).toHaveProperty("purpose", SERVICE);
    expect(requesterRow(withPublic.grants)).not.toHaveProperty("expiresAt");
    pod.intercept = (_m, url) => (url === grant ? new Response(null, { status: 500 }) : undefined);
    expect(requesterRow((await readGrantsWithReceipts(ALICE, roles)).grants)).not.toHaveProperty(
      "purpose",
    );
  });
});
