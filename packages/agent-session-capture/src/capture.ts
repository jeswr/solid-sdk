// AUTHORED-BY Codex GPT-6.1-Sol

import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { ChatWriter, normalizeChatAccount } from "@jeswr/solid-chat-interop";
import { createChatPodPort, createCliFetch, loadCliConfig } from "@jeswr/solid-mcp";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { randomBytes } from "crypto";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { homedir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { join, resolve } from "path";
import { discoverRollouts } from "./discovery.js";
import { ownerIdentityKey, storedIdentityKey } from "./identity-key.js";
import { isIgnored, queueDirectory, readRegular } from "./io.js";
import {
  conversationAccount,
  digest,
  parseClaudeTranscript,
  parseCodexTranscript,
  parseTimestamp,
  record,
} from "./parsers.js";
import { enqueue, replay, sequenceConversation } from "./queue.js";

/** Injectable process boundaries; production callers may omit all options. */
export interface CaptureOptions {
  /** Home containing MCP config, Codex sessions and private capture state. */
  home?: string;
  /** Invoking project directory; checked for opt-out even when transcript metadata differs. */
  cwd?: string;
  /** MCP-12 environment overrides. */
  env?: NodeJS.ProcessEnv;
  /** HTTP transport below the shared MCP-12 DPoP implementation. */
  fetch?: ReturnType<typeof createNodeGuardedFetch>;
  /** Claude hook stdin JSON. Never interpreted as transcript message content. */
  stdin?: AsyncIterable<string | Uint8Array>;
  /** May shorten the budget for embedding/tests; cannot extend the 10-second maximum. */
  budgetMs?: number;
  /** Owner-chosen source account label; overrides the shared MCP account configuration. */
  account?: string;
}

function timestamp(value: string): number {
  const stamp = parseTimestamp(value);
  if (!stamp) throw new Error("Invalid since");
  return Date.parse(stamp);
}

async function hookInput(input: AsyncIterable<string | Uint8Array>, signal: AbortSignal) {
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of input) {
    signal.throwIfAborted();
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    if (Buffer.byteLength(text) > 65536) throw new Error("Hook input exceeds limit");
  }
  return record(JSON.parse(text));
}

async function capture(args: string[], options: CaptureOptions, signal: AbortSignal) {
  const home = options.home ?? homedir();
  const cwd = resolve(options.cwd ?? process.cwd());
  const command = args[0];
  if (command !== "claude" && command !== "codex") return;
  let transcript: string | undefined;
  let since = -Infinity;
  let notify: Record<string, unknown> = {};
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (command === "claude" && arg === "--transcript" && args[i + 1]) transcript = args[++i];
    else if (command === "codex" && arg === "--since" && args[i + 1])
      since = timestamp(args[++i] as string);
    else if (command === "codex" && i === args.length - 1) {
      notify = record(JSON.parse(arg as string));
      if (notify.type !== "agent-turn-complete" || typeof notify["thread-id"] !== "string")
        throw new Error("Invalid Codex notification");
    } else throw new Error("Invalid capture arguments");
  }
  if (await isIgnored([cwd], signal)) return;
  if (command === "claude" && !transcript) {
    notify = await hookInput(options.stdin ?? process.stdin, signal);
    if (typeof notify.transcript_path !== "string") throw new Error("Missing transcript path");
    transcript = notify.transcript_path;
  }
  const projects = [cwd];
  if (typeof notify.cwd === "string") projects.push(notify.cwd);
  if (await isIgnored(projects, signal)) return;
  const config = await loadCliConfig(options.env ?? process.env, home);
  if (config.readOnly || !config.clientId || !config.webId) return;
  const account = normalizeChatAccount(
    options.account === undefined ? config.account : options.account,
  );
  const target = {
    podRoot: new URL(config.podRoot).href,
    webId: config.webId,
    ...(account === undefined ? {} : { account: digest(["chat-account-v1", account]) }),
  };
  const directory = await queueDirectory(home);
  const { webId } = config;
  let identityKey = await storedIdentityKey(directory, webId, signal);
  const httpTransport =
    options.fetch ??
    createNodeGuardedFetch({
      allowLoopback: [config.podRoot, config.oidcIssuer, config.tokenUrl].some(
        (value) =>
          value !== undefined &&
          /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(new URL(value).hostname),
      ),
    });
  // Validate storage configuration before queueing anything, without performing a request.
  new ChatWriter(createChatPodPort({ ...config, fetch: httpTransport }));
  // Apply one deadline to token discovery/login and all pod requests, including bodies.
  const transport: ReturnType<typeof createNodeGuardedFetch> = (input, init) => {
    signal.throwIfAborted();
    const request = new Request(input, init);
    return httpTransport(request, {
      signal: AbortSignal.any([request.signal, signal]),
    });
  };
  let writer: Promise<ChatWriter> | undefined;
  const save = async (chat: Parameters<ChatWriter["save"]>[0]) => {
    // Cache failures too: an offline invocation must not attempt a login per rollout.
    writer ??= createCliFetch(config, transport).then(
      (authenticated) => new ChatWriter(createChatPodPort({ ...config, fetch: authenticated })),
    );
    const authenticatedWriter = await writer;
    signal.throwIfAborted();
    return authenticatedWriter.save(chat);
  };
  // Codex backlog recovery cannot depend on finishing a potentially large rollout scan.
  // Claude's current transcript must be queued before network I/O: PreCompact can replace it.
  if (command === "codex") await replay(directory, target, save, signal);
  const files =
    command === "claude"
      ? [resolve(cwd, transcript as string)]
      : discoverRollouts(
          join(home, ".codex", "sessions"),
          directory,
          target,
          signal,
          notify["thread-id"] as string | undefined,
        );
  for await (const path of files) {
    signal.throwIfAborted();
    try {
      const text = await readRegular(path, signal);
      const parse = command === "claude" ? parseClaudeTranscript : parseCodexTranscript;
      const read = (key: Uint8Array) => parse(text, path, { account, identityKey: key });
      // Until the opt-out checks pass, nothing is stored: a throwaway key reads the project.
      let { legacyMessageIds, ...parsed } = read(identityKey ?? randomBytes(32));
      if (
        command === "codex" &&
        notify["thread-id"] !== undefined &&
        parsed.conversation.conversationId !==
          conversationAccount(digest(["codex", notify["thread-id"]]), account).conversationId
      )
        continue;
      if (
        parsed.projectDirectories.length === 0 ||
        (await isIgnored(parsed.projectDirectories, signal))
      )
        continue;
      if (!identityKey) {
        identityKey = await ownerIdentityKey(directory, webId, signal);
        ({ legacyMessageIds, ...parsed } = read(identityKey));
      }
      parsed.projectDirectories = [...new Set([...projects, ...parsed.projectDirectories])];
      parsed.conversation = await sequenceConversation(
        directory,
        target,
        parsed.conversation,
        signal,
        legacyMessageIds,
      );
      parsed.conversation.messages = parsed.conversation.messages.filter(
        (m) => Date.parse(m.createdAt) > since,
      );
      if (parsed.conversation.messages.length === 0) continue;
      const name = await enqueue(directory, { ...parsed, version: 1, target }, signal);
      if (name !== undefined) await replay(directory, target, save, signal, name);
    } catch {
      // Missing/unsafe/malformed sessions never break hooks or prevent other captures.
    }
  }
  if (command === "claude") await replay(directory, target, save, signal);
}

/** A hook never runs longer than this; `budgetMs` can only shorten it. */
const MAX_HOOK_BUDGET_MS = 10000;

/** Run a hook silently within at most ten seconds; every failure resolves to exit status zero. */
export function runCapture(args: string[], options: CaptureOptions = {}): Promise<0> {
  return runCaptureWithin(args, options, MAX_HOOK_BUDGET_MS);
}

/**
 * Test seam (not exported from the package entry): `runCapture` with a different default and
 * maximum budget, so fixture uploads through the real chat port are not cut short on a loaded
 * runner. Production hooks always go through `runCapture`'s ten-second cap.
 */
export async function runCaptureWithin(
  args: string[],
  options: CaptureOptions,
  maxBudgetMs: number,
): Promise<0> {
  const controller = new AbortController();
  const budget = Math.min(maxBudgetMs, Math.max(0, options.budgetMs ?? maxBudgetMs));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((done) => {
    timer = setTimeout(() => {
      controller.abort();
      done();
    }, budget);
  });
  try {
    await Promise.race([capture(args, options, controller.signal), deadline]);
  } catch {
    // In particular, never print exceptions from auth, paths, transcript parsing or remote bodies.
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return 0;
}
