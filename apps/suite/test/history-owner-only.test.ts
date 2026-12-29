// AUTHORED-BY Claude Fable 5.2
// History believes `settings/access-records/` only when pod-access `checkOwnerOnly` proves the
// folder is the owner's alone (#610a F4). Runs the real checker over the demo pod.
import { describe, expect, it, vi } from "vitest";
import {
  type ActiveHistoryEntry,
  assertTrustedRecords,
  HistoryUntrustedError,
  isActiveGrant,
  readAccessHistory,
  recordsFolder,
} from "../src/apps/home/lib/permissions/history";
import { sessionOwnerOnly } from "../src/apps/home/state/history";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const NOW = Date.UTC(2026, 10, 1, 12);
const RECORDS = `${DEMO_ROOT}settings/access-records/`;
const ACL = "http://www.w3.org/ns/auth/acl#";

async function pod() {
  const demo = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  const session = {
    mode: "demo" as const,
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: demo.fetch,
  };
  return { demo, session, ownerOnly: sessionOwnerOnly(session) };
}
/** A third party given write access to the records folder, as a loosely shared settings/ would. */
async function loosen(fetch: typeof globalThis.fetch) {
  const url = `${RECORDS}.acl`;
  const current = await fetch(url);
  const response = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": current.headers.get("etag") ?? "" },
    body: `@prefix acl: <${ACL}>.
<#owner> a acl:Authorization; acl:agent <${DEMO_WEBID}>; acl:accessTo <${RECORDS}>;
  acl:default <${RECORDS}>; acl:mode acl:Read, acl:Write, acl:Control.
<#app> a acl:Authorization; acl:agent <https://app.example/#id>; acl:accessTo <${RECORDS}>;
  acl:default <${RECORDS}>; acl:mode acl:Read, acl:Write.`,
  });
  expect(response.ok).toBe(true);
}

describe("History and the owner-only records folder", () => {
  it("reads history from a records folder that is the owner's alone", async () => {
    const { session, ownerOnly } = await pod();
    expect(recordsFolder(DEMO_ROOT)).toBe(RECORDS);
    expect(await ownerOnly(RECORDS)).toBe(true);
    const entries = await readAccessHistory(session.fetch, DEMO_ROOT, { ownerOnly });
    expect(entries.length).toBeGreaterThan(0);
  });

  it("refuses records from a folder someone else can write to", async () => {
    const { session, ownerOnly } = await pod();
    await loosen(session.fetch);
    expect(await ownerOnly(RECORDS)).toBe(false);
    await expect(readAccessHistory(session.fetch, DEMO_ROOT, { ownerOnly })).rejects.toBeInstanceOf(
      HistoryUntrustedError,
    );
    // Without a check the records are read as before (callers that only display grant details).
    expect((await readAccessHistory(session.fetch, DEMO_ROOT)).length).toBeGreaterThan(0);
  });

  it("has nothing to check when there are no records, and treats a failed check as not private", async () => {
    const empty = createDemoPod({ root: "https://empty.example/" });
    const never = vi.fn(async () => false);
    expect(
      await readAccessHistory(empty.fetch, "https://empty.example/", { ownerOnly: never }),
    ).toEqual([]);
    expect(never).not.toHaveBeenCalled();
    const { session } = await pod();
    await expect(
      readAccessHistory(session.fetch, DEMO_ROOT, {
        ownerOnly: async () => {
          throw new Error("offline");
        },
      }),
    ).rejects.toBeInstanceOf(HistoryUntrustedError);
  });

  it("changes only records that sit directly in a private records folder", async () => {
    const { session, ownerOnly } = await pod();
    const entry: Pick<ActiveHistoryEntry, "receipt" | "grant"> = {
      receipt: `${RECORDS}receipt.ttl#it`,
      grant: { url: `${RECORDS}grant.ttl`, targets: [], role: "viewer", targetRoles: {} },
    };
    await expect(assertTrustedRecords(entry, DEMO_ROOT, ownerOnly)).resolves.toBeUndefined();
    const check = vi.fn(async () => true);
    for (const url of [
      `${DEMO_ROOT}notes/forged.ttl`,
      `${RECORDS}old/grant.ttl`,
      `${RECORDS}`,
      `${RECORDS}grant.ttl?x=1`,
      "https://elsewhere.example/settings/access-records/grant.ttl",
      `${RECORDS}..`,
      `${RECORDS}.`,
      `${RECORDS}%2e%2e`,
      `${RECORDS}%2E%2e#it`,
      `${RECORDS}..%2fgrant.ttl`,
      `${RECORDS}..%5Cgrant.ttl`,
      `${RECORDS}..\\grant.ttl`,
    ]) {
      await expect(
        assertTrustedRecords({ ...entry, grant: { ...entry.grant, url } }, DEMO_ROOT, check),
      ).rejects.toBeInstanceOf(HistoryUntrustedError);
      await expect(
        assertTrustedRecords({ ...entry, receipt: url }, DEMO_ROOT, check),
      ).rejects.toBeInstanceOf(HistoryUntrustedError);
    }
    expect(check).not.toHaveBeenCalled();
    await loosen(session.fetch);
    await expect(assertTrustedRecords(entry, DEMO_ROOT, ownerOnly)).rejects.toBeInstanceOf(
      HistoryUntrustedError,
    );
  });

  it("keeps the seeded demo approval revocable", async () => {
    const { session, ownerOnly } = await pod();
    const entries = await readAccessHistory(session.fetch, DEMO_ROOT, { ownerOnly });
    for (const entry of entries.filter(isActiveGrant))
      await expect(assertTrustedRecords(entry, DEMO_ROOT, ownerOnly)).resolves.toBeUndefined();
  });
});
