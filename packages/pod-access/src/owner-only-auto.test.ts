// AUTHORED-BY Claude Sonnet 5.5
import type { LinkTarget, StorageClient } from "@jeswr/storage-client";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type AudienceResult,
  checkAudienceWithin,
  checkOwnerOnly,
  checkOwnerOnlyAuto,
  checkPresetAccess,
  createOwnerOnlySweep,
  detectAccessControl,
  isOwnerOnlyConflictError,
} from "./index.js";
import { ACL, ACP } from "./rdf.js";

// What the public gets from a name that does not exist in the pod: refused, as nothing above the
// pod is open to it.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const ROOT = "https://pod.example/alice/";
const FOLDER = `${ROOT}private/`;
const FILE = `${FOLDER}secret.ttl`;
const OWNER = "https://alice.example/#me";
const BOB = "https://bob.example/#me";
const PIM_STORAGE = "http://www.w3.org/ns/pim/space#Storage";
const PREFIX = `@prefix acl: <${ACL}>. @prefix acp: <${ACP}>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.\n`;

const wac = (
  resource: string,
  selector = `acl:agent <${OWNER}>`,
  modes = "acl:Read, acl:Write, acl:Control",
  scope = "acl:accessTo",
) => `[] a acl:Authorization; ${scope} <${resource}>; ${selector}; acl:mode ${modes}.\n`;

/** How the owner may change the rules: the one thing that tells the two servers' documents apart. */
const manages = (dialect: "css" | "ess") =>
  dialect === "css"
    ? `<#control> acp:apply <#manage>. <#manage> acp:allow acl:Control; acp:allOf [ acp:agent <${OWNER}> ].\n`
    : `<> acp:access <#manage>. <#manage> acp:allow acl:Read, acl:Write; acp:allOf [ acp:agent <${OWNER}> ].\n`;
const acp = (
  resource: string,
  dialect: "css" | "ess",
  matcher = `acp:agent <${OWNER}>`,
  scope = "acp:accessControl",
  modes = "acl:Read",
) => `<> a acp:AccessControlResource; acp:resource <${resource}>; ${scope} <#control>.
${manages(dialect)}<#control> acp:apply <#policy>.
<#policy> acp:allow ${modes}; acp:allOf <#matcher>.
<#matcher> ${matcher}.\n`;

type Doc = string | { text: string; contentType?: string | null; etag?: string | null } | Error;
interface Spec {
  /** Resource url to its link header targets (rel -> targets). */
  links: Record<string, Record<string, string[]>>;
  /** Access document url to content. Absent means 404. */
  docs: Record<string, Doc>;
}

/** WAC or ACP discovery metadata for resources. */
const aclLink = (url: string) => ({ acl: [`${url}.acl`] });
const acrLink = (url: string, relation = "acp") =>
  relation === "acp" ? { [`${ACP}accessControl`]: [`${url}.acr`] } : { acl: [`${url}.acr`] };

function pod(spec: Spec, overrides: { protocol?: string; root?: string; wacAllow?: boolean } = {}) {
  const memory = createMemoryStorage({ root: ROOT });
  const root = overrides.root ?? ROOT;
  const base = {} as Awaited<ReturnType<StorageClient["head"]>>;
  const head = vi.fn(async (url: string) => {
    const doc = spec.docs[url];
    if (doc instanceof Error) throw doc;
    if (doc !== undefined)
      return {
        ...base,
        url,
        status: 200 as const,
        etag: typeof doc === "object" && "etag" in doc ? doc.etag : '"v1"',
        kind: "resource" as const,
        links: new Map<string, LinkTarget[]>(),
      };
    const rels = spec.links[url];
    if (!rels) throw new StorageError("not-found", { url, method: "HEAD", status: 404 });
    const links = new Map<string, LinkTarget[]>(
      Object.entries(rels).map(([rel, targets]) => [
        rel,
        targets.map((target) => ({ target, params: {} })),
      ]),
    );
    if (url === ROOT) links.set("type", [{ target: PIM_STORAGE, params: {} }]);
    return {
      ...base,
      url,
      status: 200 as const,
      etag: '"r"',
      allow:
        overrides.wacAllow === false
          ? null
          : { read: true, write: true, append: true, control: true },
      kind: url.endsWith("/") ? ("container" as const) : ("resource" as const),
      links,
    };
  });
  const read = vi.fn(async (url: string) => {
    const doc = spec.docs[url];
    if (doc instanceof Error) throw doc;
    if (doc === undefined) throw new StorageError("not-found", { url, method: "GET", status: 404 });
    const text = typeof doc === "string" ? doc : doc.text;
    const o = typeof doc === "string" ? {} : doc;
    return {
      url,
      status: 200 as const,
      etag: o.etag === undefined ? '"v1"' : o.etag,
      contentType: o.contentType === undefined ? "text/turtle" : o.contentType,
      body: new Response(typeof doc === "string" ? PREFIX + text : text).body,
    };
  });
  const storage = {
    ...memory,
    root,
    protocol: overrides.protocol ?? "solid",
    head,
    read,
  } as unknown as StorageClient;
  return { storage, head, read, spec };
}

const options = (storage: StorageClient, url = FILE) => ({ storage, url, ownerWebId: OWNER });

/** A WAC pod where each resource advertises `<resource>.acl`. */
function wacPod(docs: Record<string, Doc>, resources = [FILE, FOLDER, ROOT]) {
  const links: Spec["links"] = {};
  for (const resource of resources) links[resource] = aclLink(resource);
  const mapped: Record<string, Doc> = {};
  for (const [resource, doc] of Object.entries(docs)) mapped[`${resource}.acl`] = doc;
  return pod({ links, docs: mapped });
}

const refusal = (reason: string) => ({
  private: false,
  reasons: [{ subject: "unknown", modes: [], reason }],
});

describe("detectAccessControl", () => {
  test("WAC from the resource's own ACL; names the deciding document", async () => {
    const { storage } = wacPod({ [FILE]: wac(FILE), [ROOT]: wac(ROOT) });
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "wac",
      accessDocument: `${FILE}.acl`,
    });
  });

  test("an absent WAC ACL is inherited from the nearest ancestor ACL", async () => {
    const { storage } = wacPod({ [ROOT]: wac(ROOT, undefined, "acl:Read", "acl:default") });
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "wac",
      accessDocument: `${ROOT}.acl`,
    });
  });

  test("nothing found up to the root is undecided", async () => {
    const { storage } = wacPod({});
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "no-access-document",
    });
  });

  test.each([
    ["css", "acl", "css"],
    ["ess", "acp", "ess"],
  ] as const)("ACP %s from who may change the rules in the document, whatever the URL shape", async (dialect) => {
    // An ESS-looking URL on CSS-style content and the reverse: URLs never decide.
    const url = dialect === "css" ? `${FILE}?ext=acr` : `${FILE}.acr`;
    const { storage } = pod({
      links: { [FILE]: { [`${ACP}accessControl`]: [url] } },
      docs: { [url]: acp(FILE, dialect) },
    });
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "acp",
      dialect,
      accessDocument: url,
    });
  });

  test("ACP advertised only with rel=acl is still read from the document", async () => {
    const { storage } = pod({
      links: { [FILE]: acrLink(FILE, "acl") },
      docs: { [`${FILE}.acr`]: acp(FILE, "css") },
    });
    expect(await detectAccessControl({ storage, url: FILE })).toMatchObject({
      model: "acp",
      dialect: "css",
    });
  });

  test("a missing ACP resource is not inherited", async () => {
    const { storage } = pod({
      links: { [FILE]: acrLink(FILE), [ROOT]: acrLink(ROOT) },
      docs: { [`${ROOT}.acr`]: acp(ROOT, "css") },
    });
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "no-access-document",
    });
  });

  test.each([
    ["no modes", `<> a acp:AccessControlResource; acp:resource <${FILE}>.`],
    ["both servers' signs", acp(FILE, "css") + manages("ess")],
    ["Control and an old acp mode", `${acp(FILE, "css")}<#p2> acp:allow acp:Read.\n`],
    [
      "only unknown modes",
      acp(FILE, "css", undefined, undefined, "acp:Delete").replace(manages("css"), ""),
    ],
    ["ordinary modes only", acp(FILE, "css").replace(manages("css"), "")],
  ])("ACP with %s: undecided dialect", async (_name, text) => {
    const { storage } = pod({
      links: { [FILE]: acrLink(FILE), [FOLDER]: acrLink(FOLDER), [ROOT]: acrLink(ROOT) },
      docs: {
        [`${FILE}.acr`]: text,
        [`${FOLDER}.acr`]: acp(FOLDER, "css").replace(manages("css"), ""),
        [`${ROOT}.acr`]: acp(ROOT, "ess").replace(manages("ess"), ""),
      },
    });
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "ambiguous-dialect",
    });
  });

  test("rules that are the same on both servers take the dialect of the nearest folder that shows one", async () => {
    const plain = (url: string) => acp(url, "css").replace(manages("css"), "");
    const run = (folder: string, relation = "acp") =>
      detectAccessControl({
        storage: pod({
          links: {
            [FILE]: acrLink(FILE),
            [FOLDER]: acrLink(FOLDER, relation),
            [ROOT]: acrLink(ROOT),
          },
          docs: {
            [`${FILE}.acr`]: plain(FILE),
            [`${FOLDER}.acr`]: folder,
            [`${ROOT}.acr`]: acp(ROOT, "css"),
          },
        }).storage,
        url: FILE,
      });
    const accessDocument = `${FILE}.acr`;
    expect(await run(plain(FOLDER))).toEqual({ model: "acp", dialect: "css", accessDocument });
    expect(await run(acp(FOLDER, "ess"))).toEqual({ model: "acp", dialect: "ess", accessDocument });
    expect(await run(acp(FOLDER, "css") + manages("ess"))).toEqual({
      model: "undecided",
      reason: "ambiguous-dialect",
    });
    expect(await run(wac(FOLDER), "acl")).toEqual({ model: "undecided", reason: "mixed-models" });
  });

  test("denied old acp modes count as dialect evidence", async () => {
    const { storage } = pod({
      links: { [FILE]: acrLink(FILE) },
      docs: {
        [`${FILE}.acr`]:
          "<#p> acp:deny acp:Write; acp:allOf <#m>. <#m> acp:agent <https://x.example/#a>.",
      },
    });
    expect(await detectAccessControl({ storage, url: FILE })).toMatchObject({ dialect: "ess" });
  });

  test("an acp:accessControl relation with a WAC document is mixed", async () => {
    const { storage } = pod({
      links: { [FILE]: acrLink(FILE) },
      docs: { [`${FILE}.acr`]: wac(FILE) },
    });
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "mixed-models",
    });
  });

  test("a document with ACP and WAC terms is mixed; an unrelated one is unrecognised", async () => {
    expect(
      await detectAccessControl({
        storage: wacPod({ [FILE]: wac(FILE) + acp(FILE, "css") }).storage,
        url: FILE,
      }),
    ).toEqual({ model: "undecided", reason: "mixed-models" });
    expect(
      await detectAccessControl({
        storage: wacPod({ [FILE]: "<#a> <https://x.example/p> 1." }).storage,
        url: FILE,
      }),
    ).toEqual({ model: "undecided", reason: "unrecognised-document" });
  });

  test("ACP terms in an object position show ACP", async () => {
    const { storage } = wacPod({ [FILE]: `<#a> <https://x.example/p> acp:Policy.` });
    expect(await detectAccessControl({ storage, url: FILE })).toMatchObject({
      reason: "ambiguous-dialect",
    });
  });

  test("401 and 403 on the access document are no-permission, never private", async () => {
    for (const status of [401, 403]) {
      const { storage } = wacPod({
        [FILE]: new StorageError(status === 401 ? "unauthenticated" : "forbidden", {
          url: `${FILE}.acl`,
          method: "HEAD",
          status,
        }),
      });
      expect(await detectAccessControl({ storage, url: FILE })).toEqual({
        model: "undecided",
        reason: "no-permission",
      });
      expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({
        private: false,
        reasons: [{ reason: "undecided" }],
        detected: { model: "undecided", reason: "no-permission" },
        evaluated: [],
      });
    }
  });

  test("other transport failures and unusable heads are unreadable", async () => {
    const failing = wacPod({
      [FILE]: new StorageError("server", { url: FILE, method: "HEAD", status: 500 }),
    });
    expect(await detectAccessControl({ storage: failing.storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "unreadable",
    });
    const network = wacPod({ [FILE]: new StorageError("network", { url: FILE, method: "HEAD" }) });
    expect(await detectAccessControl({ storage: network.storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "unreadable",
    });
    const moved = wacPod({ [FILE]: wac(FILE) });
    const original = moved.head.getMockImplementation() as (url: string) => Promise<object>;
    moved.head.mockImplementation(async (url: string) => ({
      ...(await original(url)),
      ...(url === FILE ? { url: `${FILE}-elsewhere` } : {}),
    }));
    expect(await detectAccessControl({ storage: moved.storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "unreadable",
    });
  });

  test("not a Solid storage, or a URL outside the root", async () => {
    expect(
      await detectAccessControl({
        storage: pod({ links: {}, docs: {} }, { protocol: "lws" }).storage,
        url: FILE,
      }),
    ).toEqual({ model: "undecided", reason: "unsupported-protocol" });
    const { storage, head } = wacPod({ [FILE]: wac(FILE) });
    for (const url of ["https://evil.example/alice/x", `${ROOT}a/../b`, `${FILE}#frag`]) {
      expect(await detectAccessControl({ storage, url })).toEqual({
        model: "undecided",
        reason: "out-of-scope",
      });
    }
    expect(head).not.toHaveBeenCalled();
  });

  test("link headers pointing off-origin, out of storage or non-canonically are out-of-scope", async () => {
    for (const target of [
      "https://evil.example/alice/x.acl",
      "https://pod.example/other/x.acl",
      `${ROOT}a/%2e%2e/x.acl`,
    ]) {
      const { storage, read } = pod({
        links: { [FILE]: { acl: [target] } },
        docs: { [target]: wac(FILE) },
      });
      expect(await detectAccessControl({ storage, url: FILE })).toEqual({
        model: "undecided",
        reason: "out-of-scope",
      });
      expect(read).not.toHaveBeenCalled();
    }
    const inside = wacPod({ [FILE]: wac(FILE) });
    (inside.storage as { isWithinStorage: unknown }).isWithinStorage = () => false;
    expect(await detectAccessControl({ storage: inside.storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "out-of-scope",
    });
  });

  test("no or several access links", async () => {
    expect(
      await detectAccessControl({
        storage: pod({ links: { [FILE]: {} }, docs: {} }).storage,
        url: FILE,
      }),
    ).toEqual({ model: "undecided", reason: "no-access-link" });
    expect(
      await detectAccessControl({
        storage: pod({
          links: { [FILE]: { acl: [`${FILE}.acl`, `${FILE}.other`] } },
          docs: {},
        }).storage,
        url: FILE,
      }),
    ).toEqual({ model: "undecided", reason: "ambiguous-link" });
  });

  describe("hostile documents", () => {
    const hostile = (doc: Doc) => wacPod({ [FILE]: doc }).storage;
    test.each([
      ["wrong content type", { text: PREFIX + wac(FILE), contentType: "text/html" }],
      ["no content type", { text: PREFIX + wac(FILE), contentType: null }],
      ["malformed turtle", { text: "<<<not turtle" }],
      ["invalid utf-8 / over 1 MiB", { text: "a".repeat(1_048_577) }],
      ["weak validator missing", { text: PREFIX + wac(FILE), etag: null }],
      ["bad validator", { text: PREFIX + wac(FILE), etag: "no-quotes" }],
      [
        "too many quads",
        {
          text: `${PREFIX}${Array.from({ length: 10_001 }, (_, i) => `<#s${i}> a <#t>.`).join("\n")}`,
        },
      ],
    ] as const)("%s is undecided, not private", async (_name, doc) => {
      const storage = hostile(doc as Doc);
      const detected = await detectAccessControl({ storage, url: FILE });
      expect(detected.model).toBe("undecided");
      const result = await checkOwnerOnlyAuto(options(storage));
      expect(result.private).toBe(false);
    });

    test("a body without a usable validator is undecided", async () => {
      const { storage, read } = wacPod({ [FILE]: wac(FILE) });
      read.mockImplementation(async (url: string) => ({
        url,
        status: 200 as const,
        etag: "changed",
        contentType: "text/turtle",
        body: new Response(PREFIX + wac(FILE)).body,
      }));
      expect(await detectAccessControl({ storage, url: FILE })).toEqual({
        model: "undecided",
        reason: "invalid-document",
      });
    });

    test("relative IRIs resolving out of scope are refused by the check", async () => {
      const text = wac("../../../../escape/", `acl:agent <${OWNER}>`);
      const storage = hostile(text);
      expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({ private: false });
    });
  });
});

describe("checkOwnerOnlyAuto: WAC", () => {
  test("own ACL owner only: private, decided by the own ACL", async () => {
    const { storage } = wacPod({
      [FILE]: wac(FILE),
      [ROOT]: wac(ROOT, "acl:agentClass foaf:Agent"),
    });
    expect(await checkOwnerOnlyAuto(options(storage))).toEqual({
      private: true,
      detected: { model: "wac", accessDocument: `${FILE}.acl` },
      decidedBy: `${FILE}.acl`,
      evaluated: [`${FILE}.acl`],
    });
  });

  test("own ACL wins over a public default on the parent", async () => {
    const { storage } = wacPod({
      [FILE]: wac(FILE),
      [FOLDER]: wac(FOLDER, "acl:agentClass foaf:Agent", "acl:Read", "acl:default"),
    });
    expect((await checkOwnerOnlyAuto(options(storage))).private).toBe(true);
  });

  test("inherited ACL with acl:default and owner only: private, ancestor decides", async () => {
    const { storage } = wacPod({ [FOLDER]: wac(FOLDER, undefined, "acl:Read", "acl:default") });
    expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({
      private: true,
      decidedBy: `${FOLDER}.acl`,
      evaluated: [`${FOLDER}.acl`],
      detected: { model: "wac", accessDocument: `${FOLDER}.acl` },
    });
  });

  test("inherited ACL with acl:default granting the public: exposed, ancestor named", async () => {
    const { storage } = wacPod({
      [FOLDER]: wac(FOLDER, "acl:agentClass foaf:Agent", "acl:Read", "acl:default") + wac(FOLDER),
    });
    expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({
      private: false,
      reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
      decidedBy: `${FOLDER}.acl`,
    });
  });

  test("inherited ACL without acl:default: its accessTo-only public grant does not apply, but nothing is asserted private either", async () => {
    const { storage } = wacPod({
      [FOLDER]: wac(FOLDER, "acl:agentClass foaf:Agent", "acl:Read"),
      [ROOT]: wac(ROOT, undefined, "acl:Read", "acl:default"),
    });
    const result = await checkOwnerOnlyAuto(options(storage));
    expect(result).toMatchObject({ private: false, reasons: [{ reason: "unknown" }] });
    expect(result.decidedBy).toBeUndefined();
  });

  test.each([
    ["public read", "acl:agentClass foaf:Agent", "public"],
    ["authenticated agent read", "acl:agentClass acl:AuthenticatedAgent", "authenticated"],
    ["another agent", `acl:agent <${BOB}>`, "agent"],
    ["a group", "acl:agentGroup <https://groups.example/g>", "group"],
  ])("own ACL with %s is exposed", async (_name, selector, subject) => {
    const { storage } = wacPod({ [FILE]: wac(FILE) + wac(FILE, selector, "acl:Read") });
    expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({
      private: false,
      reasons: [{ subject, modes: ["read"] }],
      decidedBy: `${FILE}.acl`,
    });
  });

  test("the package's own provenance marker on a materialised rule is accepted, not refused", async () => {
    const marker = `<https://jeswr.org/ns/pod-access#materializedFrom> <${ROOT}.acl>`;
    const materialised = (selector: string) =>
      `[] a acl:Authorization; acl:accessTo <${FILE}>; ${selector}; acl:mode acl:Read; ${marker}.\n`;
    const owner = materialised(`acl:agent <${OWNER}>`);
    expect((await checkOwnerOnlyAuto(options(wacPod({ [FILE]: owner }).storage))).private).toBe(
      true,
    );
    expect(
      await checkOwnerOnlyAuto(
        options(wacPod({ [FILE]: owner + materialised("acl:agentClass foaf:Agent") }).storage),
      ),
    ).toMatchObject({ private: false, reasons: [{ subject: "public", modes: ["read"] }] });
  });

  test("a container's own acl:default applies to its members", async () => {
    const { storage } = wacPod({
      [FOLDER]: wac(FOLDER) + wac(FOLDER, "acl:agentClass foaf:Agent", "acl:Read", "acl:default"),
    });
    expect((await checkOwnerOnlyAuto(options(storage, FOLDER))).private).toBe(false);
    expect((await checkOwnerOnlyAuto(options(storage, FOLDER))).detected).toMatchObject({
      model: "wac",
    });
  });
});

describe("checkOwnerOnlyAuto: ACP", () => {
  const acpPod = (
    dialect: "css" | "ess",
    own: string,
    root = acp(ROOT, dialect, undefined, "acp:memberAccessControl"),
    folder = acp(FOLDER, dialect, undefined, "acp:memberAccessControl"),
  ) =>
    pod(
      {
        links: { [FILE]: acrLink(FILE), [FOLDER]: acrLink(FOLDER), [ROOT]: acrLink(ROOT) },
        docs: { [`${FILE}.acr`]: own, [`${FOLDER}.acr`]: folder, [`${ROOT}.acr`]: root },
      },
      { wacAllow: false },
    ).storage;

  describe.each(["css", "ess"] as const)("%s", (dialect) => {
    test("owner only everywhere is private; the resource's own ACR decides", async () => {
      const result = await checkOwnerOnlyAuto(options(acpPod(dialect, acp(FILE, dialect))));
      expect(result).toMatchObject({
        private: true,
        detected: { model: "acp", dialect, accessDocument: `${FILE}.acr` },
        decidedBy: `${FILE}.acr`,
        evaluated: [`${FILE}.acr`, `${FOLDER}.acr`, `${ROOT}.acr`],
      });
    });

    test("a sweep still reads every ancestor's member policy, once", async () => {
      const open = acp(ROOT, dialect, "acp:agent acp:PublicAgent", "acp:memberAccessControl");
      for (const root of [undefined, open]) {
        const storage = acpPod(dialect, acp(FILE, dialect), root);
        const alone = await checkOwnerOnlyAuto(options(storage));
        vi.mocked(storage.read).mockClear();
        const sweep = createOwnerOnlySweep();
        for (let check = 0; check < 2; check++)
          expect(await checkOwnerOnlyAuto({ ...options(storage), sweep })).toEqual(alone);
        expect(alone.private).toBe(root === undefined);
        expect(storage.read).toHaveBeenCalledTimes(3);
      }
    });

    test.each([
      ["public", "acp:agent acp:PublicAgent", "public"],
      ["authenticated", "acp:agent acp:AuthenticatedAgent", "authenticated"],
      ["another agent", `acp:agent <${BOB}>`, "agent"],
    ])("a %s matcher on the resource is exposed", async (_name, matcher, subject) => {
      const result = await checkOwnerOnlyAuto(
        options(acpPod(dialect, acp(FILE, dialect, matcher))),
      );
      expect(result).toMatchObject({
        private: false,
        reasons: [{ subject, modes: ["read"] }],
        decidedBy: `${FILE}.acr`,
      });
    });

    test("a public member policy on an ancestor is exposed and names that ACR", async () => {
      const result = await checkOwnerOnlyAuto(
        options(
          acpPod(
            dialect,
            acp(FILE, dialect),
            acp(ROOT, dialect, undefined, "acp:memberAccessControl"),
            acp(FOLDER, dialect, "acp:agent acp:PublicAgent", "acp:memberAccessControl"),
          ),
        ),
      );
      expect(result).toMatchObject({ private: false, decidedBy: `${FOLDER}.acr` });
    });

    test("a public policy on the resource itself only (not member) is exposed for that resource, but a member-only public policy is not applied to a file's own ACR", async () => {
      const ownPublic = await checkOwnerOnlyAuto(
        options(acpPod(dialect, acp(FILE, dialect, "acp:agent acp:PublicAgent"))),
      );
      expect(ownPublic.private).toBe(false);
    });

    test("an ancestor's resource-only policy does not apply to members", async () => {
      const result = await checkOwnerOnlyAuto(
        options(
          acpPod(
            dialect,
            acp(FILE, dialect),
            acp(ROOT, dialect, undefined, "acp:memberAccessControl"),
            acp(FOLDER, dialect, "acp:agent acp:PublicAgent", "acp:accessControl"),
          ),
        ),
      );
      expect(result.private).toBe(true);
    });
  });

  test("a missing ACR is never private", async () => {
    const storage = pod({
      links: { [FILE]: acrLink(FILE), [ROOT]: acrLink(ROOT) },
      docs: { [`${ROOT}.acr`]: acp(ROOT, "css", undefined, "acp:memberAccessControl") },
    }).storage;
    expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({
      private: false,
      reasons: [{ reason: "undecided" }],
      detected: { reason: "no-access-document" },
    });
  });
});

describe("WAC needs server-side evidence", () => {
  // An ACP server advertises its ACRs with rel="acl" as well, and accepts any RDF there.
  const wacShapedOnAcpServer = () =>
    pod(
      {
        links: { [FILE]: aclLink(FILE), [FOLDER]: aclLink(FOLDER), [ROOT]: aclLink(ROOT) },
        docs: {
          [`${FILE}.acl`]: wac(FILE),
          [`${FOLDER}.acl`]: acp(
            FOLDER,
            "css",
            "acp:agent acp:PublicAgent",
            "acp:memberAccessControl",
          ),
        },
      },
      { wacAllow: false },
    ).storage;

  test("a WAC-shaped document without WAC-Allow is undecided, not WAC", async () => {
    const storage = wacShapedOnAcpServer();
    expect(await detectAccessControl({ storage, url: FILE })).toEqual({
      model: "undecided",
      reason: "no-wac-evidence",
    });
    expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject({
      private: false,
      reasons: [{ reason: "undecided" }],
    });
    expect(await checkOwnerOnly({ ...options(storage), accessModel: "wac" })).toEqual(
      refusal("no-wac-evidence"),
    );
  });

  test("the inherited variant is undecided too, and an ACP relation met on the walk is not WAC", async () => {
    const { storage } = pod(
      {
        links: { [FILE]: aclLink(FILE), [FOLDER]: aclLink(FOLDER) },
        docs: { [`${FOLDER}.acl`]: wac(FOLDER, undefined, "acl:Read", "acl:default") },
      },
      { wacAllow: false },
    );
    expect(await detectAccessControl({ storage, url: FILE })).toMatchObject({
      reason: "no-wac-evidence",
    });
    const walk = pod({
      links: { [FILE]: aclLink(FILE), [FOLDER]: acrLink(FOLDER) },
      docs: { [`${FOLDER}.acr`]: wac(FOLDER, undefined, "acl:Read", "acl:default") },
    });
    expect(await detectAccessControl({ storage: walk.storage, url: FILE })).toMatchObject({
      reason: "mixed-models",
    });
  });
});

describe("checkOwnerOnlyAuto: document changes between detection and check", () => {
  test("is refused, with the detection reported", async () => {
    const { storage, read } = wacPod({ [FILE]: wac(FILE) });
    const original = read.getMockImplementation() as (url: string) => Promise<object>;
    let calls = 0;
    read.mockImplementation(async (url: string) => {
      calls++;
      if (calls === 1) return original(url);
      return {
        ...(await original(url)),
        body: new Response(PREFIX + acp(FILE, "css")).body,
      };
    });
    const result = await checkOwnerOnlyAuto(options(storage));
    expect(result).toEqual({
      ...refusal("unknown"),
      detected: { model: "wac", accessDocument: `${FILE}.acl` },
      evaluated: [],
    });
  });
});

describe("checkOwnerOnly explicit model and dialect", () => {
  const featuresOf = (storage: StorageClient, model: "wac" | "acp" | "none" | undefined) =>
    Object.assign(storage, {
      features: {
        ...storage.features,
        accessControl:
          model === undefined
            ? { state: "unknown", evidence: "none", detail: { model: "none" } }
            : { state: "available", evidence: "fixture", detail: { model } },
      },
    });

  test("the explicit model works without any discovered features", async () => {
    const { storage } = wacPod({ [FILE]: wac(FILE) });
    featuresOf(storage, undefined);
    expect(await checkOwnerOnly(options(storage))).toEqual(refusal("unsupported-model"));
    expect(await checkOwnerOnly({ ...options(storage), accessModel: "wac" })).toEqual({
      private: true,
    });
  });

  test("the explicit model wins over unknown features but not over contradicting ones", async () => {
    const { storage } = wacPod({ [FILE]: wac(FILE) });
    featuresOf(storage, "acp");
    // Discovered ACP with no dialect is refused; an explicit WAC model contradicts it.
    expect(await checkOwnerOnly(options(storage))).toEqual(refusal("unrepresentable"));
    const error = await checkOwnerOnly({ ...options(storage), accessModel: "wac" }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ aspect: "model", explicit: "wac", shown: "acp" });
    featuresOf(storage, "wac");
    expect(await checkOwnerOnly({ ...options(storage), accessModel: "wac" })).toEqual({
      private: true,
    });
  });

  test("an explicit WAC model without WAC-Allow evidence is a distinct refusal, never private", async () => {
    const storage = pod(
      { links: { [FILE]: aclLink(FILE) }, docs: { [`${FILE}.acl`]: wac(FILE) } },
      { wacAllow: false },
    ).storage;
    expect(await checkOwnerOnly({ ...options(storage), accessModel: "wac" })).toEqual(
      refusal("no-wac-evidence"),
    );
    featuresOf(storage, "wac");
    expect(await checkOwnerOnly(options(storage))).toEqual(refusal("no-wac-evidence"));
  });

  test("a reserved percent-escape in an unrelated target is left alone", async () => {
    const { storage } = wacPod({
      [FILE]: wac(FILE) + wac(FILE.replace("secret.ttl", "other%2fttl"), `acl:agent <${BOB}>`),
    });
    expect((await checkOwnerOnlyAuto(options(storage))).private).toBe(true);
  });

  test("a percent-encoded spelling of the target is not private", async () => {
    const { storage } = wacPod({
      [FILE]:
        wac(FILE) + wac(FILE.replace("secret.ttl", "secret%2Ettl"), "acl:agentClass foaf:Agent"),
    });
    expect(await checkOwnerOnlyAuto(options(storage))).toEqual({
      ...refusal("unrepresentable"),
      detected: { model: "wac", accessDocument: `${FILE}.acl` },
      evaluated: [`${FILE}.acl`],
    });
  });

  test("an explicit model that the document contradicts is a typed error, either way", async () => {
    const wacDocs = wacPod({ [FILE]: wac(FILE) }).storage;
    const error = await checkOwnerOnly({
      ...options(wacDocs),
      accessModel: "acp",
      acpDialect: "css",
    }).catch((e: unknown) => e);
    expect(isOwnerOnlyConflictError(error)).toBe(true);
    expect(error).toMatchObject({
      name: "OwnerOnlyConflictError",
      aspect: "model",
      explicit: "acp",
      shown: "wac",
    });
    expect(String((error as Error).message)).not.toContain(FILE);

    const acpDocs = pod({
      links: { [FILE]: acrLink(FILE) },
      docs: { [`${FILE}.acr`]: acp(FILE, "css") },
    }).storage;
    const reverse = await checkOwnerOnly({ ...options(acpDocs), accessModel: "wac" }).catch(
      (e: unknown) => e,
    );
    expect(reverse).toMatchObject({ aspect: "model", explicit: "wac", shown: "acp" });
  });

  test("an explicit WAC model on a resource advertising an ACP relation is a conflict, a discovered one a refusal", async () => {
    const storage = pod({
      links: { [FILE]: acrLink(FILE) },
      docs: { [`${FILE}.acr`]: acp(FILE, "css") },
    }).storage;
    await expect(checkOwnerOnly({ ...options(storage), accessModel: "wac" })).rejects.toMatchObject(
      {
        aspect: "model",
      },
    );
    featuresOf(storage, "wac");
    expect(await checkOwnerOnly(options(storage))).toEqual(refusal("unknown"));
  });

  test("an explicit dialect that the document contradicts is a typed error", async () => {
    const storage = pod({
      links: { [FILE]: acrLink(FILE) },
      docs: { [`${FILE}.acr`]: acp(FILE, "ess") },
    }).storage;
    await expect(
      checkOwnerOnly({ ...options(storage), accessModel: "acp", acpDialect: "css" }),
    ).rejects.toMatchObject({ aspect: "dialect", explicit: "css", shown: "ess" });
  });

  test("a discovered (not explicit) model that the document contradicts stays a refusal", async () => {
    const { storage } = wacPod({ [FILE]: acp(FILE, "css") });
    featuresOf(storage, "wac");
    expect(await checkOwnerOnly(options(storage))).toEqual(refusal("unrepresentable"));
  });

  test("conflict errors cannot be forged", () => {
    expect(isOwnerOnlyConflictError(Object.assign(new Error("x"), { aspect: "model" }))).toBe(
      false,
    );
    expect(isOwnerOnlyConflictError("x")).toBe(false);
    expect(isOwnerOnlyConflictError(null)).toBe(false);
  });
});

// A-4 follow-on (sst-ou3q): detection and the automatic check take the caller's signal too.
describe("detectAccessControl and checkOwnerOnlyAuto signal", () => {
  test("pass the signal to every HEAD and read", async () => {
    const { storage, head, read } = wacPod({ [FILE]: wac(FILE) });
    const { signal } = new AbortController();
    expect(await detectAccessControl({ storage, url: FILE, signal })).toMatchObject({
      model: "wac",
    });
    expect(await checkOwnerOnlyAuto({ ...options(storage), signal })).toMatchObject({
      private: true,
    });
    for (const call of [...head.mock.calls, ...read.mock.calls])
      expect(call[1]).toMatchObject({ signal });
  });

  test("reject with the reason before any request when already aborted", async () => {
    const { storage, head } = wacPod({ [FILE]: wac(FILE) });
    const reason = new Error("stopped");
    const signal = AbortSignal.abort(reason);
    await expect(detectAccessControl({ storage, url: FILE, signal })).rejects.toBe(reason);
    await expect(checkOwnerOnlyAuto({ ...options(storage), signal })).rejects.toBe(reason);
    expect(head).not.toHaveBeenCalled();
  });

  test.each([
    [
      "detection",
      (storage: StorageClient, signal: AbortSignal) =>
        detectAccessControl({ storage, url: FILE, signal }),
    ],
    [
      "the automatic check",
      (storage: StorageClient, signal: AbortSignal) =>
        checkOwnerOnlyAuto({ ...options(storage), signal }),
    ],
  ] as const)("%s rejects with the reason when a request stalls", async (_, run) => {
    const { storage, read } = wacPod({ [FILE]: wac(FILE) });
    read.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = run(storage, controller.signal);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    const reason = new Error("deadline");
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });

  test("an abort a request turned into an undecided answer is still reported", async () => {
    const { storage, read } = wacPod({ [FILE]: wac(FILE) });
    const controller = new AbortController();
    const reason = new Error("cancelled");
    read.mockImplementation(async () => {
      controller.abort(reason);
      throw reason;
    });
    await expect(
      detectAccessControl({ storage, url: FILE, signal: controller.signal }),
    ).rejects.toBe(reason);
  });
});

// A missing document's pre-set access document (pod-access follow-up: optional pre-write check).
describe("checkPresetAccess", () => {
  const Acr = `${FILE}.acr`;
  const run = (storage: StorageClient, acpDialect?: "css" | "ess" | "detect") =>
    checkPresetAccess({ storage, url: FILE, ownerWebId: OWNER, acpDialect });
  /** The container advertises `endpoint`; the file itself is missing (404, no links). */
  const preset = (docs: Record<string, Doc>, endpoint = `${FOLDER}.acl`, relation = "acl") =>
    pod({ links: { [FOLDER]: { [relation]: [endpoint] } }, docs });

  test("passes when no access document is set up for the missing file", async () => {
    const { storage, head, read } = preset({});
    expect(await run(storage)).toBe(true);
    expect(head.mock.calls.map(([url]) => url)).toEqual([FOLDER]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([`${FILE}.acl`]);
  });

  test("passes an owner-only ACL", async () => {
    const { storage } = preset({
      [`${FILE}.acl`]: wac(FILE),
    });
    expect(await run(storage)).toBe(true);
  });

  test.each([
    ["the public", wac(FILE) + wac(FILE, "foaf:agentClass foaf:Agent", "acl:Read")],
    ["another agent", wac(FILE, `acl:agent <${OWNER}>, <${BOB}>`)],
    ["nobody named", "[] a acl:Authorization; acl:accessTo <secret.ttl>; acl:mode acl:Read.\n"],
    ["no rules at all", "<> a <http://example.org/Thing>.\n"],
    ["no rule for this file", wac(`${FOLDER}other.ttl`)],
    ["an unknown mode", wac(FILE, undefined, "<http://example.org/Mode>")],
  ])("refuses a pre-set ACL granting %s", async (_, text) => {
    const { storage } = preset({ [`${FILE}.acl`]: text });
    expect(await run(storage)).toBe(false);
  });

  test("an empty pre-set ACL refuses", async () => {
    const { storage } = preset({ [`${FILE}.acl`]: { text: "" } });
    expect(await run(storage)).toBe(false);
  });

  test.each([
    "css",
    "ess",
  ] as const)("reads a pre-set %s ACR in the dialect it shows", async (dialect) => {
    const { storage } = preset(
      { [Acr]: acp(FILE, dialect) },
      `${FOLDER}.acr`,
      `${ACP}accessControl`,
    );
    expect(await run(storage, "detect")).toBe(true);
    expect(await run(storage, dialect)).toBe(true);
    expect(await run(storage, dialect === "css" ? "ess" : "css")).toBe(false);
    expect(await run(storage)).toBe(false);
    // Rules that show neither server count only when the caller knows which one it is.
    const plain = acp(FILE, dialect).replace(manages(dialect), "");
    const silent = preset({ [Acr]: plain }, `${FOLDER}.acr`, `${ACP}accessControl`).storage;
    expect(await run(silent, dialect)).toBe(true);
    expect(await run(silent, "detect")).toBe(false);
  });

  // r4 review L4: a candidate is judged only under the pod's own model.
  test("refuses a candidate showing a model other than the pod's", async () => {
    const owned = { [`${FILE}.acl`]: wac(FILE) };
    // The caller states an ACP dialect, or the container advertises an ACP relation.
    expect(await run(preset(owned).storage, "css")).toBe(false);
    expect(await run(preset(owned).storage, "ess")).toBe(false);
    expect(await run(preset(owned, `${FOLDER}.acl`, `${ACP}accessControl`).storage)).toBe(false);
    // The storage's features name the model.
    const withModel = (model: "wac" | "acp", docs: Record<string, Doc>, endpoint?: string) => {
      const { storage } = preset(docs, endpoint);
      Object.assign(storage, {
        features: {
          ...storage.features,
          accessControl: { state: "available", evidence: "fixture", detail: { model } },
        },
      });
      return storage;
    };
    expect(await run(withModel("acp", owned), "detect")).toBe(false);
    expect(await run(withModel("wac", owned), "css")).toBe(true);
    const acr = { [Acr]: acp(FILE, "css") };
    expect(await run(withModel("wac", acr, `${FOLDER}.acr`), "detect")).toBe(false);
    expect(await run(withModel("acp", acr, `${FOLDER}.acr`), "detect")).toBe(true);
  });

  test("refuses a pre-set ACR with a public matcher or no dialect", async () => {
    const pub = preset({ [Acr]: acp(FILE, "css", "acp:agent acp:PublicAgent") }, `${FOLDER}.acr`);
    expect(await run(pub.storage, "detect")).toBe(false);
    const none = preset(
      { [Acr]: acp(FILE, "css", undefined, undefined, "<http://example.org/M>") },
      `${FOLDER}.acr`,
    );
    expect(await run(none.storage, "detect")).toBe(false);
  });

  test("names an ESS-style candidate after the container's own query form", async () => {
    const { storage, head, read } = preset({}, `${FOLDER}?ext=acr`);
    expect(await run(storage, "detect")).toBe(true);
    expect(head.mock.calls.map(([url]) => url)).toEqual([FOLDER]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([`${FILE}?ext=acr`]);
  });

  test.each([
    ["names its document elsewhere", `${ROOT}acls/private`],
    ["uses an unusual suffix", `${FOLDER}acl/doc`],
    ["has no access link", undefined],
  ])("refuses when the container %s", async (_, endpoint) => {
    const { storage } =
      endpoint === undefined ? pod({ links: { [FOLDER]: {} }, docs: {} }) : preset({}, endpoint);
    expect(await run(storage)).toBe(false);
  });

  test("refuses a container URL, a missing container and an out-of-scope URL", async () => {
    const { storage } = preset({});
    expect(await checkPresetAccess({ storage, url: FOLDER, ownerWebId: OWNER })).toBe(false);
    expect(await checkPresetAccess({ storage, url: `${ROOT}gone/x.ttl`, ownerWebId: OWNER })).toBe(
      false,
    );
    expect(
      await checkPresetAccess({ storage, url: "https://elsewhere.example/x", ownerWebId: OWNER }),
    ).toBe(false);
  });

  test("refuses an unreadable pre-set document and a container whose HEAD is off", async () => {
    const { storage } = preset({
      [`${FILE}.acl`]: new StorageError("forbidden", {
        url: `${FILE}.acl`,
        method: "HEAD",
        status: 403,
      }),
    });
    expect(await run(storage)).toBe(false);
    const moved = preset({});
    moved.head.mockImplementationOnce(async () => ({
      ...(await storage.head(FOLDER)),
      url: `${FOLDER}x/`,
    }));
    expect(await run(moved.storage)).toBe(false);
  });

  test("refuses a candidate outside the storage view", async () => {
    const { storage } = preset({});
    const narrow = { ...storage, isWithinStorage: (url: string) => url !== `${FILE}.acl` };
    expect(await run(narrow as StorageClient)).toBe(false);
  });

  test("rejects with an aborted signal's reason", async () => {
    const { storage } = preset({});
    const reason = new Error("stopped");
    await expect(
      checkPresetAccess({
        storage,
        url: FILE,
        ownerWebId: OWNER,
        signal: AbortSignal.abort(reason),
      }),
    ).rejects.toBe(reason);
  });
});

// Audience comparison for shared-note destinations (leftover of sst-yavk).
describe("checkAudienceWithin", () => {
  const Docs = `${ROOT}docs/`;
  const Carol = "https://carol.example/#me";
  const Group = "https://pod.example/alice/groups#friends";
  const Public = "acl:agentClass foaf:Agent";
  const AnyoneSignedIn = "acl:agentClass acl:AuthenticatedAgent";
  const owner = wac(FILE);
  /** A WAC pod: the note `FILE` and the Docs folder `DOCS`, each with its own ACL. */
  const compare = async (
    source: string,
    destination: string,
    extra: { wacAllow?: boolean; acpDialect?: "css" | "ess" | "detect" } = { acpDialect: "detect" },
  ) => {
    const links: Spec["links"] = {};
    for (const resource of [FILE, FOLDER, ROOT, Docs]) links[resource] = aclLink(resource);
    const { storage } = pod(
      { links, docs: { [`${FILE}.acl`]: source, [`${Docs}.acl`]: destination } },
      extra.wacAllow === false ? { wacAllow: false } : {},
    );
    return checkAudienceWithin({
      storage,
      source: FILE,
      destination: Docs,
      ownerWebId: OWNER,
      acpDialect: extra.acpDialect,
    });
  };
  const forDocs = (selector: string, modes = "acl:Read") =>
    wac(Docs, selector, modes) + wac(Docs, selector, modes, "acl:default");
  const docsOwner = wac(Docs) + wac(Docs, undefined, undefined, "acl:default");
  const within = { within: true };
  const wider = { within: false, reason: "wider" };
  const undecided = { within: false, reason: "undecided" };

  test.each([
    ["an owner-only destination", owner, docsOwner, within],
    [
      "the same person",
      owner + wac(FILE, `acl:agent <${BOB}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${BOB}>`),
      within,
    ],
    [
      "a public source, any reader",
      owner + wac(FILE, Public, "acl:Read"),
      docsOwner +
        forDocs(`acl:agent <${BOB}>`) +
        forDocs(AnyoneSignedIn) +
        forDocs(`acl:agentGroup <${Group}>`) +
        forDocs(Public),
      within,
    ],
    [
      "signed-in readers, a person or a group",
      owner + wac(FILE, AnyoneSignedIn, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${BOB}>`) + forDocs(`acl:agentGroup <${Group}>`),
      within,
    ],
    [
      "the same group",
      owner + wac(FILE, `acl:agentGroup <${Group}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agentGroup <${Group}>`),
      within,
    ],
    [
      "a person restricted to an app",
      owner + wac(FILE, `acl:agent <${BOB}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${BOB}>; acl:origin <https://app.example>`),
      within,
    ],
    [
      "the owner with an app",
      owner,
      docsOwner + forDocs(`acl:agent <${OWNER}>; acl:origin <https://app.example>`),
      within,
    ],
  ])("%s is within", async (_, source, destination, expected) => {
    expect(await compare(source, destination)).toEqual(expected);
  });

  test("a rule for the root alone says nothing about who can read a note below it", async () => {
    const links = Object.fromEntries([FILE, FOLDER, ROOT, Docs].map((url) => [url, aclLink(url)]));
    // Anyone may list the root and even change its rules, but the note passes to its owner only.
    const rootRules =
      wac(ROOT, Public, "acl:Read, acl:Control") + wac(ROOT, undefined, undefined, "acl:default");
    const { storage } = pod({
      links,
      docs: { [`${ROOT}.acl`]: rootRules, [`${Docs}.acl`]: docsOwner + forDocs(Public) },
    });
    expect(
      await checkAudienceWithin({
        storage,
        source: FILE,
        destination: Docs,
        ownerWebId: OWNER,
        acpDialect: "detect",
      }),
    ).toEqual(wider);
  });

  test.each([
    [
      "another person",
      owner + wac(FILE, `acl:agent <${BOB}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${Carol}>`),
    ],
    [
      "more modes",
      owner + wac(FILE, `acl:agent <${BOB}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${BOB}>`, "acl:Read, acl:Write"),
    ],
    [
      "the public for signed-in readers",
      owner + wac(FILE, AnyoneSignedIn, "acl:Read"),
      docsOwner + forDocs(Public),
    ],
    [
      "signed-in readers for a person",
      owner + wac(FILE, `acl:agent <${BOB}>`, "acl:Read"),
      docsOwner + forDocs(AnyoneSignedIn),
    ],
    [
      "another group",
      owner + wac(FILE, `acl:agentGroup <${Group}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agentGroup <${Group}2>`),
    ],
    [
      "a group for its member",
      owner + wac(FILE, `acl:agentGroup <${Group}>`, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${BOB}>`),
    ],
    [
      "a person the source admits only through an app",
      owner + wac(FILE, `acl:agent <${BOB}>; acl:origin <https://app.example>`, "acl:Read"),
      docsOwner + forDocs(`acl:agent <${BOB}>`),
    ],
  ])("%s is wider", async (_, source, destination) => {
    expect(await compare(source, destination)).toEqual(wider);
  });

  test("anything that cannot be read to a verdict is undecided", async () => {
    // No WAC-Allow evidence: neither audience can be trusted.
    expect(
      await compare(owner, docsOwner + forDocs(Public), { wacAllow: false, acpDialect: "detect" }),
    ).toEqual(undecided);
    expect(await compare(owner, docsOwner + forDocs(Public), { wacAllow: false })).toEqual(
      undecided,
    );
    // An unrepresentable source or destination.
    expect(await compare("<> a <http://example.org/Thing>.\n", docsOwner)).toEqual(undecided);
    expect(await compare(owner, wac(Docs, undefined, "<http://example.org/Mode>"))).toEqual(
      undecided,
    );
  });

  test("uses the discovered model without detection, and refuses what it cannot read", async () => {
    const links: Spec["links"] = {};
    for (const resource of [FILE, FOLDER, ROOT, Docs]) links[resource] = aclLink(resource);
    const run = (
      model: "wac" | "acp" | undefined,
      protocol?: string,
      acpDialect?: "css",
      wacAllow = true,
    ) => {
      const { storage } = pod(
        {
          links,
          docs: {
            [`${FILE}.acl`]: owner + wac(FILE, Public, "acl:Read"),
            [`${Docs}.acl`]: docsOwner + forDocs(Public),
          },
        },
        protocol ? { protocol, wacAllow } : { wacAllow },
      );
      Object.assign(storage, {
        features: {
          ...storage.features,
          accessControl:
            model === undefined
              ? { state: "unknown", evidence: "none", detail: { model: "none" } }
              : { state: "available", evidence: "fixture", detail: { model } },
        },
      });
      return checkAudienceWithin({
        storage,
        source: FILE,
        destination: Docs,
        ownerWebId: OWNER,
        acpDialect,
      });
    };
    expect(await run("wac")).toEqual(within);
    // Without WAC-Allow even a public source's audience cannot be trusted.
    expect(await run("wac", undefined, undefined, false)).toEqual(undecided);
    expect(await run(undefined)).toEqual(undecided);
    expect(await run("wac", "lws")).toEqual(undecided);
    // ACP named by the features but no dialect: undecided; with one, the WAC documents refuse.
    expect(await run("acp")).toEqual(undecided);
    expect(await run("acp", undefined, "css")).toEqual(undecided);
  });

  test("a document that changes after detection is undecided", async () => {
    const links: Spec["links"] = {
      [FILE]: aclLink(FILE),
      [ROOT]: aclLink(ROOT),
      [FOLDER]: aclLink(FOLDER),
    };
    const { storage, read } = pod({ links, docs: { [`${FILE}.acl`]: owner } });
    const original = read.getMockImplementation() as (url: string) => Promise<object>;
    let calls = 0;
    read.mockImplementation(async (url: string) =>
      ++calls === 1
        ? original(url)
        : { ...(await original(url)), body: new Response(PREFIX + acp(FILE, "css")).body },
    );
    expect(
      await checkAudienceWithin({
        storage,
        source: FILE,
        destination: FILE,
        ownerWebId: OWNER,
        acpDialect: "detect",
      }),
    ).toEqual(undecided);
  });

  describe.each(["css", "ess"] as const)("ACP (%s)", (dialect) => {
    const Rules = `${ROOT}rules/`;
    const acpRun = async (
      source: string,
      destination: string,
      member = acp(ROOT, dialect, undefined, "acp:memberAccessControl"),
    ) => {
      const { storage } = pod(
        {
          links: {
            [FILE]: acrLink(FILE),
            [FOLDER]: acrLink(FOLDER),
            [ROOT]: acrLink(ROOT),
            [Rules]: acrLink(Rules),
          },
          docs: {
            [`${FILE}.acr`]: source,
            [`${FOLDER}.acr`]: acp(FOLDER, dialect),
            [`${ROOT}.acr`]: member,
            [`${Rules}.acr`]: destination,
          },
        },
        { wacAllow: false },
      );
      return checkAudienceWithin({
        storage,
        source: FILE,
        destination: Rules,
        ownerWebId: OWNER,
        acpDialect: "detect",
      });
    };
    const bob = `acp:agent <${BOB}>`;

    test("compares every ancestor's member policies too", async () => {
      expect(await acpRun(acp(FILE, dialect, bob), acp(Rules, dialect, bob))).toEqual(within);
      expect(
        await acpRun(acp(FILE, dialect, bob), acp(Rules, dialect, "acp:agent acp:PublicAgent")),
      ).toEqual(wider);
      // The root's member policy lets the public into both: still within.
      const publicMembers = acp(
        ROOT,
        dialect,
        "acp:agent acp:PublicAgent",
        "acp:memberAccessControl",
      );
      expect(await acpRun(acp(FILE, dialect), acp(Rules, dialect), publicMembers)).toEqual(within);
    });

    // One policy per access control: the only shape the ESS allowlist accepts with a denial, so
    // an ESS `undecided` below comes from the denial itself, not from a refused document.
    const split = (resource: string, scope: string, policies: [string, string, string][]) =>
      `<> a acp:AccessControlResource; acp:resource <${resource}>; ${scope} ${policies
        .map((_, n) => `<#c${n}>`)
        .join(", ")}.\n${policies
        .map(
          ([kind, modes, matcher], n) =>
            `<#c${n}> acp:apply <#p${n}>.\n<#p${n}> acp:${kind} ${modes}; acp:allOf <#m${n}>.\n<#m${n}> ${matcher}.\n`,
        )
        .join("")}`;
    const [read, write, append] = ["Read", "Write", "Append"].map((mode) => `acl:${mode}`) as [
      string,
      string,
      string,
    ];
    // dec16 review M2: ESS deny semantics are unestablished, so only CSS denials are proved.
    const decided = (verdict: AudienceResult) => (dialect === "css" ? verdict : undecided);

    test("a source exclusion is never counted, and a source denial is proved", async () => {
      const excluded = acp(FILE, dialect, "acp:agent acp:AuthenticatedAgent").replace(
        "acp:allOf <#matcher>.",
        `acp:allOf <#matcher>; acp:noneOf <#bob>.\n<#bob> acp:agent <${BOB}>.`,
      );
      expect(await acpRun(excluded, acp(Rules, dialect, bob))).toEqual(wider);
      const allowed: [string, string, string] = ["allow", read, bob];
      const denial: [string, string, string] = ["deny", `${write}, ${append}`, bob];
      const narrow = acp(Rules, dialect, bob);
      const broad = acp(Rules, dialect, bob, undefined, `${read}, ${write}`);
      // Without the denial both dialects decide this shape.
      expect(await acpRun(split(FILE, "acp:accessControl", [allowed]), narrow)).toEqual(within);
      expect(await acpRun(split(FILE, "acp:accessControl", [allowed]), broad)).toEqual(wider);
      // sst-c8a7: Bob keeps Read on the source, so a Read-only destination for him is within.
      const denied = split(FILE, "acp:accessControl", [allowed, denial]);
      expect(await acpRun(denied, narrow)).toEqual(decided(within));
      expect(await acpRun(denied, broad)).toEqual(decided(wider));
    });

    test("a source denial narrows a public grant for the denied person only (sst-c8a7)", async () => {
      // The public may read the source, except Bob; the owner keeps full access.
      const owner: [string, string, string] = [
        "allow",
        `${read}, ${write}`,
        `acp:agent <${OWNER}>`,
      ];
      const anyone: [string, string, string] = ["allow", read, "acp:agent acp:PublicAgent"];
      const notBob: [string, string, string] = ["deny", read, bob];
      const carol = acp(Rules, dialect, `acp:agent <${Carol}>`);
      const open = split(FILE, "acp:accessControl", [owner, anyone]);
      // Without the denial both dialects decide this shape: the public covers Bob and Carol.
      expect(await acpRun(open, acp(Rules, dialect, bob))).toEqual(within);
      expect(await acpRun(open, carol)).toEqual(within);
      const source = split(FILE, "acp:accessControl", [owner, anyone, notBob]);
      expect(await acpRun(source, acp(Rules, dialect, bob))).toEqual(decided(wider));
      // The shape the dec16 review reproduced as `within` on ESS.
      expect(await acpRun(source, carol)).toEqual(decided(within));
      expect(await acpRun(source, acp(Rules, dialect, "acp:agent acp:PublicAgent"))).toEqual(
        decided(wider),
      );
      // The owner reaching the destination is never a widening.
      expect(await acpRun(source, acp(Rules, dialect))).toEqual(decided(within));
      // A denial in an ancestor's member policy narrows the source as well.
      const members = (policies: [string, string, string][]) =>
        split(ROOT, "acp:memberAccessControl", [
          ["allow", read, `acp:agent <${OWNER}>`],
          ...policies,
        ]);
      const publicSource = acp(FILE, dialect, "acp:agent acp:PublicAgent");
      expect(await acpRun(publicSource, acp(Rules, dialect, bob), members([]))).toEqual(within);
      expect(await acpRun(publicSource, acp(Rules, dialect, bob), members([notBob]))).toEqual(
        decided(wider),
      );
    });

    // dec16 review L3: the proof binds acp:OwnerAgent to the one supplied WebID, so a denial
    // naming the owner or creator role must never reach it.
    test.each([
      "OwnerAgent",
      "CreatorAgent",
    ])("a source denial for acp:%s is undecided", async (role) => {
      const anyone: [string, string, string] = ["allow", read, "acp:agent acp:PublicAgent"];
      const source = split(FILE, "acp:accessControl", [
        anyone,
        ["deny", read, `acp:agent acp:${role}`],
      ]);
      expect(await acpRun(source, acp(Rules, dialect, bob))).toEqual(undecided);
    });
  });

  // r4 review M2: a source container's own members-only grants admit nobody to the container.
  test("a container source's members-only grants do not count as its audience (WAC)", async () => {
    const containerCompare = async (sourceAcl: string) => {
      const links: Spec["links"] = {};
      for (const resource of [FOLDER, ROOT, Docs]) links[resource] = aclLink(resource);
      const { storage } = pod({
        links,
        docs: { [`${FOLDER}.acl`]: sourceAcl, [`${Docs}.acl`]: docsOwner + forDocs(Public) },
      });
      return checkAudienceWithin({
        storage,
        source: FOLDER,
        destination: Docs,
        ownerWebId: OWNER,
        acpDialect: "detect",
      });
    };
    const folderOwner = wac(FOLDER);
    expect(
      await containerCompare(folderOwner + wac(FOLDER, Public, "acl:Read", "acl:default")),
    ).toEqual(wider);
    expect(
      await containerCompare(
        folderOwner +
          wac(FOLDER, Public, "acl:Read") +
          wac(FOLDER, Public, "acl:Read", "acl:default"),
      ),
    ).toEqual(within);
  });

  test.each([
    "css",
    "ess",
  ] as const)("a container source's member policies do not count as its audience (ACP %s)", async (dialect) => {
    const Rules = `${ROOT}rules/`;
    const run = (source: string) => {
      const { storage } = pod(
        {
          links: { [FOLDER]: acrLink(FOLDER), [ROOT]: acrLink(ROOT), [Rules]: acrLink(Rules) },
          docs: {
            [`${FOLDER}.acr`]: source,
            [`${ROOT}.acr`]: acp(ROOT, dialect, undefined, "acp:memberAccessControl"),
            [`${Rules}.acr`]: acp(Rules, dialect, "acp:agent acp:PublicAgent"),
          },
        },
        { wacAllow: false },
      );
      return checkAudienceWithin({
        storage,
        source: FOLDER,
        destination: Rules,
        ownerWebId: OWNER,
        acpDialect: "detect",
      });
    };
    const members = acp(FOLDER, dialect, "acp:agent acp:PublicAgent", "acp:memberAccessControl");
    expect(await run(members)).toEqual(wider);
    expect(await run(acp(FOLDER, dialect, "acp:agent acp:PublicAgent"))).toEqual(within);
  });

  test("rejects with an aborted signal's reason", async () => {
    const { storage } = wacPod({});
    const reason = new Error("stopped");
    await expect(
      checkAudienceWithin({
        storage,
        source: FILE,
        destination: FILE,
        ownerWebId: OWNER,
        signal: AbortSignal.abort(reason),
      }),
    ).rejects.toBe(reason);
  });
});
