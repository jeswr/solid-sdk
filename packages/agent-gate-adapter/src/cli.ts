// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
// AUTHORED-BY Codex GPT-6 (Review round 7)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { PREQUAL_OP } from "@jeswr/agent-reference/domains/mortgage";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import {
  CONFIG_TRANSPORT_A2A,
  CONFIG_TRANSPORT_MCP,
} from "@jeswr/agent-reference/profile/configurations";
import { PURPOSE } from "@jeswr/agent-reference/profile/vocabulary";
import { AgentRuntime, type AgentRuntimeOptions } from "@jeswr/agent-reference/runtime/agent";
import { cliPinOptions, pinCliError } from "@jeswr/agent-reference/setup";
import { FileLedger } from "@jeswr/agent-reference/store/ledger";
import { FileStateStore } from "@jeswr/agent-reference/store/state";
import { TrustResolver } from "@jeswr/agent-reference/trust/resolver";
import { resolve } from "path";
import { parseArgs } from "util";
import { Adapter, trackCheckpoint } from "./adapter.js";
import { approvalsDirectory } from "./approvals.js";
import { peerCarriage } from "./carriage.js";
import { readLocal } from "./files.js";
import { serveMcp } from "./mcp.js";
import { MortgageHandler, mortgageOperations } from "./mortgage.js";
import {
  gateDirectory,
  init,
  installMandate,
  ledgerFile,
  ledgerStatus,
  pin,
  requireSeparatePrincipal,
  stateFile,
  storedGate,
} from "./setup.js";

const usage = `answerable-adapter --dir DIR init --owner-dir DIR --actor IRI --owner IRI
answerable-adapter --dir DIR pin CARD --party-thumbprint KID --actor-thumbprint KID [--default-lifetime-days DAYS]
answerable-adapter --dir DIR mandate MANDATE.jws
answerable-adapter --dir DIR status
answerable-adapter --dir DIR serve --approvals DIR --peer IRI --endpoint URL --binding a2a|mcp [--channel-token FILE] [--wallet FILE] [--allow-onward IRI]`;

function required(value: string | undefined, field: string): string {
  if (!value) throw new Error(`Missing ${field}`);
  return value;
}

export async function adapterCli(args: string[]) {
  const {
    positionals: [command, file, ...rest],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dir: { type: "string" },
      "owner-dir": { type: "string" },
      actor: { type: "string" },
      owner: { type: "string" },
      approvals: { type: "string" },
      peer: { type: "string" },
      endpoint: { type: "string" },
      "allow-onward": { type: "string", multiple: true },
      binding: { type: "string" },
      wallet: { type: "string" },
      "channel-token": { type: "string" },
      "party-thumbprint": { type: "string" },
      "actor-thumbprint": { type: "string" },
      "default-lifetime-days": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const dir = resolve(required(values.dir, "--dir"));
  if (rest.length) throw new Error(usage);
  switch (command) {
    case "init":
      if (file) throw new Error(usage);
      await init(
        dir,
        required(values["owner-dir"], "--owner-dir"),
        required(values.actor, "--actor"),
        required(values.owner, "--owner"),
      );
      console.log(
        "Gate initialized with a deny-all mandate. Install a principal-signed mandate and compare peer card thumbprints before pinning.",
      );
      break;
    case "pin":
      await pin(
        dir,
        required(file, "card"),
        required(values["party-thumbprint"], "--party-thumbprint"),
        required(values["actor-thumbprint"], "--actor-thumbprint"),
        cliPinOptions(values["default-lifetime-days"]),
      ).catch(pinCliError);
      console.log("Peer pinned.");
      break;
    case "mandate":
      await installMandate(dir, required(file, "signed mandate"));
      console.log("Mandate installed.");
      break;
    case "status": {
      if (file) throw new Error(usage);
      gateDirectory(dir);
      const status = ledgerStatus(dir);
      console.log(JSON.stringify(status));
      if (!status.ok) process.exitCode = 1;
      break;
    }
    case "serve":
      if (file) throw new Error(usage);
      await serve();
      break;
    default:
      throw new Error(usage);
  }

  async function serve() {
    process.umask(0o027);
    const folder = approvalsDirectory(values.approvals);
    try {
      if (!folder.pinned)
        process.stderr.write(
          "Approvals folder: no open-handle path is available here, so its canonical path is re-resolved on each use\n",
        );
      await serveWith(folder.path);
    } finally {
      folder.close();
    }
  }

  async function serveWith(approvals: string) {
    gateDirectory(dir);
    requireSeparatePrincipal(dir);
    const store = new FileStateStore(stateFile(dir));
    const tracked = trackCheckpoint(store);
    let runtime: AgentRuntime | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let polling: Promise<void> | undefined;
    const stop = () => process.stdin.destroy();
    try {
      const stored = await storedGate(dir);
      const trust = await TrustStore.load(stored.trust);
      const actor = required(values.peer, "--peer");
      const peer = trust.data.keys.find((key) => key.role === "actor" && key.subject === actor);
      const endpoint = required(values.endpoint, "--endpoint");
      if (!peer?.party || !trust.actorEndpoints(actor).includes(endpoint))
        throw new Error("Select a pinned peer and endpoint");
      const carry =
        values.binding === "a2a"
          ? peerCarriage({ actor, endpoint, kind: "a2a" })
          : values.binding === "mcp"
            ? peerCarriage({
                actor,
                endpoint,
                kind: "mcp",
                token: JSON.parse(
                  readLocal(required(values["channel-token"], "--channel-token"), 16 * 1024, true),
                ),
              })
            : undefined;
      if (!carry) throw new Error("Select --binding a2a or mcp");
      const configuration = values.binding === "mcp" ? CONFIG_TRANSPORT_MCP : CONFIG_TRANSPORT_A2A;
      const wallet = values.wallet ? JSON.parse(readLocal(values.wallet)) : [];
      const handler = new MortgageHandler(wallet, {
        requireProhibited: [PURPOSE.marketing],
        maxRetentionDays: 180,
        allowedOnward: values["allow-onward"] ?? [],
      });
      const ledger = new FileLedger(ledgerFile(dir), { allowIncompleteTail: true });
      const runtimeOptions: AgentRuntimeOptions = {
        identity: stored.identity,
        actorKeys: [stored.actorKey],
        accepted: [configuration],
        mandateJws: stored.mandateJws,
        representationJws: stored.representationJws,
        handlers: [handler],
        trust,
        store: tracked.store,
        ledger,
        retainApprovalPrompts: true,
        gates: {
          taskId: "urn:gate-adapter:mortgage-preview",
          resolver: new TrustResolver({
            principal: stored.identity.party ?? stored.identity.actor,
            trust,
            ownList: [{ party: peer.party, tasks: [PREQUAL_OP.id] }],
            name: String,
          }),
        },
      };
      AgentRuntime.assertHostAgreementSupport(runtimeOptions.gates);
      runtime = await AgentRuntime.create(runtimeOptions);
      if (wallet.length)
        await runtime.admitStatements(wallet, {
          task: "mortgage application",
          purpose: PURPOSE.mortgageApplication,
          subject: stored.identity.party,
          operation: PREQUAL_OP.id,
        });
      const host = new Adapter({
        runtime,
        stateDir: dir,
        approvals,
        carry,
        operations: mortgageOperations(runtime, { actor, party: peer.party }, configuration),
        requestKey: stored.actorKey,
        ledger,
        checkpoint: tracked.checkpoint,
        receipts: handler.receipts,
      });
      await host.ready;
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      // A notice is printed when it first appears and again whenever it recurs after a poll
      // without it, so repeated tampering stays visible without repeating every tick.
      let reported = new Set<string>();
      timer = setInterval(() => {
        if (!polling)
          polling = host
            .pollApprovals()
            .then((notices) => {
              for (const notice of notices)
                if (!reported.has(notice)) process.stderr.write(`Approval entry: ${notice}\n`);
              reported = new Set(notices);
            })
            .catch(() => {
              process.stderr.write("Approval polling failed\n");
            })
            .finally(() => {
              polling = undefined;
            });
      }, 500);
      timer.unref();
      await serveMcp(host, process.stdin, process.stdout);
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      clearInterval(timer);
      await polling;
      if (runtime) runtime.close();
      else store.close();
    }
  }
}
