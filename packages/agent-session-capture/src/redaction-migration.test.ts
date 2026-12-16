// AUTHORED-BY Claude Opus 5.5
import type { ChatRedactionReport } from "@jeswr/solid-chat-interop";
import { ChatWriter } from "@jeswr/solid-chat-interop";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { mkdtemp, rm } from "fs/promises";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REDACTION_INCOMPLETE_MESSAGE,
  REDACTION_NOT_OWNER_ONLY_MESSAGE,
  REDACTION_TIE_DONE_MESSAGE,
  REDACTION_TIE_MESSAGE,
  REDACTION_UNVERIFIED_MESSAGE,
  runRedactionMigration,
} from "./redaction-migration.js";
import { createCaptureTestTransport } from "./testing.js";

const env = {
  SOLID_MCP_POD_ROOT: "https://pod.example/alice/",
  SOLID_MCP_WEBID: "https://pod.example/alice/profile/card#me",
  SOLID_MCP_READONLY: "false",
  SOLID_MCP_CLIENT_ID: "fixture-id",
  SOLID_MCP_CLIENT_SECRET: "fixture-secret",
  SOLID_MCP_TOKEN_URL: "https://issuer.example/token",
};
let home: string;
let transport: ReturnType<typeof createCaptureTestTransport>;
let reports: ChatRedactionReport[];
const run = (args: string[], overrides: Record<string, string> = {}) =>
  runRedactionMigration(args, {
    home,
    env: { ...env, ...overrides },
    fetch: transport.fetch,
    report: (report) => reports.push(report),
  });

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "capture-redact-test-"));
  transport = createCaptureTestTransport();
  reports = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

describe("solid-capture redact-archive (sst-5ax.39)", () => {
  it("runs with DPoP over the chat archive and reports content-free counts", async () => {
    for (const args of [["redact-archive"], ["redact-archive", "--dry-run"]]) {
      transport.requests.length = 0;
      expect(await run(args)).toBe(0);
      // Authenticated reads of the archive's provider containers, no writes on an empty pod.
      const pod = transport.requests.filter((r) => r.url.startsWith(env.SOLID_MCP_POD_ROOT));
      expect(pod.map((r) => r.url)).toEqual(
        ["claude", "chatgpt", "codex"].map(
          (provider) => `${env.SOLID_MCP_POD_ROOT}private/chats/${provider}/`,
        ),
      );
      expect(pod.every((r) => r.method === "GET" && r.headers.has("dpop"))).toBe(true);
    }
    expect(reports).toEqual([
      {
        dryRun: false,
        conversations: 0,
        titles: 0,
        messagesRewritten: 0,
        messagesReplaced: 0,
        conflicts: 0,
        failed: 0,
        unverified: 0,
      },
      expect.objectContaining({ dryRun: true, conversations: 0 }),
    ]);
  });

  it("allows a read-only dry run but needs writable owner config to change anything", async () => {
    expect(await run(["redact-archive", "--dry-run"], { SOLID_MCP_READONLY: "true" })).toBe(0);
    transport.requests.length = 0;
    expect(await run(["redact-archive"], { SOLID_MCP_READONLY: "true" })).toBe(1);
    expect(await run(["redact-archive"], { SOLID_MCP_CLIENT_ID: "" })).toBe(1);
    expect(await run(["redact-archive"], { SOLID_MCP_WEBID: "" })).toBe(1);
    expect(transport.requests).toEqual([]);
  });

  it("rejects unknown arguments before any request", async () => {
    for (const args of [
      [],
      ["redact"],
      ["redact-archive", "--force"],
      ["redact-archive", "--dry-run", "--dry-run"],
      ["redact-archive", "--verbose", "--verbose"],
      ["redact-archive", "--verbose=1"],
    ])
      expect(await run(args)).toBe(1);
    expect(transport.requests).toEqual([]);
    expect(reports).toEqual([]);
  });

  it("prints the counts but exits 1 when a chat could not be checked", async () => {
    const root = env.SOLID_MCP_POD_ROOT;
    const result = await runRedactionMigration(["redact-archive", "--dry-run"], {
      home,
      env,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        // One conversation is listed, but its metadata cannot be read.
        if (request.url === `${root}private/chats/claude/`)
          return new Response(
            `<${root}private/chats/claude/> <http://www.w3.org/ns/ldp#contains> <${root}private/chats/claude/thread-1/>.`,
            { headers: { "content-type": "text/turtle" } },
          );
        if (request.url.startsWith(root) && request.url.includes("thread-1"))
          return new Response("secret detail", { status: 500 });
        return transport.fetch(input, init);
      },
      report: (report) => reports.push(report),
    });
    expect(result).toBe(1);
    expect(reports).toEqual([expect.objectContaining({ conversations: 1, failed: 1 })]);
    expect(JSON.stringify(reports)).not.toContain("secret detail");
  });

  it("exits 1 and says so when conflicts left resources unredacted", async () => {
    const warnings: string[] = [];
    const base = {
      dryRun: false,
      conversations: 3,
      titles: 1,
      messagesRewritten: 1,
      messagesReplaced: 1,
      conflicts: 0,
      failed: 0,
      unverified: 0,
    };
    const migrate = vi.spyOn(ChatWriter.prototype, "migrateRedaction");
    const exec = () =>
      runRedactionMigration(["redact-archive"], {
        home,
        env,
        fetch: transport.fetch,
        report: (report) => reports.push(report),
        warn: (message) => warnings.push(message),
      });
    // Only conflicts: every other count is clean, yet the archive is not.
    migrate.mockResolvedValueOnce({ ...base, conflicts: 2 });
    expect(await exec()).toBe(1);
    expect(reports).toEqual([{ ...base, conflicts: 2 }]);
    expect(warnings).toEqual([REDACTION_INCOMPLETE_MESSAGE]);
    expect(REDACTION_INCOMPLETE_MESSAGE).toMatch(/NOT fully redacted/);
    // Failures say so too; a clean run stays silent and exits 0.
    migrate.mockResolvedValueOnce({ ...base, failed: 1 });
    expect(await exec()).toBe(1);
    expect(warnings).toHaveLength(2);
    // An oversized tied run is also failed; the owner is told to check it by hand.
    migrate.mockResolvedValueOnce({ ...base, failed: 2, unverified: 1 });
    expect(await exec()).toBe(1);
    expect(warnings.slice(2)).toEqual([REDACTION_INCOMPLETE_MESSAGE, REDACTION_UNVERIFIED_MESSAGE]);
    migrate.mockResolvedValueOnce(base);
    expect(await exec()).toBe(0);
    expect(warnings).toHaveLength(4);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("lists each counted resource with --verbose and warns on notOwnerOnly without failing (sst-44ba)", async () => {
    const warnings: string[] = [];
    const details: string[] = [];
    const clean = {
      dryRun: true,
      conversations: 1,
      titles: 0,
      messagesRewritten: 0,
      messagesReplaced: 0,
      conflicts: 0,
      failed: 0,
      unverified: 0,
    };
    const chat = `${env.SOLID_MCP_POD_ROOT}private/chats/claude/thread-1/`;
    const migrate = vi
      .spyOn(ChatWriter.prototype, "migrateRedaction")
      .mockImplementation(async (options) => {
        options?.onProgress?.({ conversation: 1, of: 1 });
        options?.onIssue?.({ url: chat, issue: "not-owner-only" });
        options?.onIssue?.({ url: `${chat}m-1.ttl\n`, issue: "invalid" });
        return { ...clean, notOwnerOnly: 1 };
      });
    const exec = (args: string[]) =>
      runRedactionMigration(args, {
        home,
        env,
        fetch: transport.fetch,
        report: (report) => reports.push(report),
        warn: (message) => warnings.push(message),
        detail: (line) => details.push(line),
      });
    // Access is reported, but the chats were redacted: exit 0 (the status is about redaction).
    expect(await exec(["redact-archive", "--verbose", "--dry-run"])).toBe(0);
    expect(migrate).toHaveBeenLastCalledWith({
      dryRun: true,
      onIssue: expect.any(Function),
      onProgress: expect.any(Function),
    });
    expect(details).toEqual([
      JSON.stringify({ progress: { conversation: 1, of: 1 } }),
      JSON.stringify({ issue: "not-owner-only", url: chat }),
      // A control character in a listed URL stays escaped on its line.
      `{"issue":"invalid","url":"${chat}m-1.ttl\\n"}`,
    ]);
    expect(warnings).toEqual([REDACTION_NOT_OWNER_ONLY_MESSAGE]);
    expect(REDACTION_NOT_OWNER_ONLY_MESSAGE).toContain("--verbose");
    // Without --verbose no issue sink is passed and nothing is listed.
    expect(await exec(["redact-archive"])).toBe(0);
    expect(migrate).toHaveBeenLastCalledWith({ dryRun: false });
    expect(details).toHaveLength(3);
    // A clean report prints no access warning.
    migrate.mockResolvedValueOnce(clean);
    expect(await exec(["redact-archive"])).toBe(0);
    expect(warnings).toHaveLength(2);
  });

  it("writes --verbose details to stderr by default", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    vi.spyOn(ChatWriter.prototype, "migrateRedaction").mockImplementation(async (options) => {
      options?.onIssue?.({ url: "https://pod.example/alice/x", issue: "unreadable" });
      return {
        dryRun: true,
        conversations: 1,
        titles: 0,
        messagesRewritten: 0,
        messagesReplaced: 0,
        conflicts: 0,
        failed: 1,
        unverified: 0,
      };
    });
    expect(await run(["redact-archive", "--dry-run", "--verbose"])).toBe(1);
    expect(stderr).toHaveBeenCalledWith(
      `${JSON.stringify({ issue: "unreadable", url: "https://pod.example/alice/x" })}\n`,
    );
    expect(stderr).toHaveBeenCalledWith(`${REDACTION_INCOMPLETE_MESSAGE}\n`);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("does not call an only-unverified archive unredacted and lets the owner acknowledge it (sst-0ruv N6)", async () => {
    const warnings: string[] = [];
    const base = {
      dryRun: false,
      conversations: 2,
      titles: 0,
      messagesRewritten: 0,
      messagesReplaced: 0,
      conflicts: 0,
      failed: 1,
      unverified: 1,
    };
    const migrate = vi.spyOn(ChatWriter.prototype, "migrateRedaction");
    const exec = (...flags: string[]) =>
      runRedactionMigration(["redact-archive", ...flags], {
        home,
        env,
        fetch: transport.fetch,
        report: (report) => reports.push(report),
        warn: (message) => warnings.push(message),
      });
    // Only the standing unverified conversation: no false "NOT fully redacted" line.
    migrate.mockResolvedValueOnce(base);
    expect(await exec()).toBe(1);
    expect(warnings).toEqual([REDACTION_UNVERIFIED_MESSAGE]);
    // After review, the owner acknowledges it; the reminder still prints.
    migrate.mockResolvedValueOnce(base);
    expect(await exec("--allow-unverified")).toBe(0);
    expect(warnings).toEqual([REDACTION_UNVERIFIED_MESSAGE, REDACTION_UNVERIFIED_MESSAGE]);
    // The acknowledgement never hides another failure or a conflict.
    for (const other of [{ failed: 2 }, { conflicts: 1 }]) {
      warnings.length = 0;
      migrate.mockResolvedValueOnce({ ...base, ...other });
      expect(await exec("--allow-unverified")).toBe(1);
      expect(warnings).toEqual([REDACTION_INCOMPLETE_MESSAGE, REDACTION_UNVERIFIED_MESSAGE]);
    }
    // Tie-induced over-redaction is reported, never a failure (sst-0ruv N3).
    warnings.length = 0;
    migrate.mockResolvedValueOnce({ ...base, failed: 0, unverified: 0, tieRedacted: 2 });
    expect(await exec("--dry-run")).toBe(0);
    expect(warnings).toEqual([REDACTION_TIE_MESSAGE]);
    // After a real run the redaction is already written: the message is past tense.
    warnings.length = 0;
    migrate.mockResolvedValueOnce({ ...base, failed: 0, unverified: 0, tieRedacted: 2 });
    expect(await exec()).toBe(0);
    expect(warnings).toEqual([REDACTION_TIE_DONE_MESSAGE]);
    expect(REDACTION_TIE_DONE_MESSAGE).not.toContain("--dry-run");
    expect(await exec("--allow-unverified", "--allow-unverified")).toBe(1);
  });

  // Review dec16-L6 finding 4: a missing or non-numeric count fails closed.
  it.each([
    "failed",
    "unverified",
    "conflicts",
  ] as const)("fails closed when %s is not a number", async (field) => {
    const warnings: string[] = [];
    const report = {
      dryRun: false,
      conversations: 1,
      titles: 0,
      messagesRewritten: 0,
      messagesReplaced: 0,
      conflicts: 0,
      failed: 1,
      unverified: 1,
    };
    const migrate = vi.spyOn(ChatWriter.prototype, "migrateRedaction");
    for (const value of [undefined, Number.NaN, "1"]) {
      warnings.length = 0;
      migrate.mockResolvedValueOnce({ ...report, [field]: value } as never);
      expect(
        await runRedactionMigration(["redact-archive", "--allow-unverified"], {
          home,
          env,
          fetch: transport.fetch,
          report: (value) => reports.push(value),
          warn: (message) => warnings.push(message),
        }),
      ).toBe(1);
      expect(warnings).toEqual([REDACTION_INCOMPLETE_MESSAGE]);
    }
  });

  it("writes the incomplete-archive warning to stderr by default, without content", async () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    vi.spyOn(ChatWriter.prototype, "migrateRedaction").mockResolvedValueOnce({
      dryRun: false,
      conversations: 1,
      titles: 0,
      messagesRewritten: 0,
      messagesReplaced: 0,
      conflicts: 1,
      failed: 0,
      unverified: 0,
    });
    expect(await run(["redact-archive"])).toBe(1);
    expect(stderr).toHaveBeenCalledWith(`${REDACTION_INCOMPLETE_MESSAGE}\n`);
  });

  it("fails closed without exposing remote errors", async () => {
    const failing = createCaptureTestTransport();
    const result = await runRedactionMigration(["redact-archive"], {
      home,
      env,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url.startsWith(env.SOLID_MCP_POD_ROOT))
          return new Response("secret detail", { status: 500 });
        return failing.fetch(input, init);
      },
      report: (report) => reports.push(report),
    });
    expect(result).toBe(1);
    expect(reports).toEqual([]);
  });
});
