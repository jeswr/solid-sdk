// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { FileLedger, PodMirror } from "@jeswr/agent-audit";
import type { CredentialStore } from "@jeswr/agent-credentials";
import {
  GatewayError,
  type GatewayFailure,
  type GatewayOptions,
  type ProposerContext,
} from "@jeswr/agent-model-gateway";
import { StorageError } from "@jeswr/storage-client";
import { modelGateway, PROVIDERS } from "./builtin-gateway.js";
import { LEDGER } from "./builtin-host.js";
import { readGate, readGateStatus } from "./gate.js";
import { createLocalState } from "./local.js";
import { createPodAuthority } from "./pod-authority.js";
import {
  openPod,
  openWorkspace,
  type PodLink,
  profileFetch,
  savedPodCredentials,
} from "./pod-link.js";
import { type AgentHome, type AgentSettings, AwpError } from "./settings.js";
import type { PodWorkspace } from "./workspace.js";

export interface CheckResult {
  /** `note` is something to know, not something wrong. */
  readonly result: "ok" | "problem" | "note";
  readonly message: string;
  /** What to do about a problem. */
  readonly fix?: string;
}

const ok = (message: string): CheckResult => ({ result: "ok", message });
const note = (message: string): CheckResult => ({ result: "note", message });
const problem = (message: string, fix: string): CheckResult => ({
  result: "problem",
  message,
  fix,
});

const MODEL_FIXES: Record<GatewayFailure, string> = {
  "key-refused": "The provider refused the key. Run awp setup and enter a new one.",
  billing: "The provider account is out of credit. Add credit, then run awp doctor again.",
  "model-not-found": "This key can't use that model. Run awp setup and choose another.",
  "data-retention":
    "Your Anthropic account is set to keep no data, and Claude Opus 5.6 only works for accounts that keep requests for 30 days. Run awp setup and choose Claude Sonnet 5.6, or ask whoever manages the account to turn on 30-day retention.",
  "rate-limited": "The provider is limiting requests. Wait a few minutes, then try again.",
  "request-refused":
    "The provider wouldn't take the request. Run awp setup and choose another model, then try again.",
  unavailable: "The provider didn't answer. Check your internet connection, then try again.",
};

/** One tiny question. The pod is not offered to the model, so nothing personal is sent. */
export async function checkModel(
  store: CredentialStore,
  model: AgentSettings["model"],
  modelFetch?: GatewayOptions["fetch"],
): Promise<CheckResult> {
  if (!model)
    return note("No AI model yet, so your agent can't answer questions. Run awp setup to add one.");
  const name = `${PROVIDERS[model.provider].name} (${model.name})`;
  const refuse = async (): Promise<never> => {
    throw new Error("The check does not read the pod");
  };
  const ctx: ProposerContext = {
    instructions: "This is a connection check. Call reply with the single word Ready.",
    proposals: false,
    memoryRecall: refuse,
    pod: {
      root: "https://check.invalid/",
      webId: "",
      read: refuse,
      list: refuse,
      write: refuse,
      delete: refuse,
    },
  };
  try {
    const gateway = modelGateway(store, model, modelFetch, {
      maxTokens: 2_000,
      maxTurns: 4,
      maxRetries: 0,
    });
    await gateway.proposer.converse?.(
      {
        kind: "owner-conversation",
        mode: "reply",
        turns: [{ role: "owner", text: "Are you ready?", createdAt: new Date().toISOString() }],
      },
      ctx,
    );
    return ok(`Your AI model answers: ${name}`);
  } catch (error) {
    return problem(
      `Your AI model didn't answer: ${name}`,
      MODEL_FIXES[error instanceof GatewayError ? error.reason : "unavailable"],
    );
  }
}

/** Write a heartbeat as the running agent does, read it back, then put back what was there. */
async function checkHeartbeat(workspace: PodWorkspace, running: boolean): Promise<CheckResult> {
  const url = workspace.url("control/heartbeat.ttl");
  const read = async () => {
    try {
      const response = await workspace.storage.read(url, {
        accept: "text/turtle",
        maxBytes: 64 * 1024,
      });
      return { text: await response.text(), etag: response.etag };
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return undefined;
      throw error;
    }
  };
  if (running)
    return (await read())
      ? ok("Your agent is running and can save to your pod")
      : problem(
          "Your agent is running but hasn't reported in yet",
          "Wait a minute, then try again.",
        );
  await workspace.initialize();
  const before = await read();
  const at = new Date();
  await workspace.heartbeat(at, "stopped");
  const after = await read();
  if (!after?.text.includes(at.toISOString())) throw new Error("Heartbeat not saved");
  const etag = { ifMatch: after.etag ?? "*" };
  if (before)
    await workspace.storage.write(url, before.text, { contentType: "text/turtle", ...etag });
  else await workspace.storage.delete(url, etag);
  return ok("Your agent can save to your pod and read it back");
}

async function checkHistory(
  home: AgentHome,
  workspace: PodWorkspace,
  running: boolean,
): Promise<CheckResult> {
  const folder = home.path(LEDGER[0]);
  let entries: ReturnType<FileLedger["entries"]>;
  try {
    entries = new FileLedger(home.path(...LEDGER)).entries();
  } catch {
    return problem(
      "The activity history on this computer is damaged",
      `Restore the folder ${folder} from a backup. The agent won't run without it.`,
    );
  }
  const elsewhere = problem(
    "Your pod holds the activity history of an agent on another computer",
    `Copy the agent's folder from that computer to ${home.directory}. If you no longer have it, move the folder agent/audit in your pod somewhere else to keep it, and this agent will start a new history.`,
  );
  if (entries.length === 0) {
    try {
      await workspace.storage.head(workspace.url("audit/chain.ttl"));
      return elsewhere;
    } catch (error) {
      if (error instanceof StorageError && error.status === 404)
        return ok("The activity history is ready");
      throw error;
    }
  }
  if (!running)
    try {
      await new PodMirror(workspace.io, workspace.root).sync(entries);
    } catch {
      return elsewhere;
    }
  return ok("The activity history on this computer is intact");
}

async function podChecks(
  home: AgentHome,
  settings: AgentSettings,
  link: PodLink,
  add: (result: CheckResult) => void,
): Promise<void> {
  const workspace = openWorkspace(link, settings);
  const running = (await createLocalState(home.directory).status()).leasePresent;
  const unreadable = "Check that your pod's server is running, then run awp doctor again.";
  try {
    add(await checkHeartbeat(workspace, running));
  } catch {
    add(problem("Your agent couldn't save to your pod and read it back", unreadable));
    return;
  }
  try {
    add(await checkHistory(home, workspace, running));
  } catch {
    add(problem("The activity history in your pod couldn't be read", unreadable));
  }
  const authority = createPodAuthority({
    workspace,
    ownerWebId: settings.ownerWebId,
    agentWebId: settings.agentWebId,
    profileFetch: profileFetch(workspace.io, settings.storageRoot),
  });
  try {
    const now = Date.now();
    const latest = (await authority.controls.listVerified(settings.ownerWebId))
      .filter((c) => (c.kind === "Halt" || c.kind === "Resume") && Date.parse(c.createdAt) <= now)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    add(
      latest?.kind === "Halt"
        ? note("You stopped your agent in the Agent app. Resume it there when you're ready.")
        : ok("Stop and resume instructions can be read and checked"),
    );
  } catch {
    add(
      problem(
        "A stop instruction in your pod can't be checked, so your agent will stay stopped",
        "Open the Agent app, make sure your approval key is set up on this device, then stop and resume your agent there.",
      ),
    );
  }
  // An agent without permissions still chats; the app shows it as paused.
  const mandate = await authority.mandates.load().catch(() => undefined);
  add(
    mandate
      ? ok("Your agent has permissions you signed")
      : note(
          "You haven't given your agent any permissions yet. It can chat, but it can't use what it remembers until you do. Set them in the Agent app.",
        ),
  );
}

/** Really try each part. Every result is plain words; no error text from a server is shown. */
export async function runChecks(
  home: AgentHome,
  settings: AgentSettings,
  report: (result: CheckResult) => void,
  modelFetch?: GatewayOptions["fetch"],
): Promise<boolean> {
  let healthy = true;
  const add = (result: CheckResult) => {
    if (result.result === "problem") healthy = false;
    report(result);
  };
  const store = home.credentials();
  let link: PodLink | undefined;
  try {
    link = await openPod(savedPodCredentials(store, settings), settings);
    add(ok("Signed in to your pod"));
    await podChecks(home, settings, link, add);
  } catch (error) {
    add(
      problem(
        link
          ? "Something in your pod couldn't be checked"
          : "Your agent couldn't sign in to your pod",
        error instanceof AwpError ? error.message : "Check your connection, then try again.",
      ),
    );
  } finally {
    await link?.close().catch(() => {});
  }
  try {
    const { identity } = await readGate(home.path("gate"));
    const status = await readGateStatus(home.path("gate"));
    if (
      identity.actor !== settings.agentWebId ||
      identity.party !== settings.ownerWebId ||
      !status.ledger.ok ||
      "decisionMismatch" in status ||
      "malformedAttempt" in status
    )
      throw new Error("Gate needs attention");
    add(ok("The safety checks for messages are in place"));
  } catch {
    add(
      problem(
        "The safety checks for messages need attention, so your agent won't run",
        "Run awp gate status for the details.",
      ),
    );
  }
  add(await checkModel(store, settings.model, modelFetch));
  return healthy;
}

export function printCheck(print: (line: string) => void): (result: CheckResult) => void {
  const label = { ok: "  OK       ", problem: "  PROBLEM  ", note: "  NOTE     " };
  return ({ result, message, fix }) => {
    print(`${label[result]}${message}`);
    if (fix) print(`           ${fix}`);
  };
}
