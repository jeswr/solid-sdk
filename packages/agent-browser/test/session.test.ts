// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { InMemorySessions } from "@jeswr/site-executor";
import { readSiteModel, writeSiteModel } from "@jeswr/site-model";
import { describe, expect, it, vi } from "vitest";
import { shopPlanner } from "../src/demo.js";
import {
  createExecutorFetch,
  createTaskExecutor,
  loginWithPassword,
  type PlannerInput,
  promptFor,
  runTask,
  scriptedPlanner,
} from "../src/index.js";
import { readQuads } from "../src/rdf.js";
import { buy, injection, modelFixture, productIri, search } from "./fixtures.js";

/** Inject HTTP at the existing executor seam; use the real compiler, gate, cookies and extraction. */
function transport(longReviews = false) {
  const password = 'secret-$`"password';
  const sid = "fictional-session-value";
  const csrf = "fictional-csrf-value";
  let orders = 0;
  const fetcher = vi.fn<NonNullable<import("@jeswr/site-executor").ExecutorOptions["fetch"]>>(
    async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      expect(init?.redirect).toBe("manual");
      if (url.pathname === "/login" && (init?.method ?? "GET") === "GET")
        return new Response(`<input name="csrf_token" value="${csrf}">`, {
          headers: { "Set-Cookie": `csrf=${csrf}; Path=/; Secure` },
        });
      if (url.pathname === "/login") {
        const fields = new URLSearchParams(String(init?.body));
        expect(fields.get("username")).toBe("alex@example.test");
        expect(fields.get("password")).toBe(password);
        expect(fields.get("csrf_token")).toBe(csrf);
        expect(headers.get("cookie")).toContain(csrf);
        return new Response(null, {
          status: 303,
          headers: { Location: "/account", "Set-Cookie": `sid=${sid}; Path=/; HttpOnly; Secure` },
        });
      }
      if (url.pathname === "/account")
        return new Response(null, { status: headers.get("cookie")?.includes(sid) ? 200 : 401 });
      if (url.pathname === "/api/search")
        return Response.json({
          items: [
            {
              url: productIri,
              name: "Trail Runner sneakers",
              price: "20.00",
              currency: "GBP",
              review: `${injection.repeat(longReviews ? 60 : 1)}. ${sid} ${password}`,
            },
          ],
        });
      if (url.pathname === "/checkout") {
        expect(headers.get("cookie")).toContain(sid);
        expect(JSON.parse(String(init?.body))).toEqual({ id: "104" });
        return Response.json({ order: ++orders });
      }
      throw new Error("Unexpected fixture route");
    },
  );
  return { fetch: fetcher, password, sid, csrf, orders: () => orders };
}

describe("host login and real executor composition (in-process transport)", () => {
  it("stops a task at its own sign-in even when a later task can use a replacement", async () => {
    const model = modelFixture();
    const fixture = transport();
    let generation = 1;
    const sessions = {
      async get() {
        const current = generation;
        return { cookies: [], isCurrent: async () => current === generation };
      },
      async update() {},
    };
    const executor = createTaskExecutor({ model, sessions, fetch: fixture.fetch });
    const action = { kind: "act" as const, turtle: search };
    const next = vi.fn(async () => {
      generation++;
      return action;
    });
    const options = {
      model,
      executor,
      goal: "Find shoes",
      approver: () => "deny" as const,
      maxSteps: 2,
    };
    const stopped = await runTask({ ...options, planner: { next } });
    expect(stopped.outcome).toBe("stopped");
    expect(next).toHaveBeenCalledOnce();
    expect(fixture.fetch).not.toHaveBeenCalled();
    const replacement = await runTask({
      ...options,
      planner: scriptedPlanner([action, { kind: "answer", text: "Done" }]),
    });
    expect(replacement.outcome).toBe("answer");
    expect(fixture.fetch).toHaveBeenCalledOnce();
  });

  it("ends the task when its sign-in ends while the person considers an action", async () => {
    const model = modelFixture();
    const fixture = transport();
    const sessions = new InMemorySessions();
    let current = true;
    sessions.set(model.site, "buyer", {
      cookies: [{ name: "sid", value: fixture.sid, domain: "shop.test", path: "/" }],
      isCurrent: async () => current,
    });
    const executor = createTaskExecutor({
      model,
      sessions,
      persona: "buyer",
      fetch: fixture.fetch,
    });
    const approver = vi.fn(() => {
      current = false;
      return "approve" as const;
    });
    const trace = await runTask({
      goal: "Buy the shoes",
      model,
      executor,
      planner: shopPlanner(),
      approver,
      persona: "buyer",
    });
    expect(approver).toHaveBeenCalledOnce();
    expect(trace.outcome).toBe("stopped");
    expect(trace.steps.map((step) => step.status)).toEqual(["done", "denied"]);
    expect(fixture.orders()).toBe(0);
    expect(fixture.fetch.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
  });

  it("merges host cookie declarations with vault and current-model declarations after rebuilds", async () => {
    const model = modelFixture();
    const sessions = new InMemorySessions();
    const cookieContext = {
      model: { operations: [] },
      declaredNames: ["ticket"],
      loginCookieNames: ["permit"],
    };
    const values = ["Ab4xYz", "Cd6wVu", "Ef8rTu", "Gh7jKl", "Jk9mNo"];
    sessions.set(model.site, undefined, {
      credentialCookies: ["badge"],
      cookies: ["ticket", "permit", "badge", "current", "updated"].map((name, index) => ({
        name,
        value: `"${values[index]}"`,
        domain: "shop.test",
        path: "/",
        httpOnly: false,
      })),
    });
    model.login = [{ method: "passkey", sessionCookies: ["current"] }];
    const executor = createTaskExecutor({ model, sessions, cookieContext });
    const request = {
      node: "urn:request",
      types: ["https://schema.org/UnknownAction"],
      values: () => [],
    };
    await executor.execute(request);
    expect(executor.redact?.(values.join(" "))).toBe(
      "[redacted] [redacted] [redacted] [redacted] Jk9mNo",
    );
    const rebuilt = executor.withModel?.({
      ...model,
      login: [{ method: "passkey", sessionCookies: ["updated"] }],
    });
    expect(rebuilt).toBeDefined();
    await rebuilt?.execute(request);
    expect(rebuilt?.redact?.(values.join(" "))).toBe(
      "[redacted] [redacted] [redacted] [redacted] [redacted]",
    );
    expect(cookieContext.model).toEqual({ operations: [] });
    expect(cookieContext.declaredNames).toEqual(["ticket"]);
  });

  it("retains host cookie context when remembering cookies after password login", async () => {
    const model = modelFixture();
    const sessions = new InMemorySessions();
    const fixture = transport();
    sessions.set(model.site, undefined, {
      credentialCookies: ["badge"],
      cookies: [
        { name: "ticket", value: '"Ab4xYz"', domain: "shop.test", path: "/" },
        { name: "permit", value: '"Cd6wVu"', domain: "shop.test", path: "/" },
        { name: "badge", value: '"Ef8rTu"', domain: "shop.test", path: "/" },
      ],
    });
    await loginWithPassword(
      model,
      createExecutorFetch({
        model,
        sessions,
        fetch: fixture.fetch,
        cookieContext: { declaredNames: ["ticket"], loginCookieNames: ["permit"] },
      }),
      {
        username: "alex@example.test",
        password: fixture.password,
      },
    );
    // This executor has no declarations of its own: login must populate the shared secret set.
    const executor = createTaskExecutor({ model, sessions });
    expect(executor.redact?.("Ab4xYz Cd6wVu Ef8rTu")).toBe("[redacted] [redacted] [redacted]");
  });

  it.each([
    "verified",
    "no probe",
    "failed probe",
  ])("r9 verifies sign-in after an Uncertain login redirect: %s", async (mode) => {
    const fixture = transport();
    const model = modelFixture();
    const route = model.login?.[0];
    if (!route) throw new Error("Missing fixture login route");
    if (mode === "no probe") route.probeUrl = undefined;
    const calls: string[] = [];
    const sessions = new InMemorySessions();
    const fetcher: typeof fixture.fetch = vi.fn(async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname}`);
      if (mode === "failed probe" && calls.filter((call) => call === "GET /account").length > 1)
        return new Response(null, { status: 401 });
      return fixture.fetch(url, init);
    });
    const run = loginWithPassword(model, createExecutorFetch({ model, sessions, fetch: fetcher }), {
      username: "alex@example.test",
      password: fixture.password,
    });
    if (mode === "verified") await expect(run).resolves.toBeUndefined();
    else await expect(run).rejects.toThrow("Password login failed");
    expect(calls.filter((call) => call === "POST /login")).toHaveLength(1);
    expect(calls.filter((call) => call === "GET /account")).toHaveLength(
      mode === "no probe" ? 1 : 2,
    );
  });
  it.each([
    "approve",
    "deny",
  ] as const)("%s gates the write and isolates sessions, secrets and untrusted reviews", async (decision) => {
    const fixture = transport();
    const model = readSiteModel(await writeSiteModel(modelFixture()));
    const sessions = new InMemorySessions();
    expect((await fixture.fetch("https://shop.test/account", { redirect: "manual" })).status).toBe(
      401,
    );
    const executorFetch = createExecutorFetch({
      model,
      sessions,
      persona: "buyer",
      fetch: fixture.fetch,
    });
    await loginWithPassword(model, executorFetch, {
      username: "alex@example.test",
      password: fixture.password,
    });
    expect(await sessions.get(model.site)).toBeUndefined();
    expect(
      (await sessions.get(model.site, "buyer"))?.cookies.find((c) => c.name === "sid")?.value,
    ).toBe(fixture.sid);
    const executor = createTaskExecutor({
      model,
      sessions,
      persona: "buyer",
      fetch: fixture.fetch,
    });
    const inputs: PlannerInput[] = [];
    const approver = vi.fn((_approval: import("@jeswr/site-executor").ApprovalRequest) => decision);
    const trace = await runTask({
      goal: "Buy the Trail Runner sneakers if they cost no more than GBP 20",
      model,
      executor,
      planner: shopPlanner((input) => inputs.push(input)),
      approver,
      persona: "buyer",
    });
    expect(trace.steps.map((s) => s.status)).toEqual([
      "done",
      decision === "approve" ? "done" : "denied",
      "answer",
    ]);
    expect(fixture.orders()).toBe(decision === "approve" ? 1 : 0);
    expect(approver).toHaveBeenCalledTimes(1);
    expect(approver.mock.calls[0]?.[0]?.summary).toContain('"Trail Runner sneakers"');
    expect(approver.mock.calls[0]?.[0]?.summary).toContain('"id"="104"');
    expect(approver.mock.calls[0]?.[0]?.summary).toContain("for GBP 20.00");
    const text = JSON.stringify([inputs, trace]);
    for (const value of ["<html", "Set-Cookie", fixture.password, fixture.sid, fixture.csrf])
      expect(text).not.toContain(value);
    expect(inputs[1]?.history[0]?.observations).toContain("sab:UntrustedText");
    const quads = readQuads(inputs[1]?.history[0]?.observations ?? "");
    const textQuad = quads.find((q) => q.object.value.includes(injection));
    expect(textQuad?.predicate.value).toBe("http://www.w3.org/1999/02/22-rdf-syntax-ns#value");
    expect(
      quads.some(
        (q) =>
          textQuad &&
          q.subject.equals(textQuad.subject) &&
          q.object.value.endsWith("#UntrustedText"),
      ),
    ).toBe(true);
    for (const input of inputs) {
      expect(promptFor(input)).not.toContain("/api/search");
      expect(promptFor(input)).not.toContain("/login");
    }
    expect(trace.steps[1]?.request).toContain(productIri);
  });

  it("refuses origin escapes without sending cookies, credentials or following redirects", async () => {
    const model = modelFixture();
    const sessions = new InMemorySessions();
    const fetcher = vi.fn<NonNullable<import("@jeswr/site-executor").ExecutorOptions["fetch"]>>();
    const executorFetch = createExecutorFetch({ model, sessions, fetch: fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    const login = model.operations[0];
    if (!login) throw new Error("Missing fixture login");
    login.request.urlTemplate = "https://attacker.test/login";
    await expect(
      loginWithPassword(model, executorFetch, {
        username: "alex@example.test",
        password: "secret",
      }),
    ).rejects.toThrow("Password login failed");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("a scripted planner buying twice creates one order, with completion ahead of long reviews", async () => {
    const fixture = transport(true);
    const model = modelFixture();
    const sessions = new InMemorySessions();
    await loginWithPassword(model, createExecutorFetch({ model, sessions, fetch: fixture.fetch }), {
      username: "alex@example.test",
      password: fixture.password,
    });
    const executor = createTaskExecutor({ model, sessions, fetch: fixture.fetch });
    const approver = vi.fn(() => ({ limit: 20 }));
    const trace = await runTask({
      goal: "Buy once",
      model,
      executor,
      approver,
      observationBudget: 1200,
      planner: scriptedPlanner([
        { kind: "act", turtle: buy },
        (input) => {
          const turtle = input.history[0]?.observations ?? "";
          expect(readQuads(turtle)[0]?.object.value).toBe(
            "https://jeswr.org/ns/site-action#ActionOutcome",
          );
          expect(turtle).toContain("sab:Completed");
          expect(turtle).toContain("schema:orderNumber");
          expect(turtle.indexOf("schema:orderNumber")).toBeLessThan(turtle.indexOf("schema:name"));
          return { kind: "act", turtle: buy };
        },
        (input) => {
          expect(input.history[1]?.status).toBe("repeat-blocked");
          return { kind: "answer", text: "One order placed." };
        },
      ]),
    });
    expect(trace.steps.map((s) => s.status)).toEqual(["done", "repeat-blocked", "answer"]);
    expect(fixture.orders()).toBe(1);
    expect(approver).toHaveBeenCalledTimes(1);
    expect(trace.steps[0]?.observations.length).toBeGreaterThan(1200);
  });

  it("treats login failure as a host error with no response body or credentials", async () => {
    const model = modelFixture();
    const sessions = new InMemorySessions();
    const executorFetch = createExecutorFetch({
      model,
      sessions,
      fetch: vi.fn(async () => new Response("secret-password", { status: 403 })),
    });
    await expect(
      loginWithPassword(model, executorFetch, {
        username: "alex@example.test",
        password: "secret-password",
      }),
    ).rejects.toThrow("Password login failed; check credentials and the learned login route.");
    expect(await sessions.get(model.site)).toBeUndefined();
    model.login = [];
    await expect(
      loginWithPassword(model, executorFetch, {
        username: "alex@example.test",
        password: "secret-password",
      }),
    ).rejects.toThrow("no password login");
  });
});

it("keeps numeric identities intact when a preference cookie has a one-character value", async () => {
  const model = modelFixture(),
    sessions = new InMemorySessions();
  sessions.set(model.site, undefined, {
    cookies: [
      { name: "preference", value: "1", domain: "shop.test", path: "/" },
      { name: "session", value: "fictional-session-secret", domain: "shop.test", path: "/" },
    ],
  });
  const executor = createTaskExecutor({ model, sessions });
  // Loading a session refreshes the host's known secret set even for a nonmatching request.
  await executor.execute({
    node: "urn:request",
    types: ["https://schema.org/UnknownAction"],
    values: () => [],
  });
  expect(executor.redact?.("http://127.0.0.1:9999/items/18 fictional-session-secret")).toBe(
    "http://127.0.0.1:9999/items/18 [redacted]",
  );
});

it.each([
  true,
  false,
])("preserves a one-character cookie in host redaction regardless of classification: %s", async (httpOnly) => {
  const model = modelFixture(),
    sessions = new InMemorySessions();
  sessions.set(model.site, undefined, {
    cookies: [
      { name: "preference", value: "1", httpOnly, domain: "shop.test", path: "/" },
      { name: "session", value: "Ab7xQ2", httpOnly: true, domain: "shop.test", path: "/" },
    ],
  });
  const executor = createTaskExecutor({ model, sessions });
  await executor.execute({
    node: "urn:request",
    types: ["https://schema.org/UnknownAction"],
    values: () => [],
  });
  expect(executor.redact?.("/items/1 /items/18 Ab7xQ2")).toBe("/items/1 /items/18 [redacted]");
});
