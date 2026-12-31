// AUTHORED-BY Claude Opus 5.6
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Planner, PlannerInput, TraceStep } from "@jeswr/agent-browser";
import { holdsSecret } from "@jeswr/agent-browser";
import { type Operation, SCHEMA } from "@jeswr/site-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureHar } from "../src/har.js";
import { mapResponse } from "../src/response.js";
import { runBenchmark } from "../src/run.js";
import type { BenchTask, Transport } from "../src/types.js";
import { emptyModel, fixtureConfig, trace } from "./helpers.js";

const origin = "http://127.0.0.1:7770";
const directories: string[] = [];
afterEach(async () => {
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true });
});
const task: BenchTask = {
  task_id: 8,
  sites: ["shopping"],
  taskType: "MUTATE",
  intent: "Change the nickname",
  start_urls: [`${origin}/`],
};
const operation: Operation = {
  id: "urn:fixture:save",
  actionType: `${SCHEMA}UpdateAction`,
  label: "Save",
  inputs: [],
  request: { method: "GET", urlTemplate: `${origin}/list` },
  extraction: { format: "html", itemType: `${SCHEMA}WebPage`, fields: [] },
  effect: "read",
  session: "none",
  provenance: {
    derivedFrom: [],
    method: "manual",
    confidence: 1,
    learnedAt: "2026-12-30T00:00:00Z",
  },
};
async function run(transport: Transport, planner: Planner, taskTimeoutMs = 5000) {
  const out = await mkdtemp(join(tmpdir(), "webarena-r25-"));
  directories.push(out);
  const config = fixtureConfig();
  config.taskTimeoutMs = taskTimeoutMs;
  const metrics = await runBenchmark({
    config,
    tasks: [task],
    out,
    planner: "claude",
    model: "fixture",
    models: { shopping: { ...emptyModel(), operations: [operation] } },
    transport,
    plannerFactory: () => planner,
  });
  return { metrics: metrics[0], har: await readFile(join(out, "8/network.har"), "utf8") };
}
const html = (body = "<p>Page</p>", headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "Content-Type": "text/html", ...headers } });

describe("the benchmark harness", () => {
  it.each([
    "q7w2k9r4t6y1p8",
    "q7w2k9",
  ])("gives the planner no start address that holds session material: %s", async (secret) => {
    const prompts: PlannerInput[] = [];
    const planner: Planner = {
      async next(input) {
        prompts.push(input);
        return { kind: "answer", text: "Done" };
      },
    };
    await run(async (input) => {
      const { pathname } = new URL(new Request(input).url);
      if (pathname !== "/") return html();
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/s/x${secret}y/home`,
          "Set-Cookie": `sid=${secret}; Path=/; HttpOnly`,
        },
      });
    }, planner);
    await run(async () => html(), planner);
    expect(prompts).toHaveLength(2);
    expect(JSON.stringify(prompts[0])).not.toContain(secret);
    expect(prompts[0]?.history[0]?.observations).toBe("");
    expect(prompts[1]?.history[0]?.observations).toContain(`${origin}/`);
  });

  it("gives the planner no start address with a private value that a form encoded", async () => {
    const prompts: PlannerInput[] = [];
    await run(
      async (input) =>
        new URL(new Request(input).url).pathname === "/"
          ? new Response(null, {
              status: 302,
              headers: {
                Location: "/home?q=xab+cdy",
                "Set-Cookie": "sid=ab%20cd; Path=/; HttpOnly",
              },
            })
          : html(),
      {
        async next(input) {
          prompts.push(input);
          return { kind: "answer", text: "Done" };
        },
      },
    );
    expect(prompts[0]?.history[0]?.observations).toBe("");
  });

  it.each([
    ["application/json", '{"echo":["abc123"],"name":"Robin"}'],
    ["application/problem+json", '{"detail":"abc123","name":"Robin"}'],
    ["text/html", '<meta name="entry" content="abc123"><p>Robin</p>'],
  ])("saves no short cookie of a session that %s repeats", async (type, body) => {
    const { har } = await run(
      async () =>
        new Response(body, {
          headers: { "Content-Type": type, "Set-Cookie": "sid=abc123; Path=/; HttpOnly" },
        }),
      { next: async () => ({ kind: "answer", text: "Done" }) },
    );
    expect(har).toContain("Robin");
    expect(har).not.toContain("abc123");
  });

  it("knows a private value with a plus and a space in the form's own spelling", () => {
    const secrets = new Set(["ab+c d9"]);
    expect(holdsSecret(secrets, "/home?q=xab%2Bc+d9y")).toBe(true);
    expect(holdsSecret(secrets, "/home?q=ab%2Bc")).toBe(false);
  });

  it("saves no short cookie of an answer that breaks off, wherever it stands", async () => {
    const recorder = captureHar(async (input) => {
      const { pathname } = new URL(new Request(input).url);
      if (pathname !== "/broken")
        return html(
          '<meta name="entry" content="abc123"><input title="Length > 8" name="token" value="other77"><b>Robin</b><p>Welcome</p>',
        );
      return new Response(new ReadableStream({ start: (c) => c.error(new Error("cut")) }), {
        status: 302,
        headers: {
          Location: "/next?abc123=1#abc123",
          "Set-Cookie": "sid=abc123; Path=/; HttpOnly",
        },
      });
    });
    await expect(recorder.transport("https://shop.test/broken")).rejects.toThrow();
    await recorder.transport("https://shop.test/next?abc123=1#abc123");
    await recorder.transport("https://shop.test/tags", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "tag=sale&tag=abc123",
    });
    await recorder.transport("https://shop.test/next#state=1&access_token=other77");
    await recorder.transport("https://shop.test/next#id_token=other77&next=/orders?tab=open", {
      method: "POST",
      headers: { "Content-Type": "Application/X-WWW-Form-Urlencoded" },
      body: "csrf_token=other77",
    });
    const saved = JSON.stringify(recorder.har());
    expect(saved).not.toContain("abc123");
    expect(saved).not.toContain("other77");
    expect(saved).toContain("tag=sale&tag=%5Bredacted%5D");
    expect(saved).toContain("Robin");
    expect(saved).toContain("/next");
  });

  it("keeps the messages of the shop in the cookies that it saves", async () => {
    const recorder = captureHar(async () => html());
    await recorder.transport("https://shop.test/", {
      headers: { Cookie: "sid=abc123; mage-messages=item-was-added" },
    });
    const saved = JSON.stringify(recorder.har((text) => text.includes("item-was-added")));
    expect(saved).toContain("sid=[redacted]; mage-messages=item-was-added");
    expect(saved).not.toContain("abc123");
  });

  it("ends an action with the task, even when the transport never answers", async () => {
    const began = performance.now();
    const waiting = vi.fn(() => new Promise<Response>(() => {}));
    const { metrics } = await run(
      (input) => (new Request(input).url.endsWith("/list") ? waiting() : Promise.resolve(html())),
      {
        async next() {
          await new Promise((done) => setTimeout(done, 1000)); // Most of the time goes to planning.
          return { kind: "act", turtle: `[] a <${SCHEMA}UpdateAction>.` };
        },
      },
      1400,
    );
    expect(waiting).toHaveBeenCalledTimes(1);
    expect(performance.now() - began).toBeLessThan(2000);
    expect(metrics?.outcome).toBe("timeout");
  });

  it("saves no password, whatever the name of its field or its length", async () => {
    const password = "ab12cd3";
    const recorder = captureHar(
      async () => html(`<input name="field7" value="${password}"><p>Welcome</p>`),
      undefined,
      [password],
    );
    const post = (type: string, body: string) =>
      recorder.transport(`https://shop.test/login?entry=${password}`, {
        method: "POST",
        headers: { "Content-Type": type },
        body,
      });
    await post("application/x-www-form-urlencoded", `user=robin&field7=${password}`);
    await post("application/json", JSON.stringify({ user: "robin", nested: [{ x: password }] }));
    await post("application/x-www-form-urlencoded", "userPassword=other77&user=robin");
    for (const [type, body] of [
      ["application/json", JSON.stringify({ echo: [password] })],
      ["application/problem+json", JSON.stringify({ detail: password })],
      ["text/html", `<meta name="entry" content="${password}">`],
    ] as const) {
      const other = captureHar(
        async () => new Response(body, { headers: { "Content-Type": type } }),
        undefined,
        [password],
      );
      await other.transport("https://shop.test/");
      expect(JSON.stringify(other.har()), type).not.toContain(password);
    }
    const saved = JSON.stringify(recorder.har());
    expect(saved).not.toContain(password);
    expect(saved).not.toContain("other77");
    expect(saved).toContain("robin");
    expect(saved).toContain("Welcome");
  });

  it("lets no later read hide a change that may not have completed", () => {
    const step = (extra: Partial<TraceStep>): TraceStep => ({
      index: 1,
      kind: "act",
      status: "done",
      statuses: ["done"],
      observations: "",
      elapsedMs: 1,
      promptTokensEstimate: 1,
      ...extra,
    });
    const status = (...steps: Partial<TraceStep>[]) => {
      const input = trace("Done");
      input.steps.push(...steps.map(step));
      return mapResponse("MUTATE", input).status;
    };
    const read = { effect: "read" as const };
    const write = { effect: "irreversible-write" as const };
    expect(status({ ...write, status: "error", outcome: "uncertain" }, read)).toBe("UNKNOWN_ERROR");
    expect(
      status(
        { ...write, outcome: "completed" },
        { ...write, status: "repeat-blocked", outcome: "uncertain" },
        read,
      ),
    ).toBe("UNKNOWN_ERROR");
    const failed = trace('{"status":"NOT_FOUND_ERROR"}');
    failed.steps.push(step({ ...write, status: "error", outcome: "uncertain" }));
    expect(mapResponse("MUTATE", failed).status).toBe("UNKNOWN_ERROR");
    for (const text of ['{"status":"ODD"}', '{"status":"SUCCESS","task_type":"NAVIGATE"}'])
      expect(mapResponse("MUTATE", { ...failed, text }).status).toBe("UNKNOWN_ERROR");
    expect(status({ ...write, status: "refused" }, read)).toBe("UNKNOWN_ERROR");
    expect(status({ ...write, outcome: "completed" }, read)).toBe("SUCCESS");
    expect(status({ ...write, status: "refused" }, { ...write, outcome: "completed" })).toBe(
      "SUCCESS",
    );
  });
});
