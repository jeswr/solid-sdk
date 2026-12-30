// AUTHORED-BY Claude Opus 5.6
// Regression tests for the executor's session, approval, money and evidence boundaries.
import type { Extraction, Flow, Operation, Parameter, SiteModel } from "@jeswr/site-model";
import { parseActionRequest } from "@jeswr/site-model";
import { describe, expect, it, vi } from "vitest";
import { compileOperation } from "../src/compile.js";
import { type Cookie, InMemorySessions } from "../src/cookies.js";
import { effectChangesMatch } from "../src/effect-verification.js";
import { createExecutor, type ExecutorOptions } from "../src/executor.js";
import { extract } from "../src/extract.js";
import { approvalFor, createApprovalGate, type Gate, moneyFields } from "../src/gate.js";
import {
  isLoginDocument,
  livenessSignature,
  loginRoute,
  refusalEvidence,
  refusalTarget,
} from "../src/liveness.js";
import {
  jsonFailure,
  notFoundSignature,
  reportsSessionEnd,
  responsePageError,
} from "../src/response-evidence.js";
import { secretRedactor } from "../src/secrets.js";
import { assertSelectionFilters } from "../src/selection.js";
import { validateWriteResponsePolicy, type WriteResponsePolicy } from "../src/write-response.js";

const O = "https://shop.test";
const S = "https://schema.org/";
const X = "http://www.w3.org/2001/XMLSchema#";
const FORM = "application/x-www-form-urlencoded" as const;
type Fetch = NonNullable<ExecutorOptions["fetch"]>;
type Csrf = NonNullable<Operation["csrf"]>[number];

const provenance = {
  derivedFrom: [],
  learnedAt: "2026-12-29T00:00:00Z",
  method: "manual" as const,
  confidence: 1,
};
const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("fixture value missing");
  return value;
};
const param = (name: string, path: string[], extra: Partial<Parameter> = {}): Parameter => ({
  name,
  path: path.map((p) => S + p),
  range: `${X}string`,
  required: true,
  location: "body",
  ...extra,
});
const cookie = (name: string, value: string, extra: Partial<Cookie> = {}): Cookie => ({
  name,
  value,
  domain: "shop.test",
  path: "/",
  secure: true,
  httpOnly: false,
  ...extra,
});
const html = (body: string, headers: [string, string][] = []) =>
  new Response(body, { headers: [["content-type", "text/html"], ...headers] });
const model = (operations: Operation[], extra: Partial<SiteModel> = {}): SiteModel => ({
  id: "urn:model",
  site: O,
  version: "1",
  generatedAt: "2026-12-29",
  operations,
  flows: [],
  ...extra,
});

const tokenRule = (name = "csrf_token"): Csrf => ({
  source: {
    kind: "html",
    urlTemplate: `${O}/form`,
    selector: "input[name=token]",
    attribute: "value",
  },
  target: { kind: "form", name },
});
const post: Operation = {
  id: "urn:post",
  actionType: `${S}CreateAction`,
  label: "Create note",
  effect: "reversible-write",
  session: "none",
  provenance,
  inputs: [param("title", ["name"], { default: "Example note" })],
  request: { method: "POST", urlTemplate: `${O}/notes`, contentType: FORM },
};
const create = parseActionRequest(`@prefix schema: <${S}>. [] a schema:CreateAction.`);

/** One write, a session holding `cookies`, and a transport. */
function writer(
  operation: Operation,
  fetch: Fetch,
  cookies: Cookie[] = [],
  gate: Gate = createApprovalGate(),
) {
  const sessions = new InMemorySessions();
  if (cookies.length) sessions.set(O, undefined, { cookies });
  const transport = vi.fn<Fetch>(fetch);
  return {
    sessions,
    transport,
    writes: () => transport.mock.calls.filter(([, init]) => init?.method === "POST"),
    executor: createExecutor({ model: model([operation]), sessions, gate, fetch: transport }),
  };
}

describe("the approved session", () => {
  const cookies = [cookie("session", "fixture-secret-one")];
  const tokenPage = (setCookie?: string) =>
    html(
      '<input name="token" value="fixture-token">',
      setCookie ? [["set-cookie", setCookie]] : [],
    );

  it("asks again when preparing the write changed the session, then sends it once", async () => {
    const gate = createApprovalGate();
    let page = 0;
    const f = writer(
      { ...post, csrf: [tokenRule()] },
      async (_url, init) =>
        init?.method === "POST"
          ? new Response(null, { status: 204 })
          : tokenPage(++page === 1 ? "session=fixture-secret-new; Path=/; Secure" : undefined),
      cookies,
      gate,
    );
    const first = await f.executor.execute(create);
    gate.approve(must(first.approval).id);
    const second = await f.executor.execute(create, { approvalId: must(first.approval).id });
    expect(second.status, second.error).toBe("needs-approval");
    expect(second.committed).toEqual([]);
    expect(f.writes()).toHaveLength(0);
    expect(must(second.approval).id).not.toBe(must(first.approval).id);
    expect(must(second.approval).digest).not.toBe(must(first.approval).digest);
    // A token is never kept: it is fetched again for the newly approved session.
    gate.approve(must(second.approval).id);
    const third = await f.executor.execute(create, { approvalId: must(second.approval).id });
    expect(third.status, third.error).toBe("done");
    expect(page).toBe(2);
    expect(f.writes()).toHaveLength(1);
    const headers = new Headers(f.writes()[0]?.[1]?.headers);
    expect(headers.get("cookie")).toBe("session=fixture-secret-new");
  });

  it("gives up when every preparation changes the session", async () => {
    const gate = createApprovalGate();
    let page = 0;
    const f = writer(
      { ...post, csrf: [tokenRule()] },
      async () => tokenPage(`session=fixture-secret-new-${++page}; Path=/; Secure`),
      cookies,
      gate,
    );
    let result = await f.executor.execute(create);
    for (let i = 0; i < 2; i++) {
      gate.approve(must(result.approval).id);
      result = await f.executor.execute(create, { approvalId: must(result.approval).id });
    }
    expect(result.status).toBe("error");
    expect(result.error).toContain("session keeps changing");
    expect(f.writes()).toHaveLength(0);
  });

  it("does not send an approved write after the session expired", async () => {
    let time = Date.parse("2026-12-29T12:00:00Z");
    const sessions = new InMemorySessions();
    sessions.set(O, undefined, {
      cookies: [cookie("session", "fixture-secret-one", { expires: time / 1000 + 60 })],
    });
    const gate = createApprovalGate();
    const transport = vi.fn<Fetch>(async () => new Response(null, { status: 204 }));
    const executor = createExecutor({
      model: model([{ ...post, session: "signed-in" }]),
      sessions,
      gate,
      fetch: transport,
      now: () => new Date(time),
    });
    const { id } = must((await executor.execute(create)).approval);
    gate.approve(id);
    time += 120_000;
    expect((await executor.execute(create, { approvalId: id })).errorKind).toBe("no-session");
    expect(transport).not.toHaveBeenCalled();
  });

  it("does not send an approved write as a visitor's when its cookie expires", async () => {
    const start = Date.now();
    let sent = 0;
    for (let at = 1; at <= 40; at++) {
      let looks = Number.NEGATIVE_INFINITY;
      const sessions = new InMemorySessions();
      sessions.set(O, undefined, {
        cookies: [cookie("session", "fixture-secret-one", { expires: start / 1000 + 60 })],
      });
      const gate = createApprovalGate();
      const transport = vi.fn<Fetch>(async () => new Response(null, { status: 204 }));
      const executor = createExecutor({
        model: model([post]),
        sessions,
        gate,
        fetch: transport,
        now: () => new Date(++looks >= at ? start + 120_000 : start),
      });
      const { id } = must((await executor.execute(create)).approval);
      gate.approve(id);
      looks = 0;
      await executor.execute(create, { approvalId: id });
      for (const [, init] of transport.mock.calls) {
        sent++;
        expect(new Headers(init?.headers).get("cookie"), `after look ${at}`).toBe(
          "session=fixture-secret-one",
        );
      }
    }
    expect(sent).toBeGreaterThan(0);
  });

  it("does not send a signed-in write to an address that gets no credentials", async () => {
    const f = writer(
      { ...post, session: "signed-in" },
      async () => new Response(null, { status: 204 }),
      [cookie("session", "fixture-secret-one", { path: "/admin" })],
      { authorize: async () => ({ kind: "allow" }) },
    );
    expect((await f.executor.execute(create)).errorKind).toBe("no-session");
    expect(f.writes()).toHaveLength(0);
  });

  it("prepares again when a page set a cookie of any kind", async () => {
    const f = writer(
      { ...post, csrf: [tokenRule()] },
      async (_url, init) =>
        init?.method === "POST"
          ? new Response(null, { status: 204 })
          : tokenPage("theme=dark; Path=/; Secure; HttpOnly"),
      cookies,
      { authorize: async () => ({ kind: "allow" }) },
    );
    const result = await f.executor.execute(create);
    expect(result.status, result.error).toBe("done");
    // The first token belonged to a request with other cookies.
    expect(f.transport).toHaveBeenCalledTimes(3);
  });

  it.each<[string, string, Cookie[]]>([
    ["the same session again", "session=fixture-secret-one; Path=/; Secure", cookies],
    ["a cookie the model takes a token from", "form=fixture-rotated; Path=/; Secure", cookies],
    ["a load balancer's cookie", "AWSALB=fixture-rotated; Path=/; Secure", cookies],
    ["a cookie for another address", "session=fixture-other; Path=/portal; Secure", cookies],
    [
      "a renewed cookie for another address",
      "area=fixture-new; Path=/portal; Secure",
      [...cookies, cookie("area", "fixture-old", { path: "/portal" })],
    ],
  ])("sends the write when preparation only set %s", async (_name, setCookie, jar) => {
    const gate = createApprovalGate();
    const f = writer(
      {
        ...post,
        csrf: [
          tokenRule(),
          { source: { kind: "cookie", name: "form" }, target: { kind: "header", name: "x-form" } },
        ],
      },
      async (_url, init) =>
        init?.method === "POST" ? new Response(null, { status: 204 }) : tokenPage(setCookie),
      [...jar, cookie("form", "fixture-form")],
      gate,
    );
    const first = await f.executor.execute(create);
    gate.approve(must(first.approval).id);
    const result = await f.executor.execute(create, { approvalId: must(first.approval).id });
    expect(result.status, result.error).toBe("done");
    expect(f.writes()).toHaveLength(1);
  });

  it.each([
    ["opaque and HttpOnly", "u=fixture-other; Path=/; Secure; HttpOnly"],
    ["named like a request token", "xsrf-token=fixture-other; Path=/; Secure"],
    ["named like a preference", "theme=fixture-other; Path=/; Secure"],
  ])("asks again when preparation added a cookie that is %s", async (_name, setCookie) => {
    const gate = createApprovalGate();
    const f = writer(
      { ...post, csrf: [tokenRule()] },
      async (_url, init) =>
        init?.method === "POST" ? new Response(null, { status: 204 }) : tokenPage(setCookie),
      cookies,
      gate,
    );
    const first = await f.executor.execute(create);
    gate.approve(must(first.approval).id);
    const second = await f.executor.execute(create, { approvalId: must(first.approval).id });
    expect(second.status, second.error).toBe("needs-approval");
    expect(f.writes()).toHaveLength(0);
  });

  it("needs a sign-in cookie for a signed-in write, not any cookie", async () => {
    const run = async (jar: Cookie[], csrf: Csrf[] = []) => {
      const transport = vi.fn<Fetch>(async () => new Response(null, { status: 204 }));
      const sessions = new InMemorySessions();
      sessions.set(O, undefined, { cookies: jar });
      const result = await createExecutor({
        model: model([{ ...post, session: "signed-in", csrf }], {
          login: [{ method: "password", sessionCookies: ["acct"] }],
        }),
        sessions,
        gate: { authorize: async () => ({ kind: "allow" }) },
        fetch: transport,
      }).execute(create);
      return { status: result.status, errorKind: result.errorKind, sent: transport.mock.calls };
    };
    const guest = await run([
      cookie("acct", "first", { path: "/portal" }),
      cookie("theme", "dark"),
    ]);
    expect(guest.errorKind).toBe("no-session");
    expect(guest.sent).toHaveLength(0);
    // One cookie may be both the sign-in and the source of the request token.
    const both = await run(
      [cookie("acct", "first")],
      [{ source: { kind: "cookie", name: "acct" }, target: { kind: "form", name: "token" } }],
    );
    expect(both.status).toBe("done");
  });

  it("says so when no sign-in cookie is known", async () => {
    const f = writer(
      { ...post, session: "signed-in" },
      async () => new Response(null, { status: 204 }),
      [cookie("acct", "first")],
      { authorize: async () => ({ kind: "allow" }) },
    );
    const result = await f.executor.execute(create);
    expect(result.error).toContain("no cookie is known that signs in");
    expect(f.writes()).toHaveLength(0);
  });

  it("asks again when preparation replaced an account cookie of any name", async () => {
    const gate = createApprovalGate();
    const f = writer(
      { ...post, session: "signed-in", csrf: [tokenRule()] },
      async (_url, init) =>
        init?.method === "POST"
          ? new Response(null, { status: 204 })
          : tokenPage("acct=second; Path=/; Secure"),
      [cookie("acct", "first")],
      gate,
    );
    const first = await f.executor.execute(create);
    gate.approve(must(first.approval).id);
    const second = await f.executor.execute(create, { approvalId: must(first.approval).id });
    expect(second.status, second.error).toBe("needs-approval");
    expect(f.writes()).toHaveLength(0);
  });

  it("sends the header that was approved, not one prepared earlier", async () => {
    const properties = ["identifier", "price", "priceCurrency", "version"];
    const read: Operation = {
      ...post,
      id: "urn:read",
      label: "View product",
      actionType: `${S}ViewAction`,
      effect: "read",
      inputs: [],
      request: { method: "GET", urlTemplate: `${O}/products/42` },
      extraction: {
        format: "json",
        itemType: `${S}Product`,
        fields: properties.map((name) => ({ property: S + name, path: `/${name}` })),
      },
    };
    const write: Operation = {
      ...post,
      label: "Add to basket",
      csrf: [tokenRule()],
      inputs: [
        param("sku", ["object", "identifier"]),
        param("x-version", [], { location: "header" }),
      ],
    };
    const pay: Operation = { ...post, id: "urn:pay", effect: "payment", inputs: [] };
    const flow: Flow = {
      id: "urn:flow",
      actionType: `${S}BuyAction`,
      label: "Buy product",
      effect: "payment",
      provenance,
      inputs: [],
      steps: [
        { operation: read.id, bind: {} },
        {
          operation: write.id,
          bind: { sku: `$step0.${S}identifier`, "x-version": `$step0.${S}version` },
        },
        { operation: pay.id, bind: {} },
      ],
    };
    // The product's version changes once the session has.
    let version = "v1";
    const sent: (string | null)[] = [];
    const sessions = new InMemorySessions();
    sessions.set(O, undefined, { cookies });
    let asked = 0;
    const executor = createExecutor({
      model: model([read, write, pay], { flows: [flow] }),
      sessions,
      // Each write is asked for once, then allowed.
      gate: {
        authorize: async (req) =>
          req.effect === "read" || req.approvalId
            ? { kind: "allow" }
            : { kind: "ask", approval: approvalFor(req, `approval-${++asked}`) },
      },
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === "POST") {
          sent.push(new Headers(init.headers).get("x-version"));
          return new Response(null, { status: 204 });
        }
        if (pathname === "/form") return tokenPage("session=fixture-secret-two; Path=/; Secure");
        const jar = new Headers(init?.headers).get("cookie") ?? "";
        if (jar.includes("fixture-secret-two")) version = "v2";
        return Response.json({ identifier: "42", price: "5", priceCurrency: "GBP", version });
      },
    });
    const buy = parseActionRequest(`@prefix schema: <${S}>. [] a schema:BuyAction.`);
    let result = await executor.execute(buy);
    for (let i = 0; i < 6 && result.approval && !sent.length; i++)
      result = await executor.execute(buy, { approvalId: result.approval.id });
    expect(sent, result.error).toEqual(["v2"]);
  });

  it("sends a visitor's write in the visitor session its form started", async () => {
    const gate = createApprovalGate();
    const f = writer(
      { ...post, csrf: [tokenRule()] },
      async (_url, init) =>
        init?.method === "POST"
          ? new Response(null, { status: 204 })
          : tokenPage("session=fixture-visitor; Path=/; Secure"),
      [],
      gate,
    );
    const first = await f.executor.execute(create);
    gate.approve(must(first.approval).id);
    const result = await f.executor.execute(create, { approvalId: must(first.approval).id });
    expect(result.status, result.error).toBe("done");
  });
});

describe("request token targets", () => {
  it.each([
    ["multipart/form-data", 'note"title', "note%22title"],
    ["multipart/form-data", "note\ntitle", "note%0Atitle"],
    ["multipart/form-data", "note\r\ntitle", "note\ntitle"],
    [FORM, "note\ufffdtitle", "note\ud800title"],
  ] as const)("refuses a token target that names an approved %s field", async (contentType, name, target) => {
    const gate = createApprovalGate();
    const f = writer(
      {
        ...post,
        inputs: [{ ...must(post.inputs[0]), name: encodeURIComponent(name) }],
        request: { ...post.request, contentType },
        csrf: [tokenRule(target)],
      },
      async () => html('<input name="token" value="fixture-token">'),
      [],
      gate,
    );
    const first = await f.executor.execute(create);
    gate.approve(must(first.approval).id);
    const result = await f.executor.execute(create, { approvalId: must(first.approval).id });
    expect(result.error).toContain("CSRF target would overwrite an approved input");
    expect(f.transport).not.toHaveBeenCalled();
  });
});

describe("approval ids", () => {
  /** A host gate with one id per digest that remembers the person's answer. */
  const retaining = () => {
    const approved = new Set<string>();
    const gate: Gate = {
      authorize: async (req) => {
        if (req.effect === "read") return { kind: "allow" };
        const id = `approval-${req.digest}`;
        return req.approvalId === id && approved.has(id)
          ? { kind: "allow" }
          : { kind: "ask", approval: approvalFor(req, id) };
      },
    };
    return { gate, approved };
  };

  it("accepts an id for one write only, even when the gate issues it again", async () => {
    const { gate, approved } = retaining();
    const f = writer(post, async () => new Response(null, { status: 204 }), [], gate);
    const first = await f.executor.execute(create);
    const id = must(first.approval).id;
    approved.add(id);
    expect((await f.executor.execute(create, { approvalId: id })).status).toBe("done");
    const again = await f.executor.execute(create);
    expect(again.status).toBe("error");
    expect(again.errorKind).toBe("gate");
    const retry = await f.executor.execute(create, { approvalId: id });
    expect(retry.status).not.toBe("done");
    expect(f.writes()).toHaveLength(1);
  });

  it("refuses the id while the run that claimed it is still going", async () => {
    const { gate, approved } = retaining();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = writer(
      post,
      async () => {
        await held;
        return new Response(null, { status: 204 });
      },
      [],
      gate,
    );
    const id = must((await f.executor.execute(create)).approval).id;
    approved.add(id);
    const running = f.executor.execute(create, { approvalId: id });
    const beside = await f.executor.execute(create);
    expect(beside.status).toBe("error");
    release();
    expect((await running).status).toBe("done");
    expect(f.writes()).toHaveLength(1);
  });

  it("binds an id to the first request it was issued for", async () => {
    const approved = new Set<string>();
    const gate: Gate = {
      authorize: async (req) =>
        req.approvalId === "one" && approved.has("one")
          ? { kind: "allow" }
          : { kind: "ask", approval: approvalFor(req, "one") },
    };
    const f = writer(
      post,
      async () => new Response(null, { status: 204 }),
      [cookie("session", "fixture-secret-one")],
      gate,
    );
    expect((await f.executor.execute(create)).status).toBe("needs-approval");
    approved.add("one");
    f.sessions.set(O, undefined, { cookies: [cookie("session", "fixture-secret-two")] });
    for (let i = 0; i < 3; i++) {
      const retry = await f.executor.execute(create, { approvalId: "one" });
      expect(retry.status).not.toBe("done");
    }
    expect(f.writes()).toHaveLength(0);
  });

  it("does not let two runs claim an id that is issued again", async () => {
    const claims: (string | undefined)[] = [];
    const f = writer(post, async () => new Response(null, { status: 204 }), [], {
      authorize: async (req) => {
        claims.push(req.approvalId);
        return { kind: "ask", approval: approvalFor(req, "one") };
      },
    });
    await f.executor.execute(create);
    let going = true;
    const unanswered = f.executor.execute(create, { approvalId: "one" }).then((result) => {
      going = false;
      return result;
    });
    // Every moment of that run, also after it issued the id again.
    const beside: Promise<unknown>[] = [];
    while (going && beside.length < 5000) {
      beside.push(f.executor.execute(create, { approvalId: "one" }));
      await Promise.resolve();
    }
    expect((await unanswered).status).toBe("needs-approval");
    await Promise.all(beside);
    expect(beside.length).toBeGreaterThan(5);
    // One claim, and at most one more by a run that began when the first had just ended.
    expect(claims.filter((id) => id === "one").length).toBeLessThanOrEqual(2);
  });

  it("keeps an unanswered id usable", async () => {
    const { gate, approved } = retaining();
    const f = writer(post, async () => new Response(null, { status: 204 }), [], gate);
    const id = must((await f.executor.execute(create)).approval).id;
    const early = await f.executor.execute(create, { approvalId: id });
    expect(early.status, early.error).toBe("needs-approval");
    approved.add(id);
    expect((await f.executor.execute(create, { approvalId: id })).status).toBe("done");
  });
});

// ------------------------------------------------------------------ deletion evidence
const listing: Extraction = {
  format: "json",
  itemType: `${S}Product`,
  itemPath: "/items",
  fields: [{ property: `${S}identifier`, path: "/id" }],
};
const remove: Operation = {
  id: "urn:remove",
  label: "Delete example product",
  actionType: `${S}DeleteAction`,
  effect: "irreversible-write",
  session: "signed-in",
  provenance,
  inputs: [param("id", ["object", "identifier"], { location: "path", default: "73" })],
  request: { method: "POST", urlTemplate: `${O}/products/delete/{id}`, contentType: FORM },
};
const item: Operation = {
  ...remove,
  id: "urn:item",
  label: "Read example product",
  actionType: `${S}ViewAction`,
  effect: "read",
  inputs: [param("id", [], { location: "path" })],
  request: { method: "GET", urlTemplate: `${O}/products/{id}` },
  extraction: {
    format: "json",
    itemType: `${S}Product`,
    fields: [
      { property: `${S}identifier`, path: "/id" },
      { property: `${S}url`, path: "/url", datatype: "iri" },
    ],
  },
};
const list: Operation = {
  ...item,
  id: "urn:list",
  label: "List example products",
  inputs: [],
  request: { method: "GET", urlTemplate: `${O}/listing` },
  extraction: listing,
};
const rows = { sessionExpired: false, loginUrl: "", items: [{ id: "80" }] };

/** Run an approved deletion whose item is gone afterwards; `site` answers the listing. */
async function deletion(
  site: (cookies: string) => Response,
  anonymous: Record<string, unknown> = {
    refusal: "login-redirect",
    loginRoutes: [`${O}/login`],
    route: `${O}/login`,
  },
  cookies: Cookie[] = [cookie("session", "fixture-secret-one"), cookie("gate", "open")],
) {
  const policy = {
    createdLocationPattern: "/",
    completionOnly: true,
    verification: {
      operation: item.id,
      bind: { id: { input: "id" } },
      identityInput: "id",
      identityPattern: `${O}/products/{id}`,
      changes: [],
      notFound: must(notFoundSignature(404, "text/plain", "Not Found")),
      liveness: {
        operation: list.id,
        bind: {},
        signature: must(livenessSignature(200, "application/json", JSON.stringify(rows), listing)),
        anonymous,
      },
    },
  } as unknown as WriteResponsePolicy;
  const sessions = new InMemorySessions();
  sessions.set(O, undefined, { cookies });
  const gate = createApprovalGate();
  const listed: string[] = [];
  let reads = 0;
  const executor = createExecutor({
    model: model([remove, item, list], {
      login: [{ method: "password", operation: remove.id, sessionCookies: ["session"] }],
    }),
    sessions,
    gate,
    writeResponses: { [remove.id]: policy },
    fetch: async (input, init) => {
      const sent = new Headers(init?.headers).get("cookie") ?? "";
      if (init?.method === "POST") return new Response(null, { status: 204 });
      if (new URL(String(input)).pathname === "/listing") {
        listed.push(sent);
        return site(sent);
      }
      return ++reads === 1
        ? Response.json({ id: "73", url: `${O}/products/73` })
        : new Response("Not Found", { status: 404, headers: { "content-type": "text/plain" } });
    },
  });
  const request = parseActionRequest(`@prefix schema: <${S}>. [] a schema:DeleteAction.`);
  const approval = must((await executor.execute(request)).approval);
  gate.approve(approval.id);
  const result = await executor.execute(request, { approvalId: approval.id });
  return { status: result.outcome?.status, committed: result.committed.length, listed };
}
const toLogin = (location = "/login") => new Response(null, { status: 302, headers: { location } });
const signedIn = (cookies: string) => cookies.includes("session=fixture-secret-one");

describe("the session check after a deletion", () => {
  it("completes when only the credentials decide the answer", async () => {
    const run = await deletion((sent) => (signedIn(sent) ? Response.json(rows) : toLogin()));
    expect(run.status).toBe("completed");
    expect(run.listed).toEqual(["session=fixture-secret-one; gate=open", "gate=open"]);
  });

  it("proves nothing when the listing's answer changes the session", async () => {
    // The listing answers any visitor holding the gate cookie, and its answer expires it.
    const run = await deletion((sent) =>
      sent.includes("gate=open")
        ? Response.json(rows, { headers: { "set-cookie": "gate=; Max-Age=0; Path=/" } })
        : toLogin(),
    );
    // Another cookie from here on is another session, so there is no control to send.
    expect(run.listed).toEqual(["session=fixture-secret-one; gate=open"]);
    expect(run).toMatchObject({ status: "uncertain", committed: 1 });
  });

  it.each([
    { ...rows, sessionExpired: true, loginUrl: "/login" },
    { ...rows, sessionExpired: true, loginUrl: "/elsewhere" },
    { ...rows, sessionExpired: true },
  ])("does not accept a listing that says the session ended (%j)", async (expired) => {
    const run = await deletion((sent) => (signedIn(sent) ? Response.json(expired) : toLogin()));
    expect(run).toMatchObject({ status: "uncertain", committed: 1 });
  });

  it("tells pages apart that only their query names", async () => {
    const route = `${O}/index.php?route=login`;
    const anonymous = { refusal: "login-redirect", loginRoutes: [route], route };
    const to = (location: string) =>
      deletion((sent) => (signedIn(sent) ? Response.json(rows) : toLogin(location)), anonymous);
    expect((await to("/index.php?route=login")).status).toBe("completed");
    expect((await to("/index.php?route=login&next=%2Flisting")).status).toBe("completed");
    expect((await to("/index.php?from_page=%2Flisting&route=login")).status).toBe("completed");
    expect((await to("/index.php?route=cookie-check")).status).toBe("uncertain");
    expect((await to("/index.php")).status).toBe("uncertain");
    expect((await to("/index.php?route=login&step=consent")).status).toBe("uncertain");
  });
});

describe("an update with a separate check", () => {
  const read: Operation = {
    ...item,
    extraction: {
      format: "json",
      itemType: `${S}Product`,
      idField: `${S}url`,
      fields: [
        { property: `${S}identifier`, path: "/id" },
        { property: `${S}url`, path: "/url", datatype: "iri" },
        { property: `${S}name`, path: "/name" },
      ],
    },
  };
  const update: Operation = {
    ...post,
    id: "urn:update",
    actionType: `${S}UpdateAction`,
    label: "Rename product",
    inputs: [
      param("id", ["object", "identifier"], { default: "73" }),
      param("name", ["object", "name"], { default: "New lamp" }),
    ],
    request: { method: "POST", urlTemplate: `${O}/products/update`, contentType: FORM },
  };
  const run = async (answer: () => Response, more: Operation[] = []) => {
    let saved = false;
    const executor = createExecutor({
      model: model([update, read, ...more]),
      sessions: new InMemorySessions(),
      gate: { authorize: async () => ({ kind: "allow" }) },
      writeResponses: {
        [update.id]: {
          createdLocationPattern: "/",
          completionOnly: true,
          verification: {
            operation: read.id,
            bind: { id: { input: "id" } },
            identityInput: "id",
            identityPattern: `${O}/products/{id}`,
            changes: [{ input: "name", property: `${S}name` }],
          },
        },
      },
      fetch: async (_url, init) => {
        if (String(_url).endsWith("/login")) return html("<h1>Welcome</h1>");
        if (init?.method === "POST") {
          saved = true;
          return answer();
        }
        const name = saved ? "New lamp" : "Old lamp";
        return Response.json({ id: "73", url: `${O}/products/73`, name });
      },
    });
    return executor.execute(
      parseActionRequest(`@prefix schema: <${S}>. [] a schema:UpdateAction.`),
    );
  };
  it("completes when the check shows the new value", async () => {
    const result = await run(() => Response.json({ success: true }));
    expect(result.outcome?.status, result.error).toBe("completed");
  });
  it.each<[string, () => Response]>([
    ["reports a failure", () => Response.json({ success: false })],
    [
      "leads to the sign-in page",
      () => new Response(null, { status: 302, headers: { location: "/login" } }),
    ],
  ])("stays uncertain when the write's answer %s", async (_name, answer) => {
    const signIn: Operation = {
      ...post,
      id: "urn:login",
      actionType: "https://jeswr.org/ns/site-action#LoginAction",
      request: { ...post.request, urlTemplate: `${O}/login` },
    };
    expect((await run(answer, [signIn])).outcome?.status).toBe("uncertain");
  });
  it("stays uncertain when the write's answer says the session ended", async () => {
    const result = await run(() => Response.json({ sessionExpired: true }));
    expect(result.outcome?.status).toBe("uncertain");
  });
});

describe("login routes", () => {
  it("keeps the parameters that name the page and drops the way back", () => {
    const route = (href: string, requested?: string) => loginRoute(new URL(href, O), requested);
    expect(route("/login?next=/items#top")).toBe(`${O}/login`);
    expect(route("/login?returnUrl=https%3A%2F%2Fshop.test%2Fitems")).toBe(`${O}/login`);
    expect(route("/i.php?z=1&route=login")).toBe(`${O}/i.php?route=login&z=1`);
    expect(route("/login?p=/items%3Fpage=2&q=/other", `${O}/items?page=2`)).toBe(
      `${O}/login?q=%2Fother`,
    );
    // Another page at the same path is no way back.
    expect(route("/i.php?tab=/i.php%3Fview=1", `${O}/i.php?view=2`)).toBe(
      `${O}/i.php?tab=%2Fi.php%3Fview%3D1`,
    );
    expect(route("/login?next=step2")).toBe(`${O}/login?next=step2`);
  });

  it("classifies envelopes and refusal targets by the same rule", () => {
    const routes = [`${O}/i.php?route=login`];
    const answer = (redirect: string) => ({
      url: `${O}/items`,
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessionExpired: true, redirect }),
    });
    expect(refusalEvidence(answer("/i.php?route=login"), routes, O)?.route).toBe(routes[0]);
    expect(refusalEvidence(answer("/i.php?route=gate"), routes, O)).toBeUndefined();
    const two = {
      ...answer(""),
      body: JSON.stringify({
        sessionExpired: true,
        redirect: "/i.php?route=login",
        loginUrl: "/i.php?route=gate",
      }),
    };
    expect(refusalTarget(two, O)).toBeUndefined();
  });

  it("validates stored routes", () => {
    const policy = (loginRoutes: string[], verifiedRoutes?: unknown) =>
      ({
        createdLocationPattern: "/",
        verification: {
          operation: item.id,
          bind: {},
          identityInput: "id",
          identityPattern: `${O}/products/{id}`,
          changes: [],
          liveness: {
            operation: list.id,
            bind: {},
            signature: { status: 200, contentType: "application/json", structure: "a".repeat(64) },
            anonymous: { refusal: "login-page", loginRoutes, verifiedRoutes },
          },
        },
      }) as unknown as WriteResponsePolicy;
    const route = `${O}/i.php?route=login`;
    const check = (...args: Parameters<typeof policy>) =>
      validateWriteResponsePolicy(policy(...args), O);
    expect(() => check([route])).not.toThrow();
    expect(() => check([route], [{ route, url: `${route}&next=%2Fitems` }])).not.toThrow();
    for (const bad of [`${O}/i.php?z=1&a=2`, `${O}/login?next=%2Fitems`, `${O}/login#x`])
      expect(() => check([bad]), bad).toThrow("invalid liveness read");
    expect(() => check([route], [{ route, url: `${O}/i.php?route=gate` }])).toThrow();
    expect(() => check([route], [{ route, url: `${route}&step=2` }])).toThrow();
    // An address in another parameter counts as the way back only for the read that led here.
    const unnamed = `${route}&p=%2Fitems`;
    // A policy from before `requested` was stored takes it from the liveness read.
    const older = (p: string) => () =>
      createExecutor({
        model: model([remove, item, list]),
        sessions: new InMemorySessions(),
        writeResponses: { [remove.id]: policy([route], [{ route, url: `${route}&p=${p}` }]) },
      });
    expect(older("%2Flisting")).not.toThrow();
    expect(older("%2Fother")).toThrow("invalid liveness read");
    expect(() => check([route], [{ route, url: unnamed }])).toThrow();
    expect(() => check([route], [{ route, url: unnamed, requested: `${O}/items` }])).not.toThrow();
    expect(() => check([route], [{ route, url: unnamed, requested: `${O}/other` }])).toThrow();
  });
});

it("ignores a table cell that the page does not show", () => {
  const page = (cell: string) =>
    `<main><form action="/go"><input type="password" name="pw"></form><table><tr>${cell}</tr></table></main>`;
  expect(isLoginDocument(page("<td>Lamp</td>"), `${O}/items`, [], O)).toBe(false);
  expect(
    isLoginDocument(
      page("<th><template><table><tr><td>Lamp</td></tr></table></template></th>"),
      `${O}/items`,
      [],
      O,
    ),
  ).toBe(true);
});

it("does not take a password field in a template for a login form", () => {
  const field = '<input type="password" name="pw">';
  const page = (inner: string) => `<main><p>Welcome</p><form action="/go">${inner}</form></main>`;
  expect(isLoginDocument(page(field), `${O}/items`, [], O)).toBe(true);
  expect(isLoginDocument(page(`<template>${field}</template>`), `${O}/items`, [], O)).toBe(false);
  expect(isLoginDocument(page(`<noscript>${field}</noscript>`), `${O}/items`, [], O)).toBe(false);
});

// ------------------------------------------------------------------ money
describe("planner money", () => {
  const money = (value: string, more = "") =>
    moneyFields(
      parseActionRequest(
        `@prefix schema: <${S}>. @prefix xsd: <${X}>.
         [] a schema:BuyAction; schema:priceSpecification [ schema:maxPrice ${value} ${more} ].`,
      ),
    );
  it.each([
    ['"1.0E1"^^xsd:double', "10"],
    ["1.0E1", "10"],
    ['"1999e-2"^^xsd:double', "19.99"],
    ['"+2.50e+1"^^xsd:double', "25"],
    ['" 20 "', "20"],
    ["20.50", "20.50"],
  ])("reads the cap %s exactly", (value, amount) => {
    expect(money(value).amount).toBe(amount);
  });
  it.each([
    '"INF"^^xsd:double',
    '"NaN"^^xsd:double',
    '"about 20"',
    '"£20"',
    '"1,000"',
    '"1e999"^^xsd:double',
    '""',
    "<https://shop.test/price>",
  ])("refuses the cap %s", (value) => {
    expect(() => money(value)).toThrow("planner monetary amount cannot be interpreted");
  });
  it("refuses a currency it cannot interpret", () => {
    expect(() => money("20", '; schema:priceCurrency "pounds"')).toThrow(
      "planner currency cannot be interpreted",
    );
  });
  const donation = (triples: string) => () =>
    moneyFields(
      parseActionRequest(`@prefix schema: <${S}>. [] a schema:DonateAction; ${triples}.`),
    );
  it.each([
    "schema:priceSpecification [ schema:maxPrice [] ]",
    "schema:priceSpecification [ schema:maxPrice <https://shop.test/price> ]",
    "schema:priceSpecification []",
    "schema:priceSpecification 20",
    "schema:priceSpecification [ schema:maxPrice 20 ], []",
    "schema:price [ schema:value 5 ]",
    "schema:amount []",
    "schema:amount <https://shop.test/amount>",
    "schema:amount [ schema:value [] ]",
    'schema:amount [ schema:value 5 ], [ schema:currency "GBP" ]',
    "schema:totalPaymentDue []",
    "schema:amount 5; schema:priceCurrency []",
  ])("refuses the malformed claim %s", (triples) => {
    expect(donation(triples)).toThrow(/planner (monetary amount|currency) cannot be interpreted/);
  });
  it.each([
    'schema:amount <urn:amount>. <urn:amount> schema:value 5; schema:currency "GBP"',
    'schema:amount 5; schema:currency "GBP"',
    'schema:totalPaymentDue [ schema:value 5; schema:currency "GBP" ]',
    'schema:totalPaymentDue 5; schema:currency "GBP"',
  ])("reads the claim %s", (triples) => {
    expect(donation(triples)()).toEqual({ amount: "5", currency: "GBP" });
  });
  it("still reads structured amounts", () => {
    expect(
      moneyFields(
        parseActionRequest(
          `@prefix schema: <${S}>. [] a schema:DonateAction;
           schema:amount [ a schema:MonetaryAmount; schema:value 5; schema:currency "GBP" ].`,
        ),
      ),
    ).toEqual({ amount: "5", currency: "GBP" });
  });
});

const order = { url: `${O}/order/104`, orderNumber: "104", price: "20", currency: "GBP" };
/** Prepare a basket, read its total, pay. */
function checkout(
  options: {
    second?: boolean;
    cookies?: Cookie[];
    tokenPage?: () => Response;
    /** Extra parts of the payment, such as another place for its token. */
    pay?: Partial<Operation>;
    answer?: (path: string) => Response | undefined;
    more?: Operation[];
    /** What is known about the payment's answer. */
    policy?: WriteResponsePolicy;
    now?: () => Date;
    /** Decides without a person; the flow then runs through at once. */
    gate?: Gate;
  } = {},
) {
  const read: Operation = {
    id: "urn:quote",
    actionType: `${S}ViewAction`,
    label: "Quote",
    effect: "read",
    session: "none",
    provenance,
    inputs: [],
    request: { method: "GET", urlTemplate: `${O}/quote` },
    extraction: {
      format: "json",
      itemPath: "/items",
      itemType: `${S}Order`,
      idField: `${S}url`,
      fields: [
        { property: `${S}url`, path: "/url", datatype: "iri" },
        ...["orderNumber", "price", "currency"].map((p) => ({ property: S + p, path: `/${p}` })),
      ],
    },
  };
  const pay: Operation = {
    ...post,
    id: "urn:pay",
    actionType: `${S}PayAction`,
    label: "Pay",
    effect: "payment",
    inputs: [],
    request: { method: "POST", urlTemplate: `${O}/pay`, contentType: FORM },
    ...(options.tokenPage ? { csrf: [tokenRule()] } : {}),
    ...options.pay,
  };
  const other: Operation = {
    ...read,
    id: "urn:quote-two",
    label: "Second quote",
    request: { method: "GET", urlTemplate: `${O}/quote-two` },
  };
  const reads = options.second ? [read, other] : [read];
  const prepare: Operation = {
    ...pay,
    id: "urn:prepare",
    actionType: `${S}PayAction`,
    inputs: [],
    label: "Prepare basket",
    csrf: [],
    effect: "reversible-write",
    request: { method: "POST", urlTemplate: `${O}/prepare` },
  };
  const flow: Flow = {
    id: "urn:buy",
    actionType: `${S}BuyAction`,
    label: "Buy",
    effect: "payment",
    provenance,
    inputs: [],
    steps: [prepare, ...reads, pay].map((op) => ({ operation: op.id, bind: {} })),
  };
  const gate = createApprovalGate();
  const request = parseActionRequest(`@prefix schema: <${S}>. [] a schema:BuyAction.`);
  const run = async (quote: () => Response, second = quote, ready = () => {}) => {
    const answers: Record<string, (() => Response) | undefined> = {
      "/quote": quote,
      "/quote-two": second,
      "/form": options.tokenPage,
    };
    const transport = vi.fn<Fetch>(
      async (url) =>
        options.answer?.(new URL(String(url)).pathname) ??
        answers[new URL(String(url)).pathname]?.() ??
        Response.json({}),
    );
    const sessions = new InMemorySessions();
    if (options.cookies) sessions.set(O, undefined, { cookies: options.cookies });
    const executor = createExecutor({
      model: model([...reads, pay, prepare, ...(options.more ?? [])], { flows: [flow] }),
      sessions,
      gate: options.gate ?? gate,
      ...(options.now ? { now: options.now } : {}),
      ...(options.policy ? { writeResponses: { [pay.id]: options.policy } } : {}),
      fetch: transport,
    });
    ready();
    const result = await executor.execute(request);
    if (options.gate) return { executor, transport, total: result, sessions };
    const first = must(result.approval);
    gate.approve(first.id);
    const total = await executor.execute(request, { approvalId: first.id });
    return { executor, transport, total, sessions };
  };
  return { read, pay, gate, request, run };
}

describe("payment evidence", () => {
  it("asks for a fresh basket total and refuses a cached one", async () => {
    const f = checkout();
    const fresh = await f.run(() => Response.json({ items: [order] }));
    expect(fresh.total.status, fresh.total.error).toBe("needs-approval");
    const quote = must(fresh.transport.mock.calls.find(([, init]) => init?.method === "GET"));
    expect(new Headers(quote[1]?.headers).get("cache-control")).toBe("no-cache");
    expect(quote[1]?.cache).toBe("no-store");
    const cached = await f.run(() => Response.json({ items: [order] }, { headers: { age: "30" } }));
    expect(cached.total.status).toBe("refused");
    expect(cached.total.error).toContain("cached");
  });

  it("refuses a cached answer without records beside a fresh total", async () => {
    const f = checkout({ second: true });
    const empty = (headers = {}) => Response.json({ items: [] }, { headers });
    const total = () => Response.json({ items: [order] });
    expect((await f.run(total, () => empty())).total.status).toBe("needs-approval");
    const cached = await f.run(total, () => empty({ age: "30" }));
    expect(cached.total.status).toBe("refused");
    expect(cached.total.error).toContain("cached");
  });

  it.each([
    ["acct=second", 2],
    ["sid=other", 2],
    ["theme=dark", 2],
    ["acct=first", 1],
    ["AWSALB=new", 1],
  ])("reads the total in the payment's session before asking: %s", async (set, reads) => {
    const f = checkout({
      cookies: [cookie("acct", "first")],
      tokenPage: () =>
        html('<input name="token" value="fixture-token">', [
          ["set-cookie", `${set}; Path=/; Secure`],
        ]),
    });
    let read = 0;
    const run = await f.run(() =>
      Response.json({ items: [{ ...order, price: `${20 + ++read}` }] }),
    );
    expect(run.total.status, run.total.error).toBe("needs-approval");
    expect(read).toBe(reads);
    expect(run.total.approval?.amount).toBe(`${20 + reads}`);
    f.gate.approve(must(run.total.approval).id);
  });

  it("refuses to pay when every form changes the session", async () => {
    let page = 0;
    const f = checkout({
      cookies: [cookie("acct", "first")],
      tokenPage: () =>
        html('<input name="token" value="fixture-token">', [
          ["set-cookie", `acct=next-${++page}; Path=/; Secure`],
        ]),
    });
    const { total } = await f.run(() => Response.json({ items: [order] }));
    expect(total.status).toBe("refused");
    expect(total.error).toContain("session");
    expect(page).toBe(2);
  });

  it("checks each price's session just before it is read again", async () => {
    const f = checkout({ second: true, cookies: [cookie("acct", "first")] });
    let set = "";
    const run = await f.run(
      () => Response.json({ items: [order] }, { headers: set ? { "set-cookie": set } : {} }),
      () => Response.json({ items: [order] }),
    );
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    set = "acct=second; Path=/quote-two; Secure";
    const before = run.transport.mock.calls.length;
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status).toBe("refused");
    expect(run.transport.mock.calls.slice(before).map(([url]) => String(url))).toEqual([
      `${O}/quote`,
    ]);
  });

  it("asks once when the total has a new token in its address every time", async () => {
    let page = 0;
    const f = checkout({
      cookies: [cookie("acct", "first")],
      tokenPage: () => html(`<input name="token" value="fixture-token-${++page}">`),
      answer: (path) =>
        path.startsWith("/quote/") ? Response.json({ items: [order] }) : undefined,
    });
    f.read.request.urlTemplate = `${O}/quote/{key}`;
    f.read.csrf = [{ ...tokenRule(), target: { kind: "query", name: "key" } }];
    const run = await f.run(() => Response.json({}));
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status, paid.error).toBe("done");
    expect(page).toBe(4);
  });

  it.each<[string, Cookie[], string]>([
    [
      "another account cookie",
      [cookie("sid", "a", { path: "/quote" }), cookie("sid", "b", { path: "/pay" })],
      "refused",
    ],
    [
      "another cookie of any name",
      [cookie("acct", "a", { path: "/quote" }), cookie("acct", "b", { path: "/pay" })],
      "refused",
    ],
    [
      "a session cookie that the total was read without",
      [cookie("sid", "a", { path: "/pay" })],
      "refused",
    ],
    [
      "two copies of one session cookie",
      [cookie("sid", "a"), cookie("sid", "a", { path: "/pay" })],
      "needs-approval",
    ],
    [
      "one session and a preference for one page",
      [cookie("sid", "a"), cookie("seen", "104", { path: "/quote" })],
      "refused",
    ],
    [
      "a cookie of any name for the payment alone",
      [cookie("sid", "a"), cookie("k7", "104", { path: "/pay", httpOnly: true })],
      "refused",
    ],
  ])("compares the cookies that are sent: %s", async (_name, cookies, status) => {
    const { total } = await checkout({ cookies }).run(() => Response.json({ items: [order] }));
    expect(total.status, total.error).toBe(status);
  });

  it("takes the total's session from the request that was answered with it", async () => {
    const f = checkout({
      cookies: [cookie("acct", "first")],
      answer: (path) =>
        path === "/quote"
          ? new Response(null, {
              status: 302,
              headers: { location: "/quote-b", "set-cookie": "acct=second; Path=/quote-b; Secure" },
            })
          : path === "/quote-b"
            ? Response.json({ items: [order] })
            : undefined,
    });
    const { total } = await f.run(() => Response.json({}));
    expect(total.status).toBe("refused");
    expect(total.error).toContain("session");
  });

  it("refuses to pay in another session than the approved total's", async () => {
    const f = checkout({ cookies: [cookie("acct", "first")] });
    const run = await f.run(() => Response.json({ items: [order] }));
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    run.sessions.set(O, undefined, { cookies: [cookie("acct", "second")] });
    const calls = run.transport.mock.calls.length;
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status).toBe("refused");
    expect(paid.error).toContain("session");
    expect(run.transport.mock.calls).toHaveLength(calls);
  });

  it("refuses to pay when the reads on retry set a cookie", async () => {
    let set = "";
    const f = checkout({ cookies: [cookie("acct", "first")] });
    const run = await f.run(() =>
      Response.json({ items: [order] }, { headers: set ? { "set-cookie": set } : {} }),
    );
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    set = "theme=dark; Path=/; Secure";
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status, paid.error).toBe("refused");
    expect(run.transport.mock.calls.some(([url]) => String(url).endsWith("/pay"))).toBe(false);
  });

  it("follows no redirect of a total into another session", async () => {
    let set = "";
    const f = checkout({
      cookies: [cookie("acct", "first")],
      answer: (path) =>
        path === "/quote"
          ? new Response(null, {
              status: 302,
              headers: { location: "/quote-b", ...(set ? { "set-cookie": set } : {}) },
            })
          : path === "/quote-b"
            ? Response.json({ items: [order] })
            : undefined,
    });
    const run = await f.run(() => Response.json({}));
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    set = "acct=second; Path=/; Secure";
    const before = run.transport.mock.calls.length;
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status).toBe("refused");
    expect(run.transport.mock.calls.slice(before).map(([url]) => String(url))).toEqual([
      `${O}/quote`,
    ]);
  });

  it.each([
    "/quote/{key}",
    "/quote/104{?key}",
  ])("refuses a total behind a redirect that starts at an address with a token: %s", async (path) => {
    const f = checkout({
      cookies: [cookie("acct", "first")],
      tokenPage: () => html('<input name="token" value="fixture-token">'),
      answer: (path) =>
        path.startsWith("/quote/")
          ? new Response(null, { status: 302, headers: { location: "/basket/fixture-token" } })
          : path.startsWith("/basket/")
            ? Response.json({ items: [order] })
            : undefined,
    });
    f.read.request.urlTemplate = O + path.replace("{?key}", "");
    f.read.csrf = [{ ...tokenRule(), target: { kind: "query", name: "key" } }];
    const { total } = await f.run(() => Response.json({}));
    expect(total.status).toBe("refused");
    expect(total.error).toContain("redirect");
  });

  it("does not pay with a cookie that a visitor got after the question", async () => {
    const check: Operation = {
      ...item,
      extraction: {
        format: "json",
        itemType: `${S}Order`,
        idField: `${S}url`,
        fields: [
          { property: `${S}url`, path: "/url", datatype: "iri" },
          { property: `${S}orderNumber`, path: "/id" },
          { property: `${S}orderStatus`, path: "/state" },
        ],
      },
    };
    const id = param("id", ["object", "orderNumber"], { default: "104" });
    let state = "open";
    const f = checkout({
      more: [check],
      pay: {
        actionType: `${S}UpdateAction`,
        inputs: [id, param("state", [], { default: "paid" })],
      },
      policy: {
        createdLocationPattern: "/",
        completionOnly: true,
        verification: {
          operation: check.id,
          bind: { id: { input: "id" } },
          identityInput: "id",
          identityPattern: `${O}/products/{id}`,
          changes: [{ input: "state", property: `${S}orderStatus` }],
        },
      },
      answer: (path) => {
        if (path === "/pay") state = "paid";
        return path.startsWith("/products/")
          ? Response.json(
              { id: "104", url: `${O}/products/104`, state },
              { headers: { "set-cookie": "cart=other; Path=/pay; Secure" } },
            )
          : undefined;
      },
    });
    f.read.request.urlTemplate = `${O}/quote?state=paid`;
    const run = await f.run(() => Response.json({ items: [order] }));
    let result = run.total;
    expect(result.status, result.error).toBe("needs-approval");
    f.gate.approve(must(result.approval).id);
    result = await run.executor.execute(f.request, { approvalId: must(result.approval).id });
    // Nobody is asked a second time about another session.
    expect(result.status).toBe("refused");
    expect(run.transport.mock.calls.map(([url]) => String(url))).toContain(`${O}/products/104`);
    expect(run.transport.mock.calls.some(([url]) => String(url).endsWith("/pay"))).toBe(false);
  });

  it("pays without a question only in the session of the total", async () => {
    const start = Date.now();
    let paid = 0;
    for (let at = 1; at <= 60; at++) {
      let looks = Number.NEGATIVE_INFINITY;
      const f = checkout({
        cookies: [cookie("acct", "first", { expires: start / 1000 + 60 })],
        now: () => new Date(++looks >= at ? start + 120_000 : start),
        gate: { authorize: async () => ({ kind: "allow" }) },
      });
      const { transport } = await f.run(
        () => Response.json({ items: [order] }),
        undefined,
        () => {
          looks = 0;
        },
      );
      const sent = (path: string) =>
        transport.mock.calls
          .filter(([url]) => String(url).endsWith(path))
          .map(([, init]) => new Headers(init?.headers).get("cookie"));
      if (!sent("/pay").length) continue;
      paid++;
      expect(sent("/pay"), `after look ${at}`).toEqual([sent("/quote").at(-1)]);
    }
    expect(paid).toBeGreaterThan(0);
  });

  it("sends no payment without a cookie that expires at the last moment", async () => {
    const start = Date.now();
    let paid = 0;
    // Let the time pass at each point in turn where the executor looks at the clock.
    for (let at = 1; at <= 60; at++) {
      let looks = Number.NEGATIVE_INFINITY;
      const f = checkout({
        cookies: [cookie("acct", "first", { expires: start / 1000 + 60 })],
        now: () => new Date(++looks >= at ? start + 120_000 : start),
      });
      const run = await f.run(() => Response.json({ items: [order] }));
      const { id } = must(run.total.approval);
      f.gate.approve(id);
      looks = 0;
      await run.executor.execute(f.request, { approvalId: id });
      for (const [url, init] of run.transport.mock.calls) {
        if (!String(url).endsWith("/pay")) continue;
        paid++;
        expect(new Headers(init?.headers).get("cookie"), `after look ${at}`).toBe("acct=first");
      }
    }
    expect(paid).toBeGreaterThan(0);
  });

  it("refuses a total whose redirect always changes the cookies, before asking", async () => {
    const f = checkout({
      cookies: [cookie("acct", "first"), cookie("step", "one", { path: "/quote" })],
      answer: (path) =>
        path === "/quote"
          ? new Response(null, { status: 302, headers: { location: "/total" } })
          : path === "/total"
            ? Response.json({ items: [order] })
            : undefined,
    });
    const { total } = await f.run(() => Response.json({}));
    expect(total.status).toBe("refused");
    expect(total.error).toContain("session");
  });

  it.each([true, false])("takes no token from a cache for a total: cached=%s", async (cached) => {
    const f = checkout({
      cookies: [cookie("acct", "first")],
      tokenPage: () =>
        html('<input name="token" value="fixture-token">', cached ? [["age", "30"]] : []),
      answer: (path) =>
        path.startsWith("/quote/") ? Response.json({ items: [order] }) : undefined,
    });
    f.read.request.urlTemplate = `${O}/quote/{key}`;
    f.read.csrf = [{ ...tokenRule(), target: { kind: "query", name: "key" } }];
    const { total, transport } = await f.run(() => Response.json({}));
    expect(total.status, total.error).toBe(cached ? "error" : "needs-approval");
    const page = must(transport.mock.calls.find(([url]) => String(url).endsWith("/form")));
    expect(new Headers(page[1]?.headers).get("cache-control")).toBe("no-cache");
  });

  it("does not read the total again when its own address got another cookie", async () => {
    const f = checkout({ cookies: [cookie("acct", "first")] });
    const run = await f.run(() => Response.json({ items: [order] }));
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    run.sessions.set(O, undefined, {
      cookies: [cookie("acct", "first"), cookie("sid", "second", { path: "/quote" })],
    });
    const calls = run.transport.mock.calls.length;
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status).toBe("refused");
    expect(paid.error).toContain("session");
    expect(run.transport.mock.calls).toHaveLength(calls);
  });

  it("pays when the payment form has a new token every time", async () => {
    let page = 0;
    const f = checkout({
      cookies: [cookie("acct", "first")],
      tokenPage: () => html(`<input name="token" value="fixture-token-${++page}">`),
    });
    const run = await f.run(() => Response.json({ items: [order] }));
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status, paid.error).toBe("done");
    const sent = must(run.transport.mock.calls.find(([url]) => String(url).endsWith("/pay")));
    expect(String(sent[1]?.body)).toBe(`csrf_token=fixture-token-${page}`);
  });

  it("does not pay when a token in the address brings another cookie", async () => {
    const f = checkout({
      cookies: [cookie("acct", "first"), cookie("sid", "second", { path: "/pay/fixture-token" })],
      tokenPage: () => html('<input name="token" value="fixture-token">'),
      pay: {
        request: { method: "POST", urlTemplate: `${O}/pay/{key}`, contentType: FORM },
        csrf: [{ ...tokenRule(), target: { kind: "query", name: "key" } }],
      },
    });
    const run = await f.run(() => Response.json({ items: [order] }));
    let result = run.total;
    for (let i = 0; i < 3 && result.approval; i++) {
      f.gate.approve(result.approval.id);
      result = await run.executor.execute(f.request, { approvalId: result.approval.id });
    }
    expect(result.status).not.toBe("done");
    expect(run.transport.mock.calls.some(([url]) => String(url).includes("/pay/"))).toBe(false);
  });

  it("reads an empty source again before paying", async () => {
    const f = checkout({ second: true });
    let age = "0";
    const run = await f.run(
      () => Response.json({ items: [order] }),
      () => Response.json({ items: [] }, { headers: { age } }),
    );
    const { id } = must(run.total.approval);
    f.gate.approve(id);
    age = "30";
    const paid = await run.executor.execute(f.request, { approvalId: id });
    expect(paid.status).toBe("refused");
    expect(paid.error).toContain("cached");
  });

  it.each([
    ["[]", "refused"],
    ["[[]]", "refused"],
    ["{}", "needs-approval"],
  ])("tells whether the total covers the payment body %s", async (body, status) => {
    const f = checkout();
    f.pay.request = {
      ...f.pay.request,
      contentType: "application/json",
      bodyTemplate: body,
    };
    const { total } = await f.run(() => Response.json({ items: [order] }));
    expect(total.status, total.error).toBe(status);
  });

  it("compares the kinds of the two JSON bodies", async () => {
    const f = checkout();
    f.read.request = {
      ...f.read.request,
      method: "POST",
      contentType: "application/json",
      bodyTemplate: '{"0":true}',
    };
    f.pay.request = { ...f.read.request, urlTemplate: `${O}/pay`, bodyTemplate: "[true]" };
    const { total } = await f.run(() => Response.json({ items: [order] }));
    expect(total.status).toBe("refused");
  });

  it("refuses a cached total on the approved retry", async () => {
    const f = checkout();
    let age = "0";
    const run = await f.run(() => Response.json({ items: [order] }, { headers: { age } }));
    const approval = must(run.total.approval);
    f.gate.approve(approval.id);
    age = "30";
    const paid = await run.executor.execute(f.request, { approvalId: approval.id });
    expect(paid.status).toBe("refused");
    expect(run.transport.mock.calls.some(([url]) => String(url).endsWith("/pay"))).toBe(false);
  });

  it.each([
    ["boolean", "needs-approval"],
    ["string", "refused"],
  ])("compares the payment's %s with the total's boolean by type", async (range, status) => {
    const f = checkout();
    for (const [op, type] of [
      [f.read, "boolean"],
      [f.pay, range],
    ] as const) {
      op.request = { ...op.request, method: "POST", contentType: "application/json" };
      op.inputs = [param("gift", [], { default: "false", range: X + type })];
    }
    const { total } = await f.run(() => Response.json({ items: [order] }));
    expect(total.status, total.error).toBe(status);
  });
});

describe("a write without extraction", () => {
  it.each<[string, () => Response]>([
    ["success: false", () => Response.json({ success: false })],
    ["an error member", () => Response.json({ error: "Not saved" })],
    ["a redirect without a Location", () => new Response(null, { status: 302 })],
    ["an ended session", () => Response.json({ sessionExpired: true })],
    ["304", () => new Response(null, { status: 304 })],
  ])("stays uncertain and keeps its fingerprint after %s", async (_name, answer) => {
    const gate = createApprovalGate();
    const f = writer(post, async () => answer(), [], gate);
    const id = must((await f.executor.execute(create)).approval).id;
    gate.approve(id);
    const result = await f.executor.execute(create, { approvalId: id });
    expect(result.status).toBe("error");
    expect(result.outcome?.status).toBe("uncertain");
    expect(result.committed).toHaveLength(1);
    const repeat = await f.executor.execute(create, {
      excludeFingerprints: result.committed.map((entry) => entry.fingerprint),
    });
    expect(repeat.errorKind).toBe("repeat");
  });
  it("ignores controls that the page does not show", async () => {
    const inert =
      '<main><p>Saved</p><form action="/go"><template><input type="password" name="pw"></template></form></main>';
    const gate: Gate = { authorize: async () => ({ kind: "allow" }) };
    const run = (operation: Operation, body: string) =>
      writer(operation, async () => html(body), [cookie("session", "fixture-one")], gate).executor;
    const read: Operation = {
      ...post,
      actionType: `${S}ViewAction`,
      effect: "read",
      session: "signed-in",
      inputs: [],
      request: { method: "GET", urlTemplate: `${O}/notes` },
    };
    const view = parseActionRequest(`@prefix schema: <${S}>. [] a schema:ViewAction.`);
    expect((await run(post, inert).execute(create)).status).toBe("done");
    expect((await run(read, inert).execute(view)).status).toBe("done");
    const shown = inert.replaceAll(/<\/?template>/g, "");
    expect((await run(post, shown).execute(create)).outcome?.status).toBe("uncertain");
    expect((await run(read, shown).execute(view)).errorKind).toBe("no-session");
  });
  it("reports a signed-in read that says the session ended", async () => {
    const read: Operation = {
      ...post,
      actionType: `${S}ViewAction`,
      effect: "read",
      session: "signed-in",
      inputs: [],
      request: { method: "GET", urlTemplate: `${O}/notes` },
    };
    const f = writer(read, async () => Response.json({ sessionExpired: true }), [
      cookie("session", "fixture-one"),
    ]);
    const view = parseActionRequest(`@prefix schema: <${S}>. [] a schema:ViewAction.`);
    expect((await f.executor.execute(view)).errorKind).toBe("no-session");
  });
  it.each([
    "<main><h1>Saved <template>Permission denied</template></h1></main>",
    "<main><h1>Saved</h1><button>More<noscript>Sign in</noscript></button></main>",
  ])("ignores text that the page does not show (%s)", async (body) => {
    const gate: Gate = { authorize: async () => ({ kind: "allow" }) };
    const f = writer(post, async () => html(body), [], gate);
    expect((await f.executor.execute(create)).status).toBe("done");
  });
  it("tells an expired item from an expired session", async () => {
    const gate: Gate = { authorize: async () => ({ kind: "allow" }) };
    const run = async (body: object) =>
      (await writer(post, async () => Response.json(body), [], gate).executor.execute(create))
        .status;
    expect(await run({ success: true, expired: true })).toBe("done");
    expect(await run({ success: true, expired: true, author: "Example Author" })).toBe("done");
    expect(await run({ success: true, expired: true, sessions: 3 })).toBe("done");
    expect(await run({ expired: true, loginUrl: "/login" })).toBe("error");
    expect(await run({ expired: true, message: "Please log in" })).toBe("error");
  });
  it("completes after a plain success", async () => {
    const gate = createApprovalGate();
    const f = writer(post, async () => Response.json({ success: true, errors: [] }), [], gate);
    const id = must((await f.executor.execute(create)).approval).id;
    gate.approve(id);
    expect((await f.executor.execute(create, { approvalId: id })).status).toBe("done");
  });
});

describe("creation evidence", () => {
  const extraction: Extraction = {
    format: "json",
    itemType: `${S}Product`,
    fields: [
      { property: `${S}identifier`, path: "/id" },
      { property: `${S}name`, path: "/name" },
    ],
  };
  const add: Operation = {
    ...post,
    label: "Create product",
    request: { ...post.request, urlTemplate: `${O}/products` },
    inputs: [
      param("sku", ["object", "identifier"], { default: "42" }),
      param("name", ["object", "name"], { default: "New lamp" }),
    ],
  };
  // The site leads to /products/42, whatever it did with the request.
  const run = async (inputEvidence: { input: string; property: string }, name: string) =>
    createExecutor({
      model: model([add]),
      sessions: new InMemorySessions(),
      gate: { authorize: async () => ({ kind: "allow" }) },
      writeResponses: {
        [add.id]: { createdLocationPattern: "/products/{id}", extraction, inputEvidence },
      },
      fetch: async (_url, init) =>
        init?.method === "POST"
          ? new Response(null, { status: 302, headers: { location: "/products/42" } })
          : Response.json({ id: "42", name }),
    }).execute(create);
  it("accepts a submitted value other than the identity", async () => {
    const result = await run({ input: "name", property: `${S}name` }, "New lamp");
    expect(result.outcome?.status, result.error).toBe("completed");
    const existing = await run({ input: "name", property: `${S}name` }, "Old lamp");
    expect(existing.outcome?.status).toBe("uncertain");
  });
  it.each([
    ["shows", "<b>Saved</b><h1>42</h1><p>New lamp</p>", "completed"],
    [
      "only holds in a template",
      "<b>Saved</b><h1>42</h1><template><p>New lamp</p></template>",
      "uncertain",
    ],
    [
      "reports in a template",
      "<template><b>Saved</b></template><h1>42</h1><p>New lamp</p>",
      "uncertain",
    ],
  ])("judges a creation by what its page %s", async (_name, body, status) => {
    const result = await createExecutor({
      model: model([add]),
      sessions: new InMemorySessions(),
      gate: { authorize: async () => ({ kind: "allow" }) },
      writeResponses: {
        [add.id]: {
          createdLocationPattern: "/products/{id}",
          extraction: {
            format: "html",
            itemType: `${S}Product`,
            fields: [
              { property: `${S}identifier`, path: "h1" },
              { property: `${S}name`, path: "p" },
            ],
          },
          inputEvidence: { input: "name", property: `${S}name` },
          success: { format: "html", selector: "b", value: "Saved" },
        },
      },
      fetch: async (_url, init) =>
        init?.method === "POST"
          ? new Response(null, { status: 302, headers: { location: "/products/42" } })
          : html(body),
    }).execute(create);
    expect(result.outcome?.status, result.error).toBe(status);
  });
  it.each([
    { input: "sku", property: `${S}identifier` },
    { input: "sku", property: `${S}name` },
  ])("does not accept the submitted identity as success (%j)", async (evidence) => {
    const result = await run(evidence, "42");
    expect(result.outcome?.status).toBe("uncertain");
  });
});

it("needs a value that moved to confirm an update", () => {
  const snapshot = (quantity: string, limit: string) => ({
    values: new Map([
      [`${S}orderQuantity`, [quantity]],
      [`${S}eligibleQuantity`, [limit]],
    ]),
    collection: false,
  });
  const changes = [{ input: "quantity", property: `${S}eligibleQuantity` }];
  const match = (before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) =>
    effectChangesMatch({ changes } as never, before, after, () => "10");
  expect(match(snapshot("2", "5"), snapshot("2", "10"))).toBe(true);
  expect(match(snapshot("2", "10"), snapshot("2", "10"))).toBe(false);
  // The same value written differently has not moved either.
  const typed = (before: string, after: string, range?: string, format?: object) =>
    effectChangesMatch(
      { changes: changes.map((change) => ({ ...change, ...(format ? { format } : {}) })) } as never,
      snapshot("2", before),
      snapshot("2", after),
      () => "10",
      () => range,
    );
  expect(typed("10.0", "10", `${X}decimal`)).toBe(false);
  expect(
    typed("USD. 10.0", "USD. 10.00", `${X}decimal`, { prefix: "USD. ", suffix: "", scale: 2 }),
  ).toBe(false);
  // Text is compared as text: a code may change its zeros.
  expect(typed("010", "10", `${X}string`)).toBe(true);
  expect(typed("£10.0", "£10.00", `${X}decimal`, { prefix: "£", suffix: "", scale: 2 })).toBe(
    false,
  );
  expect(typed("9.0", "10", `${X}decimal`)).toBe(true);
});

it("does not take another spelling of a constant for a change", () => {
  const snapshot = (value: string) => ({
    values: new Map([[`${S}orderQuantity`, [value]]]),
    collection: false,
  });
  const changed = (before: string, after: string, value = "10", datatype?: string) =>
    effectChangesMatch(
      { changes: [], constantChanges: [{ property: `${S}orderQuantity`, value }] } as never,
      snapshot(before),
      snapshot(after),
      () => undefined,
      () => undefined,
      () => datatype,
    );
  expect(changed("10.0", "10")).toBe(false);
  expect(changed("9", "10")).toBe(true);
  expect(changed("draft", "published", "published")).toBe(true);
});

it.each<[string, object, boolean]>([
  ["beside its words", { notice: { message: "Your session has ended", loginUrl: "/login" } }, true],
  [
    "beside the notice",
    { notice: { message: "Your session has ended" }, loginUrl: "/login" },
    true,
  ],
  ["at the root", { message: "Your session has expired", sign_in_url: "sign-in.php" }, true],
  ["nowhere", { message: "Your session has expired" }, false],
  ["nowhere, but a user name", { message: "Your session has expired", login: "example" }, false],
  ["empty", { message: "Your session has expired", loginUrl: "" }, false],
])("takes a notice for an ended session by its address to sign in: %s", (_name, answer, ended) => {
  const body = JSON.stringify(answer);
  expect(reportsSessionEnd({ body, contentType: "application/json" })).toBe(ended);
  expect(responsePageError(body, "application/json", false)).toBe(ended);
  expect(jsonFailure(answer)).toBe(false);
});

it("takes no evidence from markup that a page never shows", () => {
  const listing: Extraction = {
    format: "html",
    itemPath: "li",
    itemType: `${S}Product`,
    fields: [{ property: `${S}name`, path: "span" }],
  };
  const signature = (body: string) => livenessSignature(200, "text/html", body, listing);
  expect(signature("<ul><li><span>Lamp</span></li></ul>")).toBeDefined();
  expect(signature("<ul><template><li><span>Lamp</span></li></template></ul>")).toBeUndefined();
  expect(signature("<ul><li><span><template>Lamp</template></span></li></ul>")).toBeUndefined();
  const missing = (extra: string) =>
    notFoundSignature(404, "text/html", `<main><h1>Not found</h1>${extra}</main>`);
  expect(missing("")).toBeDefined();
  expect(missing("<template><h2>Lamp</h2><p></p></template>")).toEqual(
    missing("<template></template>"),
  );
});

it("leaves the query of an untrusted address out of the observation", async () => {
  const read = async (link: string) =>
    (
      await extract(
        {
          format: "json",
          itemType: `${S}Product`,
          fields: [{ property: `${S}url`, path: "/url", datatype: "iri", untrusted: true }],
        },
        JSON.stringify({ url: link }),
        { baseUrl: `${O}/items`, redact: (value) => value },
      )
    ).turtle;
  expect(await read(`${O}/files/1?key=fixture-key`)).not.toContain("fixture-key");
  expect(await read(`${O}/files/1`)).toContain("/files/1");
});

it("leaves the query of a site's addresses out of the observation", async () => {
  const out = await extract(
    {
      format: "json",
      itemType: `${S}Product`,
      itemPath: "/items",
      idField: `${S}url`,
      fields: [
        { property: `${S}url`, path: "/url", datatype: "iri" },
        { property: `${S}image`, path: "/image", datatype: "iri" },
        { property: `${S}contentUrl`, path: "/file" },
        { property: `${S}description`, path: "/text", untrusted: true },
      ],
    },
    JSON.stringify({
      items: [
        {
          url: "/p?id=1&key=fixture-key",
          image: "/i.png#key=fixture-key",
          file: "/files/1?key=fixture-key",
          text: "See https://shop.test/files/1?key=fixture-key for more. Really? Yes.",
        },
        { url: "/p/2", image: "/i.png", file: "/files/2", text: "Plain" },
      ],
    }),
    { baseUrl: `${O}/items`, redact: (value) => value },
  );
  expect(out.turtle).not.toContain("fixture-key");
  // Text around the address goes with it: cutting could leave a part behind.
  expect(out.turtle).not.toContain("Really? Yes.");
  expect(out.turtle).toContain("https://shop.test/p/2");
  expect(out.turtle).toContain("https://shop.test/i.png");
  // A later step still binds the whole address.
  expect(out.items[0]?.iri).toBe(`${O}/p?id=1&key=fixture-key`);
});

it.each([
  "files/1?key=fixture-key",
  "/files/1?fixture-key",
  "?key=fixture-key",
  "document.pdf?fixture-key",
  "Open /files/1?key=fixture-key now",
  "Open (files/1?a=1&key=fixture-key) now",
  "[file](../1#key=fixture-key)",
  "//cdn.shop.test/1?key=fixture-key",
  "download?fixture-key",
  "https://shop.test/file?'fixture-key'",
  'Open https://shop.test/file?"fixture-key now',
  "Get download?fixture1key now",
  "sess1on https://shop.test/file?key=prefix%20fixture-key",
])("leaves the query of the link in %j out of the observation", async (text) => {
  const out = await extract(
    {
      format: "json",
      itemType: `${S}Product`,
      fields: [
        { property: `${S}contentUrl`, path: "/text" },
        { property: `${S}description`, path: "/text", untrusted: true },
      ],
    },
    JSON.stringify({ text }),
    { baseUrl: `${O}/items`, redact: secretRedactor(new Set(["sess1on"])) },
  );
  expect(out.turtle).not.toMatch(/fixture-?1?key/);
});

it("keeps question marks and hashes in prose", async () => {
  const text = "Ready? Is it 3 or C# = 5? See part #2. Sure?";
  const out = await extract(
    {
      format: "json",
      itemType: `${S}Product`,
      fields: [{ property: `${S}description`, path: "/text", untrusted: true }],
    },
    JSON.stringify({ text }),
    { baseUrl: `${O}/items`, redact: (value) => value },
  );
  expect(out.turtle).toContain(text);
});

it("compares JSON selection filters with their types", () => {
  const operation = (range: string): Operation => ({
    ...post,
    inputs: [param("archived", [], { range: X + range, default: "false" })],
    request: { method: "POST", urlTemplate: `${O}/notes`, contentType: "application/json" },
  });
  const compare = (read: string, write: string) => () =>
    assertSelectionFilters(
      compileOperation(operation(read), {}, O),
      compileOperation(operation(write), {}, O),
      operation(read),
      operation(write),
    );
  expect(compare("boolean", "boolean")).not.toThrow();
  expect(compare("boolean", "string")).toThrow("wire filters differ");
});
