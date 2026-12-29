// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
// AUTHORED-BY Claude Opus 5.6
import {
  aggregateTaskStats,
  type EvidenceLedger,
  FileLedger,
  type LedgerEntry,
  runAuditCli,
  type TaskStatsReport,
  taskStatsCsv,
  taskStatsJson,
} from "@jeswr/agent-audit";
import { verifyLedger as verifyAuditLedger } from "@jeswr/agent-audit/verify";
import { type Deps, login } from "@jeswr/agent-credentials";
import type { ControlStore } from "@jeswr/agent-executor";
import { type IntroductionCard, PinLifetimeError } from "@jeswr/agent-reference";
import { constants, existsSync } from "fs";
import { open } from "fs/promises";
import { join } from "path";
import type { ConnectorsJob } from "./connectors.js";
import {
  inspectGateDecisionMismatch,
  installGateMandate,
  readGate,
  readGateStatus,
  readSavedGateEvidence,
  resolveGateDecisionMismatch,
  validAnchorSignature,
} from "./gate.js";
import {
  addTrustRegister,
  addTrustRoot,
  blockParty,
  initGate,
  pinPeer,
  removeTrustRegister,
  removeTrustRoot,
  unblockParty,
} from "./gate-setup.js";
import { installLaunchd } from "./launchd.js";
import { type createLocalState, createProcessLease } from "./local.js";
import { scrubLog } from "./logging.js";
import { AwpError } from "./settings.js";
import type { AuthenticatedComposition, Daemon } from "./types.js";

export interface CliIo {
  print(line: string): void;
  /** Stats diagnostics, separate from the machine-readable export on stdout. */
  stderr?(text: string): void;
  /** Read-only local evidence seam; the default reads FileLedger and its archives. */
  readLedger?(path: string): readonly LedgerEntry[];
  confirm(prompt: string): Promise<boolean>;
  signal: AbortSignal;
}
/** What a lazy composition is asked to include; `connectors` mirrors `awp run --connectors`. */
export interface CompositionRequest {
  readonly connectors: boolean;
}
export interface RunOptions {
  /** Opt into the scheduled connectors job (off by default). */
  readonly connectors?: boolean;
}
export interface CliHost {
  connectors?: ConnectorsJob["list"];
  run(signal: AbortSignal, options?: RunOptions): Promise<void>;
  once(signal?: AbortSignal, options?: RunOptions): Promise<void>;
  halt(): Promise<void>;
  /** True when HALT was cleared; false when it was already absent. */
  resume(): Promise<boolean>;
  status(): Promise<unknown>;
  accounts(): Promise<readonly { id: string; binding: string; enabled: boolean }[]>;
  login(profile: string): Promise<void>;
  stats(task?: string): Promise<TaskStatsReport>;
  audit(args: readonly string[], print: (line: string) => void): Promise<number>;
  install(confirm: CliIo["confirm"]): Promise<boolean>;
  gate?(args: readonly string[], io: CliIo): Promise<number>;
}
export interface CliHostOptions {
  /** Lazy authenticated owner-only read, independent of channel/model composition. */
  connectors?: ConnectorsJob["list"];
  /**
   * A composed daemon, or a lazy factory. The factory receives the CLI's opt-in request and
   * passes `connectors: { enabled: request.connectors }` to composeDaemon.
   */
  daemon: Daemon | ((request: CompositionRequest) => Promise<AuthenticatedComposition>);
  local: ReturnType<typeof createLocalState>;
  /** Same owner-proof-verifying control adapter as the executor; never parsed controls. */
  resumeAuthority?: { ownerWebId: string; controls: Pick<ControlStore, "listVerified"> };
  accounts: CliHost["accounts"];
  credentials: Deps;
  /** Explicit login only. The URL may contain OAuth state: open it, never log it. */
  openLoginUrl: (url: string) => Promise<void>;
  ledger: EvidenceLedger;
  launchCommand: readonly string[];
  gate?: { stateDirectory: string; agentWebId: string; ownerWebId: string; now?: () => Date };
}
export function createCliHost(o: CliHostOptions): CliHost {
  async function execute(mode: "run" | "once", signal?: AbortSignal, options: RunOptions = {}) {
    const connectors = options.connectors === true;
    // A pre-composed daemon cannot be asked to opt in; fail closed instead of ignoring it.
    if (connectors && typeof o.daemon !== "function")
      throw new Error("Connectors job is not configured");
    const composition = typeof o.daemon === "function" ? await o.daemon({ connectors }) : undefined;
    const daemon = composition?.daemon ?? (o.daemon as Daemon);
    try {
      if (connectors && !composition?.connectors)
        throw new Error("Connectors job is not configured");
      if (mode === "once") await daemon.once(signal);
      else if (signal) await daemon.run(signal);
      else throw new Error("Run requires an abort signal");
    } finally {
      await composition?.close();
    }
  }
  return {
    connectors:
      o.connectors ??
      (async (signal) => {
        if (typeof o.daemon !== "function") throw new Error("Connectors job is not configured");
        const composition = await o.daemon({ connectors: true });
        try {
          if (!composition.connectors) throw new Error("Connectors job is not configured");
          return await composition.connectors.list(signal);
        } finally {
          await composition.close();
        }
      }),
    run: (signal, options) => execute("run", signal, options),
    once: (signal, options) => execute("once", signal, options),
    halt: () => o.local.halt(),
    resume: () =>
      o.local.resume(async (haltedAt) => {
        if (!o.resumeAuthority) return false;
        const { ownerWebId, controls } = o.resumeAuthority;
        const statements = await controls.listVerified(ownerWebId);
        const now = Date.now();
        const latest = statements
          .filter(
            (c) =>
              c.attributedTo === ownerWebId &&
              (c.kind === "Halt" || c.kind === "Resume") &&
              Date.parse(c.createdAt) <= now &&
              Date.parse(c.expires) > now,
          )
          .sort(
            (a, b) =>
              Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.kind === "Halt" ? -1 : 1),
          )[0];
        return latest?.kind === "Resume" && Date.parse(latest.createdAt) > haltedAt;
      }),
    status: () => o.local.status(),
    accounts: o.accounts,
    async login(profile) {
      await login(o.credentials, profile, { onUrl: o.openLoginUrl });
    },
    async stats(task) {
      return aggregateTaskStats(o.ledger.entries(), task);
    },
    audit(args, print) {
      if (args[0] === "--ledger") return auditLocal(args, print, o.gate);
      if (args.length === 1 && args[0] === "--help")
        print("Usage: awp audit --ledger <events.jsonl>");
      return runAuditCli(args, print);
    },
    install: (confirm) => installLaunchd({ command: o.launchCommand, confirm }),
    ...(o.gate ? { gate: gateCommand(o.gate) } : {}),
  };
}
const usage =
  "Usage: awp run [--connectors] | once [--connectors] | halt | resume | status | accounts | connectors | login <profile> | stats [--ledger <events.jsonl>] [--task <id>] [--format json|csv] | audit <artifact> [--at <instant>] | audit --ledger <events.jsonl> | install-launchd | gate";
const statsUsage = "Usage: awp stats [--ledger <events.jsonl>] [--task <id>] [--format json|csv]";
const gateUsage =
  "Usage: awp gate init --owner-dir <dir> | pin <card.json> [--default-lifetime-days <days>] | root <root.json> | register <register.json> | block <party-iri> | unblock <party-iri> | unroot <root-iri> | unregister <register-iri> | mandate <mandate.jws> | status | resolve-mismatch";
const compositionRequired = "awp requires a trusted composition module (Node --import)";

async function readJsonFile(path: string): Promise<unknown> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 64 * 1024) throw new Error("Invalid gate input file");
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}

function gateCommand(options: NonNullable<CliHostOptions["gate"]>): NonNullable<CliHost["gate"]> {
  const directory = join(options.stateDirectory, "gate");
  return async (args, io) => {
    const [operation, value, ownerDir] = args;
    let release: (() => Promise<void>) | undefined;
    async function confirm(prompt: string) {
      if (!(await io.confirm(prompt))) return false;
      release = await createProcessLease(options.stateDirectory).acquire();
      return true;
    }
    try {
      if (operation === "status" && args.length === 1) {
        const status = await readGateStatus(directory);
        io.print(JSON.stringify(status));
        return status.ledger.ok &&
          !("decisionMismatch" in status) &&
          !("malformedAttempt" in status)
          ? 0
          : 1;
      }
      if (operation === "init" && value === "--owner-dir" && ownerDir && args.length === 3) {
        const created = await initGate({ ...options, directory, ownerDir, confirm });
        io.print(created ? "Inbound gate initialized" : "cancelled");
        return 0;
      }
      if (
        operation === "pin" &&
        value &&
        (args.length === 2 || (args.length === 4 && ownerDir === "--default-lifetime-days"))
      ) {
        const days = args[3];
        if (days !== undefined && !/^[1-9]\d*$/.test(days))
          throw new AwpError("--default-lifetime-days must be a positive whole number.");
        const pinned = await pinPeer({
          directory,
          now: options.now,
          card: (await readJsonFile(value)) as IntroductionCard,
          ...(days !== undefined && { defaultLifetimeDays: Number(days) }),
          confirm,
          print: (line) => io.print(line),
        }).catch((error) => {
          if (error instanceof PinLifetimeError)
            throw new AwpError(
              error.message.replace("defaultLifetimeDays", "--default-lifetime-days"),
            );
          throw error;
        });
        io.print(pinned ? "Peer pinned" : "cancelled");
        return 0;
      }
      if (operation === "root" && value && args.length === 2) {
        const added = await addTrustRoot({
          directory,
          root: await readJsonFile(value),
          confirm,
          print: (line) => io.print(line),
        });
        io.print(added ? "Trust root accepted" : "cancelled");
        return 0;
      }
      if (operation === "register" && value && args.length === 2) {
        const added = await addTrustRegister({
          directory,
          register: await readJsonFile(value),
          confirm,
          print: (line) => io.print(line),
        });
        io.print(added ? "Trust register accepted" : "cancelled");
        return 0;
      }
      const print = (line: string) => io.print(line);
      const changes: Record<string, [(id: string) => Promise<boolean>, string]> = {
        block: [(party) => blockParty({ directory, party, confirm, print }), "Party blocked"],
        unblock: [(party) => unblockParty({ directory, party, confirm, print }), "Block lifted"],
        unroot: [
          (root) => removeTrustRoot({ directory, root, confirm, print }),
          "Trust root withdrawn",
        ],
        unregister: [
          (register) => removeTrustRegister({ directory, register, confirm, print }),
          "Trust register withdrawn",
        ],
      };
      const change = operation && Object.hasOwn(changes, operation) && changes[operation];
      if (change && value && args.length === 2) {
        io.print((await change[0](value)) ? change[1] : "cancelled");
        return 0;
      }
      if (operation === "mandate" && value && args.length === 2) {
        release = await createProcessLease(options.stateDirectory).acquire();
        const installed = await installGateMandate({
          directory,
          path: value,
          identity: { actor: options.agentWebId, party: options.ownerWebId },
        });
        io.print(
          installed === "installed" ? "Gate mandate installed" : "Gate mandate already active",
        );
        return 0;
      }
      if (operation === "resolve-mismatch" && args.length === 1) {
        const mismatch = await inspectGateDecisionMismatch(directory);
        if (!mismatch) {
          io.print("No mismatched gate decision to resolve");
          return 1;
        }
        io.print(JSON.stringify(mismatch));
        const prompt =
          "Record the attempt above as the final decision and withdraw the proof of every result shown?";
        if (!(await confirm(prompt))) {
          io.print("cancelled");
          return 0;
        }
        const recorded = await resolveGateDecisionMismatch({
          directory,
          expected: {
            attempt: mismatch.attempt.transaction,
            results: mismatch.results.map(({ transaction }) => transaction),
            rows: mismatch.rows,
          },
        });
        io.print(
          `Gate decision recorded: ${recorded.direction} ${recorded.outcome} ${recorded.reason} (${recorded.transaction})`,
        );
        return 0;
      }
      io.print(gateUsage);
      return 2;
    } finally {
      await release?.();
    }
  };
}
function readLedger(path: string): readonly LedgerEntry[] {
  const ledger = new FileLedger(path);
  if (!existsSync(path) && ledger.segments().length === 0) throw new Error("Missing ledger");
  return ledger.entries();
}
/** Compare local records with the paired reference ledger and the configured actor key. */
async function auditLocal(
  args: readonly string[],
  print: (line: string) => void,
  options: CliHostOptions["gate"],
): Promise<number> {
  const fail = (problem: string) => {
    print(`BREACH ${problem}`);
    return 1;
  };
  const path = args[1];
  if (args.length !== 2 || !path || path.startsWith("--") || !options)
    return fail("local audit requires a ledger path and configured gate");
  print("Truncation of the unwitnessed tail after the latest witness cannot be detected.");
  let entries: readonly LedgerEntry[];
  try {
    entries = readLedger(path);
  } catch {
    return fail("audit ledger integrity or read failure");
  }
  const directory = join(options.stateDirectory, "gate");
  const stored = await readGate(directory);
  const { actor, party } = stored.identity;
  if (actor !== options.agentWebId || party !== options.ownerWebId)
    return fail("gate identity mismatch");
  let evidence: Awaited<ReturnType<typeof readSavedGateEvidence>>;
  try {
    evidence = await readSavedGateEvidence(stored.dir, stored.identity);
  } catch {
    return fail("gate ledger integrity failure");
  }
  const check = verifyAuditLedger(entries, evidence);
  if (!check.ok) return fail(`${check.problem} at record ${check.firstBadSeq}`);
  for (const { seq, record } of entries) {
    if (record.type === "ledger-checkpoint") continue;
    if (record.agent !== actor || record.owner !== party)
      return fail(`identity mismatch at record ${seq}`);
    if (record.type !== "record-anchor") continue;
    // The schema checks the exact signed payload shape and its agreement with this row.
    if (!(await validAnchorSignature(record.jws, stored.actorKey)))
      return fail(`invalid anchor signature at record ${seq}`);
  }
  if (check.unverifiablePrunedGateLinks)
    print(`unverifiable-pruned gate links: ${check.unverifiablePrunedGateLinks}`);
  print("PASS");
  return 0;
}
async function runStats(rest: readonly string[], host: CliHost | undefined, io: CliIo) {
  if (rest.length === 1 && rest[0] === "--help") {
    io.print(statsUsage);
    return 0;
  }
  const stderr = io.stderr ?? ((text: string) => process.stderr.write(text));
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i] as string;
    const value = rest[i + 1];
    if (
      !["--ledger", "--task", "--format"].includes(key) ||
      options.has(key) ||
      value === undefined ||
      value.length === 0 ||
      value.startsWith("--")
    ) {
      stderr(`${statsUsage}\n`);
      return 2;
    }
    options.set(key, value);
  }
  const path = options.get("--ledger");
  const format = options.get("--format") ?? "json";
  if (!["json", "csv"].includes(format)) {
    stderr(`${statsUsage}\n`);
    return 2;
  }
  try {
    const task = options.get("--task");
    let report: TaskStatsReport;
    if (path !== undefined) report = aggregateTaskStats((io.readLedger ?? readLedger)(path), task);
    else if (host) report = await host.stats(task);
    else {
      stderr(`${compositionRequired}\n`);
      return 1;
    }
    const output = format === "csv" ? taskStatsCsv(report) : taskStatsJson(report);
    if (report.prunedThroughSeq !== null)
      stderr("Statistics include retained entries only (ledger prefix pruned).\n");
    if (report.unassignedEntries > 0)
      stderr(
        `Statistics report ${report.unassignedEntries} entries separately without a task ID.\n`,
      );
    // Exporters project only validated task labels and counters. Preserve JSON/CSV
    // newlines; CliIo.print (and the executable) supplies the final newline.
    io.print(output.slice(0, -1));
    return 0;
  } catch {
    // Storage/provider exceptions can contain paths, WebIDs or credentials.
    stderr("Unable to export task statistics.\n");
    return 1;
  }
}
/** Dispatch never opens a listener; only explicit login may use its PKCE loopback helper. */
export async function runCli(
  args: readonly string[],
  host: CliHost | undefined,
  io: CliIo,
): Promise<number> {
  const [command, ...rest] = args;
  try {
    if (command === "--help" && !rest.length) {
      io.print(usage);
      return 0;
    }
    if (command === "stats") return await runStats(rest, host, io);
    if (command === "gate" && rest.length === 1 && rest[0] === "--help") {
      io.print(gateUsage);
      return 0;
    }
    if (!host) {
      io.print(compositionRequired);
      return 1;
    }
    if (command === "gate") {
      if (!host.gate) throw new Error("Gate configuration required");
      return await host.gate(rest, io);
    }
    const connectorsFlag =
      (command === "run" || command === "once") && rest.length === 1 && rest[0] === "--connectors";
    if (rest.length && !connectorsFlag && !["login", "stats", "audit"].includes(command ?? "")) {
      io.print(usage);
      return 2;
    }
    switch (command) {
      case "connectors": {
        if (!host.connectors) throw new Error("Connectors job is not configured");
        const connections = await host.connectors(io.signal);
        if (connections.length > 1_000) throw new Error("Too many connections");
        for (const c of connections) {
          if (
            !["ok", "stale", "failing", "needs-reauth", "invalid-config"].includes(c.health) ||
            !(
              /^[a-z0-9][a-z0-9-]{0,63}$/.test(c.connectorId) ||
              (c.health === "invalid-config" && c.connectorId === "-")
            ) ||
            !(
              /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(c.account) ||
              (c.health === "invalid-config" && c.account === "-")
            )
          )
            throw new Error("Invalid connector summary");
          io.print(
            `${c.connectorId} ${c.account} ${c.enabled ? "enabled" : "disabled"} ${c.health}`,
          );
        }
        break;
      }
      case "run":
        if (connectorsFlag) await host.run(io.signal, { connectors: true });
        else await host.run(io.signal);
        break;
      case "once":
        if (connectorsFlag) await host.once(io.signal, { connectors: true });
        else await host.once(io.signal);
        break;
      case "halt":
        await host.halt();
        io.print("halted");
        break;
      case "resume": {
        const cleared = await host.resume();
        io.print(
          `${cleared ? "local stop cleared" : "no local stop was present"}; signed controls and permissions still apply`,
        );
        break;
      }
      case "status":
        io.print(scrubLog(JSON.stringify(await host.status())));
        break;
      case "accounts": {
        const accounts = await host.accounts();
        // Whitelist both fields and syntax, never print handles or credential references.
        for (const account of accounts) {
          if (!/^[a-z0-9-]{1,40}$/.test(account.id) || !/^[a-z0-9-]{1,40}$/.test(account.binding))
            throw new Error("Invalid account summary");
          io.print(`${account.id} ${account.binding} ${account.enabled ? "enabled" : "disabled"}`);
        }
        break;
      }
      case "login":
        if (rest.length !== 1 || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(rest[0] ?? "")) {
          io.print(usage);
          return 2;
        }
        await host.login(rest[0] as string);
        io.print("login complete");
        break;
      case "audit":
        return await host.audit(rest, (line) => io.print(scrubLog(line)));
      case "install-launchd":
        io.print((await host.install(io.confirm)) ? "installed" : "cancelled");
        break;
      default:
        io.print(usage);
        return 2;
    }
    return 0;
  } catch (error) {
    // Written for the person at the terminal, and nothing else.
    if (error instanceof AwpError) {
      io.print(error.message);
      return 1;
    }
    // Provider, auth and filesystem errors can contain paths, WebIDs and secret values.
    io.print("awp command failed; no authority granted");
    return 1;
  }
}
let configured: CliHost | undefined;
/** A trusted Node --import deployment module composes the host. No code paths come from pod data. */
export function configureCli(host: CliHost): void {
  if (configured) throw new Error("CLI host already configured");
  configured = host;
}
/** Whether a trusted preload configured its own host, which then takes every host command. */
export function hasConfiguredCli(): boolean {
  return configured !== undefined;
}
export async function runConfiguredCli(args: readonly string[], io: CliIo): Promise<number> {
  return runCli(args, configured, io);
}
