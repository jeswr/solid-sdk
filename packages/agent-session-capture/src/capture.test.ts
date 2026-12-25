// AUTHORED-BY Codex GPT-6.1-Sol

import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { ChatWriter } from "@jeswr/solid-chat-interop";
import { createChatPodPort } from "@jeswr/solid-mcp";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import * as fs from "fs/promises";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { createServer } from "http";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CaptureOptions, runCaptureWithin, runCapture as startCapture } from "./capture.js";
import * as io from "./io.js";
import { digest } from "./parsers.js";
import { createCaptureTestTransport } from "./testing.js";

vi.mock("@jeswr/guarded-fetch/node", async (original) => {
  const node = await original<typeof import("@jeswr/guarded-fetch/node")>();
  return { ...node, createNodeGuardedFetch: vi.fn(node.createNodeGuardedFetch) };
});

// Vitest stops waiting for a test at its timeout but cannot stop the test body, which
// keeps writing to its temporary home while afterEach removes it (ENOTEMPTY on rmdir,
// PR #675). Every asynchronous operation a test performs on its home goes through this
// gate. afterEach closes it, so late calls reject without touching the disk, and waits
// for the operations already started before removing the directory.
let gate: { closed: boolean; pending: Set<Promise<unknown>> } = {
  closed: true,
  pending: new Set(),
};
function gated<F extends (...args: never[]) => Promise<unknown>>(operation: F): F {
  return ((...args: Parameters<F>) => {
    const current = gate;
    if (current.closed) return Promise.reject(new Error("test finished; late work refused"));
    const pending = operation(...args);
    current.pending.add(pending);
    const settle = () => current.pending.delete(pending);
    pending.then(settle, settle);
    return pending;
  }) as F;
}
const runCapture = gated(startCapture);
// Uploads through the real chat port can outlast the production hook's ten-second budget on a
// loaded runner, storing only part of a conversation (sst-30d0). Tests in that block use a
// longer default budget; tests that exercise the deadline pass an explicit, shorter budgetMs.
const runRealPortCapture = gated((args: string[], captureOptions: CaptureOptions = {}) =>
  runCaptureWithin(args, captureOptions, realPortBudget),
);
const mkdir = gated(fs.mkdir) as typeof fs.mkdir;
const mkdtemp = gated(fs.mkdtemp) as typeof fs.mkdtemp;
const readdir = gated(fs.readdir) as typeof fs.readdir;
const readFile = gated(fs.readFile) as typeof fs.readFile;
const rm = gated(fs.rm) as typeof fs.rm;
const symlink = gated(fs.symlink) as typeof fs.symlink;
const writeFile = gated(fs.writeFile) as typeof fs.writeFile;

const config = {
  podRoot: "https://pod.example/alice/",
  webId: "https://pod.example/alice/profile/card#me",
  readOnly: false,
  clientId: "fixture-id",
  clientSecret: "fixture-secret",
  tokenUrl: "https://issuer.example/token",
};
const env = {
  SOLID_MCP_POD_ROOT: config.podRoot,
  SOLID_MCP_WEBID: config.webId,
  SOLID_MCP_READONLY: "false",
  SOLID_MCP_CLIENT_ID: config.clientId,
  SOLID_MCP_CLIENT_SECRET: config.clientSecret,
  SOLID_MCP_TOKEN_URL: config.tokenUrl,
};
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/${name}.jsonl`, import.meta.url), "utf8");
// Every pod write through the real chat port re-verifies its ancestors and ACLs
// fail-closed (about 80 HEAD/GET requests per message, each with a fresh DPoP
// proof signed on the libuv threadpool). Uploading a conversation therefore issues
// hundreds to thousands of in-memory requests: the heaviest tests below take about
// 1.7-3.7s on an idle machine but exceed Vitest's 5s default on a loaded CI runner
// with coverage. Capture's own hook budgets are asserted inside the tests with
// injected clocks and stalled transports, so this ceiling only bounds runaway tests.
const realPortTimeout = 30_000;
const realPortBudget = 25_000;
let home: string;
let cwd: string;
let transcript: string;
let transport: ReturnType<typeof createCaptureTestTransport>;
let options: CaptureOptions;
const queue = () => join(home, ".local/state/solid-capture/queue");
const queued = async () => (await readdir(queue())).filter((name) => name.endsWith(".json"));
async function* input(value: unknown) {
  yield JSON.stringify(value);
}
async function rollout(text: string, name = "rollout-fixture.jsonl") {
  const dir = join(home, ".codex/sessions/2026/10/25");
  await mkdir(dir, { recursive: true });
  const path = join(dir, name);
  await writeFile(path, text.replaceAll("/fixture-project", cwd));
  return path;
}
async function storedConversation(provider: "claude" | "codex") {
  const port = createChatPodPort({ ...config, fetch: transport.fetch });
  const writer = new ChatWriter({
    ...port,
    async list(container) {
      return [...transport.resources.keys()]
        .filter((url) => url.startsWith(container) && !url.slice(container.length).includes("/"))
        .reverse()
        .map((url) => ({ url, isContainer: url.endsWith("/") }));
    },
  });
  return writer.get(provider, digest([provider, `${provider}-fixture-session`]));
}

beforeEach(async () => {
  gate = { closed: false, pending: new Set() };
  home = await mkdtemp(join(tmpdir(), "solid-capture-test-"));
  cwd = join(home, "project");
  await mkdir(cwd);
  transcript = join(home, "transcript.jsonl");
  await writeFile(transcript, (await fixture("claude")).replaceAll("/fixture-project", cwd));
  transport = createCaptureTestTransport();
  options = { home, cwd, env, fetch: transport.fetch };
});
afterEach(async () => {
  gate.closed = true;
  // A capture started under fake timers ends at its fake deadline, so fire pending
  // timers before restoring real ones. Late operations are refused, so the set only shrinks.
  if (gate.pending.size > 0 && vi.isFakeTimers()) await vi.runOnlyPendingTimersAsync();
  while (gate.pending.size > 0) await Promise.allSettled(gate.pending);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(home, { recursive: true, force: true });
});

describe("capture with real ChatWriter and client credentials", {
  timeout: realPortTimeout,
}, () => {
  it.each([
    null,
    7,
    "",
    "bad\u200baccount",
  ])("refuses invalid account options before queueing or requests %#", async (account) => {
    expect(
      await runRealPortCapture(["claude", "--transcript", transcript], {
        ...options,
        account: account as string,
      }),
    ).toBe(0);
    expect(transport.requests).toEqual([]);
    await expect(readdir(queue())).rejects.toMatchObject({ code: "ENOENT" });
  });
  it.each([
    "claude",
    "codex",
  ])("isolates %s account checkpoints and preserves hook provenance on replay", async (provider) => {
    if (provider === "codex") await rollout(await fixture("codex"));
    const args =
      provider === "claude"
        ? [provider, "--transcript", transcript]
        : [
            provider,
            JSON.stringify({
              type: "agent-turn-complete",
              "thread-id": "codex-fixture-session",
              cwd,
            }),
          ];
    // Queue Work offline, then switch account on the same pod without relabelling its backlog.
    await runRealPortCapture(args, {
      ...options,
      account: "Work",
      fetch: async () => {
        throw new Error("offline");
      },
    });
    expect(await queued()).toHaveLength(1);
    await runRealPortCapture(args, { ...options, env: { ...env, SOLID_MCP_ACCOUNT: "Personal" } });
    expect(await queued()).toHaveLength(1);
    expect([...transport.resources.values()].join("")).toContain('"Personal"');
    expect([...transport.resources.values()].join("")).not.toContain('"Work"');
    await runRealPortCapture(args, { ...options, account: "Work" });
    expect(await queued()).toHaveLength(0);
    expect([...transport.resources.values()].join("")).toContain('"Work"');
    expect([...transport.resources.values()].join("")).toContain('"hook"');
    const before = new Map(transport.resources);
    await runRealPortCapture(args, { ...options, account: "Work" });
    await runRealPortCapture(args, { ...options, account: "Personal" });
    expect(transport.resources).toEqual(before);
    expect(
      [...transport.resources.keys()].filter((url) => url.endsWith("_conversation.ttl")),
    ).toHaveLength(2);
  });
  it("never writes a guessable ID for text it redacted (sst-4e8a)", async () => {
    const at = "2026-10-25T12:00:00.000Z";
    const content = "My key is sk-fixture-capture-secret";
    await writeFile(
      transcript,
      JSON.stringify({
        type: "user",
        sessionId: "no-ids",
        cwd,
        timestamp: at,
        message: { role: "user", content },
      }),
    );
    expect(await runRealPortCapture(["claude", "--transcript", transcript], options)).toBe(0);
    const written = [...transport.resources].flat().join("\n");
    expect(written).toContain("My key is");
    expect(written).not.toContain("sk-fixture-capture-secret");
    // What the ID was before: a plain hash, so a reader could test guesses at the secret.
    const plain = digest([
      ["claude-fallback", digest([at, "user", [["text", content]]]), 0],
      0,
    ]).slice(8);
    expect(written).not.toContain(plain);
    const before = new Map(transport.resources);
    await runRealPortCapture(["claude", "--transcript", transcript], options);
    expect(transport.resources).toEqual(before);
    // The key and the earlier ID both stay on this device.
    const key = (await readdir(queue())).find((name) => name.startsWith(".identity-key-"));
    expect(written).not.toContain(await readFile(join(queue(), key as string), "utf8"));
  });
  it("writes private redacted AS2 with DPoP and re-runs idempotently", async () => {
    const text = await readFile(transcript, "utf8");
    await writeFile(
      transcript,
      text.replace(
        "Please inspect the project. [REDACTED TOKEN]",
        "Please inspect. sk-fixture-capture-secret",
      ),
    );
    expect(await runRealPortCapture(["claude", "--transcript", transcript], options)).toBe(0);
    const messages = [...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url));
    expect(messages).toHaveLength(4);
    expect(transport.requests[0]?.url).toBe(config.tokenUrl);
    const writes = transport.requests.filter((r) => r.method === "PUT");
    expect(
      writes.every(
        (r) =>
          r.headers.get("authorization") === "DPoP fixture-access-token" && r.headers.has("dpop"),
      ),
    ).toBe(true);
    expect(writes[0]?.url).toBe(`${config.podRoot}private/chats/.acl`);
    expect(
      writes
        .filter((r) => messages.includes(r.url))
        .every((r) => r.headers.get("if-none-match") === "*"),
    ).toBe(true);
    expect(JSON.stringify([...transport.resources])).not.toMatch(/sk-fixture|DROP_/);
    expect(await queued()).toEqual([]);
    const before = new Map(transport.resources);
    await runRealPortCapture(["claude", "--transcript", transcript], options);
    expect(transport.resources).toEqual(before);
    const result = await storedConversation("claude");
    expect(result.messages.map((m) => m.text)).toEqual([
      "Please inspect. [REDACTED TOKEN]",
      "[REDACTED] will inspect it.",
      "Read",
      "The project looks good.",
    ]);
  });

  it.each([
    "claude",
    "codex",
  ] as const)("keeps %s IDs, checkpoints and timestamp-tie order after trimming", async (provider) => {
    const stamp = "2026-10-25T12:00:00.000Z";
    const metadata =
      provider === "claude"
        ? { sessionId: "claude-fixture-session", cwd }
        : { type: "session_meta", payload: { id: "codex-fixture-session", cwd } };
    const row = (id: string, texts: string[]) => {
      const message = { role: "assistant", content: texts.map((text) => ({ type: "text", text })) };
      return provider === "claude"
        ? { type: "assistant", timestamp: stamp, uuid: id, message }
        : { type: "response_item", timestamp: stamp, payload: { ...message, type: "message" } };
    };
    const texts = Array.from({ length: 20 }, (_, index) => `Block ${index}`);
    const retained = row("retained", texts);
    const jsonl = (rows: unknown[]) => rows.map((value) => JSON.stringify(value)).join("\n");
    const original = jsonl([metadata, row("earlier", ["Before"]), retained]);
    const path = provider === "claude" ? transcript : await rollout(original);
    await writeFile(path, original);
    const args = provider === "claude" ? [provider, "--transcript", path] : [provider];
    await runRealPortCapture(args, options);
    const first = await storedConversation(provider);
    expect(first.messages.map((message) => message.text)).toEqual(["Before", ...texts]);
    const resources = new Map(transport.resources);
    transport.requests.length = 0;
    await writeFile(path, jsonl([metadata, retained]));
    await runRealPortCapture(args, options);
    expect(transport.requests).toEqual([]);
    expect(transport.resources).toEqual(resources);

    const appended = jsonl([metadata, retained, row("appended", ["Appended"])]);
    await writeFile(path, appended);
    await runRealPortCapture(args, {
      ...options,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    const snapshots = await queued();
    expect(snapshots).toHaveLength(1);
    const snapshot = JSON.parse(await readFile(join(queue(), snapshots[0] as string), "utf8"));
    expect(snapshot.conversation.messages.slice(0, texts.length)).toEqual(first.messages.slice(1));
    // Replay after the source disappears must retain the persisted assignments.
    await rm(path);
    transport.requests.length = 0;
    await runRealPortCapture(["codex"], options);
    expect(
      transport.requests.filter(
        (request) => request.method === "PUT" && /\/m-.*\.ttl$/.test(request.url),
      ),
    ).toHaveLength(1);
    const result = await storedConversation(provider);
    expect(result.messages.map((message) => message.text)).toEqual([
      "Before",
      ...texts,
      "Appended",
    ]);
    expect(result.messages.slice(0, first.messages.length)).toEqual(first.messages);
    expect(await queued()).toEqual([]);
    await writeFile(path, appended);
    transport.requests.length = 0;
    await runRealPortCapture(args, options);
    expect(transport.requests).toEqual([]);
  });

  it("saves a new ID-less Claude message that replaces an acknowledged transcript line", async () => {
    const args = ["claude", "--transcript", transcript];
    const metadata = { sessionId: "claude-fixture-session", cwd };
    const save = async (content: string) => {
      const entry = {
        type: "user",
        timestamp: "2026-10-25T12:00:00.000Z",
        message: { role: "user", content },
      };
      await writeFile(transcript, [metadata, entry].map((row) => JSON.stringify(row)).join("\n"));
      await runRealPortCapture(args, options);
    };
    await save("Before the transcript was trimmed");
    await save("A new message after trimming");
    const result = await storedConversation("claude");
    expect(result.messages.map(({ text }) => text)).toEqual([
      "Before the transcript was trimmed",
      "A new message after trimming",
    ]);
  });

  it("preserves repeated inherited Codex messages across replay, trimming and appends", async () => {
    const metadata = [
      {
        type: "session_meta",
        payload: { id: "codex-fixture-session", forked_from_id: "parent", cwd },
      },
      { type: "session_meta", payload: { id: "parent", cwd } },
    ];
    const turn = (turnId: string) => ({ type: "turn_context", payload: { turn_id: turnId, cwd } });
    const repeated = {
      type: "response_item",
      timestamp: "2026-10-25T12:00:00.000Z",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "Continue" }],
      },
    };
    const jsonl = (rows: unknown[]) => rows.map((value) => JSON.stringify(value)).join("\n");
    const retained = [turn("second"), repeated, repeated];
    const path = await rollout(jsonl([...metadata, turn("first"), repeated, ...retained]));
    await runRealPortCapture(["codex"], {
      ...options,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    expect(await queued()).toHaveLength(1);
    await runRealPortCapture(["codex"], options);
    expect(await queued()).toEqual([]);
    const first = await storedConversation("codex");
    expect(first.messages.map((message) => message.text)).toEqual(Array(3).fill("Continue"));
    expect(new Set(first.messages.map((message) => message.id)).size).toBe(3);
    const resources = new Map(transport.resources);
    transport.requests.length = 0;
    await runRealPortCapture(["codex"], options);
    expect(transport.requests).toEqual([]);
    await writeFile(path, jsonl([...metadata, ...retained]));
    await runRealPortCapture(["codex"], options);
    expect(transport.requests).toEqual([]);
    expect(transport.resources).toEqual(resources);
    await writeFile(path, jsonl([...metadata, ...retained, repeated, turn("third"), repeated]));
    await runRealPortCapture(["codex"], options);
    const result = await storedConversation("codex");
    expect(result.messages.map((message) => message.text)).toEqual(Array(5).fill("Continue"));
    expect(result.messages.slice(0, 3)).toEqual(first.messages);
    expect(
      transport.requests.filter(
        (request) => request.method === "PUT" && /\/m-.*\.ttl$/.test(request.url),
      ),
    ).toHaveLength(2);
  });

  it("queues and uploads native Codex tool names without their arguments or results", async () => {
    const calls = ["web_search_call", "image_generation_call"].map((type) =>
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-10-25T12:00:05.000Z",
        payload: {
          type,
          id: type,
          status: "completed",
          action: { type: "search", query: "DROP_QUERY" },
          revised_prompt: "DROP_PROMPT",
          result: "DROP_RESULT",
        },
      }),
    );
    await rollout(`${await fixture("codex")}\n${calls.join("\n")}`);
    await runRealPortCapture(["codex"], {
      ...options,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    const snapshots = await queued();
    expect(snapshots).toHaveLength(1);
    const snapshot = await readFile(join(queue(), snapshots[0] as string), "utf8");
    expect(snapshot).not.toContain("DROP_");
    expect(
      JSON.parse(snapshot)
        .conversation.messages.slice(-2)
        .map((m: { text: string }) => m.text),
    ).toEqual(["web_search", "image_generation"]);
    await runRealPortCapture(["codex"], options);
    expect(await queued()).toEqual([]);
    const result = await storedConversation("codex");
    expect(
      result.messages.slice(-2).map((message) => ({ role: message.role, text: message.text })),
    ).toEqual([
      { role: "tool", text: "web_search" },
      { role: "tool", text: "image_generation" },
    ]);
    expect(result.messages).toHaveLength(6);
    expect(JSON.stringify([...transport.resources])).not.toContain("DROP_");
  });

  it("reads hook stdin bytes and reuses the private MCP-12 JSON config", async () => {
    const dir = join(home, ".config/solid-mcp");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "config.json"), JSON.stringify(config), { mode: 0o600 });
    const stdin = (async function* () {
      const bytes = new TextEncoder().encode(JSON.stringify({ transcript_path: transcript, cwd }));
      yield bytes.subarray(0, 12);
      yield bytes.subarray(12);
    })();
    await runRealPortCapture(["claude"], { ...options, env: {}, stdin });
    expect(transport.resources.size).toBeGreaterThan(0);
  });

  it("defaults to process stdin and environment overrides", async () => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    vi.stubEnv("SOLID_MCP_OIDC_ISSUER", undefined);
    vi.spyOn(process.stdin, Symbol.asyncIterator).mockImplementation(() =>
      input({ transcript_path: transcript }),
    );
    await runRealPortCapture(["claude"], { ...options, env: undefined });
    expect(transport.resources.size).toBeGreaterThan(0);
  });

  it("ignores invalid calendar dates in --since", async () => {
    await rollout(await fixture("codex"));
    await runRealPortCapture(["codex", "--since", "2026-02-30T00:00:00Z"], options);
    expect(transport.requests).toEqual([]);
  });

  it("scans nested Codex rollouts and applies an exclusive message timestamp filter", async () => {
    await rollout(await fixture("codex"));
    await rollout("ignored", "other.txt");
    await symlink(transcript, join(home, ".codex/sessions/rollout-symlink.jsonl"));
    await runRealPortCapture(["codex", "--since", "2026-10-25T12:00:01.000Z"], options);
    const messages = [...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url));
    expect(messages).toHaveLength(2);
    expect(JSON.stringify([...transport.resources])).not.toMatch(/DROP_/);
    await runRealPortCapture(["codex", "--since", "2026-10-25T12:00:04.000Z"], options);
    expect([...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url))).toEqual(
      messages,
    );
  });

  it("handles Codex notify JSON without capturing its echoed messages or other threads", async () => {
    await rollout(await fixture("codex"));
    await rollout(
      (await fixture("codex")).replaceAll("codex-fixture-session", "another-thread"),
      "rollout-other.jsonl",
    );
    const notify = JSON.stringify({
      type: "agent-turn-complete",
      "thread-id": "codex-fixture-session",
      cwd,
      "last-assistant-message": "DROP_NOTIFY",
      "input-messages": ["DROP_NOTIFY"],
    });
    await runRealPortCapture(["codex", notify], options);
    expect(JSON.stringify([...transport.resources])).not.toMatch(
      /another-thread|DROP_NOTIFY|DROP_/,
    );
    expect([...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url))).toHaveLength(
      4,
    );
  });

  it("captures the notified native rollout before an earlier slow unrelated transcript", async () => {
    const text = await fixture("codex");
    const slow = await rollout(
      text.replaceAll("codex-fixture-session", "another-thread"),
      "rollout-2026-10-24-another-thread.jsonl",
    );
    const notified = await rollout(text, "rollout-2026-10-25-codex-fixture-session.jsonl");
    const read = io.readRegular;
    const reads: string[] = [];
    vi.useFakeTimers();
    vi.spyOn(io, "readRegular").mockImplementation(async (path, signal, privateFile) => {
      if (path === notified || path === slow) reads.push(path);
      if (path === slow) {
        await vi.advanceTimersByTimeAsync(100);
        signal.throwIfAborted();
      }
      return read(path, signal, privateFile);
    });
    await runRealPortCapture(
      [
        "codex",
        JSON.stringify({ type: "agent-turn-complete", "thread-id": "codex-fixture-session", cwd }),
      ],
      { ...options, budgetMs: 100 },
    );
    expect(reads[0]).toBe(notified);
    expect((await storedConversation("codex")).messages).toHaveLength(4);
    expect(
      [...transport.resources.keys()].some((url) =>
        url.includes(digest(["codex", "another-thread"])),
      ),
    ).toBe(false);
  });

  it("advances discovery after a transcript repeatedly exhausts the parsing budget", async () => {
    const text = await fixture("codex");
    const slow = await rollout(text.replaceAll("codex-fixture-session", "slow"), "rollout-a.jsonl");
    const later = await rollout(text, "rollout-z.jsonl");
    const read = io.readRegular;
    const reads: string[] = [];
    vi.useFakeTimers();
    vi.spyOn(io, "readRegular").mockImplementation(async (path, signal, privateFile) => {
      if (path === later || path === slow) reads.push(path);
      if (path === slow) {
        await vi.advanceTimersByTimeAsync(100);
        signal.throwIfAborted();
      }
      return read(path, signal, privateFile);
    });
    await runRealPortCapture(["codex"], { ...options, budgetMs: 100 });
    expect(reads).toEqual([slow]);
    expect(transport.resources.size).toBe(0);
    reads.length = 0;
    await runRealPortCapture(["codex"], { ...options, budgetMs: 100 });
    expect(reads).toEqual([later, slow]);
    expect((await storedConversation("codex")).messages).toHaveLength(4);
    expect(await queued()).toEqual([]);
  });

  it("validates the notified thread even when its filename matches", async () => {
    await rollout(
      (await fixture("codex")).replaceAll("codex-fixture-session", "another-thread"),
      "rollout-2026-10-25-codex-fixture-session.jsonl",
    );
    await runRealPortCapture(
      [
        "codex",
        JSON.stringify({ type: "agent-turn-complete", "thread-id": "codex-fixture-session" }),
      ],
      options,
    );
    expect(transport.requests).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it.each([
    "none",
    "initial",
    "replay",
  ])("captures Codex fork notifications and checks inherited project opt-outs: %s", async (optOut) => {
    const parentProject = join(home, "parent-project");
    await mkdir(parentProject);
    const inherited = (await fixture("codex"))
      .replaceAll("codex-fixture-session", "parent-session")
      .replaceAll("/fixture-project", parentProject);
    await rollout(
      `${JSON.stringify({
        type: "session_meta",
        payload: { id: "codex-fixture-session", forked_from_id: "parent-session", cwd },
      })}\n${inherited}\n${JSON.stringify({
        type: "response_item",
        timestamp: "2026-10-25T12:00:05.000Z",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "Fork answer" }],
        },
      })}`,
    );
    const args = [
      "codex",
      JSON.stringify({ type: "agent-turn-complete", "thread-id": "codex-fixture-session", cwd }),
    ];
    const marker = join(parentProject, ".solid-capture-ignore");
    if (optOut === "initial") await writeFile(marker, "");
    await runRealPortCapture(args, {
      ...options,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    expect(await queued()).toHaveLength(optOut === "initial" ? 0 : 1);
    if (optOut === "replay") await writeFile(marker, "");
    await runRealPortCapture(args, options);
    expect(await queued()).toEqual([]);
    if (optOut === "none") {
      const result = await storedConversation("codex");
      expect(result.conversationId).toBe(digest(["codex", "codex-fixture-session"]));
      expect(result.messages.map((message) => message.text)).toEqual([
        "Inspect this project. [REDACTED TOKEN]",
        "exec_command",
        "apply_patch",
        "The project looks good.",
        "Fork answer",
      ]);
      const before = new Map(transport.resources);
      transport.requests.length = 0;
      await runRealPortCapture(args, options);
      expect(transport.requests).toEqual([]);
      expect(transport.resources).toEqual(before);
    } else {
      expect(transport.requests).toEqual([]);
      expect(transport.resources.size).toBe(0);
    }
  });

  it("skips completed Codex scans and uploads only newly eligible or appended messages", async () => {
    const path = await rollout(await fixture("codex"));
    await runRealPortCapture(["codex", "--since", "2026-10-25T12:00:01.000Z"], options);
    const uploaded = [...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url));
    expect(uploaded).toHaveLength(2);
    transport.requests.length = 0;
    await runRealPortCapture(["codex", "--since", "2026-10-25T12:00:01.000Z"], options);
    expect(transport.requests).toEqual([]);
    await runRealPortCapture(["codex"], options);
    expect(
      transport.requests.filter((request) => uploaded.some((url) => request.url.startsWith(url))),
    ).toEqual([]);
    expect([...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url))).toHaveLength(
      4,
    );
    transport.requests.length = 0;
    await writeFile(
      path,
      `${await readFile(path, "utf8")}\n${JSON.stringify({
        type: "response_item",
        timestamp: "2026-10-25T12:00:05Z",
        payload: {
          type: "message",
          id: "appended",
          role: "assistant",
          content: [{ type: "output_text", text: "New answer" }],
        },
      })}`,
    );
    await runRealPortCapture(["codex"], options);
    expect(
      transport.requests.filter(
        (request) => request.method === "PUT" && /\/m-.*\.ttl$/.test(request.url),
      ),
    ).toHaveLength(1);
    transport.requests.length = 0;
    await runRealPortCapture(["codex"], options);
    expect(transport.requests).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it("advances to later Codex rollouts across deadlines without revisiting completed ones", async () => {
    const text = await fixture("codex");
    const ids = ["scan-1", "scan-2", "scan-3"];
    for (const id of ids) {
      await rollout(text.replaceAll("codex-fixture-session", id), `rollout-${id}.jsonl`);
    }
    vi.useFakeTimers();
    for (let index = 0; index < ids.length; index++) {
      let stalled: (() => void) | undefined;
      const requestStalled = new Promise<void>((resolve) => {
        stalled = resolve;
      });
      const current = digest(["codex", ids[index]]);
      const limitedTransport: NonNullable<CaptureOptions["fetch"]> = async (input, init) => {
        const request = new Request(input, init);
        const conversation = /\/codex\/([a-f0-9]{64})\//.exec(request.url)?.[1];
        if (conversation !== undefined && conversation !== current) {
          stalled?.();
          return new Promise((_resolve, reject) =>
            request.signal.addEventListener("abort", () => reject(new Error("deadline")), {
              once: true,
            }),
          );
        }
        return transport.fetch(request);
      };
      const running = runRealPortCapture(["codex"], {
        ...options,
        fetch: limitedTransport,
        budgetMs: 100,
      });
      if (index < ids.length - 1) {
        await requestStalled;
        await vi.advanceTimersByTimeAsync(100);
      }
      expect(await running).toBe(0);
      expect(
        [...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url)),
      ).toHaveLength((index + 1) * 4);
    }
    expect(await queued()).toEqual([]);
    transport.requests.length = 0;
    await runRealPortCapture(["codex"], options);
    expect(transport.requests).toEqual([]);
  });

  it.each([
    "podRoot",
    "webId",
  ] as const)("keeps completion checkpoints scoped to %s", async (field) => {
    await rollout(await fixture("codex"));
    await runRealPortCapture(["codex"], options);
    transport.requests.length = 0;
    await runRealPortCapture(["codex"], {
      ...options,
      env: {
        ...env,
        [field === "podRoot" ? "SOLID_MCP_POD_ROOT" : "SOLID_MCP_WEBID"]:
          field === "podRoot"
            ? "https://pod.example/bob/"
            : "https://pod.example/bob/profile/card#me",
      },
    });
    // The run revisits every message instead of trusting the other identity's checkpoint.
    // Already-stored messages are confirmed by HEAD and skipped without a redundant PUT.
    expect(
      new Set(
        transport.requests
          .filter((request) => /\/m-.*\.ttl$/.test(request.url))
          .map((request) => request.url),
      ).size,
    ).toBe(4);
  });

  it.each([
    "\n",
    "\r\n",
  ])("queues redacted continuations with %j and recovers without a transcript", async (newline) => {
    await writeFile(
      transcript,
      (await readFile(transcript, "utf8")).replace(
        "Please inspect the project. [REDACTED TOKEN]",
        JSON.stringify(
          `API_TOKEN="FAKE_QUEUE_SECRET\\${newline}FAKE_CONTINUATION\\${newline}FAKE_LAST`,
        ).slice(1, -1),
      ),
    );
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () => {
        throw new Error("FAKE_SECRET_IN_ERROR");
      },
    });
    const files = await queued();
    expect(files).toHaveLength(1);
    const stored = await readFile(join(queue(), files[0] as string), "utf8");
    expect(stored).not.toMatch(
      /FAKE_QUEUE_SECRET|FAKE_CONTINUATION|FAKE_LAST|fixture-secret|DROP_/,
    );
    expect(stored).toContain('API_TOKEN=\\"[REDACTED]');
    // Re-running offline does not duplicate the local snapshot.
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () => {
        throw new Error();
      },
    });
    expect(await queued()).toHaveLength(1);
    await runRealPortCapture(["codex"], options);
    expect(await queued()).toEqual([]);
    expect(transport.resources.size).toBeGreaterThan(0);
    expect(JSON.stringify([...transport.resources])).not.toMatch(
      /FAKE_QUEUE_SECRET|FAKE_CONTINUATION|FAKE_LAST/,
    );
  });

  it("keeps partial uploads queued and resumes with create-only messages", async () => {
    let messages = 0;
    const failing: NonNullable<CaptureOptions["fetch"]> = async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "PUT" && /\/m-.*\.ttl$/.test(request.url) && ++messages > 1)
        return new Response(null, { status: 503 });
      return transport.fetch(request);
    };
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: failing,
    });
    expect(await queued()).toHaveLength(1);
    expect([...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url))).toHaveLength(
      1,
    );
    const completed = [...transport.resources.keys()].find((url) =>
      /\/m-.*\.ttl$/.test(url),
    ) as string;
    transport.requests.length = 0;
    await runRealPortCapture(["claude", "--transcript", transcript], options);
    expect(transport.requests.filter((request) => request.url.startsWith(completed))).toEqual([]);
    expect(await queued()).toEqual([]);
    expect([...transport.resources.keys()].filter((url) => /\/m-.*\.ttl$/.test(url))).toHaveLength(
      4,
    );
  });

  it("replays queued work before rollout discovery can fail or exhaust the hook budget", async () => {
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    await mkdir(join(home, ".codex"));
    await writeFile(join(home, ".codex/sessions"), "not a directory");
    await runRealPortCapture(["codex"], options);
    expect(await queued()).toEqual([]);
    expect(transport.resources.size).toBeGreaterThan(0);
  });

  it("queues the current Claude transcript before a stalled backlog login consumes the budget", async () => {
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () => {
        throw new Error("offline");
      },
    });
    await writeFile(
      transcript,
      `${await readFile(transcript, "utf8")}\n${JSON.stringify({
        type: "assistant",
        sessionId: "claude-fixture-session",
        uuid: "new-message",
        timestamp: "2026-10-25T12:00:05Z",
        message: { role: "assistant", content: "Before compaction" },
      })}`,
    );
    vi.useFakeTimers();
    let started: (() => void) | undefined;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const running = runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      budgetMs: 100,
      fetch: async () => {
        started?.();
        return new Promise<Response>(() => {});
      },
    });
    await requestStarted;
    await vi.advanceTimersByTimeAsync(100);
    expect(await running).toBe(0);
    expect(await queued()).toHaveLength(2);
  });

  it.each([
    "podRoot",
    "webId",
  ] as const)("never replays a different account's queue (%s)", async (field) => {
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () => {
        throw new Error();
      },
    });
    await runRealPortCapture(["codex"], {
      ...options,
      env: {
        ...env,
        [field === "podRoot" ? "SOLID_MCP_POD_ROOT" : "SOLID_MCP_WEBID"]:
          field === "podRoot"
            ? "https://pod.example/bob/"
            : "https://pod.example/bob/profile/card#me",
      },
    });
    expect(await queued()).toHaveLength(1);
    expect(transport.resources.size).toBe(0);
  });

  it("rechecks opt-out on offline snapshots before replay and discards opted-out ones", async () => {
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () => {
        throw new Error();
      },
    });
    await writeFile(join(cwd, ".solid-capture-ignore"), "");
    await runRealPortCapture(["codex"], { ...options, cwd: home });
    expect(await queued()).toEqual([]);
    expect(transport.resources.size).toBe(0);
  });

  it.each([
    "invocation",
    "transcript",
    "hook",
    "notify",
    "ancestor",
  ])("respects %s project opt-out without uploading or queueing", async (where) => {
    const ignored = join(home, "ignored");
    await mkdir(ignored);
    await writeFile(join(ignored, ".solid-capture-ignore"), "");
    let args = ["claude", "--transcript", transcript];
    let opts = options;
    if (where === "invocation") opts = { ...options, cwd: ignored };
    if (where === "transcript")
      await writeFile(transcript, (await readFile(transcript, "utf8")).replaceAll(cwd, ignored));
    if (where === "hook") {
      args = ["claude"];
      opts = { ...options, stdin: input({ transcript_path: transcript, cwd: ignored }) };
    }
    if (where === "notify")
      args = [
        "codex",
        JSON.stringify({ type: "agent-turn-complete", "thread-id": "fixture", cwd: ignored }),
      ];
    if (where === "ancestor") {
      const nested = join(ignored, "nested");
      await mkdir(nested);
      opts = { ...options, cwd: nested };
    }
    expect(await runRealPortCapture(args, opts)).toBe(0);
    expect(transport.requests).toEqual([]);
    expect(await readdir(queue()).catch(() => [])).toEqual([]);
  });

  describe.each(["claude", "codex"] as const)("%s transcript project metadata", (command) => {
    it.each([
      { project: undefined },
      { project: null },
      { project: 42 },
      { project: {} },
      { project: [] },
      { project: "" },
      { project: "relative-project" },
    ])("fails closed for cwd $project even with valid invocation and hook directories", async ({
      project,
    }) => {
      const text = (await fixture(command))
        .trim()
        .split("\n")
        .map((line) => {
          const row = JSON.parse(line);
          const metadata = command === "claude" ? row : row.payload;
          if (Object.hasOwn(metadata, "cwd")) metadata.cwd = project;
          return JSON.stringify(row);
        })
        .join("\n");
      let args = ["claude"];
      if (command === "claude") await writeFile(transcript, text);
      else {
        await rollout(text);
        args = [
          "codex",
          JSON.stringify({
            type: "agent-turn-complete",
            "thread-id": "codex-fixture-session",
            cwd: home,
          }),
        ];
      }
      expect(
        await runRealPortCapture(args, {
          ...options,
          stdin: input({ transcript_path: transcript, cwd: home }),
        }),
      ).toBe(0);
      expect(transport.requests).toHaveLength(0);
      expect(await queued()).toEqual([]);
    });
  });

  it.each([
    [],
    ["bad"],
    ["claude", "--bad"],
    ["claude", "--transcript"],
    ["codex", "--since"],
    ["codex", "--since", "yesterday"],
    ["codex", "--since", "2026-99-99T00:00:00Z"],
    ["codex", "{}"],
    ["codex", '{"type":"agent-turn-complete"}'],
    ["codex", '{"type":"wrong","thread-id":"fixture"}'],
  ])("always succeeds for malformed arguments: %j", async (...args) => {
    expect(await runRealPortCapture(args, options)).toBe(0);
    expect(transport.requests).toEqual([]);
  });

  it.each([
    "{}",
    "not-json",
    "x".repeat(65537),
  ])("ignores malformed/oversized hook stdin %#", async (value) => {
    const stdin = (async function* () {
      yield value;
    })();
    expect(await runRealPortCapture(["claude"], { ...options, stdin })).toBe(0);
    expect(transport.requests).toEqual([]);
  });

  it.each([
    { SOLID_MCP_READONLY: "true" },
    { SOLID_MCP_WEBID: undefined },
    {
      SOLID_MCP_CLIENT_ID: undefined,
      SOLID_MCP_CLIENT_SECRET: undefined,
      SOLID_MCP_TOKEN_URL: undefined,
    },
    { SOLID_MCP_WEBID: "not-a-webid" },
    { SOLID_MCP_CLIENT_SECRET: undefined },
  ])("fails closed for disabled/incomplete config %#", async (overrides) => {
    expect(
      await runRealPortCapture(["claude", "--transcript", transcript], {
        ...options,
        env: { ...env, ...overrides },
      }),
    ).toBe(0);
    expect(transport.requests).toEqual([]);
  });

  it("refuses insecure MCP-12 config even with environment overrides", async () => {
    const dir = join(home, ".config/solid-mcp");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "config.json"), JSON.stringify(config), { mode: 0o644 });
    await runRealPortCapture(["claude", "--transcript", transcript], options);
    expect(transport.requests).toEqual([]);
  });

  it("handles missing/empty/unsafe rollouts and directory errors silently", async () => {
    await rollout("null\nmalformed\n");
    await runRealPortCapture(["claude", "--transcript", "missing.jsonl"], options);
    await runRealPortCapture(["codex"], options);
    expect(transport.resources.size).toBe(0);
    await rm(join(home, ".codex/sessions"), { recursive: true });
    await writeFile(join(home, ".codex/sessions"), "not a directory");
    expect(await runRealPortCapture(["codex"], options)).toBe(0);
  });

  it("uses defaults without touching the network for an unknown command", async () => {
    expect(await runRealPortCapture([])).toBe(0);
  });

  it("aborts a stalled token request within the budget and leaves redacted work queued", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    let started: (() => void) | undefined;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const hangingTransport: NonNullable<CaptureOptions["fetch"]> = async (_input, init) => {
      signal = init?.signal as AbortSignal;
      started?.();
      return new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }),
      );
    };
    const running = runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: hangingTransport,
      budgetMs: 100,
    });
    await requestStarted;
    await vi.advanceTimersByTimeAsync(100);
    expect(await running).toBe(0);
    expect(signal?.aborted).toBe(true);
    expect(await queued()).toHaveLength(1);
  });

  it("caps the production hook at ten seconds even when budgetMs asks for more", async () => {
    const hanging = {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<string>>(() => {}) }),
    };
    vi.useFakeTimers();
    let settled = false;
    const running = runCapture(["claude"], { ...options, stdin: hanging, budgetMs: 60_000 }).then(
      (status) => {
        settled = true;
        return status;
      },
    );
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await running).toBe(0);
  });

  it("bounds an indefinitely open hook stdin and ignores a transport that resolves after timeout", async () => {
    const hanging = {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<string>>(() => {}) }),
    };
    expect(await runRealPortCapture(["claude"], { ...options, stdin: hanging, budgetMs: 10 })).toBe(
      0,
    );
    vi.useFakeTimers();
    let release: ((response: Response) => void) | undefined;
    let started: (() => void) | undefined;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const running = runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: async () =>
        new Promise<Response>((resolve) => {
          release = resolve;
          started?.();
        }),
      budgetMs: 100,
    });
    await requestStarted;
    await vi.advanceTimersByTimeAsync(100);
    expect(await running).toBe(0);
    vi.useRealTimers();
    release?.(
      Response.json({ access_token: "fixture-token", token_type: "DPoP", expires_in: 3600 }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(transport.resources.size).toBe(0);
    expect(await queued()).toHaveLength(1);
  });

  it.each([
    "https://pod.example/alice/",
    "http://127.0.0.1:3000/alice/",
  ])("uses the guarded Node transport when not injected (%s)", async (podRoot) => {
    vi.mocked(createNodeGuardedFetch).mockReturnValueOnce(transport.fetch);
    await runRealPortCapture(["claude", "--transcript", transcript], {
      ...options,
      fetch: undefined,
      env: { ...env, SOLID_MCP_POD_ROOT: podRoot },
    });
    expect(createNodeGuardedFetch).toHaveBeenLastCalledWith({
      allowLoopback: podRoot.startsWith("http:"),
    });
    expect(transport.resources.size).toBeGreaterThan(0);
  });
  it("uploads through the production DNS-pinned transport to a loopback fixture pod", async () => {
    const resources = new Map<string, string>();
    const writes: { path: string; authorization?: string; dpop?: string; condition?: string }[] =
      [];
    const server = createServer(async (request, response) => {
      try {
        let body = "";
        for await (const chunk of request) body += chunk.toString();
        const path = request.url as string;
        if (path === "/token") {
          response.setHeader("content-type", "application/json");
          response.end(
            JSON.stringify({
              access_token: "fixture-http-token",
              token_type: "DPoP",
              expires_in: 3600,
            }),
          );
        } else if (request.method === "HEAD") {
          response.setHeader("link", `<${path}.acl>; rel="acl"`);
          response.writeHead(resources.has(path) ? 200 : 404);
          response.end();
        } else if (request.method === "PUT") {
          writes.push({
            path,
            authorization: request.headers.authorization,
            dpop: request.headers.dpop as string,
            condition: request.headers["if-none-match"] as string,
          });
          if (request.headers["if-none-match"] === "*" && resources.has(path))
            response.writeHead(412);
          else {
            resources.set(path, body);
            response.writeHead(201);
          }
          response.end();
        } else {
          response.setHeader("content-type", "text/turtle");
          response.writeHead(resources.has(path) ? 200 : 404);
          response.end(resources.get(path));
        }
      } catch {
        response.destroy();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    const origin = `http://127.0.0.1:${address.port}`;
    try {
      expect(
        await runRealPortCapture(["claude", "--transcript", transcript], {
          ...options,
          fetch: undefined,
          env: {
            ...env,
            SOLID_MCP_POD_ROOT: `${origin}/pod/`,
            SOLID_MCP_WEBID: `${origin}/pod/profile/card#me`,
            SOLID_MCP_TOKEN_URL: `${origin}/token`,
          },
        }),
      ).toBe(0);
      expect(writes[0]?.path).toBe("/pod/private/chats/.acl");
      expect(
        writes.every(
          (r) => r.authorization === "DPoP fixture-http-token" && r.dpop?.split(".").length === 3,
        ),
      ).toBe(true);
      expect(writes.filter((r) => /\/m-.*\.ttl$/.test(r.path))).toHaveLength(4);
      expect(
        writes.filter((r) => /\/m-.*\.ttl$/.test(r.path)).every((r) => r.condition === "*"),
      ).toBe(true);
      expect(await queued()).toEqual([]);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
