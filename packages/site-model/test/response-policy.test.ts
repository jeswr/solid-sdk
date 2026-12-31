// AUTHORED-BY Claude Opus 5.6
// Response policies and session checks in the stored model. Every value is invented.
import { readFileSync } from "node:fs";
import type { Quad } from "@rdfjs/types";
import env from "@zazuko/env-node";
import { Parser, Writer } from "n3";
import SHACLValidator from "rdf-validate-shacl";
import { describe, expect, it } from "vitest";
import { entities } from "../src/generated/model.js";
import {
  canonicalSiteModel,
  type EffectCheck,
  type Operation,
  type ResponsePolicy,
  readSiteModel,
  type SessionCheck,
  type SiteModel,
  SiteModelError,
  validateSiteModel,
  writeSiteModel,
} from "../src/index.js";
import { addToCart, checkout, model, S, search, viewProduct, X } from "./fixtures.js";

const DONE = "https://jeswr.org/ns/site-action#Completed";
const PAID = "https://jeswr.org/ns/site-action#Payment";
const HASH = "ab".repeat(32);

const created: ResponsePolicy = {
  createdLocationPattern: "/orders/{id}",
  errorLocationPatterns: ["/checkout", "/basket"],
  completionOnly: false,
  inputEvidence: { input: "cart", property: `${S}orderNumber` },
  redirectCount: 1,
  finalStatus: 200,
  extraction: {
    format: "html",
    itemType: `${S}Order`,
    fields: [{ property: `${S}orderNumber`, path: ".order-number" }],
  },
  readBack: {
    operation: viewProduct.id,
    bind: { slug: { identity: true } },
    identityPattern: "/orders/{id}",
    identityAliases: ["/o/{id}", "/account/orders/{id}"],
  },
  success: { format: "html", selector: ".flash", attribute: "data-state", value: "ok" },
};

const session: SessionCheck = {
  operation: search.id,
  bind: { q: { value: "trail" } },
  signature: { status: 200, contentType: "application/json", structure: HASH },
  anonymous: {
    refusal: "login-redirect",
    loginRoutes: ["/login", "/account/login"],
    route: "/login",
    verifiedRoutes: [
      { route: "/login", url: "https://shop.test/login?next=%2Fme" },
      {
        route: "/account/login",
        url: "https://shop.test/account/login",
        requested: "https://shop.test/me",
        via: "https://shop.test/login",
      },
    ],
  },
};

const effect: EffectCheck = {
  operation: search.id,
  bind: { q: { input: "sku" }, page: { value: "1" } },
  identityInput: "sku",
  identityPattern: "/p/{id}",
  identityAliases: ["/product/{id}"],
  changes: [
    { input: "quantity", property: `${S}orderQuantity`, mode: "delta" },
    {
      input: "quantity",
      property: `${S}price`,
      format: { prefix: "£ ", suffix: "", scale: 2 },
    },
  ],
  displaySlug: true,
  notFound: { status: 404, contentType: "text/html", structure: HASH },
  liveness: session,
  scopeConstants: [
    { location: "query", name: "store", value: "1" },
    { location: "header", name: "X-Store", value: "" },
  ],
  constantChanges: [{ name: "visible", value: "1", property: `${S}availability` }],
};

const withPolicies = (cart?: ResponsePolicy, pay?: ResponsePolicy): SiteModel => ({
  ...model,
  operations: model.operations.map((op): Operation => {
    if (op.id === addToCart.id && cart) return { ...op, writeResponse: cart };
    if (op.id === checkout.id && pay) return { ...op, writeResponse: pay };
    return op;
  }),
});

const full = withPolicies(
  { createdLocationPattern: "/cart", completionOnly: true, verification: effect },
  created,
);
const roundTrip = async (m: SiteModel) => readSiteModel(await writeSiteModel(m));

describe("response policies in the stored model", () => {
  it("the fixture is structurally valid", () => {
    expect(validateSiteModel(full)).toEqual([]);
  });

  it("reads back everything that was written", async () => {
    const back = await roundTrip(full);
    expect(back).toEqual(canonicalSiteModel(full));
    const policies = back.operations.flatMap((op) => op.writeResponse ?? []);
    expect(policies).toHaveLength(2);
    // Only the order of addresses that have no order changes.
    expect(policies[0]?.verification).toEqual({
      ...effect,
      liveness: {
        ...session,
        anonymous: { ...session.anonymous, loginRoutes: ["/account/login", "/login"] },
      },
    });
    expect(policies[1]).toEqual({
      ...created,
      errorLocationPatterns: ["/basket", "/checkout"],
      readBack: { ...created.readBack, identityAliases: ["/account/orders/{id}", "/o/{id}"] },
    });
  });

  it("is a fixed point, and leaves a model without policies as it was", async () => {
    const ttl = await writeSiteModel(full);
    expect(await writeSiteModel(readSiteModel(ttl))).toBe(ttl);
    expect(await writeSiteModel(model)).not.toContain("sab:responsePolicy");
  });

  it.each<[string, ResponsePolicy]>([
    ["only a location", { createdLocationPattern: "/orders/{id}" }],
    [
      "a JSON marker",
      { createdLocationPattern: "/x", success: { format: "json", path: "/ok", value: "" } },
    ],
    [
      "an HTML marker without a value",
      { createdLocationPattern: "/x", success: { format: "html", selector: ".done" } },
    ],
    [
      "a check without changes, bindings or login routes",
      {
        createdLocationPattern: "/x",
        verification: {
          operation: search.id,
          bind: {},
          identityInput: "sku",
          identityPattern: "/p/{id}",
          changes: [],
          liveness: {
            ...session,
            bind: {},
            anonymous: { refusal: "authentication-status", loginRoutes: [] },
          },
        },
      },
    ],
  ])("keeps %s", async (_name, policy) => {
    const m = withPolicies(policy);
    expect(await roundTrip(m)).toEqual(m);
  });

  it("drops an empty optional list", async () => {
    const m = withPolicies({
      createdLocationPattern: "/x",
      errorLocationPatterns: [],
      verification: {
        ...effect,
        identityAliases: [],
        scopeConstants: [],
        constantChanges: [],
        liveness: {
          ...session,
          anonymous: { ...session.anonymous, verifiedRoutes: [] },
        },
      },
    });
    const back = await roundTrip(m);
    expect(back).toEqual(canonicalSiteModel(m));
    const policy = back.operations.find((op) => op.id === addToCart.id)?.writeResponse;
    expect(policy).not.toHaveProperty("errorLocationPatterns");
    expect(policy?.verification).not.toHaveProperty("scopeConstants");
    expect(policy?.verification?.liveness?.anonymous).not.toHaveProperty("verifiedRoutes");
  });

  it("a binding may have any name", async () => {
    const bind = JSON.parse('{"__proto__": {"value": "1"}, "constructor": {"input": "sku"}}');
    const m = withPolicies({
      createdLocationPattern: "/x",
      readBack: { operation: search.id, bind, identityPattern: "/p/{id}" },
    });
    const back = await roundTrip(m);
    const read = back.operations.find((op) => op.id === addToCart.id)?.writeResponse?.readBack;
    expect(Object.entries(read?.bind ?? {}).sort()).toEqual([
      ["__proto__", { value: "1" }],
      ["constructor", { input: "sku" }],
    ]);
  });
});

describe("a stored policy that says something else is refused", () => {
  const edit = async (from: string | RegExp, to: string) => {
    const ttl = await writeSiteModel(full);
    const changed = ttl.replace(from, to);
    expect(changed).not.toBe(ttl);
    return () => readSiteModel(changed);
  };

  it.each<[string, string | RegExp, string, RegExp]>([
    ["an unknown refusal", '"login-redirect"', '"logged-out"', /not a valid Refusal/],
    ["a session check without its refusal", /\n\s*sab:refusal <[^>]*>;/, "", /not a valid Session/],
    [
      "an identity with a value",
      '"identity"',
      '"identity"; schema:value "7"',
      /not a valid ResponseBinding/,
    ],
    [
      "an input without a name",
      'schema:value "sku"',
      'sab:format "x"',
      /not a valid ResponseBinding/,
    ],
    ["half a number format", /\n\s*sab:numberSuffix "";/, "", /not a valid InputChange/],
    [
      "a success marker of the other kind",
      'sab:format "html";\n    sab:selectorPath ".flash"',
      'sab:format "json";\n    sab:selectorPath ".flash"',
      /not a valid SuccessMarker/,
    ],
    ["a missing item that answers 200", /sab:statusCode 404/, "sab:statusCode 200", /404 or 410/],
  ])("%s", async (_name, from, to, message) => {
    const read = await edit(from, to);
    expect(read).toThrow(SiteModelError);
    expect(read).toThrow(message);
  });

  it("a session check only takes constants", async () => {
    const ttl = await writeSiteModel(full);
    const at = ttl.indexOf(".effect.session.bind.0> a sab:ResponseBinding");
    const changed =
      ttl.slice(0, at) +
      ttl.slice(at).replace('sab:bindingKind "value"', 'sab:bindingKind "input"');
    expect(at).toBeGreaterThan(0);
    expect(() => readSiteModel(changed)).toThrow(/can't be a binding of kind input/);
  });
});

describe("validateSiteModel on response policies", () => {
  const problems = (cart: ResponsePolicy) =>
    validateSiteModel(withPolicies(cart)).map((p) => `${p.path}: ${p.message}`);
  const at = `operations[${model.operations.findIndex((op) => op.id === addToCart.id)}].writeResponse`;
  const check = (over: Partial<EffectCheck>): ResponsePolicy => ({
    createdLocationPattern: "/x",
    verification: { ...effect, ...over },
  });
  const anonymous = (over: Partial<SessionCheck["anonymous"]>) =>
    check({ liveness: { ...session, anonymous: { ...session.anonymous, ...over } } });

  it.each<[string, ResponsePolicy, string]>([
    ["an unknown read", check({ operation: "urn:x:none", bind: {} }), "verification.operation"],
    ["a write as the read", check({ operation: checkout.id, bind: {} }), "verification.operation"],
    ["a parameter the read lacks", check({ bind: { z: { value: "" } } }), "verification.bind.z"],
    ["an input the write lacks", check({ bind: { q: { input: "z" } } }), "verification.bind.q"],
    ["an unknown identity input", check({ identityInput: "z" }), "verification.identityInput"],
    [
      "a pattern without an identity",
      check({ identityPattern: "/p/7" }),
      "verification.identityPattern",
    ],
    [
      "a structure that is no hash",
      check({ notFound: { status: 404, contentType: "text/html", structure: "<html>" } }),
      "verification.notFound.structure",
    ],
    [
      "a redirect without login routes",
      anonymous({ loginRoutes: [], route: undefined, verifiedRoutes: undefined }),
      "verification.liveness.anonymous.loginRoutes",
    ],
    [
      "a route that wasn't learned",
      anonymous({ route: "/other" }),
      "verification.liveness.anonymous.route",
    ],
    [
      "a route on a refusal that leads nowhere",
      anonymous({ refusal: "login-page" }),
      "verification.liveness.anonymous.route",
    ],
    [
      "evidence for another route",
      anonymous({ verifiedRoutes: [{ route: "/other", url: "https://shop.test/other" }] }),
      "verification.liveness.anonymous.verifiedRoutes[0].route",
    ],
    [
      "an unknown input as evidence",
      { createdLocationPattern: "/x", inputEvidence: { input: "z", property: `${S}name` } },
      "inputEvidence.input",
    ],
  ])("%s", (_name, policy, where) => {
    const found = problems(policy);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`^${`${at}.${where}`.replace(/[[\].]/g, "\\$&")}: `));
  });

  it("a read has no policy", () => {
    const m: SiteModel = {
      ...model,
      flows: [],
      login: [],
      operations: [{ ...search, writeResponse: { createdLocationPattern: "/x" } }],
    };
    expect(validateSiteModel(m)).toEqual([
      { path: "operations[0].writeResponse", message: "a read has no response policy" },
    ]);
  });
});

describe("normative shapes", () => {
  const dataset = (quads: Quad[]) => {
    const ds = env.dataset();
    for (const q of quads) ds.add(q);
    return ds;
  };
  const shapes = dataset(
    new Parser().parse(readFileSync(new URL("../site-action.shacl.ttl", import.meta.url), "utf8")),
  );
  const validate = async (ttl: string) =>
    new SHACLValidator(shapes, { factory: env }).validate(dataset(new Parser().parse(ttl)));

  it("a written policy conforms", async () => {
    const report = await validate(await writeSiteModel(full));
    expect(report.results.map((r) => `${r.focusNode?.value} ${r.path?.value ?? ""}`)).toEqual([]);
    expect(report.conforms).toBe(true);
  });

  it.each<[string, string | RegExp, string]>([
    ["a structure that is no hash", HASH, "page text"],
    ["an identity with a value", '"identity"', '"identity"; schema:value "7"'],
    ["half a number format", /\n\s*sab:numberSuffix "";/, ""],
    ["a session check without its refusal", /\n\s*sab:refusal <[^>]*>;/, ""],
    ["a success marker without a place", /\n\s*sab:selectorPath ".flash";/, ""],
  ])("rejects %s", async (_name, from, to) => {
    const ttl = await writeSiteModel(full);
    const changed = ttl.replace(from, to);
    expect(changed).not.toBe(ttl);
    expect((await validate(changed)).conforms).toBe(false);
  });

  it("writes only terms that the vocabulary defines", async () => {
    const quads = new Parser().parse(await writeSiteModel(full));
    const defined = new Set(
      new Parser()
        .parse(readFileSync(new URL("../site-action.ttl", import.meta.url), "utf8"))
        .map((q) => q.subject.value),
    );
    const used = quads
      .flatMap((q) => [q.predicate.value, q.object.value])
      .filter((iri) => iri.startsWith("https://jeswr.org/ns/site-action#"));
    expect(used.filter((iri) => !defined.has(iri))).toEqual([]);
    expect(new Writer().quadsToString(quads)).toContain(X);
  });
});

describe("the generated model checks what belongs together", () => {
  it.each<[string, Parameters<typeof entities.ActionOutcome.build>[1]]>([
    ["a paid outcome without its amount", { status: DONE, effect: PAID, target: "Pay" }],
    [
      "a paid outcome without a currency code",
      { status: DONE, effect: PAID, target: "Pay", amount: 20, currency: "pounds" },
    ],
  ])("refuses %s", (_name, data) => {
    expect(() => entities.ActionOutcome.build("https://shop.test/outcome", data)).toThrow(
      TypeError,
    );
  });

  it("writes a paid outcome that is complete", () => {
    const data = {
      status: DONE,
      effect: PAID,
      target: "Pay",
      amount: 20,
      currency: "GBP",
    } as const;
    const store = entities.ActionOutcome.build("https://shop.test/outcome", data);
    expect(entities.ActionOutcome.parse("https://shop.test/outcome", store)).toMatchObject(data);
  });
});
