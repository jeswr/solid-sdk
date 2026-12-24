// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { AuditWriter, FileLedger, PodMirror } from "@jeswr/agent-audit";
import { noTransport } from "@jeswr/agent-credentials";
import { createExecutor, createFileTransmissionStore } from "@jeswr/agent-executor";
import { solidOdrlEngine } from "@jeswr/agent-mandate";
import { createAgentMemory } from "@jeswr/agent-memory";
import { newUrn } from "@jeswr/agent-model";
import type { GatewayOptions } from "@jeswr/agent-model-gateway";
import { createStoragePodPort } from "@jeswr/solid-mcp";
import * as fs from "fs/promises";
import { fileURLToPath } from "url";
import { conversationGateway, modelBudget, modelGateway } from "./builtin-gateway.js";
import { type CliHost, createCliHost } from "./cli.js";
import { composeDaemon } from "./daemon.js";
import { createInboundGate } from "./gate.js";
import { createInstructions } from "./instructions.js";
import { createLocalState, createProcessLease, leaseState, unsureLease } from "./local.js";
import { createRuntimeMemory } from "./memory.js";
import { createDaemonOutboxProjector, summarizeGateDecision } from "./outbound.js";
import { createPodAuthority } from "./pod-authority.js";
import {
  anonymousFetch,
  clientCredentials,
  openPod,
  openWorkspace,
  profileFetch,
  savedPodCredentials,
  subscriptionBoundary,
} from "./pod-link.js";
import { createRefusedMemories } from "./refused.js";
import { createRememberApprovals, type RememberApprovalStore } from "./remember.js";
import { guardRememberQueue } from "./remember-command.js";
import { type AgentHome, type AgentSettings, AwpError } from "./settings.js";
import type { AuthenticatedComposition } from "./types.js";
import { limitedGateway } from "./usage.js";
import type { PodWorkspace } from "./workspace.js";

/** Why the agent reads its own memory; the owner's permissions are checked against it. */
const RECALL_PURPOSE = "https://w3id.org/dpv#Personalisation";
export const LEDGER = ["ledger", "events.jsonl"] as const;
const SHAPES = fileURLToPath(new URL("../shapes/agent-memory.shapes.ttl", import.meta.url));
const AWP = fileURLToPath(new URL("../bin/awp.mjs", import.meta.url));
/** Delays between attempts after a running agent loses its pod; the last one repeats. */
const RETRY_MS = [5_000, 15_000, 60_000, 300_000];
/** A session that lasted this long was healthy: its failure starts the count again. */
const HEALTHY_MS = 5 * 60_000;
/** A first session that ended sooner than this never really started. */
const STARTED_MS = 30_000;
/** Failures in a row, with the pod reachable, before the agent stops and says so. */
const MAX_FAILURES = 5;

/** Absolute, so a background service needs no shell and no environment. */
export const launchCommand = (home: AgentHome) => [
  process.execPath,
  AWP,
  "--dir",
  home.directory,
  "run",
];

export interface BuiltinHostOptions {
  readonly home: AgentHome;
  readonly settings: AgentSettings;
  /** One line for the person at the terminal, already in plain words. */
  readonly say: (line: string) => void;
  /** Tests only: a scripted model provider. No setting, file or argument can choose it. */
  readonly modelFetch?: GatewayOptions["fetch"];
}

async function agentMemory(
  home: AgentHome,
  workspace: PodWorkspace,
  authority: ReturnType<typeof createPodAuthority>,
  settings: AgentSettings,
) {
  const directory = home.path("memory-approvals");
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const refused = createRefusedMemories({ directory, current: authority.refusedMemories });
  // The queue needs the memory it promotes into, and the memory needs the queue.
  let queue: ReturnType<typeof createRememberApprovals> | undefined;
  const memory = createAgentMemory({
    storage: workspace.storage,
    container: workspace.url("memory/"),
    ownerWebId: settings.ownerWebId,
    agentId: settings.agentWebId,
    loadMandate: () => authority.mandates.load(),
    queueApproval: guardRememberQueue(async (proposal) => {
      if (!queue) throw new Error("Memory queue is not ready");
      await queue.queueApproval(proposal);
    }),
    webIdKeyResolver: authority.webIdKeyResolver,
    loadRefused: refused.load,
    shapes: await fs.readFile(SHAPES, "utf8"),
  });
  const approvals: RememberApprovalStore = authority.approvals;
  const settling = createRememberApprovals({
    directory,
    ownerWebId: settings.ownerWebId,
    approvals,
    memory,
  });
  queue = settling;
  const remember: Pick<typeof settling, "settle"> = {
    async settle(options) {
      // Every pass, so that a refusal deleted from the pod soon afterwards has been seen. A pass
      // that can't read them settles nothing.
      return settling.settle({ ...options, refused: await refused.load() });
    },
  };
  return { memory, remember };
}

function auditLedger(home: AgentHome): FileLedger {
  try {
    return new FileLedger(home.path(...LEDGER));
  } catch {
    throw new AwpError(
      `Your agent's activity history on this computer is damaged (${home.path("ledger")}), so it won't run. Restore that folder from a backup.`,
    );
  }
}

/**
 * The agent a person gets from `awp setup`: it answers its owner in the suite's Agent app and
 * keeps its owner's memory. It has no connected accounts and no way to send anything, so the
 * model is given no proposal tool and any proposal would be refused before it was signed.
 */
export function createBuiltinHost(o: BuiltinHostOptions): CliHost {
  const { home, settings } = o;
  const { ownerWebId, agentWebId, storageRoot, privateTypeIndex } = settings;
  const store = home.credentials();
  const local = createLocalState(home.directory);
  const authorityFor = (workspace: PodWorkspace) =>
    createPodAuthority({
      workspace,
      ownerWebId,
      agentWebId,
      profileFetch: profileFetch(workspace.io, storageRoot),
    });

  async function prepare(workspace: PodWorkspace) {
    const authority = authorityFor(workspace);
    const ledger = auditLedger(home);
    const mirror = new PodMirror(workspace.io, storageRoot);
    const writer = new AuditWriter(ledger, mirror);
    let tail: Promise<unknown> = Promise.resolve();
    const transmissions = await createFileTransmissionStore({
      io: fs,
      directory: home.directory,
      // One process holds the lease, so ordering within it is ordering for the store.
      exclusive<T>(work: () => Promise<T>) {
        const next = tail.then(work);
        tail = next.catch(() => undefined);
        return next;
      },
    });
    const gate = createInboundGate({ directory: home.path("gate") });
    const { memory, remember } = await agentMemory(home, workspace, authority, settings);
    const refuseSend = async () => {
      throw new Error("No account is connected");
    };
    return {
      gate,
      accounts: [],
      project: createDaemonOutboxProjector({
        bindings: {},
        accounts: {},
        sign: (proposal) => gate.release(proposal),
      }),
      enqueue: refuseSend,
      executor: createExecutor({
        ownerWebId,
        agentWebId,
        proposals: {
          get: async () => undefined,
          queued: async () => [],
          writeDisposition: async () => {},
          emitTransmission: async () => {},
        },
        approvals: authority.approvals,
        mandates: authority.mandates,
        accountRecord: (account) => workspace.account(account.id),
        controls: {
          listVerified: authority.controls.listVerified,
          haltFileExists: local.halted,
          assertNotHalted: local.assertNotHalted,
        },
        policy: solidOdrlEngine,
        clock: { now: () => new Date() },
        tokens: { send: refuseSend },
        bindings: {},
        summarize: summarizeGateDecision,
        transmissions,
        audit: {
          listCommitted: () => transmissions.list(),
          async append({ type, proposal, wireDigest, transmission, at }) {
            await writer.append(
              {
                type,
                id: newUrn(),
                owner: ownerWebId,
                agent: agentWebId,
                proposal,
                ...(wireDigest && { messageDigest: wireDigest }),
                ...(transmission && { status: transmission.status }),
              },
              at,
            );
          },
        },
      }),
      lease: createProcessLease(home.directory),
      checkpoints: local.checkpoints,
      proposalResults: local.proposalResults,
      gateway: conversationGateway(
        settings.model
          ? limitedGateway(
              modelGateway(store, settings.model, o.modelFetch),
              modelBudget(home, settings, settings.model),
            )
          : undefined,
        createInstructions(workspace, settings),
      ),
      proposerContext: {
        instructions: "",
        proposals: false as const,
        pod: createStoragePodPort(
          {
            fetch: workspace.io,
            podRoot: storageRoot,
            webId: ownerWebId,
            readOnly: true,
            searchLimits: { maxDepth: 6, maxResources: 400, maxTimeMs: 20_000 },
          },
          anonymousFetch(storageRoot),
        ),
      },
      memory: createRuntimeMemory({ facts: gate.facts, owner: memory, purpose: RECALL_PURPOSE }),
      remember,
      conversationMemory: memory,
      isFlagged: async () => false,
      audit: {
        append: (record: Parameters<AuditWriter["append"]>[0], at: string) =>
          writer.append(record, at),
        entries: () => ledger.entries(),
        sync: () => mirror.sync(ledger.entries()),
      },
      agentWebId,
      log: o.say,
    };
  }

  const refuseSecondAgent = async () => {
    const lease = await leaseState(home.directory);
    if (lease === "dead")
      throw new AwpError(
        "Your agent was cut off last time and didn't shut down properly. Run awp unlock, then start it again.",
      );
    if (lease === "unknown") throw new AwpError(unsureLease(home.path("daemon.lock")));
    if (lease !== "none") throw new AwpError("Your agent is already running on this computer.");
  };
  async function compose(connectors: boolean): Promise<AuthenticatedComposition> {
    const credentials = savedPodCredentials(store, settings);
    // Signing in first gives a plain reason when that is what fails.
    await (await openPod(credentials, settings)).close();
    return composeDaemon({
      credentials: {
        ...clientCredentials(credentials, storageRoot),
        boundary: [storageRoot, subscriptionBoundary(credentials.issuer, storageRoot)],
      },
      storageRoot,
      ownerWebId,
      privateTypeIndex,
      connectors: { enabled: connectors },
      prepare,
    });
  }

  const host = createCliHost({
    daemon: ({ connectors }) => compose(connectors),
    local,
    resumeAuthority: {
      ownerWebId,
      controls: {
        async listVerified(owner) {
          const link = await openPod(savedPodCredentials(store, settings), settings);
          try {
            return await authorityFor(openWorkspace(link, settings)).controls.listVerified(owner);
          } finally {
            await link.close();
          }
        },
      },
    },
    accounts: async () => [],
    credentials: { store, transport: noTransport, now: () => new Date() },
    openLoginUrl: async () => {
      throw new Error("No provider accounts");
    },
    // Read on use, so that awp halt works even when the history cannot be read.
    ledger: {
      append() {
        throw new Error("Only the running agent writes its history");
      },
      entries: () => auditLedger(home).entries(),
    },
    launchCommand: launchCommand(home),
    gate: { stateDirectory: home.directory, agentWebId, ownerWebId },
  });

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      signal.addEventListener("abort", finish, { once: true });
      if (signal.aborted) finish();
    });
  async function reachable(): Promise<boolean> {
    try {
      await (await openPod(savedPodCredentials(store, settings), settings)).close();
      return true;
    } catch {
      return false;
    }
  }

  return {
    ...host,
    async once(signal, options) {
      await refuseSecondAgent();
      await host.once(signal, options);
    },
    /**
     * Keep the agent running through a lost connection. Every attempt is a complete new session:
     * it signs in, takes the lease and verifies the gate, history and controls from the start.
     */
    async run(signal, options) {
      await refuseSecondAgent();
      let failures = 0;
      for (;;) {
        const startedAt = Date.now();
        try {
          await host.run(signal, options);
          return;
        } catch (error) {
          if (signal.aborted) throw error;
          const lasted = Date.now() - startedAt;
          // The first start reports its problem at once: somebody is probably watching.
          if (failures === 0 && lasted < STARTED_MS)
            throw error instanceof AwpError
              ? error
              : new AwpError("Your agent couldn't start. Run awp doctor to find out why.");
          if (lasted >= HEALTHY_MS) failures = 0;
          failures++;
          const online = await reachable();
          if (online && failures >= MAX_FAILURES)
            throw new AwpError("Your agent keeps stopping. Run awp doctor to find out why.");
          const delay = RETRY_MS[Math.min(failures, RETRY_MS.length) - 1] as number;
          o.say(
            `${online ? "Your agent stopped unexpectedly." : "Your pod can't be reached."} Trying again in ${Math.round(delay / 1000)} seconds.`,
          );
          await wait(delay, signal);
          if (signal.aborted) return;
        }
      }
    },
    async login() {
      throw new AwpError(
        "Connecting Gmail and other accounts isn't part of this version yet. Your agent works without them: it answers you in the Agent app and keeps what you ask it to remember.",
      );
    },
  };
}
