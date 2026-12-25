// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { LinkTarget, ReadResult, StorageClient } from "@jeswr/storage-client";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { fromAbove } from "./above.js";
import {
  checkAudienceWithin,
  checkOwnerOnly,
  checkOwnerOnlyAuto,
  createOwnerOnlySweep,
  type OwnerOnlyOptions,
  type OwnerOnlyResult,
  type SignedInAbove,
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
const ACCEPT = { accept: "text/turtle, application/ld+json;q=0.9" };
const PREFIX = `@prefix acl: <${ACL}>. @prefix acp: <${ACP}>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.`;

function wac(
  resource: string,
  selector = `acl:agent <${OWNER}>`,
  modes = "acl:Read, acl:Write, acl:Control",
  scope = "acl:accessTo",
) {
  return `[] a acl:Authorization; ${scope} <${resource}>; ${selector}; acl:mode ${modes}.`;
}

function acp(
  resource: string,
  dialect: "css" | "ess",
  matcher = `acp:agent <${OWNER}>`,
  modes = `${dialect === "css" ? "acl" : "acp"}:Read`,
  scope = "acp:accessControl",
) {
  return `<> a acp:AccessControlResource; acp:resource <${resource}>;
    ${scope} <#control>.
    <#control> acp:apply <#policy>.
    <#policy> acp:allow ${modes}; acp:allOf <#matcher>.
    <#matcher> ${matcher}.`;
}

// StorageClient supplies real RDF parsing through its memory backend. Only discovery is
// injected: every authorization/policy fixture is independent of pod-access's writers.
// ROOT is the real pim:Storage; `root` selects a caller-supplied (possibly sub-)root.
async function fixture(
  model: "wac" | "acp" = "wac",
  docs: Record<string, string | undefined> = { [FILE]: wac(FILE) },
  dialect: "css" | "ess" = "css",
  url = FILE,
  root = ROOT,
) {
  const memory = createMemoryStorage({ root: ROOT });
  if (root !== ROOT)
    await memory.create(ROOT, null, { kind: "container", name: root.slice(ROOT.length, -1) });
  const rootPolicy = model === "wac" ? wac(ROOT) : acp(ROOT, dialect);
  const endpoints = new Map<string, string>();
  for (const [resource, content] of Object.entries({ [ROOT]: rootPolicy, ...docs })) {
    const name = `document-${endpoints.size}.${model === "wac" ? "acl" : "acr"}`;
    const endpoint = `${root}${name}`;
    endpoints.set(resource, endpoint);
    if (content !== undefined)
      await memory.create(root, PREFIX + content, { name, contentType: "text/turtle" });
  }
  const base = await memory.head(ROOT);
  const storage: StorageClient = {
    ...memory,
    root,
    features: {
      ...memory.features,
      accessControl: { state: "available", detail: { model }, evidence: "fixture" },
    },
    head: vi.fn(async (resource: string) => {
      if ([...endpoints.values()].includes(resource) || resource.endsWith(".missing.acl"))
        return memory.head(resource);
      const links = new Map<string, LinkTarget[]>([
        ["acl", [{ target: endpoints.get(resource) ?? `${resource}.missing.acl`, params: {} }]],
      ]);
      if (resource === ROOT) links.set("type", [{ target: PIM_STORAGE, params: {} }]);
      return {
        ...base,
        url: resource,
        kind: resource.endsWith("/") ? ("container" as const) : ("resource" as const),
        links,
      };
    }),
    read: vi.fn(memory.read),
    readRdf: vi.fn(memory.readRdf),
    writeRdf: vi.fn(memory.writeRdf),
  };
  const options: OwnerOnlyOptions = { storage, url, ownerWebId: OWNER, acpDialect: dialect };
  return { storage, options, endpoints, memory };
}

function refusal(reason = "unrepresentable") {
  return { private: false, reasons: [{ subject: "unknown", modes: [], reason }] };
}

function withBody(read: ReadResult, content: string | Uint8Array): ReadResult {
  return { ...read, body: new Response(content).body };
}

/** Override only the HEAD of `target`; every other HEAD keeps the fixture's behaviour. */
function headOf(storage: StorageClient, target: string, patch: Partial<ReadResult>) {
  const original = vi.mocked(storage.head).getMockImplementation();
  vi.mocked(storage.head).mockImplementation(async (url, opts) => {
    const head = await (original as StorageClient["head"])(url, opts);
    return url === target ? { ...head, ...patch } : head;
  });
}

test("exports a typed storage-based API and accepts arbitrary owner modes", async () => {
  expectTypeOf(checkOwnerOnly).parameter(0).toEqualTypeOf<OwnerOnlyOptions>();
  expectTypeOf(checkOwnerOnly).returns.toEqualTypeOf<Promise<OwnerOnlyResult>>();
  const { options, storage } = await fixture();
  expect(await checkOwnerOnly(options)).toEqual({ private: true });
  expect(storage.read).toHaveBeenCalledTimes(1);
  expect(storage.read).toHaveBeenCalledWith(expect.any(String), ACCEPT);
  expect(storage.readRdf).not.toHaveBeenCalled();
  expect(storage.head).toHaveBeenCalledWith(FILE, { revalidate: true });
  expect(storage.writeRdf).not.toHaveBeenCalled();
});

describe("WAC effective grants without role projection", () => {
  test.each(["Read", "Append", "Write", "Control"])("owner may hold only %s", async (mode) => {
    const { options } = await fixture("wac", { [FILE]: wac(FILE, undefined, `acl:${mode}`) });
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });
  test.each([
    ["acl:Read, acl:Append", ["read", "append"]],
    ["acl:Control", ["control"]],
    ["acl:Write", ["write", "append"]],
    ["acl:Append", ["append"]],
  ])("refuses public %s", async (raw, modes) => {
    const { options } = await fixture("wac", {
      [FILE]: wac(FILE) + wac(FILE, "acl:agentClass foaf:Agent", raw as string),
    });
    expect(await checkOwnerOnly(options)).toEqual({
      private: false,
      reasons: [{ subject: "public", modes, reason: "non-owner" }],
    });
  });

  test.each([
    [`acl:agent <${BOB}>`, "agent"],
    [`acl:agent <${OWNER}>, <${BOB}>`, "agent"],
    ["acl:agentClass acl:AuthenticatedAgent", "authenticated"],
    ["acl:agentGroup <https://groups.example/team>", "group"],
    [`acl:agent <${BOB}>; acl:origin <https://app.example>`, "origin/client-scoped"],
    ["acl:agentClass foaf:Agent; acl:origin <https://app.example>", "origin/client-scoped"],
  ])("refuses %s", async (selector, subject) => {
    const { options } = await fixture("wac", { [FILE]: wac(FILE, selector, "acl:Read") });
    expect(await checkOwnerOnly(options)).toEqual({
      private: false,
      reasons: [{ subject, modes: ["read"], reason: "non-owner" }],
    });
  });

  test.each([
    `acl:agent <${OWNER}>, <${OWNER}>`,
    `acl:agent <${OWNER}>; acl:origin <https://app.example>`,
  ])("accepts owner selectors %s", async (selector) => {
    const { options } = await fixture("wac", { [FILE]: wac(FILE, selector) });
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });

  test.each([false, true])("resolves the nearest default (public=%s)", async (publicGrant) => {
    const selector = publicGrant ? "acl:agentClass foaf:Agent" : `acl:agent <${OWNER}>`;
    const { options, storage, endpoints } = await fixture("wac", {
      [FILE]: undefined,
      [FOLDER]: wac(FOLDER, selector, "acl:Read", "acl:default") + wac(FOLDER),
      [ROOT]: wac(ROOT, "acl:agentClass foaf:Agent", "acl:Control", "acl:default"),
    });
    expect((await checkOwnerOnly(options)).private).toBe(!publicGrant);
    expect(vi.mocked(storage.read).mock.calls.map(([url]) => url)).not.toContain(
      endpoints.get(ROOT),
    );
  });

  test("continues across absent ancestor ACLs to the root default", async () => {
    const { options } = await fixture("wac", {
      [FILE]: undefined,
      [FOLDER]: undefined,
      [ROOT]: wac(ROOT, `acl:agent <${OWNER}>`, "acl:Read", "acl:default"),
    });
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });

  test("refuses an ancestor ACL with no applicable defaults", async () => {
    const { options } = await fixture("wac", {
      [FILE]: undefined,
      [FOLDER]: wac(FOLDER),
      [ROOT]: wac(ROOT, "acl:agentClass foaf:Agent", "acl:Read", "acl:default"),
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
  });

  test("WAC needs no ACP dialect assertion", async () => {
    const { options } = await fixture();
    delete options.acpDialect;
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });

  test("own ACL replaces public ancestor defaults", async () => {
    const { options, storage } = await fixture("wac", {
      [FILE]: wac(FILE),
      [ROOT]: wac(ROOT, "acl:agentClass foaf:Agent", "acl:Read", "acl:default"),
    });
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
    expect(storage.head).toHaveBeenCalledTimes(2);
  });

  test("checks member defaults for containers, while file checks select resource scope", async () => {
    const docs = {
      [FOLDER]: wac(FOLDER) + wac(FOLDER, "acl:agentClass foaf:Agent", "acl:Read", "acl:default"),
    };
    const folder = await fixture("wac", docs, "css", FOLDER);
    expect((await checkOwnerOnly(folder.options)).private).toBe(false);
    const file = await fixture("wac", {
      [FILE]: wac(FILE) + wac(FILE, "acl:agentClass foaf:Agent", "acl:Read", "acl:default"),
    });
    expect(await checkOwnerOnly(file.options)).toEqual({ private: true });
  });

  test.each([
    wac(FILE, `acl:agent <${OWNER}>`, "acl:Delete"),
    wac(FILE, `acl:agent <${OWNER}>`, "<urn:unknown>"),
    wac(FILE, `acl:agent <${OWNER}>`, '"Read"'),
    wac(FILE, 'acl:agent "not-an-IRI"'),
    wac(FILE, "acl:agentClass <urn:unknown>"),
    wac(FILE, `acl:agent <${OWNER}>; acl:unknown <urn:constraint>`),
    wac(FILE).replace("a acl:Authorization; ", ""),
    wac(FILE, `acl:agent <${OWNER}>`, "acl:Read", "acl:defaultForNew"),
    `${wac(FILE)}<> acp:resource <urn:mixed>.`,
    `${wac(FILE)}<> a acp:AccessControlResource.`,
  ])("refuses unrepresentable RDF %s", async (text) => {
    const { options } = await fixture("wac", { [FILE]: text });
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("reports an authorization with no representable subject as unknown", async () => {
    const { options } = await fixture("wac", {
      [FILE]: `[] a acl:Authorization; acl:accessTo <${FILE}>; acl:mode acl:Read.`,
    });
    expect(await checkOwnerOnly(options)).toEqual({
      private: false,
      reasons: [{ subject: "unknown", modes: ["read"], reason: "unknown" }],
    });
  });

  test("refuses documents with no represented grants", async () => {
    const { options } = await fixture("wac", { [FILE]: "<> <urn:annotation> <urn:value>." });
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("refuses an untyped public rule beside a typed owner rule", async () => {
    const untyped = wac(FILE, "acl:agentClass foaf:Agent", "acl:Read").replace(
      "a acl:Authorization; ",
      "",
    );
    const { options } = await fixture("wac", { [FILE]: wac(FILE) + untyped });
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test.each([
    ["host case", FILE.replace("pod.example", "POD.example")],
    ["scheme case", FILE.replace("https:", "HTTPS:")],
    ["default port", FILE.replace("pod.example", "pod.example:443")],
  ])("refuses a public accessTo naming the resource by %s", async (_, target) => {
    const { options } = await fixture("wac", {
      [FILE]: wac(FILE) + wac(target, "acl:agentClass foaf:Agent", "acl:Read"),
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("refuses a public inherited default naming the ancestor non-canonically", async () => {
    const { options } = await fixture("wac", {
      [FILE]: undefined,
      [FOLDER]:
        wac(FOLDER, `acl:agent <${OWNER}>`, "acl:Read", "acl:default") +
        wac(
          FOLDER.replace("pod.example", "Pod.Example"),
          "acl:agentClass foaf:Agent",
          "acl:Read",
          "acl:default",
        ),
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("ignores an inert zero-mode authorization alongside the owner", async () => {
    const { options } = await fixture("wac", {
      [FILE]: `${wac(FILE)}[] a acl:Authorization; acl:accessTo <${FILE}>; acl:agentClass foaf:Agent.`,
    });
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });
});

describe.each(["css", "ess"] as const)("ACP %s", (dialect) => {
  test.each(["Read", "Append", "Write"])("owner may hold only %s", async (mode) => {
    const prefix = dialect === "css" ? "acl" : "acp";
    const { options } = await fixture(
      "acp",
      { [ROOT]: acp(ROOT, dialect, undefined, `${prefix}:${mode}`) },
      dialect,
      ROOT,
    );
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });
  test("accepts owner-only resource and inherited member policies", async () => {
    const { options } = await fixture(
      "acp",
      {
        [FILE]: acp(FILE, dialect),
        [FOLDER]: acp(
          FOLDER,
          dialect,
          `acp:agent <${OWNER}>`,
          undefined,
          "acp:memberAccessControl",
        ),
      },
      dialect,
    );
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });

  test.each([
    ["acp:agent acp:PublicAgent", "public"],
    ["acp:agent acp:AuthenticatedAgent", "authenticated"],
    [`acp:agent <${OWNER}>, <${BOB}>`, "agent"],
    [`acp:agent <${BOB}>`, "agent"],
  ])("refuses matcher %s", async (matcher, subject) => {
    const { options } = await fixture("acp", { [FILE]: acp(FILE, dialect, matcher) }, dialect);
    if (dialect === "ess" && matcher.includes(",")) {
      expect(await checkOwnerOnly(options)).toEqual(refusal());
      return;
    }
    expect(await checkOwnerOnly(options)).toEqual({
      private: false,
      reasons: [{ subject, modes: ["read"], reason: "non-owner" }],
    });
  });

  test.each([
    "Read, PREFIX:Append",
    "Append",
    "Write",
    "Control",
  ])("refuses partial non-owner modes %s", async (raw) => {
    const prefix = dialect === "css" ? "acl" : "acp";
    const modes = `${prefix}:${raw.replace("PREFIX", prefix)}`;
    const { options } = await fixture(
      "acp",
      {
        [FILE]: acp(FILE, dialect, "acp:agent acp:PublicAgent", modes),
      },
      dialect,
    );
    const result = await checkOwnerOnly(options);
    expect(result.private).toBe(false);
    if (!result.private) {
      if (dialect === "ess" && raw === "Control") expect(result).toEqual(refusal());
      else expect(result.reasons[0]?.subject).toBe("public");
    }
  });

  test("denials and exclusions never justify accepting a public grant", async () => {
    const prefix = dialect === "css" ? "acl" : "acp";
    const text =
      acp(FILE, dialect, "acp:agent acp:PublicAgent") +
      `<#policy> acp:deny ${prefix}:Read; acp:noneOf [acp:agent <${BOB}>].`;
    const { options } = await fixture("acp", { [FILE]: text }, dialect);
    expect((await checkOwnerOnly(options)).private).toBe(false);
  });

  test.each(["client", "issuer", "vc"])("refuses non-owner %s constraints", async (attribute) => {
    const { options } = await fixture(
      "acp",
      {
        [FILE]: acp(
          FILE,
          dialect,
          `acp:agent acp:PublicAgent; acp:${attribute} <https://app.example/>`,
        ),
      },
      dialect,
    );
    const result = await checkOwnerOnly(options);
    expect(result.private).toBe(false);
    if (!result.private)
      expect(result.reasons[0]?.subject).toBe(
        dialect === "css" && attribute !== "vc" ? "origin/client-scoped" : "unknown",
      );
    expect(JSON.stringify(result)).not.toContain("https://app.example/");
  });

  test("ancestor member grants remain effective despite an own owner-only ACR", async () => {
    const { options } = await fixture(
      "acp",
      {
        [FILE]: acp(FILE, dialect),
        [FOLDER]: acp(
          FOLDER,
          dialect,
          "acp:agent acp:PublicAgent",
          undefined,
          "acp:memberAccessControl",
        ),
      },
      dialect,
    );
    expect((await checkOwnerOnly(options)).private).toBe(false);
  });

  test("checks the own container's member policies", async () => {
    const { options } = await fixture(
      "acp",
      {
        [FOLDER]: acp(
          FOLDER,
          dialect,
          "acp:agent acp:PublicAgent",
          undefined,
          "acp:memberAccessControl",
        ),
      },
      dialect,
      FOLDER,
    );
    expect((await checkOwnerOnly(options)).private).toBe(false);
  });

  test("a missing own ACR leaves the ancestors' member rules on CSS, and refuses on ESS", async () => {
    const { options } = await fixture("acp", { [FILE]: undefined }, dialect);
    expect(await checkOwnerOnly(options)).toEqual(
      dialect === "css" ? { private: true } : refusal("unknown"),
    );
  });

  test("a missing inherited ACR passes nothing on by CSS, and refuses on ESS", async () => {
    const { options } = await fixture(
      "acp",
      { [FILE]: acp(FILE, dialect), [FOLDER]: undefined },
      dialect,
    );
    expect(await checkOwnerOnly(options)).toEqual(
      dialect === "css" ? { private: true } : refusal("unknown"),
    );
  });

  test("refuses a matcherless policy beside the owner policy", async () => {
    const prefix = dialect === "css" ? "acl" : "acp";
    const text = `${acp(FILE, dialect)} <> acp:accessControl <#c2>. <#c2> acp:apply <#p2>.
      <#p2> acp:allow ${prefix}:Read.`;
    const { options } = await fixture("acp", { [FILE]: text }, dialect);
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("refuses an own ACR naming the resource non-canonically", async () => {
    const text = acp(FILE, dialect).replace(
      `acp:resource <${FILE}>`,
      `acp:resource <${FILE.replace("pod.example", "POD.example")}>`,
    );
    const { options } = await fixture("acp", { [FILE]: text }, dialect);
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("never examines policies above a caller-supplied sub-root", async () => {
    // The real pim:Storage root publishes a public member policy. A sub-root is refused
    // rather than stopping the ancestor walk below it.
    const docs = {
      [ROOT]: acp(ROOT, dialect, "acp:agent acp:PublicAgent", undefined, "acp:memberAccessControl"),
      [FOLDER]: acp(FOLDER, dialect, undefined, undefined, "acp:memberAccessControl"),
      [FILE]: acp(FILE, dialect),
    };
    const sub = await fixture("acp", docs, dialect, FILE, FOLDER);
    expect(await checkOwnerOnly(sub.options)).toEqual(refusal("not-storage-root"));
    const real = await fixture("acp", docs, dialect);
    expect((await checkOwnerOnly(real.options)).private).toBe(false);
  });

  test("rejects unknown modes and policies lacking positive matchers", async () => {
    for (const text of [
      acp(FILE, dialect, undefined, "acp:Delete"),
      acp(FILE, dialect).replace("acp:allOf <#matcher>", "acp:noneOf <#matcher>"),
    ]) {
      const { options } = await fixture("acp", { [FILE]: text }, dialect);
      expect(await checkOwnerOnly(options)).toEqual(refusal());
    }
  });
});

test.each(["css", "ess"] as const)("%s refuses too-complex policies", async (dialect) => {
  const agents = Array.from({ length: 9 }, (_, i) => `<https://agent.example/${i}>`).join(", ");
  const text = acp(FILE, dialect).replace(
    "acp:allOf <#matcher>",
    `acp:allOf [acp:agent ${agents}], [acp:agent ${agents}]`,
  );
  const { options } = await fixture("acp", { [FILE]: text }, dialect);
  expect(await checkOwnerOnly(options)).toEqual(refusal());
});

test("ESS supports implicit canonical roots and refuses dropped resource Control", async () => {
  const accepted = await fixture(
    "acp",
    { [ROOT]: acp(ROOT, "ess").replace(`acp:resource <${ROOT}>;`, "") },
    "ess",
    ROOT,
  );
  expect(await checkOwnerOnly(accepted.options)).toEqual({ private: true });
  const refusedControl = await fixture(
    "acp",
    { [FILE]: acp(FILE, "ess", "acp:agent acp:PublicAgent", "acp:Control") },
    "ess",
  );
  expect(await checkOwnerOnly(refusedControl.options)).toEqual(refusal());
});

test("ESS refuses a dropped non-owner Control grant despite owner access", async () => {
  const text = `${acp(FILE, "ess")} <> acp:accessControl <#c2>. <#c2> acp:apply <#p2>.
    <#p2> acp:allow acp:Control; acp:allOf <#m2>. <#m2> acp:agent <${BOB}>.`;
  const { options } = await fixture("acp", { [FOLDER]: acp(FOLDER, "ess"), [FILE]: text }, "ess");
  expect(await checkOwnerOnly(options)).toEqual(refusal());
});

describe("the storage root must be a real pim:Storage", () => {
  test.each([
    ["no type", undefined],
    ["another type", "http://www.w3.org/ns/ldp#BasicContainer"],
  ])("refuses a root with %s", async (_, type) => {
    const { options, storage } = await fixture("acp", { [ROOT]: acp(ROOT, "css") }, "css", ROOT);
    const head = await storage.head(ROOT);
    const links = new Map(head.links);
    if (type) links.set("type", [{ target: type, params: {} }]);
    else links.delete("type");
    headOf(storage, ROOT, { links });
    expect(await checkOwnerOnly(options)).toEqual(refusal("not-storage-root"));
    expect(storage.read).not.toHaveBeenCalled();
  });

  test("WAC refuses reaching a sub-root but accepts a nearer own ACL", async () => {
    const reaching = await fixture(
      "wac",
      { [FILE]: undefined, [FOLDER]: wac(FOLDER, undefined, "acl:Read", "acl:default") },
      "css",
      FILE,
      FOLDER,
    );
    expect(await checkOwnerOnly(reaching.options)).toEqual(refusal("not-storage-root"));
    const own = await fixture("wac", { [FILE]: wac(FILE) }, "css", FILE, FOLDER);
    expect(await checkOwnerOnly(own.options)).toEqual({ private: true });
  });
});

test("ESS ACR management by a non-owner fails closed", async () => {
  const text = `<> a acp:AccessControlResource; acp:resource <${ROOT}>; acp:access <#policy>.
    <#policy> acp:allow acp:Read, acp:Write; acp:allOf [acp:agent acp:PublicAgent].`;
  const { options } = await fixture("acp", { [ROOT]: text }, "ess", ROOT);
  expect(await checkOwnerOnly(options)).toEqual({
    private: false,
    reasons: [{ subject: "public", modes: ["control"], reason: "non-owner" }],
  });
});

test.each(["Read", "Write"])("ESS partial ACR management %s is unrepresentable", async (mode) => {
  const text = `<> a acp:AccessControlResource; acp:resource <${ROOT}>; acp:access <#policy>.
    <#policy> acp:allow acp:${mode}; acp:allOf [acp:agent acp:PublicAgent].`;
  const { options } = await fixture("acp", { [ROOT]: text }, "ess", ROOT);
  expect(await checkOwnerOnly(options)).toEqual(refusal());
});

describe("discovery and transport fail closed", () => {
  test("a GET 404 after a present ACL HEAD never falls back to private defaults", async () => {
    const { storage, options } = await fixture("wac", {
      [FILE]: wac(FILE),
      [FOLDER]: wac(FOLDER, `acl:agent <${OWNER}>`, "acl:Read", "acl:default"),
    });
    vi.mocked(storage.read).mockRejectedValue(
      new StorageError("not-found", {
        url: FILE,
        method: "GET",
        status: 404,
      }),
    );
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
    expect(storage.head).not.toHaveBeenCalledWith(FOLDER, { revalidate: true });
  });

  test("an unreadable ACL HEAD never falls back to private defaults", async () => {
    const { storage, options, endpoints } = await fixture("wac", {
      [FILE]: wac(FILE),
      [FOLDER]: wac(FOLDER, `acl:agent <${OWNER}>`, "acl:Read", "acl:default"),
    });
    const head = await storage.head(FILE);
    vi.mocked(storage.head).mockImplementation(async (url) => {
      if (url === endpoints.get(FILE))
        throw new StorageError("forbidden", { url, method: "HEAD", status: 403 });
      return head;
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
    expect(storage.read).not.toHaveBeenCalled();
  });

  test.each([
    null,
    "",
    " ",
    "*",
    "bad-validator",
  ])("refuses unusable access HEAD validator %s", async (etag) => {
    const { options, storage, endpoints } = await fixture();
    const ownHead = await storage.head(FILE);
    const accessHead = await storage.head(endpoints.get(FILE) as string);
    vi.mocked(storage.head).mockImplementation(async (url) =>
      url === FILE ? ownHead : { ...accessHead, etag },
    );
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
    expect(storage.read).not.toHaveBeenCalled();
  });

  test.each(["redirect", "partial"])("refuses %s access document HEAD", async (issue) => {
    const { options, storage, endpoints } = await fixture();
    const ownHead = await storage.head(FILE);
    const accessHead = await storage.head(endpoints.get(FILE) as string);
    vi.mocked(storage.head).mockImplementation(async (url) =>
      url === FILE
        ? ownHead
        : {
            ...accessHead,
            ...(issue === "redirect" ? { url: ROOT } : { status: 206 as const }),
          },
    );
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
  });

  test.each([401, 403, 404, 410, 500])("unreadable ACL status %s", async (status) => {
    const { storage, options } = await fixture();
    vi.mocked(storage.read).mockRejectedValue(
      new StorageError("forbidden", { url: "urn:redacted", method: "GET", status }),
    );
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
  });

  test.each([
    new Error("secret policy text"),
    new StorageError("network", { url: FILE, method: "GET" }),
  ])("network errors never become private", async (error) => {
    const { storage, options } = await fixture();
    vi.mocked(storage.head).mockRejectedValue(error);
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
  });

  test.each(["lws", "none", "unavailable"])("unsupported model %s", async (kind) => {
    const { storage, options } = await fixture();
    if (kind === "lws") Object.assign(storage, { protocol: "lws" });
    else if (kind === "none")
      Object.assign(storage.features, {
        accessControl: { state: "available", detail: { model: "none" } },
      });
    else Object.assign(storage.features, { accessControl: { state: "unavailable" } });
    expect(await checkOwnerOnly(options)).toEqual(refusal("unsupported-model"));
    expect(storage.head).not.toHaveBeenCalled();
  });

  test("ACP without a stated dialect reads it from the access documents", async () => {
    const { options } = await fixture("acp", { [FILE]: acp(FILE, "css") });
    delete options.acpDialect;
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
    const shared = await fixture("acp", { [FILE]: acp(FILE, "css", `acp:agent <${BOB}>`) });
    delete shared.options.acpDialect;
    expect(await checkOwnerOnly(shared.options)).toMatchObject({
      private: false,
      reasons: [{ subject: "agent", reason: "non-owner" }],
    });
    // Discovery named ACP, so a document that shows WAC is a contradiction, never an answer.
    const contradiction = await fixture("acp", { [FILE]: wac(FILE) });
    delete contradiction.options.acpDialect;
    expect(await checkOwnerOnly(contradiction.options)).toEqual(refusal());
  });

  test("an unknown dialect refuses before any request", async () => {
    const { options, storage } = await fixture("acp", { [FILE]: acp(FILE, "css") });
    expect(await checkOwnerOnly({ ...options, acpDialect: "other" as never })).toEqual(refusal());
    expect(storage.head).not.toHaveBeenCalled();
  });

  test("refuses contradictory WAC capability and ACP discovery", async () => {
    const { options, storage } = await fixture();
    const head = await storage.head(FILE);
    // Both relations name the same readable ACL, so only the model contradiction refuses.
    headOf(storage, FILE, {
      links: new Map([...head.links, [`${ACP}accessControl`, head.links.get("acl") ?? []]]),
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
    expect(storage.read).not.toHaveBeenCalled();
  });

  test("reads ESS query-addressed access documents", async () => {
    const { options, storage, memory, endpoints } = await fixture(
      "acp",
      { [ROOT]: acp(ROOT, "ess") },
      "ess",
      ROOT,
    );
    const head = await storage.head(ROOT);
    const read = await memory.read(endpoints.get(ROOT) as string);
    const endpoint = `${ROOT}?ext=acr`;
    vi.mocked(storage.head).mockImplementation(async (url) =>
      url === ROOT
        ? {
            ...head,
            links: new Map([
              ["acl", [{ target: endpoint, params: {} }]],
              ["type", [{ target: PIM_STORAGE, params: {} }]],
            ]),
          }
        : { ...head, url, etag: read.etag },
    );
    vi.mocked(storage.read).mockResolvedValue({ ...read, url: endpoint });
    // Preserve absolute resource binding; the parser still sees the independently authored graph.
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
    expect(storage.read).toHaveBeenCalledWith(endpoint, ACCEPT);
  });

  test.each([
    "urn:owner",
    "https://user:secret@example/#me",
    "invalid",
    "https://exa mple/#me",
  ])("invalid owner %s", async (ownerWebId) => {
    const { options } = await fixture();
    expect(await checkOwnerOnly({ ...options, ownerWebId })).toEqual(refusal("unknown"));
  });

  test.each([
    "missing",
    "multiple",
    "outside",
    "storage-scope",
    "redirect",
    "partial-head",
  ])("refuses %s discovery", async (issue) => {
    const { options, storage } = await fixture();
    const head = await storage.head(FILE);
    const links = new Map(head.links);
    if (issue === "missing") links.clear();
    if (issue === "multiple")
      links.set("acl", [
        { target: `${ROOT}a.acl`, params: {} },
        { target: `${ROOT}b.acl`, params: {} },
      ]);
    if (issue === "outside")
      links.set("acl", [{ target: "https://other.example/access", params: {} }]);
    if (issue === "storage-scope") storage.isWithinStorage = () => false;
    // Only the resource HEAD changes: the advertised ACL stays readable and owner-only.
    headOf(storage, FILE, {
      links,
      ...(issue === "redirect" ? { url: ROOT } : {}),
      ...(issue === "partial-head" ? { status: 206 as const } : {}),
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
    expect(storage.read).not.toHaveBeenCalled();
  });

  test("accepts ACP relation links and duplicate references to one endpoint", async () => {
    const { options, storage } = await fixture("acp", { [ROOT]: acp(ROOT, "css") }, "css", ROOT);
    const head = await storage.head(ROOT);
    const accessHead = await storage.head(head.links.get("acl")?.[0]?.target as string);
    vi.mocked(storage.head).mockImplementation(async (url) =>
      url === ROOT
        ? {
            ...head,
            links: new Map([
              [`${ACP}accessControl`, head.links.get("acl") ?? []],
              ["type", [{ target: PIM_STORAGE, params: {} }]],
            ]),
          }
        : accessHead,
    );
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
    vi.mocked(storage.head).mockImplementation(async (url) =>
      url === ROOT
        ? {
            ...head,
            links: new Map([...head.links, [`${ACP}accessControl`, head.links.get("acl") ?? []]]),
          }
        : accessHead,
    );
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
  });

  test.each([
    "empty",
    "304",
    "206",
    "wrong-url",
    "untyped",
    "not-rdf",
    "invalid-utf8",
    "too-many-quads",
    "stale-etag",
  ])("refuses %s representations", async (issue) => {
    const { options, storage, endpoints } = await fixture();
    let read = await storage.read(endpoints.get(FILE) as string);
    if (issue === "empty") read = withBody(read, "");
    if (issue === "304") read.status = 304;
    if (issue === "206") read.status = 206;
    if (issue === "wrong-url") read.url = ROOT;
    if (issue === "untyped") read.contentType = null;
    if (issue === "not-rdf") read.contentType = "text/plain";
    if (issue === "invalid-utf8") read = withBody(read, new Uint8Array([0x3c, 0xff, 0x3e]));
    if (issue === "too-many-quads") {
      const objects = Array.from({ length: 10_001 }, (_, i) => `<urn:o${i}>`).join(", ");
      read = withBody(read, `${PREFIX}${wac(FILE)} <urn:s> <urn:p> ${objects}.`);
    }
    if (issue === "stale-etag") read.etag = '"stale-private-policy"';
    vi.mocked(storage.read).mockResolvedValue(read);
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
  });

  test.each([
    [1_048_576, true],
    [1_048_577, false],
  ])("caps access documents at 1 MiB (%s bytes)", async (size, accepted) => {
    const text = wac(FILE);
    const padding = "x".repeat(size - Buffer.byteLength(PREFIX + text) - 3);
    const { options } = await fixture("wac", { [FILE]: `${text}\n#${padding}\n` });
    expect(await checkOwnerOnly(options)).toEqual(
      accepted ? { private: true } : refusal("unknown"),
    );
  });

  test("refuses named graphs through the existing RDF parser", async () => {
    const { options, storage, memory, endpoints } = await fixture();
    const original = await storage.read(endpoints.get(FILE) as string);
    const graph = await memory.create(ROOT, `${PREFIX}<urn:graph> { ${wac(FILE)} }`, {
      name: "graph.trig",
      contentType: "application/trig",
    });
    const read = await memory.read(graph.url);
    vi.mocked(storage.read).mockImplementation(async (url) => ({
      ...read,
      url,
      etag: original.etag,
    }));
    expect(await checkOwnerOnly(options)).toEqual(refusal());
  });

  test("no ancestor ACL establishes no privacy evidence", async () => {
    const { options } = await fixture("wac", {
      [FILE]: undefined,
      [FOLDER]: undefined,
      [ROOT]: undefined,
    });
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
  });

  test("bounds ancestor traversal", async () => {
    const url = `${ROOT}${"child/".repeat(65)}file`;
    const { options, storage } = await fixture("wac", {}, "css", url);
    expect(await checkOwnerOnly(options)).toEqual(refusal("unknown"));
    expect(storage.head).toHaveBeenCalledTimes(128);
  });
});

// Review int3 A-4: the walk takes an optional signal.
describe("checkOwnerOnly signal", () => {
  test("passes the signal to every HEAD and read", async () => {
    const { options, storage } = await fixture();
    const { signal } = new AbortController();
    expect(await checkOwnerOnly({ ...options, signal })).toEqual({ private: true });
    for (const call of vi.mocked(storage.head).mock.calls)
      expect(call[1]).toMatchObject({ signal });
    expect(storage.read).toHaveBeenCalledWith(expect.any(String), { ...ACCEPT, signal });
  });
  test("rejects with the reason before any request when already aborted", async () => {
    const { options, storage } = await fixture();
    const reason = new Error("stopped");
    await expect(checkOwnerOnly({ ...options, signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    );
    expect(storage.head).not.toHaveBeenCalled();
  });
  test("rejects with the reason when a request stalls and ignores the signal", async () => {
    const { options, storage } = await fixture();
    vi.mocked(storage.read).mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = checkOwnerOnly({ ...options, signal: controller.signal });
    await vi.waitFor(() => expect(storage.read).toHaveBeenCalled());
    const reason = new Error("deadline");
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
  });
  test("reports an abort that a request turned into a refusal", async () => {
    const { options, storage } = await fixture();
    const controller = new AbortController();
    const reason = new Error("cancelled");
    vi.mocked(storage.read).mockImplementation(async () => {
      controller.abort(reason);
      throw reason;
    });
    await expect(checkOwnerOnly({ ...options, signal: controller.signal })).rejects.toBe(reason);
  });
});

describe("what a new member of a container would inherit (forNewMember)", () => {
  const Public = "acl:agentClass foaf:Agent";
  const inherited = wac(ROOT, undefined, undefined, "acl:default");
  // Community Solid Server's own root ACL for a new pod: anyone may list the root, nothing below it.
  const listed = `${wac(ROOT, Public, "acl:Read")} ${wac(ROOT)} ${inherited}`;
  const at = async (acl: string) => {
    const made = await fixture("wac", { [ROOT]: acl }, "css", ROOT);
    // The session signs only after a 401, so the public root shows no `allow`; its ACL does.
    headOf(made.storage, ROOT, { allow: null } as never);
    return made;
  };

  test("a publicly listed root that passes on only the owner's access is private for a new member", async () => {
    const { options } = await at(listed);
    expect(await checkOwnerOnly(options)).toMatchObject({
      private: false,
      reasons: [{ subject: "public", reason: "non-owner" }],
    });
    expect(await checkOwnerOnly({ ...options, forNewMember: true })).toEqual({ private: true });
  });

  test("checkOwnerOnlyAuto answers the same question", async () => {
    const { options } = await fixture("wac", { [ROOT]: listed }, "css", ROOT);
    expect((await checkOwnerOnlyAuto(options)).private).toBe(false);
    expect((await checkOwnerOnlyAuto({ ...options, forNewMember: true })).private).toBe(true);
    const passedOn = await fixture(
      "wac",
      { [ROOT]: `${listed} ${wac(ROOT, Public, "acl:Read", "acl:default")}` },
      "css",
      ROOT,
    );
    expect((await checkOwnerOnlyAuto({ ...passedOn.options, forNewMember: true })).private).toBe(
      false,
    );
  });

  test("public access that is passed on is still reported", async () => {
    const { options } = await at(`${listed} ${wac(ROOT, Public, "acl:Read", "acl:default")}`);
    expect(await checkOwnerOnly({ ...options, forNewMember: true })).toEqual({
      private: false,
      reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
    });
  });

  test("nothing passed on, no evidence of WAC, or a url that is no container is never private", async () => {
    const nothing = await at(wac(ROOT));
    expect(await checkOwnerOnly({ ...nothing.options, forNewMember: true })).toEqual(
      refusal("unknown"),
    );
    const silent = await at(listed);
    headOf(silent.storage, silent.endpoints.get(ROOT) as string, { allow: null } as never);
    expect(await checkOwnerOnly({ ...silent.options, forNewMember: true })).toEqual(
      refusal("no-wac-evidence"),
    );
    const file = await fixture("wac", {
      [FILE]: `${wac(FILE)} ${wac(FILE, undefined, undefined, "acl:default")}`,
    });
    expect(await checkOwnerOnly({ ...file.options, forNewMember: true })).toEqual(
      refusal("unknown"),
    );
  });

  test.each([
    ["everyone", Public, "public"],
    ["a named agent", "acl:agent <https://bob.example/#me>", "agent"],
  ])("Control over the container alone counts, because %s could then change what is passed on", async (_who, who, subject) => {
    const { options } = await at(`${listed} ${wac(ROOT, who, "acl:Control")}`);
    expect(await checkOwnerOnly({ ...options, forNewMember: true })).toMatchObject({
      private: false,
      reasons: [{ subject, reason: "non-owner" }],
    });
  });

  test("a resource governed by such a container's rules is not private either", async () => {
    const { options } = await fixture("wac", {
      [ROOT]: `${wac(ROOT, Public, "acl:Read, acl:Control")} ${inherited}`,
    });
    expect(await checkOwnerOnly(options)).toMatchObject({
      private: false,
      reasons: [{ subject: "public", modes: ["control"] }],
    });
  });

  test("evidence from the access document counts only for a new member", async () => {
    const { options } = await at(`${wac(ROOT)} ${inherited}`);
    expect(await checkOwnerOnly(options)).toEqual(refusal("no-wac-evidence"));
    expect(await checkOwnerOnly({ ...options, forNewMember: true })).toEqual({ private: true });
  });

  describe("ACP", () => {
    const acr = (scoped: string, member: string | undefined) =>
      `${acp(ROOT, "ess", scoped)}${
        member === undefined
          ? ""
          : `
        <> acp:memberAccessControl <#mc>. <#mc> acp:apply <#mp>.
        <#mp> acp:allow acp:Read; acp:allOf <#mm>. <#mm> ${member}.`
      }`;
    const ess = async (member: string | undefined, scoped = "acp:agent acp:PublicAgent") => {
      const { options } = await fixture("acp", { [ROOT]: acr(scoped, member) }, "ess", ROOT);
      return checkOwnerOnly({ ...options, forNewMember: true });
    };

    test("ESS: only member policies count", async () => {
      expect(await ess(`acp:agent <${OWNER}>`)).toEqual({ private: true });
      expect(await ess("acp:agent acp:PublicAgent")).toMatchObject({
        private: false,
        reasons: [{ subject: "public" }],
      });
      expect(await ess(undefined)).toEqual(refusal("unknown"));
    });

    test("ESS: a folder's own member policies are enough when the root passes nothing on", async () => {
      const own = acr(`acp:agent <${OWNER}>`, `acp:agent <${OWNER}>`);
      const { options } = await fixture(
        "acp",
        { [FOLDER]: own.replace(`<${ROOT}>`, `<${FOLDER}>`) },
        "ess",
        FOLDER,
      );
      expect(await checkOwnerOnly({ ...options, forNewMember: true })).toEqual({ private: true });
    });

    test("CSS: only member policies count, as for a stock pod whose root is publicly listed", async () => {
      const root = (member: string) => `${acp(ROOT, "css", "acp:agent acp:PublicAgent")}
        <> acp:memberAccessControl <#mc>. <#mc> acp:apply <#mp>.
        <#mp> acp:allow acl:Read; acp:allOf <#mm>. <#mm> ${member}.`;
      const css = async (member: string) => {
        const { options } = await fixture("acp", { [ROOT]: root(member) }, "css", ROOT);
        return options;
      };
      const stock = await css(`acp:agent <${OWNER}>`);
      expect(await checkOwnerOnly(stock)).toMatchObject({ private: false });
      expect(await checkOwnerOnly({ ...stock, forNewMember: true })).toEqual({ private: true });
      const open = await css("acp:agent acp:PublicAgent");
      expect(await checkOwnerOnly({ ...open, forNewMember: true })).toMatchObject({
        private: false,
        reasons: [{ subject: "public", reason: "non-owner" }],
      });
    });
  });
});

describe("a CSS-dialect ACP resource without its own access document", () => {
  const passesOn = (member: string) =>
    acp(ROOT, "css", member, "acl:Read, acl:Write, acl:Control", "acp:memberAccessControl");

  test("has the member rules of the folders above it, and only those", async () => {
    const { options } = await fixture("acp", {
      [ROOT]: passesOn(`acp:agent <${OWNER}>`),
      [FOLDER]: undefined,
      [FILE]: undefined,
    });
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
    delete options.acpDialect;
    expect(await checkOwnerOnly(options)).toEqual({ private: true });
    const shared = await fixture("acp", {
      [ROOT]: passesOn(`acp:agent <${BOB}>`),
      [FOLDER]: undefined,
      [FILE]: undefined,
    });
    expect(await checkOwnerOnly(shared.options)).toMatchObject({ private: false });
  });

  test("refuses when no document exists up to the root, or the dialect is ESS", async () => {
    const none = { [ROOT]: undefined, [FOLDER]: undefined, [FILE]: undefined };
    expect(await checkOwnerOnly((await fixture("acp", none)).options)).toEqual(refusal("unknown"));
    const ess = await fixture("acp", { [FILE]: undefined }, "ess");
    expect(await checkOwnerOnly(ess.options)).toEqual(refusal("unknown"));
  });
});

// A Community Solid Server with ACP and a public root gives everyone Read, Write and Control over everything
// below the server's root, pods included. The check used to stop at the pod and answer private.
describe("rules above a CSS-dialect ACP pod", () => {
  const answering = (status: number) =>
    vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status }));

  test.each([
    [401, { private: true }],
    [403, { private: true }],
    [404, "public"],
    [200, "public"],
    [500, "unknown"],
    [302, "unknown"],
  ])("a name that does not exist answers the public %i", async (status, expected) => {
    const { options } = await fixture("acp", { [FILE]: acp(FILE, "css") });
    const publicFetch = answering(status);
    const verdict =
      expected === "public"
        ? {
            private: false,
            reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
          }
        : expected === "unknown"
          ? refusal("unknown")
          : expected;
    expect(await checkOwnerOnly({ ...options, publicFetch })).toEqual(verdict);
    expect(publicFetch).toHaveBeenCalledOnce();
    const [url, init] = publicFetch.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/^https:\/\/pod\.example\/alice\/[0-9a-f-]{36}$/);
    expect(init).toMatchObject({ method: "HEAD", credentials: "omit", redirect: "manual" });
  });

  test("an unreachable server refuses, and an aborted check rejects", async () => {
    const { options } = await fixture("acp", { [FILE]: acp(FILE, "css") });
    const failing = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await checkOwnerOnly({ ...options, publicFetch: failing })).toEqual(refusal("unknown"));
    const controller = new AbortController();
    const publicFetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
      expect(init?.signal).toBe(controller.signal);
      controller.abort(new Error("stop"));
      return new Response(null, { status: 401 });
    });
    await expect(
      checkOwnerOnly({ ...options, publicFetch, signal: controller.signal }),
    ).rejects.toThrow("stop");
  });

  test("is asked once per sweep, and never about a non-owner grant, WAC or ESS", async () => {
    const publicFetch = answering(401);
    const { options } = await fixture("acp", { [FILE]: acp(FILE, "css") });
    const sweep = createOwnerOnlySweep();
    for (const url of [FILE, FOLDER])
      expect((await checkOwnerOnly({ ...options, url, sweep, publicFetch })).private).toBe(true);
    expect(publicFetch).toHaveBeenCalledOnce();
    publicFetch.mockClear();
    const shared = await fixture("acp", { [FILE]: acp(FILE, "css", `acp:agent <${BOB}>`) });
    await checkOwnerOnly({ ...shared.options, publicFetch });
    await checkOwnerOnly({ ...(await fixture()).options, publicFetch });
    const ess = await fixture("acp", { [FILE]: acp(FILE, "ess") }, "ess");
    await checkOwnerOnly({ ...ess.options, publicFetch });
    expect(publicFetch).not.toHaveBeenCalled();
  });

  // CSS answers the public 401 here whatever the folders above give to signed-in accounts, so a
  // server root open to every account (acp:AuthenticatedAgent) used to look closed.
  describe("asked as the signed-in owner", () => {
    const asking = (answer: Awaited<ReturnType<SignedInAbove>>) =>
      vi.fn<SignedInAbove>(async () => answer);
    const css = () => fixture("acp", { [FILE]: acp(FILE, "css") });

    test.each([
      ["closed", { private: true }],
      ["open", refusal("unknown")],
      ["unknown", refusal("unknown")],
      ["none", refusal("unknown")],
      [undefined, refusal("unknown")],
    ] as const)("%s", async (answer, expected) => {
      const { options } = await css();
      const signedInAbove = asking(answer);
      const { signal } = new AbortController();
      const asked = { ...options, publicFetch: answering(401), signedInAbove, signal };
      expect(await checkOwnerOnly(asked)).toEqual(expected);
      expect(signedInAbove.mock.calls).toEqual([[ROOT, signal]]);
      const auto = await checkOwnerOnlyAuto(asked);
      expect(auto).toMatchObject({ ...expected, detected: { model: "acp", dialect: "css" } });
    });

    test("a session that lacks the call refuses, wired as documented", async () => {
      const { options } = await css();
      const auth: { accessAboveStorage?(): Promise<"closed"> } = {};
      const asked = {
        ...options,
        publicFetch: answering(401),
        signedInAbove: () => auth.accessAboveStorage?.(),
      };
      expect(await checkOwnerOnly(asked)).toEqual(refusal("unknown"));
    });

    test("without the option the answer is the public's alone", async () => {
      const { options } = await css();
      expect(await checkOwnerOnly({ ...options, publicFetch: answering(401) })).toEqual({
        private: true,
      });
    });

    test("is not asked once the public's own request says no", async () => {
      const { options } = await css();
      const signedInAbove = asking("closed");
      for (const status of [404, 500])
        expect(
          (await checkOwnerOnly({ ...options, publicFetch: answering(status), signedInAbove }))
            .private,
        ).toBe(false);
      expect(signedInAbove).not.toHaveBeenCalled();
    });

    test("a failure refuses, and an aborted check rejects", async () => {
      const { options } = await css();
      const publicFetch = answering(401);
      const failing = vi.fn<SignedInAbove>(() => Promise.reject(new Error("offline")));
      expect(await checkOwnerOnly({ ...options, publicFetch, signedInAbove: failing })).toEqual(
        refusal("unknown"),
      );
      const controller = new AbortController();
      const never = vi.fn<SignedInAbove>(() => {
        controller.abort(new Error("stop"));
        return new Promise(() => {});
      });
      await expect(
        checkOwnerOnly({
          ...options,
          publicFetch,
          signedInAbove: never,
          signal: controller.signal,
        }),
      ).rejects.toThrow("stop");
    });

    test("is asked once per sweep, and never answered by a check that did not ask", async () => {
      const { options } = await css();
      const publicFetch = answering(401);
      const sweep = createOwnerOnlySweep();
      const signedInAbove = asking("open");
      expect((await checkOwnerOnly({ ...options, sweep, publicFetch })).private).toBe(true);
      for (const url of [FILE, FOLDER])
        expect(
          (await checkOwnerOnly({ ...options, url, sweep, publicFetch, signedInAbove })).private,
        ).toBe(false);
      expect(signedInAbove).toHaveBeenCalledOnce();
    });

    test("is never asked about WAC, ESS or a non-owner grant", async () => {
      const signedInAbove = asking("open");
      const publicFetch = answering(401);
      const wac = await fixture();
      expect((await checkOwnerOnly({ ...wac.options, publicFetch, signedInAbove })).private).toBe(
        true,
      );
      const ess = await fixture("acp", { [FILE]: acp(FILE, "ess") }, "ess");
      await checkOwnerOnly({ ...ess.options, publicFetch, signedInAbove });
      const bob = await fixture("acp", { [FILE]: acp(FILE, "css", `acp:agent <${BOB}>`) });
      await checkOwnerOnly({ ...bob.options, publicFetch, signedInAbove });
      expect(signedInAbove).not.toHaveBeenCalled();
    });

    test("nothing is asked about a pod at its origin's root", async () => {
      const publicFetch = answering(404);
      const signedInAbove = asking("open");
      expect(await fromAbove("https://alice.example/", publicFetch, signedInAbove, undefined)).toBe(
        "closed",
      );
      expect(publicFetch).not.toHaveBeenCalled();
      expect(signedInAbove).not.toHaveBeenCalled();
    });

    test("decides for a copy's destination too", async () => {
      const { options } = await css();
      const within = (answer: "closed" | "open") =>
        checkAudienceWithin({
          storage: options.storage,
          source: FILE,
          destination: FILE,
          ownerWebId: OWNER,
          acpDialect: "css",
          publicFetch: answering(401),
          signedInAbove: asking(answer),
        });
      expect(await within("closed")).toEqual({ within: true });
      expect(await within("open")).toEqual({ within: false, reason: "undecided" });
    });
  });
});
