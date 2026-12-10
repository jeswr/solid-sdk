// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { createVersionHistory, VersionAccessError } from "../src/apps/sheets/lib/versions";
import { assertVersionsNotWider } from "../src/apps/sheets/lib/versions/access";
import { harness, snapshot, WEBID } from "./sheets-workbook-helpers";

const PREFIXES = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix acp: <http://www.w3.org/ns/solid/acp#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
`;
const OWNER = `acl:agent <${WEBID}>`;
const PUBLIC = "acl:agentClass foaf:Agent";

/** A WAC ACL: one rule per entry, `default` adding acl:default for containers. */
function wac(target: string, rules: { who: string; modes?: string; default?: boolean }[]) {
  return (
    PREFIXES +
    rules
      .map(
        (rule, i) =>
          `<#r${i}> a acl:Authorization; acl:accessTo <${target}>; ${rule.who}; acl:mode ${rule.modes ?? "acl:Read, acl:Write, acl:Control"}${rule.default ? `; acl:default <${target}>` : ""}.`,
      )
      .join("\n")
  );
}
function acr(target: string, matcher: string, extra = "", scope = "acp:accessControl") {
  return `${PREFIXES}<> a acp:AccessControlResource; acp:resource <${target}>; ${scope} <#control>.
<#control> acp:apply <#policy>.
<#policy> acp:allow acl:Read; acp:allOf <#matcher>${extra}.
<#matcher> ${matcher}.`;
}

/** A workbook in the demo pod whose access documents (by URL) the test supplies. */
async function fixture(documents: (container: string) => Record<string, string | Response>) {
  const h = await harness();
  const book = await h.service.create({ title: "Private", snapshot: snapshot() });
  const container = book.container;
  // Each answer is rebuilt per request: a tee'd clone would hold a cancelled body open.
  const docs: Record<string, { status: number; headers: Headers; body: string | null }> = {};
  for (const [key, doc] of Object.entries(documents(container)))
    docs[key] =
      doc instanceof Response
        ? { status: doc.status, headers: doc.headers, body: doc.body ? await doc.text() : null }
        : { status: 200, headers: new Headers({ "content-type": "text/turtle" }), body: doc };
  h.setHook((call) => {
    const doc = docs[`${call.method} ${call.url}`] ?? docs[call.url];
    if (doc === undefined) return undefined;
    return new Response(doc.body, { status: doc.status, headers: doc.headers });
  });
  const history = createVersionHistory({
    ...h.options,
    container,
    author: h.options.webId,
    verifyAccess: true,
  });
  const versions = `${container}versions/`;
  const wrote = () =>
    h.calls.some((call) => call.method === "PUT" && call.url.startsWith(versions));
  return { h, book, container, history, versions, wrote };
}

const ownerDefault = (url: string) => wac(url, [{ who: OWNER, default: true }]);

describe("version history access (pr564 F4)", () => {
  it("captures when neither the workbook nor versions/ has its own ACL", async () => {
    const f = await fixture(() => ({}));
    await f.history.capture("Inherited");
    expect(await f.history.list()).toHaveLength(1);
    // Once versions/ exists its own (absent) ACL is checked again.
    await f.history.capture("Again");
    expect(await f.history.list()).toHaveLength(2);
  });

  it("refuses a versions/ ACL that adds a public reader, writing nothing", async () => {
    const f = await fixture((c) => ({
      [`${c}.acl`]: ownerDefault(c),
      [`HEAD ${c}versions/`]: new Response(null, {
        status: 200,
        headers: { link: `<${c}versions/.acl>; rel="acl"` },
      }),
      [`${c}versions/.acl`]: wac(`${c}versions/`, [
        { who: OWNER, default: true },
        { who: PUBLIC, modes: "acl:Read", default: true },
      ]),
    }));
    const error = await f.history.capture("Leak").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VersionAccessError);
    expect((error as VersionAccessError).reason).toBe("wider");
    expect((error as Error).message).toMatch(/shared more widely/);
    expect(f.wrote()).toBe(false);
  });

  it("captures when versions/ has its own ACL no wider than the inherited one", async () => {
    const f = await fixture((c) => ({
      [`${c}.acl`]: wac(c, [
        { who: OWNER, default: true },
        { who: PUBLIC, modes: "acl:Read", default: true },
      ]),
      [`HEAD ${c}versions/`]: new Response(null, {
        status: 200,
        headers: { link: `<${c}versions/.acl>; rel="acl"` },
      }),
      [`${c}versions/.acl`]: ownerDefault(`${c}versions/`),
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).resolves.toBeUndefined();
  });

  it("refuses when workbook.json is narrower than the folder defaults versions/ inherits", async () => {
    const f = await fixture((c) => ({
      [`${c}.acl`]: wac(c, [
        { who: OWNER, default: true },
        { who: PUBLIC, modes: "acl:Read", default: true },
      ]),
      [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER }]),
    }));
    await expect(f.history.capture("Leak")).rejects.toMatchObject({ reason: "wider" });
    expect(f.wrote()).toBe(false);
  });

  it("compares both own ACLs directly", async () => {
    const f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [
        { who: OWNER },
        { who: PUBLIC, modes: "acl:Read" },
      ]),
      [`HEAD ${c}versions/`]: new Response(null, {
        status: 200,
        headers: { link: `<${c}versions/.acl>; rel="acl"` },
      }),
      [`${c}versions/.acl`]: ownerDefault(`${c}versions/`),
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).resolves.toBeUndefined();
  });

  it.each([
    [
      "the folder has no ACL of its own",
      (c: string) => ({
        [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER }]),
      }),
    ],
    [
      "the folder ACL is ACP",
      (c: string) => ({
        [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER }]),
        [`${c}.acl`]: acr(c, `acp:agent <${WEBID}>`),
      }),
    ],
    [
      "workbook.json cannot be read",
      (c: string) => ({
        [`HEAD ${c}workbook.json`]: new Response(null, { status: 403 }),
      }),
    ],
    [
      "versions/ answers 500",
      (c: string) => ({
        [`HEAD ${c}versions/`]: new Response(null, { status: 500 }),
      }),
    ],
    [
      "the workbook advertises no ACL",
      (c: string) => ({
        [`HEAD ${c}workbook.json`]: new Response(null, { status: 200 }),
      }),
    ],
    [
      "the workbook advertises two ACLs",
      (c: string) => ({
        [`HEAD ${c}workbook.json`]: new Response(null, {
          status: 200,
          headers: { link: `<${c}a.acl>; rel="acl", <${c}b.acl>; rel="acl"` },
        }),
      }),
    ],
    [
      "an ACL is outside the workbook folder",
      (c: string) => ({
        [`HEAD ${c}workbook.json`]: new Response(null, {
          status: 200,
          headers: { link: `<${c}../elsewhere.acl>; rel="acl"` },
        }),
      }),
    ],
    [
      "an ACL answers 500",
      (c: string) => ({
        [`${c}workbook.json.acl`]: new Response(null, { status: 500 }),
      }),
    ],
    [
      "an ACL exceeds 1 MiB",
      (c: string) => ({
        [`${c}workbook.json.acl`]: new Response(`#${"x".repeat(1024 * 1024)}`, {
          headers: { "content-type": "text/turtle" },
        }),
      }),
    ],
    ["an ACL does not parse", (c: string) => ({ [`${c}workbook.json.acl`]: "<<< nonsense" })],
    [
      "a WAC rule is untyped",
      (c: string) => ({
        [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER }]).replace(
          "a acl:Authorization; ",
          "",
        ),
      }),
    ],
    [
      "a mode is unknown",
      (c: string) => ({
        [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER, modes: "acl:Fly" }]),
      }),
    ],
    [
      "a mode is a literal",
      (c: string) => ({
        [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER, modes: '"Read"' }]),
      }),
    ],
    [
      "an ACL uses a named graph",
      (c: string) => ({
        [`${c}workbook.json.acl`]: new Response(
          `<${c}#r> <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read> <${c}#g>.`,
          { headers: { "content-type": "application/n-quads" } },
        ),
      }),
    ],
    [
      "the ACR uses ESS modes",
      (c: string) => ({
        [`${c}workbook.json.acl`]: acr(`${c}workbook.json`, `acp:agent <${WEBID}>`).replace(
          "acp:allow acl:Read",
          "acp:allow acp:Read",
        ),
      }),
    ],
    [
      "an ACP policy is inactive",
      (c: string) => ({
        [`${c}workbook.json.acl`]: acr(`${c}workbook.json`, `acp:agent <${WEBID}>`).replace(
          "<#control> acp:apply <#policy>.",
          "",
        ),
      }),
    ],
    [
      "an ACP policy has no matcher",
      (c: string) => ({
        [`${c}workbook.json.acl`]: acr(`${c}workbook.json`, `acp:agent <${WEBID}>`).replace(
          "; acp:allOf <#matcher>",
          "",
        ),
      }),
    ],
    [
      "the workbook ACR denies",
      (c: string) => ({
        [`${c}workbook.json.acl`]: acr(
          `${c}workbook.json`,
          `acp:agent <${WEBID}>`,
          "; acp:deny acl:Write, acl:Append",
        ),
      }),
    ],
    [
      "the workbook has no ACR and versions/ has one",
      (c: string) => ({
        [`${c}workbook.json.acl`]: new Response(null, { status: 404 }),
        [`HEAD ${c}versions/`]: new Response(null, {
          status: 200,
          headers: { link: `<${c}versions/.acl>; rel="acl"` },
        }),
        [`${c}versions/.acl`]: acr(`${c}versions/`, `acp:agent <${WEBID}>`),
      }),
    ],
    [
      "the workbook is WAC and versions/ ACP",
      (c: string) => ({
        [`${c}workbook.json.acl`]: wac(`${c}workbook.json`, [{ who: OWNER }]),
        [`HEAD ${c}versions/`]: new Response(null, {
          status: 200,
          headers: { link: `<${c}versions/.acl>; rel="acl"` },
        }),
        [`${c}versions/.acl`]: acr(`${c}versions/`, `acp:agent <${WEBID}>`),
      }),
    ],
    [
      "the workbook is ACP and versions/ WAC",
      (c: string) => ({
        [`${c}workbook.json.acl`]: acr(`${c}workbook.json`, `acp:agent <${WEBID}>`),
        [`HEAD ${c}versions/`]: new Response(null, {
          status: 200,
          headers: { link: `<${c}versions/.acl>; rel="acl"` },
        }),
        [`${c}versions/.acl`]: ownerDefault(`${c}versions/`),
      }),
    ],
  ])("refuses as unverified when %s", async (_label, documents) => {
    const f = await fixture(documents);
    await expect(f.history.capture("Unknown")).rejects.toMatchObject({
      name: "VersionAccessError",
      reason: "unverified",
      message: expect.stringMatching(/Couldn't confirm/),
    });
    expect(f.wrote()).toBe(false);
  });

  it("compares ACP own policies: narrower passes, missing versions/ passes, wider refuses", async () => {
    const own = (c: string) => acr(`${c}workbook.json`, `acp:agent <${WEBID}>`);
    const head = (c: string) =>
      new Response(null, { status: 200, headers: { link: `<${c}versions/.acl>; rel="acl"` } });
    let f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: own(c),
      [`HEAD ${c}versions/`]: new Response(null, { status: 404 }),
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).resolves.toBeUndefined();
    f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: own(c),
      [`HEAD ${c}versions/`]: head(c),
      [`${c}versions/.acl`]: new Response(null, { status: 404 }),
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).resolves.toBeUndefined();
    f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: own(c),
      [`HEAD ${c}versions/`]: head(c),
      [`${c}versions/.acl`]: acr(
        `${c}versions/`,
        `acp:agent <${WEBID}>`,
        "",
        "acp:accessControl <#control>; acp:memberAccessControl",
      ),
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).resolves.toBeUndefined();
    f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: own(c),
      [`HEAD ${c}versions/`]: head(c),
      [`${c}versions/.acl`]: acr(
        `${c}versions/`,
        "acp:agent acp:PublicAgent",
        "",
        "acp:memberAccessControl",
      ),
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).rejects.toMatchObject({
      reason: "wider",
    });
  });

  it("lets the owner, and only the owner, reach versions the workbook ACR does not name", async () => {
    const documents = (who: string) => (c: string) => ({
      [`${c}workbook.json.acl`]: acr(`${c}workbook.json`, "acp:agent <https://friend.example/#me>"),
      [`HEAD ${c}versions/`]: new Response(null, {
        status: 200,
        headers: { link: `<${c}versions/.acl>; rel="acl"` },
      }),
      [`${c}versions/.acl`]: acr(`${c}versions/`, who, "", "acp:memberAccessControl"),
    });
    let f = await fixture(documents(`acp:agent <${WEBID}>`));
    await expect(assertVersionsNotWider(f.h.fetch, f.container, WEBID)).resolves.toBeUndefined();
    await f.history.capture("Owner");
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).rejects.toMatchObject({
      reason: "wider",
    });
    f = await fixture(documents("acp:agent <https://stranger.example/#me>"));
    await expect(assertVersionsNotWider(f.h.fetch, f.container, WEBID)).rejects.toMatchObject({
      reason: "wider",
    });
  });

  it("treats an empty ACL body as a document with no grants", async () => {
    const f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: new Response(null, { status: 200 }),
      [`HEAD ${c}versions/`]: new Response(null, {
        status: 200,
        headers: { link: `<${c}versions/.acl>; rel="acl"` },
      }),
      [`${c}versions/.acl`]: "",
    }));
    await expect(assertVersionsNotWider(f.h.fetch, f.container)).resolves.toBeUndefined();
  });

  it("holds an access refusal for automatic captures for a short while (r4 L6)", async () => {
    // An ACP pod: an empty ACR on workbook.json reads as WAC, versions/ is ACP: unverified.
    const f = await fixture((c) => ({
      [`${c}workbook.json.acl`]: new Response(null, { status: 200 }),
      [`HEAD ${c}versions/`]: new Response(null, {
        status: 200,
        headers: { link: `<${c}versions/.acl>; rel="acl"` },
      }),
      [`${c}versions/.acl`]: acr(`${c}versions/`, `acp:agent <${WEBID}>`),
    }));
    let clock = Date.parse("2026-12-01T10:00:00Z");
    const history = createVersionHistory({
      fetch: f.h.options.fetch,
      container: f.container,
      author: WEBID,
      now: () => new Date(clock),
      verifyAccess: true,
    });
    const checks = () =>
      f.h.calls.filter(
        (call) =>
          call.url === `${f.container}versions/` || call.url.startsWith(`${f.container}versions/.`),
      ).length;
    const etag = f.book.version.snapshotEtag;
    expect((await history.beforeSave(etag))()).toBe(false);
    const first = checks();
    expect(first).toBeGreaterThan(0);
    // Later automatic saves within the window neither check again nor write.
    clock += 60 * 1000;
    expect((await history.beforeSave(etag))()).toBe(false);
    expect(checks()).toBe(first);
    // An explicit capture always checks again, and still refuses.
    await expect(history.capture("Now")).rejects.toBeInstanceOf(VersionAccessError);
    const second = checks();
    expect(second).toBeGreaterThan(first);
    // Once the window has passed, an automatic save checks again (and still fails closed).
    clock += 3 * 60 * 1000;
    expect((await history.beforeSave(etag))()).toBe(false);
    expect(checks()).toBeGreaterThan(second);
    expect(f.wrote()).toBe(false);
  });

  it("checks own workbooks from the service before an automatic capture", async () => {
    const h = await harness();
    const book = await h.service.create({ title: "Service", snapshot: snapshot() });
    const history = h.service.versions?.(book.container);
    await history?.capture("Checked");
    expect(h.calls.some((call) => call.url === `${book.container}workbook.json.acl`)).toBe(true);
  });
});
