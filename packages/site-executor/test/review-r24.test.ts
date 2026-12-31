// AUTHORED-BY Claude Opus 5.6
// Regression tests for the rule that says which session a request is sent in, and for the
// evidence that an answer can give. Unclear cases are refused.
import type { Extraction, Operation, Parameter, SiteModel } from "@jeswr/site-model";
import { parseActionRequest, readSiteModel, writeSiteModel } from "@jeswr/site-model";
import { describe, expect, it, vi } from "vitest";
import {
  type Cookie,
  InMemorySessions,
  type SessionBundle,
  type SessionProvider,
} from "../src/cookies.js";
import { effectChangesMatch } from "../src/effect-verification.js";
import { createExecutor, type ExecutorOptions } from "../src/executor.js";
import { extract } from "../src/extract.js";
import { createApprovalGate, type Gate } from "../src/gate.js";
import { jsonFailure, reportsSessionEnd } from "../src/response-evidence.js";
import { verifiedReadBackItem, type WriteResponsePolicy } from "../src/write-response.js";

const O = "https://shop.test";
const S = "https://schema.org/";
const X = "http://www.w3.org/2001/XMLSchema#";
const FORM = "application/x-www-form-urlencoded" as const;
const LOGIN = "https://jeswr.org/ns/site-action#LoginAction";
// A login route makes any of its operations a sign-in.
const ENTER = `${S}AddAction`;
type Fetch = NonNullable<ExecutorOptions["fetch"]>;

const provenance = {
  derivedFrom: [],
  learnedAt: "2026-12-30T00:00:00Z",
  method: "manual" as const,
  confidence: 1,
};
const param = (name: string, path: string[], value: string): Parameter => ({
  name,
  path: path.map((p) => S + p),
  range: `${X}string`,
  required: true,
  location: "body",
  default: value,
});
const cookie = (name: string, value: string, extra: Partial<Cookie> = {}): Cookie => ({
  name,
  value,
  domain: "shop.test",
  path: "/",
  secure: true,
  ...extra,
});
const post: Operation = {
  id: "urn:post",
  actionType: `${S}CreateAction`,
  label: "Create note",
  effect: "reversible-write",
  session: "none",
  provenance,
  inputs: [param("title", ["name"], "Example note")],
  request: { method: "POST", urlTemplate: `${O}/notes`, contentType: FORM },
};
const allow: Gate = { authorize: async () => ({ kind: "allow" }) };
const action = (type: string) => parseActionRequest(`[] a <${type}>.`);
const model = (operations: Operation[], extra: Partial<SiteModel> = {}): SiteModel => ({
  id: "urn:model",
  site: O,
  version: "1",
  generatedAt: "2026-12-30",
  operations,
  flows: [],
  ...extra,
});
const tokenPage = (...cookies: string[]) =>
  new Response('<input name="token" value="fixture-token">', {
    headers: [
      ["content-type", "text/html"],
      ...cookies.map((c): [string, string] => ["set-cookie", c]),
    ],
  });
const source = {
  kind: "html" as const,
  urlTemplate: `${O}/form`,
  selector: "input[name=token]",
  attribute: "value",
};

/** One write behind a form page; approve every question, at most `questions` times. */
async function write(operation: Operation, cookies: Cookie[], page: () => Response) {
  const sessions = new InMemorySessions();
  sessions.set(O, undefined, { cookies });
  const gate = createApprovalGate();
  const sent: { url: string; cookie: string | null }[] = [];
  const executor = createExecutor({
    model: model([operation]),
    sessions,
    gate,
    fetch: async (url, init) => {
      if (init?.method !== "POST") return page();
      sent.push({ url: String(url), cookie: new Headers(init.headers).get("cookie") });
      return new Response(null, { status: 204 });
    },
  });
  const request = action(operation.actionType);
  let result = await executor.execute(request);
  let questions = 0;
  while (result.approval && questions < 5) {
    questions++;
    gate.approve(result.approval.id);
    result = await executor.execute(request, { approvalId: result.approval.id });
  }
  return { result, questions, sent };
}

describe("the session of a request", () => {
  const formWrite = { ...post, csrf: [{ source, target: { kind: "form" as const, name: "t" } }] };

  it("counts the order of two values under one name", async () => {
    const cookies = [cookie("sid", "one"), cookie("sid", "two", { path: "/notes" })];
    const swapped = ["sid=two; Path=/; Secure", "sid=one; Path=/notes; Secure"];
    const run = await write(formWrite, cookies, () => tokenPage(...swapped));
    expect(run.questions).toBe(2);
    expect(run.sent[0]?.cookie).toBe("sid=one; sid=two");
  });

  it("asks nothing again when a page renews the cookies as they are", async () => {
    const cookies = [cookie("sid", "one"), cookie("theme", "dark")];
    const run = await write(formWrite, cookies, () => tokenPage("sid=one; Path=/; Secure"));
    expect(run.result.status, run.result.error).toBe("done");
    expect(run.questions).toBe(1);
    expect(run.sent[0]?.cookie).toBe("sid=one; theme=dark");
  });

  const pathWrite: Operation = {
    ...post,
    request: { ...post.request, urlTemplate: `${O}/portal/{key}/save` },
    csrf: [{ source, target: { kind: "query", name: "key" } }],
  };

  it("approves a write with the cookies of its final address", async () => {
    const cookies = [cookie("sid", "one"), cookie("box", "b", { path: "/portal/fixture-token" })];
    const run = await write(pathWrite, cookies, () => tokenPage());
    expect(run.result.status, run.result.error).toBe("done");
    expect(run.questions).toBe(1);
    expect(run.sent).toEqual([{ url: `${O}/portal/fixture-token/save`, cookie: "box=b; sid=one" }]);
  });

  it("gives up on such a write when every form changes the session", async () => {
    let page = 0;
    const run = await write(pathWrite, [cookie("sid", "one")], () =>
      tokenPage(`sid=next-${++page}; Path=/; Secure`),
    );
    expect(run.result.error).toContain("session keeps changing");
    expect(run.questions).toBeLessThanOrEqual(3);
    expect(run.sent).toEqual([]);
  });
});

it("compares the session headers as they are sent", async () => {
  let headers = { "X-Account": "a, b", "x-account": "c" };
  const sessions: SessionProvider = {
    get: async (): Promise<SessionBundle> => ({ cookies: [], headers }),
    update: async () => undefined,
  };
  const gate = createApprovalGate();
  const sent: (string | null)[] = [];
  const executor = createExecutor({
    model: model([post]),
    sessions,
    gate,
    fetch: async (_url, init) => {
      sent.push(new Headers(init?.headers).get("x-account"));
      return new Response(null, { status: 204 });
    },
  });
  const request = action(post.actionType);
  const approve = async (id = "") => {
    gate.approve(id);
    return executor.execute(request, { approvalId: id });
  };
  const first = await executor.execute(request);
  headers = { "X-Account": "a", "x-account": "b, c" };
  const second = await approve(first.approval?.id);
  expect(second.status).toBe("needs-approval");
  expect(sent).toEqual([]);
  expect((await approve(second.approval?.id)).status).toBe("done");
  expect(sent).toEqual(["b, c"]);
});

it("asks again when two spellings of a header change places", async () => {
  let entries = [
    ["X-Account", "a"],
    ["x-account", "b"],
  ];
  const gate = createApprovalGate();
  const fetch = vi.fn<Fetch>(async () => new Response(null, { status: 204 }));
  const executor = createExecutor({
    model: model([post]),
    sessions: {
      get: async () => ({ cookies: [], headers: Object.fromEntries(entries) }),
      update: async () => undefined,
    },
    gate,
    fetch,
  });
  const request = action(post.actionType);
  const { id } = (await executor.execute(request)).approval ?? { id: "" };
  gate.approve(id);
  entries = entries.toReversed();
  expect((await executor.execute(request, { approvalId: id })).status).toBe("needs-approval");
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  "the sign-in's own answer",
  "the page after it",
  "the page after one by GET",
])("redacts in a later run what a sign-in set: %s", async (where) => {
  const get = where.endsWith("GET");
  const enter: Operation = {
    ...post,
    id: "urn:login",
    actionType: ENTER,
    inputs: [],
    request: get ? { method: "GET", urlTemplate: `${O}/enter` } : post.request,
  };
  const view: Operation = {
    ...post,
    id: "urn:view",
    label: "View account",
    actionType: `${S}ViewAction`,
    effect: "read",
    inputs: [],
    request: { method: "GET", urlTemplate: `${O}/account` },
    extraction: {
      format: "json",
      itemType: `${S}Person`,
      fields: [{ property: `${S}name`, path: "/name" }],
    },
  };
  const executor = createExecutor({
    model: model([enter, view], {
      login: [{ method: "password", operation: enter.id, sessionCookies: [] }],
    }),
    sessions: new InMemorySessions(),
    gate: allow,
    fetch: async (url, init) => {
      const headers = { "set-cookie": "who=k7m2q; Path=/; Secure" };
      if (String(url).endsWith("/welcome")) return new Response("Welcome", { headers });
      if (init?.method !== "POST" && !String(url).endsWith("/enter"))
        return Response.json({ name: "Example k7m2q" });
      return where !== "the sign-in's own answer"
        ? new Response(null, { status: 303, headers: { location: "/welcome" } })
        : new Response(null, { status: 204, headers });
    },
  });
  await executor.execute(action(ENTER));
  const read = await executor.execute(action(view.actionType));
  expect(read.status, read.error).toBe("done");
  expect(read.observations[0]?.turtle).toContain("Example");
  expect(read.observations[0]?.turtle).not.toContain("k7m2q");
});

describe("a write that needs a sign-in", () => {
  const login: Operation = { ...post, id: "urn:login", actionType: ENTER, inputs: [] };
  const signedIn: Operation = { ...post, session: "signed-in" };
  const run = async (set: string[], declared: string[]) => {
    const operation = { ...login, request: { ...post.request, urlTemplate: `${O}/portal/login` } };
    const transport = vi.fn<Fetch>(async (url) =>
      String(url).endsWith("/login")
        ? new Response(null, { headers: set.map((c): [string, string] => ["set-cookie", c]) })
        : new Response(null, { status: 204 }),
    );
    const executor = createExecutor({
      model: model([operation, signedIn], {
        login: [{ method: "password", operation: login.id, sessionCookies: declared }],
      }),
      sessions: new InMemorySessions(),
      gate: allow,
      fetch: transport,
    });
    const first = await executor.execute(action(ENTER));
    expect(first.status, first.error).toBe("done");
    const result = await executor.execute(action(post.actionType));
    return {
      status: result.status,
      sent: transport.mock.calls.some(([url]) => String(url).endsWith("/notes")),
    };
  };

  it("takes only a declared cookie for the sign-in, not every cookie that a login sets", async () => {
    const theme = "theme=dark; Path=/; Secure";
    expect(await run([theme, "who=a; Path=/portal; Secure"], ["who"])).toEqual({
      status: "error",
      sent: false,
    });
    expect(await run([theme, "who=a; Path=/; Secure"], ["who"])).toEqual({
      status: "done",
      sent: true,
    });
    expect((await run([theme, "who=a; Path=/; Secure"], [])).sent).toBe(false);
  });
});

describe("what a policy declares about the answer", () => {
  const JsonOk = { format: "json" as const, path: "/ok", value: "true" };
  const Mark = {
    format: "html" as const,
    selector: ".ok",
    attribute: "data-state",
    value: "saved",
  };
  const page = (body: string, status = 200) =>
    new Response(body, { status, headers: { "content-type": "text/html" } });
  const landing = { createdLocationPattern: "/notes/{id}" };
  const item = {
    ...landing,
    extraction: {
      format: "html" as const,
      itemType: `${S}Comment`,
      fields: [
        { property: `${S}identifier`, path: ".id" },
        { property: `${S}name`, path: "h1" },
      ],
    },
    inputEvidence: { input: "title", property: `${S}name` },
  };
  const comment = { ...post, actionType: `${S}CommentAction` };
  const note = '<h1>Example note</h1><p class="id">42</p>';
  const direct = { createdLocationPattern: "/" };
  const saved = '<p class="ok" data-state="saved">Saved</p>';

  it.each<[string, WriteResponsePolicy, () => Response, string | undefined, string]>([
    [
      "a JSON marker",
      { ...direct, success: JsonOk },
      () => Response.json({ ok: true }),
      undefined,
      "completed",
    ],
    [
      "another JSON value",
      { ...direct, success: JsonOk },
      () => Response.json({ ok: 1 }),
      undefined,
      "uncertain",
    ],
    ["no JSON at all", { ...direct, success: JsonOk }, () => page("Saved"), undefined, "uncertain"],
    ["an HTML marker", { ...direct, success: Mark }, () => page(saved), undefined, "completed"],
    [
      "another HTML value",
      { ...direct, success: Mark },
      () => page('<p class="ok" data-state="new">'),
      undefined,
      "uncertain",
    ],
    [
      "no named attribute",
      { ...direct, success: { ...Mark, value: undefined } },
      () => page('<p class="ok">'),
      undefined,
      "uncertain",
    ],
    [
      "the final status",
      { ...direct, finalStatus: 201 },
      () => Response.json({}, { status: 201 }),
      undefined,
      "completed",
    ],
    [
      "another final status",
      { ...direct, finalStatus: 201 },
      () => Response.json({}),
      undefined,
      "uncertain",
    ],
    [
      "no redirect where one is declared",
      { ...direct, redirectCount: 1 },
      () => Response.json({}),
      undefined,
      "uncertain",
    ],
    ["no redirect to the created item", item, () => page(note), undefined, "uncertain"],
    ["the created item", item, () => page(note), "/notes/42", "completed"],
    ["another destination", item, () => page(note), "/drafts/42", "uncertain"],
    [
      "an error address",
      { ...item, errorLocationPatterns: ["/notes/new"] },
      () => page(note),
      "/notes/new",
      "uncertain",
    ],
  ])("checks %s", async (_name, policy, answer, location, status) => {
    const sessions = new InMemorySessions();
    sessions.set(O, undefined, { cookies: [cookie("sid", "one")] });
    let posts = 0;
    const executor = createExecutor({
      model: model([comment]),
      sessions,
      gate: allow,
      writeResponses: { [post.id]: policy },
      fetch: async (_url, init) => {
        if (init?.method === "POST") {
          posts++;
          if (location) return new Response(null, { status: 303, headers: { location } });
        }
        return answer();
      },
    });
    const result = await executor.execute(action(comment.actionType));
    expect(result.outcome?.status, result.error).toBe(status);
    expect(posts).toBe(1);
    expect(result.committed).toHaveLength(1);
    if (status !== "completed") expect(result.outcome?.result).toBeUndefined();
  });
});

describe("a checked update", () => {
  const read: Operation = {
    ...post,
    id: "urn:item",
    label: "Read product",
    actionType: `${S}ViewAction`,
    effect: "read",
    inputs: [{ ...param("id", [], "73"), location: "path" }],
    request: { method: "GET", urlTemplate: `${O}/products/{id}` },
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
      param("id", ["object", "identifier"], "73"),
      param("name", ["object", "name"], "New lamp"),
    ],
    request: { method: "POST", urlTemplate: `${O}/products/update`, contentType: FORM },
  };
  const login: Operation = {
    ...post,
    id: "urn:login",
    actionType: LOGIN,
    inputs: [],
    request: { ...post.request, urlTemplate: `${O}/portal?view=entry` },
  };
  const policy: WriteResponsePolicy = {
    createdLocationPattern: "/",
    completionOnly: true,
    verification: {
      operation: read.id,
      bind: { id: { input: "id" } },
      identityInput: "id",
      identityPattern: `${O}/products/{id}`,
      changes: [{ input: "name", property: `${S}name` }],
    },
  };
  const run = async (
    answer: () => Response,
    set?: string,
    options: Pick<ExecutorOptions, "model" | "writeResponses"> = {
      model: model([update, read, login]),
      writeResponses: { [update.id]: policy },
    },
  ) => {
    let saved = false;
    let posts = 0;
    const sessions = new InMemorySessions();
    sessions.set(O, undefined, { cookies: [cookie("sid", "one")] });
    const executor = createExecutor({
      ...options,
      sessions,
      gate: allow,
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (init?.method === "POST") {
          posts++;
          saved = true;
          return answer();
        }
        if (!pathname.startsWith("/products/")) return new Response("Welcome");
        return Response.json(
          { id: "73", url: `${O}/products/73`, name: saved ? "New lamp" : "Old lamp" },
          { headers: set ? { "set-cookie": set } : {} },
        );
      },
    });
    const result = await executor.execute(action(update.actionType));
    return { status: result.outcome?.status, posts, error: result.error };
  };
  const saved = () => Response.json({ success: true });

  it("keeps its session when a cookie for another address changes", async () => {
    const run1 = await run(saved, "area=x; Path=/elsewhere; Secure; HttpOnly");
    expect(run1.status, run1.error).toBe("completed");
  });

  it("is not sent when the check itself changes the session", async () => {
    expect((await run(saved, "sid=two; Path=/; Secure")).posts).toBe(0);
  });

  it.each<[string, Operation[]]>([
    ["is missing", []],
    ["is a write", [{ ...read, effect: "reversible-write" }]],
    ["learned no fields", [{ ...read, extraction: undefined }]],
  ])("is not sent when the declared check %s", async (_name, reads) => {
    const usable = await run(saved);
    expect(usable.posts).toBe(1);
    // The policy comes from the host, or from the stored model.
    const stored = readSiteModel(
      await writeSiteModel(model([{ ...update, writeResponse: policy }, read, login])),
    );
    stored.operations = [...stored.operations.filter((op) => op.id !== read.id), ...reads];
    for (const options of [
      { model: model([update, ...reads, login]), writeResponses: { [update.id]: policy } },
      { model: stored },
    ]) {
      const result = await run(saved, undefined, options);
      expect(result.posts).toBe(0);
      expect(result.status).not.toBe("completed");
    }
  });

  it.each<[string, () => Response, string]>([
    ["a next page", () => Response.json({ success: true, redirect: "/items/42" }), "completed"],
    ["a sign-in page", () => Response.json({ success: true, redirect: "/login" }), "uncertain"],
    ["a learned page", () => Response.json({ redirect: "/portal?view=entry" }), "uncertain"],
  ])("reads an instruction in JSON to go to %s", async (_name, answer, status) => {
    const result = await run(answer);
    expect(result.status, result.error).toBe(status);
  });

  const redirect =
    (location: string, body: unknown = {}) =>
    () =>
      Response.json(body, { status: 302, headers: { location } });
  it.each<[string, () => Response, string]>([
    ["goes to a plain page", redirect("/welcome"), "completed"],
    ["states a failure", redirect("/welcome", { success: false }), "uncertain"],
    [
      "shows a failure",
      () =>
        new Response('<p class="error">Not saved</p>', {
          status: 302,
          headers: { location: "/welcome", "content-type": "text/html" },
        }),
      "uncertain",
    ],
    [
      "names a failure in a heading",
      () =>
        new Response("<h1>Validation error</h1>", {
          status: 302,
          headers: { location: "/welcome", "content-type": "text/html" },
        }),
      "uncertain",
    ],
    ...(
      [
        ["Redirecting to /authors/42", "completed"],
        ["Blog in brief", "completed"],
        ["Authors", "completed"],
        ["Access denied", "uncertain"],
        ["Invalid token", "uncertain"],
        ["NotAuthorized", "uncertain"],
        ["Please log in", "uncertain"],
        ["Access tokens expired", "uncertain"],
        ["Sign\u2011in required", "uncertain"],
        ["You don’t have the right permissions", "uncertain"],
        ["Permission required", "uncertain"],
        ["No permission", "uncertain"],
        ["This page requires permission", "uncertain"],
        ["Request permission", "uncertain"],
        ["Permission to view this page is required", "uncertain"],
        ["Invalid permissions", "uncertain"],
        ["Permissions updated", "completed"],
        ["Edit permissions", "completed"],
      ] as const
    ).map(([title, status]): [string, () => Response, string] => [
      `has the title "${title}"`,
      () =>
        new Response(`<title>${title}</title><p>Go on</p>`, {
          status: 302,
          headers: { location: "/welcome", "content-type": "text/html" },
        }),
      status,
    ]),
    ["names a learned page", redirect("/welcome", { redirect: "/portal?view=entry" }), "uncertain"],
    [
      "goes to a learned sign-in page with this address",
      redirect("/portal?view=entry&o=%2Fproducts%2Fupdate"),
      "uncertain",
    ],
  ])("judges each redirect: one that %s", async (_name, answer, status) => {
    const result = await run(answer);
    expect(result.status, result.error).toBe(status);
  });
});

it("does not take an instruction to go on for a finished write", async () => {
  const executor = createExecutor({
    model: model([post]),
    sessions: new InMemorySessions(),
    gate: allow,
    fetch: async () => Response.json({ redirect: "/confirm" }),
  });
  expect((await executor.execute(action(post.actionType))).outcome?.status).toBe("uncertain");
});

it.each<[object, boolean]>([
  [{ expired: true, title: "Private sale" }, false],
  [{ expired: true, description: "Members only" }, false],
  [{ expired: true, author: { loginUrl: "/login" } }, false],
  [{ expired: true, loginUrl: "login" }, true],
  [{ expired: true, login: "login" }, true],
  [{ expired: true, login: "example" }, false],
  [{ expired: true, message: "Please sign in again" }, true],
  [{ expired: true, message: "Your session has expired" }, true],
  [{ expired: true, message: "The training session is full" }, false],
  [{ data: { notice: { expired: true, loginUrl: "login" } } }, true],
  [{ data: { items: [{ expired: true, loginUrl: "login" }] } }, false],
  [{ error: { expired: true, loginUrl: "login" } }, true],
  [{ expired: false, loginUrl: "login" }, false],
  [{ data: { message: "Your session has expired", loginUrl: "/login" } }, true],
  [{ author: { message: "Your session has expired", loginUrl: "/login" } }, false],
])("tells an ended session from an expired item: %j", (answer, ended) => {
  const body = JSON.stringify(answer);
  expect(reportsSessionEnd({ body, contentType: "application/json" })).toBe(ended);
});

it.each<[string, boolean]>([
  ["/items/42", false],
  ["/plugins/3?next=/login", false],
  ["/authors/7", false],
  ["/auth/profile", false],
  ["/account/login-history", false],
  ["/customer_login/", true],
  ["login", true],
  ["/account/sign-in?next=/items", true],
  ["/index.php?route=account/login", true],
  ["https://login.shop.test/", true],
  ["/UserLogin.aspx", true],
  ["/#/login", true],
])("tells whether a redirect in JSON leads to a sign-in page: %s", (redirect, failure) => {
  expect(jsonFailure({ redirect })).toBe(failure);
});

it.each<[string, string, string, string | undefined, boolean]>([
  // before, after, the fixed value, the declared datatype, whether the write shows
  ["10.0", "1e1", "1e1", undefined, false],
  ["9", "10.0", "10", undefined, true],
  ["010", "10", "10", `${X}string`, true],
  ["9", "10.0", "10", `${X}string`, false],
  ["9", "10.0", "10", `${X}integer`, true],
  ["0", "10", "010", undefined, false],
  ["0", "010", "010", undefined, true],
  ["1.0000000000000001", "1e0", "1e0", `${X}double`, false],
  ["1.00000001", "1", "1", `${X}float`, false],
  ["1.00000001", "1", "1", `${X}double`, true],
  ["0", "2e309", "1e309", `${X}double`, false],
  ["0", "2e39", "1e39", `${X}float`, false],
  ["2e309", "1e309", "1e309", `${X}double`, false],
  ["0,75", "1,25", "1,25", "https://example.test/types#float", true],
])("compares a fixed value by its type: %s, %s, %s (%s)", (before, after, value, type, shown) => {
  const snapshot = (text: string) => ({ values: new Map([[`${S}position`, [text]]]) });
  expect(
    effectChangesMatch(
      {
        operation: "urn:item",
        bind: {},
        identityInput: "id",
        identityPattern: `${O}/{id}`,
        changes: [],
        constantChanges: [{ name: "position", value, property: `${S}position` }],
      },
      snapshot(before),
      snapshot(after),
      () => undefined,
      () => undefined,
      () => type,
    ),
  ).toBe(shown);
});

it("takes a created item only from what the page shows", async () => {
  const extraction: Extraction = {
    format: "html",
    itemType: `${S}Product`,
    idField: `${S}url`,
    fields: [
      { property: `${S}url`, path: "a.self", attribute: "href", datatype: "iri" },
      { property: `${S}name`, path: ".name" },
    ],
  };
  const check = (body: string) =>
    verifiedReadBackItem(
      extraction,
      body,
      `${O}/products/73`,
      "73",
      `${S}name`,
      "Example lamp",
      (value) => value,
      { identityPattern: `${O}/products/{id}` },
    );
  const link = '<a class="self" href="/products/73">Link</a>';
  const name = '<p class="name">Example lamp</p>';
  expect(await check(`<main>${link}${name}</main>`)).toBe(true);
  expect(await check(`<main>${link}<template>${name}</template></main>`)).toBe(false);
  expect(await check(`<main>${link}<div hidden>${name}</div></main>`)).toBe(false);
  expect(await check(`<main><div hidden>${link}</div>${name}</main>`)).toBe(false);
  const title = {
    ...extraction.fields[1],
    property: `${S}name`,
    path: "input",
    attribute: "value",
  };
  extraction.fields = [...extraction.fields.slice(0, 1), title];
  const control = (type: string) =>
    `<main>${link}<input type="${type}" value="Example lamp"></main>`;
  expect(await check(control("text"))).toBe(true);
  expect(await check(control("HIDDEN"))).toBe(false);
});

it("leaves a text with a private address out of the observation", async () => {
  const shown = async (text: string) => {
    const fields = [{ property: `${S}name`, path: "/name" }];
    const { turtle } = await extract(
      { format: "json", itemType: `${S}Product`, fields },
      JSON.stringify({ name: text }),
      { baseUrl: O, redact: (value) => value },
    );
    return turtle.includes("fixture-key");
  };
  for (const text of [
    "See https://user:fixture-key@shop.test/files",
    "See https:\\\\fixture-key@shop.test",
    "See https:/\t/user:fixture-key@shop.test",
    "See /files?\tkey=fixture-key",
  ])
    expect(await shown(text), text).toBe(false);
  for (const text of [
    "Mail fixture-key@shop.test",
    "By https://shop.test/@fixture-key",
    "Really? fixture-key",
  ])
    expect(await shown(text), text).toBe(true);
});

it("reads an instruction to go on only from the answer itself", async () => {
  const view: Operation = {
    ...post,
    id: "urn:view",
    label: "View account",
    actionType: `${S}ViewAction`,
    effect: "read",
    session: "signed-in",
    inputs: [],
    request: { method: "GET", urlTemplate: `${O}/account` },
  };
  const run = async (body: object) => {
    const sessions = new InMemorySessions();
    sessions.set(O, undefined, { cookies: [cookie("sid", "one")] });
    const executor = createExecutor({
      model: model([view]),
      sessions,
      gate: allow,
      fetch: async () => Response.json(body),
    });
    return (await executor.execute(action(view.actionType))).status;
  };
  expect(await run({ author: { redirect: "/account/login" } })).toBe("done");
  expect(await run({ redirect: "/auth/profile" })).toBe("done");
  expect(await run({ data: { redirect: "/account/login" } })).toBe("error");
});

it("leaves an address with credentials or an unusual query out of the observation", async () => {
  for (const address of [
    "https://user:fixture-key@shop.test/files/1",
    `${O}/files/1?'fixture-key'`,
    "/files/1?fixture-key",
  ])
    for (const untrusted of [true, false]) {
      const out = await extract(
        {
          format: "json",
          itemType: `${S}Product`,
          fields: [{ property: `${S}url`, path: "/url", datatype: "iri", untrusted }],
        },
        JSON.stringify({ url: address }),
        { baseUrl: O, redact: (value) => value },
      );
      expect(out.turtle).not.toContain("fixture-key");
    }
});
