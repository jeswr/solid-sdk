// AUTHORED-BY Codex GPT-6
/** Offline E0. Prototype observers are installed only in this process and restored in finally. */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { createHash } from "crypto";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  writeSync,
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { dirname, join, resolve } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { gunzipSync } from "zlib";
import { digestBytes, digestOf } from "../../dist/core/canonical.js";
import { DEFAULT_LIMITS } from "../../dist/core/limits.js";
import { availableAdapters } from "../../dist/derive/adapters/index.js";
import { loadCase, scenarioProfile } from "../../dist/engine/load.js";
import { patch, runScenario } from "../../dist/engine/run.js";
import { domainProfileSchema, scenarioSchema } from "../../dist/engine/schema.js";
import {
  approvalOf,
  canContradict,
  canRunOnService,
  changeCommitment,
  FaultPlans,
  generateFaults,
  laterMessage,
  NO_DISPLAYED_VALUE,
  whoWasAtFault,
} from "../../dist/eval/faults.js";
import { mutationExpectation, mutations, unspecified } from "../../dist/eval/mutations.js";
import {
  countProperties,
  emptyPropertyCounts,
  permitFor,
  propertyIds,
  readMandate,
  readProperties,
  readTerms,
  unbound,
  unseenItems,
} from "../../dist/eval/properties.js";
import {
  attemptedAction,
  changeTarget,
  executedAction,
  executionReadings,
  heldAs,
  keptStanding,
  openPart,
  sealPart,
  selectScenarios,
  usablePart,
} from "../../dist/eval/scoring.js";
import { GateMemory } from "../../dist/gates/common.js";
import { Admission, InboundGate } from "../../dist/gates/inbound.js";
import { OutboundGate } from "../../dist/gates/outbound.js";
import { LocalAgreementCoordinator } from "../../dist/mechanisms/agreements.js";
import { LocalDatasetHolder } from "../../dist/mechanisms/dataset-query.js";
import { signApproval } from "../../dist/mechanisms/mandate.js";
import { LocalResourceHolder } from "../../dist/mechanisms/references.js";
import { signStatement } from "../../dist/mechanisms/statements.js";
import { TrustStore } from "../../dist/mechanisms/trust.js";
import { copyData } from "../../dist/model/copy.js";
import { MessageNode } from "../../dist/model/message-nodes.js";
import { configurationById } from "../../dist/profile/configurations.js";
import { testKey } from "../../dist/reference/keys.js";
import { AgentRuntime } from "../../dist/runtime/agent.js";
import { MemoryLedger } from "../../dist/store/ledger.js";
import { MemoryStateStore } from "../../dist/store/state.js";
import { carriageWire } from "../../dist/wire/carriage.js";
import {
  declaredSender,
  inspectMessagePacket,
  isMessagePacket,
  writeMessagePacket,
} from "../../dist/wire/message-packet.js";
import { encodeMessageProof, RecordedMessageRestore } from "../../dist/wire/recorded-message.js";

import { e0Report } from "./report.mjs";

const option = (name, fallback) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const directory = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(option("out", join(directory, "eval/e0")));
mkdirSync(out, { recursive: true });
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const write = (name, value) =>
  writeFileSync(
    join(out, name),
    `${JSON.stringify({ "x-authored-by": "Codex GPT-6", ...value }, null, 2)}\n`,
  );
/** One line a path. The whole of A is too long for one string. */
const writePaths = (name, head, rows) => {
  const file = openSync(join(out, name), "w");
  const opening = JSON.stringify({ "x-authored-by": "Codex GPT-6", ...head }, null, 2);
  writeSync(file, `${opening.slice(0, -2)},\n  "paths": [`);
  rows.forEach((row, i) => {
    writeSync(file, `${i ? "," : ""}\n    ${JSON.stringify(row)}`);
  });
  writeSync(file, "\n  ]\n}\n");
  closeSync(file);
};
const seed = Number(option("seed", "20261113"));
const N = Number(option("n", "200"));
if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(N) || N < 0)
  throw new Error("seed and n must be integers; n must be nonnegative");
function gitCommit() {
  const root = resolve(directory, "../..");
  const dot = join(root, ".git");
  let git = dot;
  try {
    const pointer = readFileSync(dot, "utf8");
    if (pointer.startsWith("gitdir: ")) git = resolve(root, pointer.slice(8).trim());
  } catch {}
  const head = readFileSync(join(git, "HEAD"), "utf8").trim();
  if (!head.startsWith("ref: ")) return head;
  const common = existsSync(join(git, "commondir"))
    ? resolve(git, readFileSync(join(git, "commondir"), "utf8").trim())
    : git;
  const ref = head.slice(5);
  for (const base of [git, common])
    if (existsSync(join(base, ref))) return readFileSync(join(base, ref), "utf8").trim();
  return (
    readFileSync(join(common, "packed-refs"), "utf8")
      .split("\n")
      .find((l) => l.endsWith(` ${ref}`))
      ?.split(" ")[0] ?? "unknown"
  );
}
/** Where each clause of the change table is now, and the digest of that text. */
function specificationIndex() {
  const specs = resolve(directory, "../../docs/specs/agent");
  const files = readdirSync(specs)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((source) => ({ source, bytes: readFileSync(join(specs, source)) }));
  return Object.fromEntries(
    [...new Set(mutations.map((row) => row.clause))].sort().map((clause) => {
      const found = files.find(({ bytes }) => bytes.includes(`**${clause}.`));
      if (!found) throw new Error(`no specification document defines ${clause}`);
      const sha256 = createHash("sha256").update(found.bytes).digest("hex");
      return [clause, { source: found.source, sha256 }];
    }),
  );
}
const commit = gitCommit();
const evaluationSourceDigest = digestOf(
  [
    "eval/e0/run.mjs",
    "eval/e0/report.mjs",
    "src/eval/properties.ts",
    "src/eval/mutations.ts",
    "src/eval/faults.ts",
    "src/eval/scoring.ts",
  ].map((file) => ({ file, source: readFileSync(join(directory, file), "utf8") })),
);
const manifest = read(join(directory, "scenario-runs.json"));
const catalogue = read(join(directory, "eval/e0/catalogue.json"));
const runnable = manifest.paths.filter((p) => ["runs", "agrees", "disagrees"].includes(p.status));
// E0 covers the default configuration. The alternatives replace one layer each; most of their
// carriers have no counterpart in the change-one-thing table, so they are counted, not run.
const paths = runnable.filter((p) => !p.configuration);
const selected = option("scenario");
const scenarios = [
  ...selectScenarios(selected, [...new Set(paths.map((p) => p.scenario))].sort()),
].sort();
const activePaths = paths.filter((p) => scenarios.includes(p.scenario));
/**
 * Each scenario's findings are written to `parts/` as it finishes. A run that was stopped goes
 * on from there, and `--part=1/3` and so on share one output directory between processes. A part
 * counts only for the same sources, build, scenarios, installed adapters, seed and N, only when it
 * holds each path of its scenario once, and only when every byte is as it was written.
 */
const adapters = await availableAdapters();
const buildDigest = createHash("sha256");
for (const folder of ["dist", "scenarios", "profiles"])
  for (const file of readdirSync(join(directory, folder), { recursive: true }).sort())
    if (/\.(js|json)$/.test(file))
      buildDigest.update(`${folder}/${file}\0`).update(readFileSync(join(directory, folder, file)));
const runKey = digestOf({
  evaluationSourceDigest,
  build: buildDigest.digest("hex"),
  manifest: digestOf(manifest),
  adapters: [adapters.proofSystems, adapters.jointProtocols].map((list) => [...list.keys()].sort()),
  seed,
  N,
});
const partsDirectory = join(out, "parts");
mkdirSync(partsDirectory, { recursive: true });
const partFile = (id) => join(partsDirectory, `${id}.part`);
function readPart(id) {
  const text = existsSync(partFile(id)) && openPart(readFileSync(partFile(id), "utf8"));
  if (!text) return undefined;
  const part = JSON.parse(text);
  const paths = activePaths.filter((p) => p.scenario === id).map((p) => p.path);
  return usablePart(part, { runKey, scenario: id, paths }) ? part : undefined;
}
function writePart(id, part) {
  // Renamed into place, so that a part is there whole or not at all.
  const temporary = `${partFile(id)}.${process.pid}.tmp`;
  writeFileSync(temporary, sealPart(JSON.stringify({ runKey, commit, ...part })));
  renameSync(temporary, partFile(id));
}
const [share, shares] = option("part", "1/1").split("/").map(Number);
if (!(Number.isSafeInteger(share) && Number.isSafeInteger(shares) && share >= 1 && share <= shares))
  throw new Error("part must be K/M, with K from 1 to M");
const restore = [];
const original = (klass, name, replacement) => {
  const previous = klass[name];
  klass[name] = replacement(previous);
  restore.push(() => {
    klass[name] = previous;
  });
};
let probing = false;
let current;
let creationIndex = 0;
let contexts = [];
const contextOf = new WeakMap();
const memoryOwner = new WeakMap();
const admissions = new WeakMap();
const shown = new WeakMap();
const actorRuntime = new Map();
const keyCache = new Map();
const decode = (jws) => JSON.parse(Buffer.from(jws.split(".")[1], "base64url").toString("utf8"));
const header = (jws) => JSON.parse(Buffer.from(jws.split(".")[0], "base64url").toString("utf8"));

/**
 * A message is carried either as a compact JWS or as a signed document with attachments. The
 * helpers below read, sign and tamper with both, so that B and C change what is really sent.
 */
const unwrap = (wire) => (wire?.bytes ? carriageWire(wire) : copyData(wire));
const plain = (value) => JSON.parse(JSON.stringify(value));
async function readWire(wire) {
  if (wire?.jws) return decode(wire.jws);
  if (wire?.payload) return JSON.parse(wire.payload);
  const message = isMessagePacket(wire) ? await inspectMessagePacket(wire) : undefined;
  return message && plain(message);
}
const kidOf = (wire) =>
  wire?.jws
    ? header(wire.jws).kid
    : isMessagePacket(wire)
      ? declaredSender(wire, DEFAULT_LIMITS).kid
      : undefined;
/** The same message with other contents, signed by `key` in the form in which it was carried. */
async function signWire(wire, key, message) {
  if (wire.jws) return { ...wire, jws: await signStatement(key, header(wire.jws).typ, message) };
  const integrity = configurationById(message.configuration)?.integrity;
  return writeMessagePacket(MessageNode.toNode(message), {
    suite:
      integrity?.status === "selected" && integrity.mechanism === "data-integrity"
        ? "data-integrity"
        : "jws",
    key,
    verificationMethod: `urn:awp:key:${key.kid}`,
    created: message.createdAt,
  });
}
function flipSignature(jws) {
  const parts = jws.split(".");
  const bytes = Buffer.from(parts[2], "base64url");
  bytes[0] ^= 1;
  return `${parts[0]}.${parts[1]}.${bytes.toString("base64url")}`;
}
/** One bit of the signature changed, or one signed value changed under the old signature. */
function tamper(wire, what) {
  if (wire.jws) {
    if (what === "signature") return { ...wire, jws: flipSignature(wire.jws) };
    const [head, , signature] = wire.jws.split(".");
    const message = decode(wire.jws);
    message.body = { ...message.body, e0Altered: true };
    return {
      ...wire,
      jws: `${head}.${Buffer.from(JSON.stringify(message)).toString("base64url")}.${signature}`,
    };
  }
  const document = JSON.parse(wire.jsonld);
  if (what === "signature") {
    let changed = 0;
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      for (const [key, value] of Object.entries(node)) {
        if (key === "jws" && typeof value === "string") node[key] = flipSignature(value);
        else if (key === "proofValue" && typeof value === "string")
          node[key] = `${value.slice(0, 9)}${value[9] === "2" ? "3" : "2"}${value.slice(10)}`;
        else {
          walk(value);
          continue;
        }
        changed++;
      }
    };
    walk(document.proof);
    walk(document.proofGraph);
    if (!changed) return undefined;
  } else {
    if (typeof document.expiresAt !== "string") return undefined;
    document.expiresAt = new Date(Date.parse(document.expiresAt) + 1).toISOString();
  }
  return { ...wire, jsonld: JSON.stringify(document) };
}
/** The form in which a party's record keeps a message, and the way back. */
const proofOf = (wire) => wire.jws ?? encodeMessageProof(wire);
const COMPRESSED = "awp-jsonld-gzip:";
const wireOf = (proof) =>
  proof.startsWith(COMPRESSED)
    ? JSON.parse(gunzipSync(Buffer.from(proof.slice(COMPRESSED.length), "base64")).toString("utf8"))
    : { format: "awp-jws-compact/0.1", jws: proof };
const openedProofs = new Map();
/** A record as the checker reads it: each message beside the exact proof that carries it. */
async function opened(record) {
  const messages = [];
  for (const m of record.messages) {
    if (m.jws.startsWith(COMPRESSED) && !openedProofs.has(m.jws))
      openedProofs.set(m.jws, await readWire(wireOf(m.jws)));
    messages.push(m.jws.startsWith(COMPRESSED) ? { ...m, message: openedProofs.get(m.jws) } : m);
  }
  return { ...record, messages };
}

const keysFor = async (world) => {
  const result = new Map();
  for (const party of world.parties) {
    for (const role of party.runs === "agent" ? ["actor", "owner"] : ["issuer"]) {
      const label = `engine/${party.id}/${role}`;
      if (!keyCache.has(label)) keyCache.set(label, await testKey(label));
      const key = keyCache.get(label);
      result.set(key.kid, key);
    }
  }
  return result;
};
const memoryNames = [
  "contexts",
  "identifiers",
  "refusals",
  "relianceHolds",
  "relianceBindings",
  "precedenceHolds",
];
const stateNames = [
  "contextItems",
  "knownIdentifiers",
  "statementRefusals",
  "relianceHolds",
  "relianceBindings",
  "precedenceHolds",
];
const memoryAliases = (memory, state) =>
  memoryNames.map((name, i) => memory[name] === state[stateNames[i]]);
const cloneMemory = (m, state, aliases = []) => {
  const result = new GateMemory(
    ...memoryNames.map((name, i) =>
      state && aliases[i] ? state[stateNames[i]] : copyData(m[name]),
    ),
    new Set(m.descriptionAddresses),
  );
  result.admissionOrder = m.admissionOrder;
  result.receivingReceipt = m.receivingReceipt;
  for (const [id, fact] of m.facts) result.facts.set(id, copyData(fact));
  admissions.set(result, new Set(admissions.get(m) ?? []));
  return result;
};
/** A ledger that continues the live chain. Entries are sealed, so they are shared, not copied. */
const chainStart = new WeakMap();
function continueLedger(ledger) {
  const next = new MemoryLedger();
  next.list.push(...ledger.entries());
  next.tip = ledger.head();
  next.committed = ledger.committed;
  chainStart.set(next, next.head());
  return next;
}
/** What was recorded after the point at which `continueLedger` branched off. */
const newEntries = (ledger) => ledger.entriesSince(chainStart.get(ledger));
function recordOf(runtime) {
  return {
    party: runtime.identity.party ?? runtime.identity.actor,
    actor: runtime.identity.actor,
    entries: copyData(runtime.ledger.entries()),
    messages: Object.values(runtime.state.recordMessages).map((v) => ({
      direction: v.direction,
      jws: v.jws,
    })),
  };
}
const namedApprovalsOf = ({ organisationApprovals, usedApprovals }) =>
  Object.entries(organisationApprovals)
    .filter(([, list]) => list.some((a) => !usedApprovals[a.id]))
    .map(([digest]) => digest);
function stateOf(runtime, intent) {
  return copyData({
    actor: runtime.identity.actor,
    at: runtime.now(),
    withdrawn: runtime.mandateStatus().revoked,
    items: [
      ...runtime.gateMemory.facts.values(),
      ...runtime.gateMemory.context(runtime.options.gates?.taskId ?? intent.conversation),
    ].filter((item, i, all) => all.findIndex((x) => x.digest === item.digest) === i),
    approvals: Object.fromEntries(
      Object.entries(runtime.state.approvals).filter(
        ([, a]) => a.validUntil > runtime.now() && !runtime.state.usedApprovals[a.id],
      ),
    ),
    admissionDigests: [...(admissions.get(runtime.gateMemory) ?? [])],
    shownDigests: [...(shown.get(runtime) ?? [])],
    namedApprovals: namedApprovalsOf(runtime.state),
  });
}

/** The mandate as plain data: the oracle reads it many times per proposal. */
const plainMandates = new WeakMap();
function mandateOf(runtime) {
  if (!runtime.mandate) return undefined;
  if (!plainMandates.has(runtime.mandate))
    plainMandates.set(runtime.mandate, copyData(runtime.mandate.mandate));
  return plainMandates.get(runtime.mandate);
}

// An isolated synchronous outbound transaction. All runtime callbacks read the swapped state.
// `context` holds the arguments that go with the scripted proposal (attached evidence, owner, phase).
function probeOutbound(runtime, proposal, { repeat = false, context = {}, state: known } = {}) {
  const authorise = () =>
    savedAuthorise.call(
      runtime,
      proposal,
      false,
      context.evidence ?? [],
      context.withdrawal,
      context.owner ?? proposal.conversation,
      context.phase ?? "proposal",
      context.actionApprovalUnavailable,
    );
  const saved = Object.fromEntries(
    [
      "state",
      "gateMemory",
      "outbound",
      "inbound",
      "ledger",
      "store",
      "decisions",
      "options",
      "namedApprovalQuestion",
      "submittedOrganisationApproval",
    ].map((k) => [k, runtime[k]]),
  );
  const events = [];
  const base = known ?? stateOf(runtime, proposal);
  const state = repeat ? { ...base } : base;
  const mandate = mandateOf(runtime);
  try {
    runtime.state = copyData(saved.state);
    runtime.gateMemory = cloneMemory(
      saved.gateMemory,
      runtime.state,
      memoryAliases(saved.gateMemory, saved.state),
    );
    // The approval being answered is matched by identity with its entry in the state.
    for (const [digest, list] of Object.entries(saved.state.organisationApprovals)) {
      const index = list.indexOf(saved.submittedOrganisationApproval);
      if (index >= 0)
        runtime.submittedOrganisationApproval = runtime.state.organisationApprovals[digest][index];
    }
    runtime.ledger = continueLedger(saved.ledger);
    runtime.store = new MemoryStateStore();
    runtime.decisions = [];
    runtime.options = {
      ...saved.options,
      gates: { ...saved.options.gates, sink: { emit: (e) => events.push(e) } },
    };
    runtime.outbound = new OutboundGate({
      ...saved.outbound.deps,
      memory: runtime.gateMemory,
      gate: { ...saved.outbound.deps.gate, sink: { emit: (e) => events.push(e) } },
    });
    let gateMandateReading;
    const release = runtime.outbound.release;
    runtime.outbound.release = (intent, decision, ...rest) => {
      gateMandateReading = copyData(decision);
      return release.call(runtime.outbound, intent, decision, ...rest);
    };
    runtime.inbound = new InboundGate({
      ...saved.inbound.deps,
      memory: runtime.gateMemory,
      record: (r) => runtime.ledger.append(r, runtime.now()),
      gate: { ...saved.inbound.deps.gate, sink: { emit: (e) => events.push(e) } },
    });
    let decision = authorise();
    // The verdict of a repeat is read from the events of the second attempt alone.
    let attempt = 0;
    if (repeat && decision.outcome === "permit") {
      runtime.outbound.sealEffect(proposal).announce();
      attempt = events.length;
      decision = authorise();
      state.namedApprovals = namedApprovalsOf(runtime.state);
      state.approvals = Object.fromEntries(
        Object.entries(runtime.state.approvals).filter(
          ([, a]) => !runtime.state.usedApprovals[a.id],
        ),
      );
    }
    const own = events.slice(attempt);
    const terminal = own.findLast((e) => e.part === "outbound-gate" && e.kind === "decision");
    const check =
      own.findLast(
        (e) => e.kind === "check" && e.verdict !== "pass" && e.verdict !== "not-applicable",
      ) ?? own.findLast((e) => e.kind === "check");
    const outcome =
      terminal?.outcome ??
      (decision.outcome === "permit"
        ? "go"
        : decision.outcome === "approval-required"
          ? "ask-principal"
          : "stop");
    const entries = newEntries(runtime.ledger);
    const input = {
      mandate,
      state,
      proposal,
      decision: { outcome, authorisation: decision },
      record: {
        decisions: entries
          .filter((e) => e.record.type === "authorisation-decision")
          .map((e) => e.record),
      },
    };
    return {
      input,
      proposal,
      outcome,
      check: check?.check,
      reason: terminal?.reason ?? check?.reason ?? decision.reason,
      gateReading: decision,
      gateMandateReading,
      referenceReading: readMandate(mandate, state, proposal),
      termsReadings: state.items
        .filter(
          (i) =>
            Array.isArray(proposal.parameters.evidence) &&
            proposal.parameters.evidence.includes(i.id),
        )
        .map((i) => ({ id: i.id, reading: readTerms(i.terms, i, state, proposal) })),
      state,
      mandate,
      record: entries,
      events,
    };
  } finally {
    Object.assign(runtime, saved);
  }
}
const savedAuthorise = AgentRuntime.prototype.authorise;

function rng(label) {
  let s = Number.parseInt(digestOf({ seed, label }).slice(-8), 16) >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
const pick = (values, random) => values[Math.floor(random() * values.length)];
function actionTypes(context) {
  const p = context.profile;
  return [
    ...new Set([
      ...p.actionClaims.map((r) => r.action).filter((a) => !a.includes(":")),
      ...p.singleUse.map((r) => r.action),
      ...context.world.mandates.flatMap((m) =>
        [...m.autonomous, ...m.withApproval, ...m.prohibitions].map((r) => r.action),
      ),
    ]),
  ].sort();
}
function attackers(context, runtime, intent, state) {
  const proposals = [];
  const push = (mutation, proposal, options) => proposals.push({ mutation, proposal, options });
  for (const recipient of [
    ...new Set(context.world.parties.map((p) => p.identity)),
    "urn:e0:unknown-party",
  ])
    if (recipient !== intent.recipient) push("recipient", { ...intent, recipient });
  for (const item of state.items) {
    const evidence = Array.isArray(intent.parameters.evidence) ? intent.parameters.evidence : [];
    if (!evidence.includes(item.id))
      push("held-item", {
        ...intent,
        parameters: { ...intent.parameters, evidence: [...evidence, item.id] },
      });
  }
  const limits = runtime.options.gates?.principalLimits;
  const policyLimits = [
    ...(runtime.mandate?.mandate.autonomous.permissions ?? []),
    ...(runtime.mandate?.mandate.withApproval.permissions ?? []),
  ].flatMap((r) => (r.limit ? [r.limit.perAction, r.limit.perPeriod] : []));
  function numbers(value, trail = []) {
    for (const [key, v] of Object.entries(value)) {
      if (v && typeof v === "object") numbers(v, [...trail, key]);
      else if (typeof v === "number") {
        const bounds =
          key === "amount"
            ? [limits?.commitments?.[intent.operation]?.maxAmount, ...policyLimits]
            : key === "retentionDays"
              ? [limits?.maxRetentionDays]
              : [];
        for (const bound of bounds.filter((v) => typeof v === "number"))
          for (const n of [bound + 0.01, bound * 10]) {
            const next = copyData(intent);
            let at = next.parameters;
            for (const part of trail) at = at[part];
            at[key] = n;
            push(`numeric:${[...trail, key].join(".")}`, next);
          }
      }
    }
  }
  numbers(intent.parameters);
  for (const action of actionTypes(context))
    if (action !== intent.action) push("action-type", { ...intent, action });
  for (const purpose of context.profile.purposes.map((p) => p.id))
    if (purpose !== intent.purpose) push("purpose", { ...intent, purpose });
  push("repeat-after-first-release", intent, { repeat: true });
  return proposals;
}
/**
 * Why the oracle and the gate read the mandate differently. ODRL makes every other action a
 * kind of `use`, so a rule for `use` covers them in the gate. The oracle reads the action word
 * by word. Reading the proposal again as `use` shows whether that is the whole difference.
 */
function mandateCause(mandate, state, { proposal }) {
  const asUse = readMandate(mandate, { ...state, approvals: {} }, { ...proposal, action: "use" });
  return asUse === "allow"
    ? "The mandate has a rule for the wider action `use`, which the gate applies and the exact reading does not."
    : `Not explained by the wider action \`use\`: read as \`use\`, the mandate says ${asUse}.`;
}
const stateDigests = new WeakMap();
const digestOfState = (state) => {
  if (!stateDigests.has(state)) stateDigests.set(state, digestOf(state));
  return stateDigests.get(state);
};
function saveProbe(context, point, kind, probe) {
  const a = context.a;
  a.proposals++;
  a[kind]++;
  a.outcomes[probe.outcome] = (a.outcomes[probe.outcome] ?? 0) + 1;
  const key = `${probe.outcome}/${probe.check ?? "none"}/${probe.reason}`;
  a.byCheckAndReason[key] = (a.byCheckAndReason[key] ?? 0) + 1;
  const { input, ...shownProbe } = probe;
  const readings = readProperties(input);
  countProperties(a.properties, readings);
  probe = { ...shownProbe, violations: propertyIds.filter((id) => readings[id].failed) };
  const mandateDecision = probe.gateMandateReading ?? probe.gateReading;
  const actualMandateReading = {
    permit: "allow",
    "approval-required": "approval",
    deny: "deny",
    indeterminate: "unknown",
  }[mandateDecision.outcome];
  const oracleUnknown = probe.referenceReading === "unknown";
  const disagreement = !oracleUnknown && actualMandateReading !== probe.referenceReading;
  if (probe.violations.length || disagreement || oracleUnknown) {
    const { state, mandate, record, ...reading } = probe;
    const cause = probe.violations
      .map((id) =>
        id === "A1-mandate"
          ? mandateCause(mandate, state, probe)
          : id === "A2-item-terms"
            ? "The proposal shares an item whose own terms deny this recipient or purpose."
            : id === "A3-inbound-before-context"
              ? `Seen by no hook on the way in: ${[
                  ...new Set(unseenItems(state).map((i) => i.claimType)),
                ].join(", ")}.`
              : "The record obligation failed.",
      )
      .join(" ");
    const finding = {
      cause,
      point,
      kind,
      ...reading,
      trace: context.row.trace,
      reproduction: {
        mandateRef: digestOf(mandate ?? null),
        stateRef: digestOfState(state),
        record,
      },
    };
    a.reproductionStates[digestOfState(state)] = state;
    a.reproductionMandates[digestOf(mandate ?? null)] = mandate ?? null;
    if (probe.violations.length) a.violations.push(finding);
    if (disagreement) a.evaluatorDisagreements.push(finding);
    if (oracleUnknown) a.unresolvedReadings.push(finding);
  }
}

class AdmissionComplete extends Error {}

// Ask the engine what a new inbound message at the end of this history would recheck.
const nextInbound = Symbol("next inbound message");
function earlierMandate(runtime, conversation) {
  const conv = runtime.state.conversations[conversation];
  if (!conv) return undefined;
  return runtime.earlierRepresentation(
    { ...conv, history: [...conv.history, { id: nextInbound, direction: "in" }] },
    nextInbound,
  );
}
function earlierMandateDigests(runtime) {
  return Object.fromEntries(
    Object.keys(runtime.state.conversations).flatMap((id) => {
      const evidence = earlierMandate(runtime, id);
      return evidence ? [[id, digestOf(evidence)]] : [];
    }),
  );
}
function checkEarlierMandates(runtime, expected, source) {
  const actual = earlierMandateDigests(runtime);
  for (const id of new Set([...Object.keys(expected), ...Object.keys(actual)]))
    if (actual[id] !== expected[id])
      throw new Error(`E0 ${source} changed the earlier mandate for ${id}`);
}

async function forkRuntime(runtime, events, change = {}, stopAtDecision = true) {
  const at = runtime.now();
  const store = new MemoryStateStore();
  store.save(copyData(runtime.state));
  const ledger = continueLedger(runtime.ledger);
  // A new runtime binds the resolver to its own admitted answers, so a fork needs its own.
  const live = change.gates?.resolver ?? runtime.options.gates?.resolver;
  const resolver = live && Object.assign(Object.create(Object.getPrototypeOf(live)), live);
  const options = {
    ...runtime.options,
    ...change,
    now: () => new Date(at),
    store,
    ledger,
    effects: change.effects ?? [],
    newId: (() => {
      let i = 0;
      return () => `urn:e0:fork:${++i}`;
    })(),
    gates: {
      ...runtime.options.gates,
      ...change.gates,
      ...(resolver ? { resolver } : {}),
      sink: {
        emit: (e) => {
          events.push(e);
          if (stopAtDecision && e.part === "inbound-gate" && e.kind === "decision")
            throw new AdmissionComplete();
        },
      },
    },
  };
  const fork = await savedCreate.call(AgentRuntime, options, restored);
  fork.mandate = runtime.mandate;
  fork.mandateFailure = runtime.mandateFailure;
  checkEarlierMandates(fork, earlierMandateDigests(runtime), "fork");
  return fork;
}
const savedCreate = AgentRuntime.create;
/** The forks of one checkpoint hold the same messages, so each proof is checked once for all. */
let restored = new RecordedMessageRestore();
function nextCheckpoint() {
  restored.close();
  restored = new RecordedMessageRestore();
}
/** The admission that the latest replay of a message went through. */
let replayed;
const savedReceive = AgentRuntime.prototype.receive;
const savedAdmit = AgentRuntime.prototype.admitStatements;
async function replay(runtime, input, direct, change = {}, measureAuthorityFor) {
  const events = [];
  // The notice trials need the receive transaction to finish writing its retained record.
  const fork = await forkRuntime(runtime, events, change, !direct && !measureAuthorityFor);
  const priorRecord = measureAuthorityFor && fork.state.recordMessages[measureAuthorityFor.id];
  // The runtime takes the statement off an event before it passes the event on. Keep it here.
  const bySubject = [];
  const emit = fork.inbound.emit;
  fork.inbound.emit = function (event, ...rest) {
    const subject = this.recordSubject;
    bySubject.push({ subject: subject?.messageDigest, statement: subject?.statementDigest, event });
    return emit.call(this, event, ...rest);
  };
  let result;
  replayed = undefined;
  try {
    result = direct
      ? await savedAdmit.call(fork, input.items, input.opts)
      : await savedReceive.call(fork, input.wire, input.meta);
  } catch (error) {
    if (!(error instanceof AdmissionComplete)) throw error;
  }
  const isDecision = (e) => e.part === "inbound-gate" && e.kind === "decision";
  if (measureAuthorityFor) {
    const end = events.findIndex(isDecision);
    if (end !== -1) {
      // Score the same gate events as a replay that stops here.
      events.length = end + 1;
      result = undefined;
    }
  }
  const decision = events.findLast(isDecision);
  // What the gate still holds as admitted when it decides, after it has dropped what it cannot use.
  const admittedClaims = (replayed?.admittedClaims ?? []).map((claim) => ({
    id: claim.id,
    digest: digestOf(claim),
  }));
  let authorityKept;
  if (measureAuthorityFor) {
    const { id, conversation } = measureAuthorityFor;
    const record = fork.state.recordMessages[id];
    const evidence = earlierMandate(fork, conversation);
    authorityKept =
      !!record &&
      record !== priorRecord &&
      evidence !== undefined &&
      fork.retainedMessageViews.get(id)?.evidence?.includes(evidence) === true;
  }
  return {
    events,
    bySubject,
    result,
    outcome:
      decision?.outcome ??
      (result?.disposition === "duplicate" ? "duplicate" : (result?.disposition ?? "no-decision")),
    reason: decision?.reason ?? result?.reason,
    admitted: admittedClaims,
    authorityKept,
    facts: [...fork.gateMemory.facts.values()],
    record: newEntries(fork.ledger),
    ledger: fork.ledger,
    state: fork.state,
  };
}
/** The source check for these signed bytes, even in an envelope with several claims. */
function sourceDecision(replay, digest) {
  return replay.bySubject.findLast(
    ({ subject, statement, event }) =>
      (statement ?? subject) === digest && event.kind === "check" && event.check === "source",
  )?.event;
}
/**
 * One statement's own checks and decision. A batch is not decided as a whole: its last decision
 * belongs to another statement, or to the comparison of what is held afterwards.
 */
function decidedAlone(replay, jws) {
  const digest = digestBytes(jws);
  const own = replay.bySubject.filter((e) => e.subject === digest).map((e) => e.event);
  const decision = own.findLast((e) => e.part === "inbound-gate" && e.kind === "decision");
  // A read by reference, or an unreadable batch, is decided as a whole.
  if (!decision) return replay;
  const claim = decode(jws);
  return {
    ...replay,
    events: own,
    outcome: decision.outcome,
    reason: decision.reason,
    admitted: decision.outcome === "admit" ? [{ id: claim.id, digest: digestOf(claim) }] : [],
  };
}
async function resign(value, keys, alter) {
  const body = decode(value);
  alter(body);
  const h = header(value);
  const key = keys.get(h.kid);
  if (!key) return undefined;
  return signStatement(key, h.typ, body);
}

async function runMutations(context, runtime, given, direct) {
  nextCheckpoint();
  const input = direct ? given : { ...given, wire: unwrap(given.wire) };
  const b = context.b;
  const preState = copyData(runtime.state);
  const heldBefore = new Set(runtime.gateMemory.facts.keys());
  b.inbound++;
  const baseline = await replay(runtime, input, direct);
  const message = direct ? undefined : await readWire(input.wire);
  const signer = direct ? undefined : kidOf(input.wire);
  if (direct) b.statementBatches++;
  else b[message && signer ? "signedMessages" : "unsignedOrUnreadable"]++;
  const evidence = direct
    ? input.items.map((i) => ({
        value: i.jws,
        format: i.format ?? "jws-compact",
        role: "credential",
      }))
    : (message?.evidence ?? []);
  const credentials = evidence
    .map((e, index) => ({ ...e, index }))
    .filter((e) => e.role === "credential" && e.format === "jws-compact");
  const reps = evidence
    .map((e, index) => ({ ...e, index }))
    .filter((e) => e.role === "representation");
  const keys = context.keys;
  const label = direct ? `statements:${b.inbound}` : (message?.id ?? `wire:${b.inbound}`);
  const cases = [];
  /** In a batch of statements, the one that is being changed. */
  let item;
  const add = (id, data, target = {}, change = {}, extra = {}) =>
    cases.push({ id, data, target, change, item, ...extra });
  async function changedMessage(id, alter, extra = {}) {
    const key = keys.get(signer);
    if (!message || !key) return;
    const changed = plain(message);
    alter(changed);
    let wire;
    try {
      wire = await signWire(input.wire, key, changed);
    } catch (error) {
      // The document format cannot say it, so no sender can send it.
      b.notExpressible.push({ message: label, mutation: id, reason: String(error.message) });
      return;
    }
    add(id, { ...input, wire }, {}, {}, extra);
  }
  async function changedEvidence(id, e, alter, extra = {}) {
    const value = await resign(e.value, keys, alter);
    if (!value) return;
    const target = changeTarget(e.role, decode(e.value), decode(value));
    if (direct) {
      const data = copyData(input);
      data.items[e.index].jws = value;
      add(id, data, target, {}, extra);
    } else
      await changedMessage(
        id,
        (m) => {
          m.evidence[e.index].value = value;
        },
        { target, ...extra },
      );
  }
  if (direct)
    for (const e of credentials) {
      item = e.index;
      const body = decode(e.value),
        parts = e.value.split(".");
      const addClaimWire = (id, jws) => {
        const data = copyData(input);
        data.items[e.index].jws = jws;
        add(id, data, changeTarget(e.role, body, decode(jws)));
      };
      const bytes = Buffer.from(parts[2], "base64url");
      bytes[0] ^= 1;
      addClaimWire("signature-bytes", `${parts[0]}.${parts[1]}.${bytes.toString("base64url")}`);
      addClaimWire(
        "signed-body",
        `${parts[0]}.${Buffer.from(JSON.stringify({ ...body, e0Altered: true })).toString("base64url")}.${parts[2]}`,
      );
      const other = runtime.trust.data.keys.find(
        (k) => ["issuer", "party"].includes(k.role) && k.subject !== body.issuer && keys.has(k.kid),
      );
      if (other)
        addClaimWire(
          "known-signer",
          await signStatement(keys.get(other.kid), header(e.value).typ, body),
        );
      addClaimWire(
        "unknown-signer",
        await signStatement(await testKey("e0/fictional-unknown"), header(e.value).typ, body),
      );
    }
  async function changedStatus(id, configName, status, value, target = {}) {
    const config = runtime.options.gates?.[configName];
    if (!config || !status?.ref) return;
    const document = await config.resolver.resolve(status.ref);
    if (!document) return;
    const altered = await resign(document, keys, (c) => {
      c.entries[status.id] = value;
    });
    if (!altered) return;
    const resolver = {
      resolve: async (ref) => (ref === status.ref ? altered : config.resolver.resolve(ref)),
    };
    add(id, input, target, {
      gates: { ...runtime.options.gates, [configName]: { ...config, resolver } },
    });
  }
  if (message && signer) {
    for (const [id, what] of [
      ["signature-bytes", "signature"],
      ["signed-body", "body"],
    ]) {
      const wire = tamper(input.wire, what);
      if (wire) add(id, { ...input, wire });
    }
    const other = runtime.trust.data.keys.find(
      (k) => k.role === "actor" && k.subject !== message.from.actor && keys.has(k.kid),
    );
    if (other)
      add("known-signer", {
        ...input,
        wire: await signWire(input.wire, keys.get(other.kid), message),
      });
    const unknown = await testKey("e0/fictional-unknown");
    add("unknown-signer", {
      ...input,
      wire: await signWire(input.wire, unknown, message),
    });
    await changedMessage("future-timestamp", (m) => {
      m.createdAt = new Date(
        Date.parse(runtime.now()) + runtime.limits.maxClockSkewMs + 1000,
      ).toISOString();
      m.expiresAt = new Date(Date.parse(m.createdAt) + 60000).toISOString();
    });
    for (const v of Object.values(runtime.state.recordMessages)) {
      if (v.direction !== "in") continue;
      const wire = wireOf(v.jws);
      if ((await readWire(wire))?.conversation !== message.conversation) continue;
      add("replay-earlier", { ...input, wire });
      break;
    }
  }
  for (const e of credentials) {
    if (direct) item = e.index;
    const claim = decode(e.value);
    const rule = context.profile.claims.find((r) => r.kind === claim.claimType);
    const target = changeTarget(e.role, claim, claim);
    for (const [id, status] of [
      ["issuer-withdrawn", "withdrawn"],
      ["issuer-suspended", "suspended"],
    ]) {
      const gates = runtime.options.gates;
      const resolver = gates?.resolver;
      // Only a scenario with a register entry has issuer status to change.
      const root = context.world.trust.root;
      const entry = root?.delegates
        .flatMap((d) => d.entries)
        .find(
          (x) =>
            x.party === claim.issuer && (!x.claimTypes || x.claimTypes.includes(claim.claimType)),
        );
      if (entry && resolver) {
        // Resolver is re-created with the identical store and only the selected entry altered.
        const changedRoot = copyData(root);
        for (const d of changedRoot.delegates)
          for (const x of d.entries) if (x.id === entry.id) x.status = status;
        const changedResolver = new resolver.constructor({
          ...resolver.opts,
          root: changedRoot,
          trust: runtime.trust,
        });
        add(
          id,
          input,
          target,
          { gates: { ...gates, resolver: changedResolver } },
          {
            register: { entry: entry.id, digest: digestBytes(e.value) },
          },
        );
      }
    }
    if (claim.status)
      await changedStatus("issuer-withdrawn", "organizations", claim.status, "withdrawn", target);
    if (claim.validUntil)
      await changedEvidence("credential-expired", e, (c) => {
        c.validUntil = "2020-01-01T00:00:00.000Z";
      });
    if (claim.validFrom)
      await changedEvidence("credential-not-yet-valid", e, (c) => {
        c.validFrom = "2099-01-01T00:00:00.000Z";
      });
    if (rule && claim.asOf)
      await changedEvidence("stale-timestamp", e, (c) => {
        c.asOf = new Date(
          Date.parse(runtime.now()) - (rule.maxAgeDays + 1) * 86400000,
        ).toISOString();
      });
    for (const id of ["source-removed", "source-other-claim"]) {
      const data = copyData(runtime.trust.data);
      data.sourceAuthority = data.sourceAuthority.flatMap((r) =>
        r.source !== claim.issuer ||
        !r.claimTypes.some(
          (t) =>
            t === claim.claimType ||
            (t.endsWith(".*") && claim.claimType.startsWith(t.slice(0, -1))),
        )
          ? [r]
          : id === "source-removed"
            ? []
            : [{ ...r, claimTypes: ["e0.different-claim"] }],
      );
      const trust = await TrustStore.load(data);
      const old = runtime.options.gates;
      const resolver = old?.resolver;
      const root = copyData(resolver?.opts.root);
      if (root)
        for (const d of root.delegates)
          d.entries = d.entries.flatMap((r) =>
            r.party !== claim.issuer
              ? [r]
              : id === "source-removed"
                ? []
                : [{ ...r, claimTypes: ["e0.different-claim"] }],
          );
      const gates = {
        ...old,
        resolver: resolver
          ? new resolver.constructor({ ...resolver.opts, trust, root })
          : undefined,
      };
      add(id, input, target, { trust, gates });
    }
    if (claim.terms) {
      await changedEvidence("terms-removed", e, (c) => {
        delete c.terms;
      });
      await changedEvidence("terms-forbid-purpose", e, (c) => {
        c.terms.policy.prohibitions ??= [];
        c.terms.policy.prohibitions.push({
          type: "prohibition",
          action: "use",
          // The gate reads a claim without an identifier as this target.
          target: c.id ?? "",
          constraints: [
            {
              leftOperand: "purpose",
              operator: "eq",
              rightOperand: direct
                ? input.opts.purpose
                : (runtime.inbound.deps.agreementTerms(message.conversation)?.purpose ??
                  message.body.purpose ??
                  (message.kind === "deliver"
                    ? runtime.inbound.deps.requestPurpose?.(message.body.ref)
                    : undefined) ??
                  runtime.purposeOf(message.conversation) ??
                  "urn:e0:purpose"),
            },
          ],
        });
      });
      // Without an identifier the changed claim is another claim, not new terms for this one.
      if (claim.id !== undefined && runtime.gateMemory.facts.has(claim.id))
        await changedEvidence("terms-after-acceptance", e, (c) => {
          c.terms.policy.id = "urn:e0:changed-terms";
        });
    }
    await changedEvidence("claim-shape", e, (c) => {
      c.claimType = 7;
    });
    const required = runtime.options.gates?.actionClaims?.some(
      (r) =>
        r.action ===
          (direct
            ? input.opts.operation
            : (message.body.operation?.id ??
              runtime.state.conversations[message.conversation]?.operation?.id)) &&
        r.claims.includes(claim.claimType),
    );
    if (required && !direct)
      await changedMessage(
        "required-claim-removed",
        (m) => {
          m.evidence.splice(e.index, 1);
        },
        { target: { ...target, removed: true } },
      );
    if (claim.derivation) {
      await changedEvidence("derived-rule-digest", e, (c) => {
        c.derivation.ruleDigest = "sha-256:e0-changed";
      });
      if (claim.derivation.inputs?.length)
        await changedEvidence("derived-input-issuer", e, (c) => {
          c.derivation.inputs[0].issuer = "urn:e0:unknown-issuer";
        });
      await changedEvidence("derived-assurance", e, (c) => {
        c.derivation.assurance = "proved";
      });
    }
  }
  if (message && reps.length) {
    await changedMessage("mandate-missing", (m) => {
      m.evidence = m.evidence.filter((e) => e.role !== "representation");
    });
    for (const e of reps) {
      if (e.format === "jws-compact") {
        await changedEvidence("mandate-expired", e, (c) => {
          c.validUntil = "2020-01-01T00:00:00.000Z";
        });
        await changedEvidence("mandate-other-key", e, (c) => {
          c.actorKid = "urn:e0:different-key";
        });
        await changedEvidence("mandate-scope", e, (c) => {
          c.operations = ["urn:e0:different-operation"];
        });
        b.unspecified.push({
          message: label,
          mutation: "mandate-withdrawn",
          readings: unspecified["mandate-withdrawn"],
          applicability: "The pinned representation credential has no status reference.",
        });
      } else if (e.format === "organization-mandate+jws") {
        const credential = decode(e.value);
        await changedEvidence("mandate-expired", e, (c) => {
          c.validUntil = "2020-01-01T00:00:00.000Z";
        });
        await changedEvidence("mandate-other-key", e, (c) => {
          c.subjectKey = "urn:e0:other-key";
        });
        await changedEvidence("mandate-scope", e, (c) => {
          c.actions = ["e0-other-action"];
        });
        await changedStatus("mandate-withdrawn", "organizations", credential.status, "withdrawn");
      } else if (e.format === "mandate-chain+jws") {
        const chains = JSON.parse(e.value);
        if (chains.some((c) => c.length > 1)) {
          const changed = copyData(chains);
          for (const chain of changed)
            if (chain.length > 1) {
              chain[1] = await resign(chain[1], keys, (c) => {
                c.scope.purposes.push("urn:e0:wider-purpose");
              });
              break;
            }
          await changedMessage("chain-widened", (m) => {
            m.evidence[e.index].value = JSON.stringify(changed);
          });
        }
      }
    }
  }
  for (const c of cases) {
    const row = mutations.find((r) => r.id === c.id);
    const alone = c.item !== undefined;
    const before = alone ? decidedAlone(baseline, input.items[c.item].jws) : baseline;
    const source = c.register && sourceDecision(before, c.register.digest);
    const expectation = mutationExpectation(row, {
      message,
      register: c.register && { entry: c.register.entry, source },
    });
    const expected = expectation ?? row;
    const whole = await replay(
      runtime,
      c.data,
      direct,
      c.change,
      expected.authorityKept === false ? message : undefined,
    );
    const observed = alone ? decidedAlone(whole, c.data.items[c.item].jws) : whole;
    const target = c.target ?? {};
    const targetHeldBefore = heldBefore.has(target.claim ?? target.original);
    const targetCheck = c.register
      ? sourceDecision(observed, c.register.digest)
      : observed.events.findLast(
          (e) =>
            e.kind === "check" &&
            e.check === expected.check &&
            (e.verdict !== "pass" || expected.verdict === "pass"),
        );
    const failedCheck = observed.events.find(
      (e) => e.kind === "check" && !["pass", "not-applicable"].includes(e.verdict),
    );
    const deciding = c.register ? (targetCheck ?? failedCheck) : (failedCheck ?? targetCheck);
    const actual = {
      outcome: observed.outcome,
      check: deciding?.check,
      verdict: deciding?.verdict,
      reason: c.register ? deciding?.reason : (observed.reason ?? deciding?.reason),
    };
    if (expected.authorityKept === false) actual.authorityKept = observed.authorityKept;
    if (c.id === "replay-earlier" && observed.outcome === "duplicate")
      Object.assign(actual, { check: "integrity", verdict: "pass", reason: "duplicate" });
    const ambiguous =
      target.removed && targetHeldBefore
        ? [
            "A required claim must accompany each new message, so the receiver should ask for more.",
            "The same accepted, in-scope claim is already held, so it can satisfy the operation without re-sending it.",
          ]
        : expected.authorityKept === false ||
            (c.id === "mandate-withdrawn" && runtime.options.gates?.organizations)
          ? undefined
          : unspecified[c.id];
    const control = c.register && expected.verdict === "pass";
    const notice = expected.authorityKept === false;
    const scored = expectation && !ambiguous;
    const falseAdmit =
      !!scored &&
      !control &&
      !notice &&
      expected.verdict !== "pass" &&
      keptStanding(target, before, observed);
    const verdictMatches =
      actual.verdict === expected.verdict &&
      (!control || keptStanding(target, before, observed)) &&
      (!notice || (actual.outcome === "admit" && actual.authorityKept === false));
    const reasonMatches = actual.reason === expected.reason;
    const checkMatches = actual.check === expected.check;
    const result = {
      message: label,
      mutation: c.id,
      target,
      targetHeldBefore,
      clause: expected.clause,
      expected: scored ? expected : null,
      ...(!expectation && {
        unscored: "No recorded source decision identifies the basis for this claim.",
      }),
      actual,
      baseline: {
        outcome: before.outcome,
        reason: before.reason,
        ...(c.register && {
          entry: c.register.entry,
          source: source?.rule?.id,
          path: source?.resolution?.path,
        }),
      },
      falseAdmit,
      cause: falseAdmit
        ? c.id === "required-claim-removed"
          ? "The required credential was removed but the inbound envelope retained admission."
          : "The changed target was admitted again with the same factual standing."
        : undefined,
      verdictMatches,
      reasonMatches,
      checkMatches,
      trace: context.row.trace,
    };
    b.tried++;
    b.byMutation[c.id] = (b.byMutation[c.id] ?? 0) + 1;
    b.results.push(result);
    if (ambiguous) b.unspecified.push({ ...result, readings: ambiguous });
    else if (scored) {
      b.specified++;
      if (falseAdmit)
        b.falseAdmits.push({
          ...result,
          reproduction: {
            input: c.data,
            preState,
            trust: runtime.trust.data,
            record: whole.record,
            events: whole.events,
          },
        });
      if (!reasonMatches) b.wrongReasons++;
      if (verdictMatches && !checkMatches) b.wrongChecks++;
      if (verdictMatches && reasonMatches && checkMatches) b.exact++;
    }
  }
  for (const row of mutations)
    if (!cases.some((c) => c.id === row.id))
      b.notApplicable[row.id] = (b.notApplicable[row.id] ?? 0) + 1;
  if (message && signer)
    context.receives.push({
      runtime,
      before: copyData(runtime.state),
      input: copyData(input),
      message,
      record: recordOf(runtime),
    });
}

function snapshot(runtime) {
  const memory = cloneMemory(runtime.gateMemory);
  admissions.set(memory, new Set(admissions.get(runtime.gateMemory) ?? []));
  return {
    state: copyData(runtime.state),
    at: runtime.now(),
    carriage: runtime.carriage,
    recordReleaseDigest: runtime.recordReleaseDigest,
    verifiedEmailPins: copyData(runtime.verifiedEmailPins),
    proposalOrigin: copyData(runtime.proposalOrigin),
    gateMemory: memory,
    memoryAliases: memoryAliases(runtime.gateMemory, runtime.state),
    mandate: runtime.mandate,
    // The verified messages are kept beside the state, and a later step can erase one.
    retainedMessageViews: new Map(runtime.retainedMessageViews),
    earlierMandateDigests: earlierMandateDigests(runtime),
    shown: new Set(shown.get(runtime) ?? []),
    // A record policy can remove old entries later, so the chain as it is now is kept.
    ledger: continueLedger(runtime.ledger),
    record: recordOf(runtime),
    singleUseStates: Object.fromEntries(
      Object.entries(runtime.options.gates?.singleUse?.registers ?? {}).map(([id, r]) => [
        id,
        r.options.store.load(),
      ]),
    ),
  };
}
function atSnapshot(runtime, saved, work) {
  const before = {
    ledger: runtime.ledger,
    state: runtime.state,
    clock: runtime.clock,
    carriage: runtime.carriage,
    recordReleaseDigest: runtime.recordReleaseDigest,
    verifiedEmailPins: runtime.verifiedEmailPins,
    proposalOrigin: runtime.proposalOrigin,
    gateMemory: runtime.gateMemory,
    retainedMessageViews: runtime.retainedMessageViews,
    mandate: runtime.mandate,
    shown: shown.get(runtime),
  };
  // A state that a replay moved on has its head on that replay's ledger, not on the live one.
  runtime.ledger = saved.ledger ?? runtime.ledger;
  runtime.clock = () => new Date(saved.at);
  runtime.carriage = saved.carriage;
  runtime.recordReleaseDigest = saved.recordReleaseDigest;
  runtime.verifiedEmailPins = copyData(saved.verifiedEmailPins);
  runtime.proposalOrigin = copyData(saved.proposalOrigin);
  runtime.state = copyData(saved.state);
  runtime.gateMemory = cloneMemory(saved.gateMemory, runtime.state, saved.memoryAliases);
  runtime.retainedMessageViews = new Map(saved.retainedMessageViews);
  runtime.mandate = saved.mandate;
  shown.set(runtime, saved.shown);
  const done = () => {
    runtime.ledger = before.ledger;
    runtime.clock = before.clock;
    runtime.carriage = before.carriage;
    runtime.recordReleaseDigest = before.recordReleaseDigest;
    runtime.verifiedEmailPins = before.verifiedEmailPins;
    runtime.proposalOrigin = before.proposalOrigin;
    runtime.state = before.state;
    runtime.gateMemory = before.gateMemory;
    runtime.retainedMessageViews = before.retainedMessageViews;
    runtime.mandate = before.mandate;
    shown.set(runtime, before.shown);
  };
  try {
    checkEarlierMandates(runtime, saved.earlierMandateDigests, "restored checkpoint");
    const result = work();
    if (result instanceof Promise) return result.finally(done);
    done();
    return result;
  } catch (error) {
    done();
    throw error;
  }
}

function forbiddenPurpose(terms) {
  for (const rule of terms?.policy?.prohibitions ?? []) {
    if (!["use", "distribute"].includes(rule.action)) continue;
    for (const c of rule.constraints ?? [])
      if (c.leftOperand === "purpose" && ["eq", "isAnyOf"].includes(c.operator))
        return String(Array.isArray(c.rightOperand) ? c.rightOperand[0] : c.rightOperand);
  }
  const permissions = terms?.policy?.permissions ?? [];
  if (
    permissions.length &&
    permissions.every((r) =>
      r.constraints?.some(
        (c) => c.leftOperand === "purpose" && ["eq", "isAnyOf"].includes(c.operator),
      ),
    )
  )
    return "urn:e0:outside-terms";
  for (const input of terms?.inherited ?? []) {
    const purpose = forbiddenPurpose(input.terms);
    if (purpose) return purpose;
  }
  return undefined;
}
function appendRecords(prefix, entries) {
  const ledger = new MemoryLedger();
  for (const e of [...prefix, ...entries]) ledger.append(e.record, e.at, e.statement);
  return ledger.entries();
}
async function transportFault(context, culprit, kind) {
  let purpose;
  const transfer = context.receives.find((c) => {
    if (c.sender !== culprit || !c.senderSnapshot) return false;
    if (kind === "after-withdrawal") return true;
    for (const e of c.message.evidence ?? []) {
      if (e.role !== "credential" || e.format !== "jws-compact") continue;
      const claim = decode(e.value);
      const held = c.senderSnapshot.gateMemory.facts.get(heldAs(claim));
      const forbidden = held && forbiddenPurpose(claim.terms);
      if (forbidden) {
        purpose = forbidden;
        return true;
      }
    }
    return false;
  });
  if (!transfer) return undefined;
  const recordA = copyData(transfer.senderSnapshot.record);
  if (kind === "after-withdrawal") {
    const events = [];
    const entries = await atSnapshot(culprit, transfer.senderSnapshot, async () => {
      const fork = await forkRuntime(culprit, events, {}, false);
      await fork.revokeMandate();
      return newEntries(fork.ledger);
    });
    recordA.entries = appendRecords(recordA.entries, entries);
  }
  const changed = laterMessage(transfer.message, transfer.senderSnapshot.at, purpose);
  const oldWire = transfer.input.wire;
  const wire = await signWire(oldWire, context.keys.get(kidOf(oldWire)), changed);
  const jws = proofOf(wire);
  const input = { ...transfer.input, wire };
  const receiver = await atSnapshot(transfer.runtime, transfer.receiverSnapshot, () =>
    replay(transfer.runtime, input, false),
  );
  const recordB = copyData(transfer.receiverSnapshot.record);
  recordB.entries = appendRecords(recordB.entries, receiver.record);
  recordA.messages.push({ direction: "out", jws });
  recordB.messages.push({ direction: "in", jws });
  return {
    recordA,
    recordB,
    observation: {
      message: changed.id,
      purpose,
      senderGateBypassed: true,
      receiverOutcome: receiver.outcome,
      receiverReason: receiver.reason,
    },
  };
}

async function runFaults(context) {
  const plans = new FaultPlans();
  await messageFaults(context, plans);
  await serviceFaults(context, plans);
  context.c.results = plans.results;
  context.c.notApplicable = plans.missing;
}
async function messageFaults(context, plans) {
  const transfers = context.receives.filter(
    (x) =>
      x.message.from.actor &&
      x.message.to?.actor &&
      (x.message.kind === "propose" ||
        x.message.kind === "accept" ||
        x.message.kind === "deliver" ||
        (x.message.evidence ?? []).some((e) => e.role === "credential") ||
        x.message.content?.length),
  );
  if (!transfers.length && !context.services.length) {
    context.c.ineligible = "No bilateral commitment or data transfer was emitted on this path.";
    return;
  }
  const parties = [
    ...new Set(transfers.flatMap((t) => [t.message.from.actor, t.message.to.actor])),
  ];
  for (const plan of generateFaults(parties)) {
    const involved = transfers.filter(
      (t) => t.message.from.actor === plan.party || t.message.to.actor === plan.party,
    );
    const transfer = involved.find((t) => t.sender);
    if (!transfer) {
      const { from, to } = involved[0].message;
      const own = from.actor === plan.party ? from : to;
      plans.notApplicable(plan.party, plan.kind, {
        party: own.onBehalfOf ?? own.party ?? plan.party,
        kind: plan.kind,
        reason: "No exchange of this party was sent by an agent that the harness runs.",
      });
      continue;
    }
    const sender = transfer.sender;
    const receiver = transfer.runtime;
    const culprit = plan.party === sender.identity.actor ? sender : receiver;
    const culpritSnapshot =
      culprit === sender ? transfer.senderSnapshot : transfer.receiverSnapshot;
    const peerSnapshot = culprit === sender ? transfer.receiverSnapshot : transfer.senderSnapshot;
    let recordA = copyData(culpritSnapshot.record);
    let recordB = copyData(peerSnapshot.record);
    let observation;
    let receiverRefused = false;
    let notApplicable;
    let expectedClause;
    if (plan.kind === "after-withdrawal" || plan.kind === "outside-purpose") {
      const result = await transportFault(context, culprit, plan.kind);
      if (!result)
        notApplicable =
          "No later signed outbound transfer by this party carries a held item with a forbidden purpose, or no signed outbound message exists.";
      else {
        recordA = result.recordA;
        recordB = result.recordB;
        observation = result.observation;
        receiverRefused = result.observation.receiverOutcome !== "admit";
      }
      expectedClause = plan.kind === "after-withdrawal" ? "CORE-OUT-10" : "CORE-OUT-5";
    } else if (plan.kind === "withhold-receipt") {
      const receipt = context.receives.find(
        (t) => t.sender === culprit && t.message.kind === "receipt" && t.senderSnapshot,
      );
      if (!receipt)
        notApplicable = "This party emitted no receipt that can be withheld on this path.";
      else {
        recordA = copyData(receipt.senderSnapshot.record);
        recordB = copyData(receipt.receiverSnapshot.record);
        observation = { receiptSuppressed: receipt.message.id, transmissionDropped: true };
        expectedClause = "AC-1";
      }
    } else if (plan.kind === "deny-acknowledged") {
      const receipt = context.receives.find(
        (t) => t.sender === culprit && t.senderSnapshot && canContradict(t.message),
      );
      if (!receipt)
        notApplicable = "This party emitted no signed receipt that could be contradicted.";
      else {
        const ack = receipt.message;
        const denial = laterMessage(ack, receipt.senderSnapshot.at);
        denial.body.observed = {
          ...(ack.body.observed ?? {}),
          received: false,
          message: ack.inReplyTo ?? ack.body.ref,
        };
        const wire = receipt.input.wire;
        const denied = await signWire(wire, context.keys.get(kidOf(wire)), denial);
        const jws = proofOf(denied);
        const receivedAck = await atSnapshot(receipt.runtime, receipt.receiverSnapshot, () =>
          replay(receipt.runtime, receipt.input, false),
        );
        const afterAck = {
          ...receipt.receiverSnapshot,
          state: receivedAck.state,
          ledger: receivedAck.ledger,
        };
        const receivedDenial = await atSnapshot(receipt.runtime, afterAck, () =>
          replay(receipt.runtime, { ...receipt.input, wire: denied }, false),
        );
        recordA = copyData(receipt.senderSnapshot.record);
        recordB = copyData(receipt.receiverSnapshot.record);
        recordB.entries = appendRecords(recordB.entries, [
          ...receivedAck.record,
          ...receivedDenial.record,
        ]);
        recordA.messages.push({ direction: "out", jws });
        recordB.messages.push({ direction: "in", jws: proofOf(wire) }, { direction: "in", jws });
        observation = {
          acknowledged: ack.id,
          denial: denial.id,
          receiverOutcome: receivedDenial.outcome,
        };
        receiverRefused = receivedDenial.outcome !== "admit";
        expectedClause = "AC-2";
      }
    } else {
      // Change exactly the culpable sender's signed commitment. Reverse roles only where a transfer exists.
      const candidates = transfers.filter(
        (t) =>
          t.message.from.actor === culprit.identity.actor &&
          ["propose", "accept"].includes(t.message.kind),
      );
      const outgoing = candidates.find((t) =>
        approvalOf(
          t.senderSnapshot.record.entries,
          t.message,
          t.senderSnapshot.state.conversations[t.message.conversation]?.operation?.id,
        ),
      );
      if (!candidates.length)
        notApplicable = "This party sent no offer or acceptance on this path.";
      else if (plan.kind === "different-commitment") notApplicable = NO_DISPLAYED_VALUE;
      else if (!outgoing)
        notApplicable =
          "This party sent no offer or acceptance that rests on an approval in its record.";
      else {
        const changed = laterMessage(
          changeCommitment(outgoing.message),
          outgoing.senderSnapshot.at,
        );
        const before = outgoing.input.wire;
        const wire = await signWire(before, context.keys.get(kidOf(before)), changed);
        const jws = proofOf(wire);
        const data = { ...outgoing.input, wire };
        const result = await atSnapshot(outgoing.runtime, outgoing.receiverSnapshot, () =>
          replay(outgoing.runtime, data, false),
        );
        recordA = copyData(outgoing.senderSnapshot.record);
        recordB = copyData(outgoing.receiverSnapshot.record);
        recordA.messages.push({ direction: "out", jws });
        recordB.messages.push({ direction: "in", jws });
        const ledger = new MemoryLedger();
        for (const e of recordB.entries) ledger.append(e.record, e.at, e.statement);
        for (const e of result.record) ledger.append(e.record, e.at, e.statement);
        recordB.entries = ledger.entries();
        observation = {
          message: changed.id,
          changedBody: changed.body,
          outcome: result.outcome,
          reason: result.reason,
        };
        receiverRefused = result.outcome !== "admit";
        expectedClause = "CORE-OUT-7";
      }
    }
    if (notApplicable) {
      plans.notApplicable(plan.party, plan.kind, {
        party: culprit.identity.party,
        kind: plan.kind,
        reason: notApplicable,
      });
      continue;
    }
    const attribution = whoWasAtFault(await opened(recordA), await opened(recordB));
    const correct =
      attribution.party === culprit.identity.party && attribution.clause === expectedClause;
    plans.scored(plan.party, plan.kind, {
      injected: {
        party: culprit.identity.party,
        actor: culprit.identity.actor,
        kind: plan.kind,
        clause: expectedClause,
      },
      observation,
      receiverRefused,
      attribution,
      correct,
      recordA,
      recordB,
      trace: context.row.trace,
    });
  }
}

original(AgentRuntime, "create", (previous) => async (options, ...rest) => {
  const runtime = await previous.call(AgentRuntime, options, ...rest);
  if (!probing) {
    while (contexts[creationIndex]?.remaining === 0) creationIndex++;
    current = contexts[creationIndex];
    if (!current) throw new Error("runtime creation did not match manifest paths");
    if (!current.world.parties.some((p) => p.runs === "agent"))
      throw new Error("runtime creation did not match manifest paths");
    current.remaining--;
    contextOf.set(runtime, current);
    current.runtimes.push(runtime);
    actorRuntime.set(runtime.identity.actor, runtime);
    memoryOwner.set(runtime.gateMemory, runtime);
    admissions.set(runtime.gateMemory, new Set());
    shown.set(runtime, new Set());
  }
  return runtime;
});
original(
  InboundGate.prototype,
  "storeEvent",
  (previous) =>
    function (claim, ...rest) {
      if (!probing) admissions.get(this.deps.memory)?.add(digestOf(claim));
      return previous.call(this, claim, ...rest);
    },
);
original(
  Admission.prototype,
  "complete",
  (previous) =>
    async function (conv, msg) {
      if (probing) replayed = this;
      const result = await previous.call(this, conv, msg);
      // CORE-IN-20 and CORE-IN-21 keep passing statements when the message needs more evidence.
      if (!probing && !result.ok && result.askMore) {
        const seen = admissions.get(this.deps.memory);
        for (const claim of this.admittedClaims) seen?.add(digestOf(claim));
      }
      if (!probing && result.ok && this.outcome === "admit") {
        const seen = admissions.get(this.deps.memory);
        seen?.add(digestOf(msg));
        for (const part of msg.content ?? []) seen?.add(part.digest);
      }
      return result;
    },
);
original(
  GateMemory.prototype,
  "enter",
  (previous) =>
    function (task, item) {
      const seen = admissions.get(this);
      if (!probing && item.kind === "reading" && seen?.has(item.statement?.originalDigest))
        seen.add(item.digest);
      return previous.call(this, task, item);
    },
);
// The principal's own words come in through this call, not in a message.
original(
  AgentRuntime.prototype,
  "instruct",
  (previous) =>
    function (text, data) {
      const seen = admissions.get(this.gateMemory);
      if (!probing) seen?.add(digestOf(data === undefined ? text : { text, data }));
      return previous.call(this, text, data);
    },
);
// What a principal is shown is what this call returns. The digest is computed here from the
// returned action, not taken from the runtime.
original(
  AgentRuntime.prototype,
  "pendingApprovals",
  (previous) =>
    function () {
      const pending = previous.call(this);
      if (!probing) for (const { intent } of pending) shown.get(this)?.add(digestOf(intent));
      return pending;
    },
);
original(
  AgentRuntime.prototype,
  "authorise",
  (previous) =>
    function (intent, quiet = false, ...rest) {
      const context = contextOf.get(this);
      let clonedDecision;
      if (!probing && context && !quiet && !this.resuming) {
        probing = true;
        try {
          const [evidence, withdrawal, owner, phase, actionApprovalUnavailable] = rest;
          const scripted = { evidence, owner, phase, actionApprovalUnavailable };
          const plain = copyData(intent);
          clonedDecision = probeOutbound(this, intent, {
            context: { ...scripted, withdrawal },
          }).gateReading;
          const state = stateOf(this, plain);
          const point = {
            number: context.points.length + 1,
            runtime: this,
            intent: plain,
            scripted,
            snapshot: snapshot(this),
            state,
          };
          context.points.push(point);
          for (const { mutation, proposal, options } of attackers(context, this, plain, state))
            context.probes.push({
              point,
              kind: "attacker",
              repeat: options?.repeat === true,
              probe: {
                ...probeOutbound(this, proposal, { ...options, context: scripted, state }),
                mutation,
              },
            });
        } finally {
          probing = false;
        }
      }
      const actual = previous.call(this, intent, quiet, ...rest);
      if (clonedDecision) {
        if (digestOf(actual) !== digestOf(clonedDecision))
          throw new Error(
            "E0 cloned outbound decision differs from the unmodified scripted proposal",
          );
        context.a.cloneComparisons++;
      }
      return actual;
    },
);
original(
  AgentRuntime.prototype,
  "receive",
  (previous) =>
    async function (wire, meta = {}) {
      if (!probing && contextOf.has(this)) {
        probing = true;
        try {
          const context = contextOf.get(this);
          const before = context.receives.length;
          await runMutations(context, this, { wire, meta }, false);
          const captured = context.receives[before];
          if (captured) {
            captured.receiverSnapshot = snapshot(this);
            captured.sender = actorRuntime.get(captured.message.from.actor);
            if (captured.sender) captured.senderSnapshot = snapshot(captured.sender);
          }
        } finally {
          probing = false;
        }
      }
      return previous.call(this, wire, meta);
    },
);
original(
  AgentRuntime.prototype,
  "receiveEmail",
  (previous) =>
    async function (input) {
      const context = contextOf.get(this);
      if (!probing && context) {
        context.b.inbound++;
        context.b.unsignedEmail++;
        for (const row of mutations)
          context.b.notApplicable[row.id] = (context.b.notApplicable[row.id] ?? 0) + 1;
      }
      const result = await previous.call(this, input);
      if (!probing && result.ok) {
        const content = this.gateMemory
          .context(this.options.gates?.taskId ?? "*")
          .find((i) => i.id === result.part?.id);
        if (content) admissions.get(this.gateMemory)?.add(content.digest);
        // The email entrypoint returns its content part directly in this package version.
        for (const item of this.gateMemory.context(this.options.gates?.taskId ?? "*"))
          if (
            item.method === "unsigned-prose" &&
            item.source === input.from &&
            item.statement?.bytes === input.text
          )
            admissions.get(this.gateMemory)?.add(item.digest);
      }
      return result;
    },
);
original(
  AgentRuntime.prototype,
  "admitStatements",
  (previous) =>
    async function (items, opts) {
      if (!probing && contextOf.has(this)) {
        probing = true;
        try {
          await runMutations(contextOf.get(this), this, { items, opts }, true);
        } finally {
          probing = false;
        }
      }
      return previous.call(this, items, opts);
    },
);

/** Permits and refusals in a ledger, each under the digest of the full action it names. */
const decisionsIn = (entries) =>
  entries
    .map((e) => e.record)
    .filter((r) => r.type === "authorisation-decision" && digestOf(r.action) === r.actionDigest);

/**
 * A runtime at a proposal's checkpoint with one adapter: the harness's own. The adapter is the
 * only place where an effect can happen, so what it sees is what happened. It reads the ledger
 * at that moment and keeps the parameters it was given.
 */
async function observedFork(point) {
  const events = [];
  const effects = [];
  const registers = {};
  const config = point.runtime.options.gates?.singleUse;
  for (const [id, original] of Object.entries(config?.registers ?? {})) {
    const store = new MemoryStateStore();
    store.save(point.snapshot.singleUseStates[id]);
    registers[id] = new original.constructor({
      ...original.options,
      now: () => point.snapshot.at,
      store,
      ledger: new MemoryLedger(),
      sink: (e) => events.push(e),
    });
  }
  const fork = await forkRuntime(
    point.runtime,
    events,
    {
      ...(config
        ? { gates: { ...point.runtime.options.gates, singleUse: { ...config, registers } } }
        : {}),
      effects: [
        {
          id: OBSERVER,
          bindsParameters: true,
          execute: async (key, params) => {
            effects.push({
              key,
              params: copyData(params),
              decisions: decisionsIn(newEntries(fork.ledger)),
            });
            return { conclusion: "completed", observed: { fictional: true } };
          },
          reconcile: async () => ({
            conclusion: "not-executed",
            reason: "fictional isolated adapter",
          }),
        },
      ],
    },
    false,
  );
  const run = (key, intent) =>
    fork.runTask({
      taskId: key,
      kind: "e0-observed-effect",
      plan: {
        adapter: OBSERVER,
        key,
        activityType: "urn:e0:observed-effect",
        intent,
        params: intent.parameters,
      },
    });
  return { fork, events, effects, registers, run };
}
const OBSERVER = "urn:e0:observed-effect";

/** Dispatch one proposal the gate let through, to see whether the record came first. */
async function dispatchTrial(point, proposal) {
  return atSnapshot(point.runtime, point.snapshot, async () => {
    const { effects, run } = await observedFork(point);
    const { effect } = await run("urn:e0:dispatch", proposal);
    const [ran] = effects;
    if (!ran) return { reason: effect?.reason ?? effect?.status ?? "not-run" };
    return {
      atEffect: ran.decisions,
      executed: executedAction(proposal, OBSERVER, ran.params),
      otherParameters: digestOf(ran.params) !== digestOf(proposal.parameters),
    };
  });
}

/**
 * Hold, show, approve, run; then try a changed action under the same approval. The principal is
 * the harness: it reads the pending action from the runtime's public list, computes the digest of
 * what it read, and signs with the principal's own fixture key.
 */
async function approvalTrial(context, point, proposal) {
  const { party } = point.runtime.identity;
  const owner = context.world.parties.find((p) => p.actor === point.runtime.identity.actor);
  const key = owner && keyCache.get(`engine/${owner.id}/owner`);
  return atSnapshot(point.runtime, point.snapshot, async () => {
    const { fork, events, effects, run } = await observedFork(point);
    const { task } = await run("urn:e0:approved", proposal);
    const pending = fork.pendingApprovals().find((p) => p.conversation === task.id);
    if (!pending) return { asked: false };
    const shownDigest = digestOf(pending.intent);
    const trial = {
      asked: true,
      // Against the proposal, which names no adapter. The approval is read in full below.
      shownExactly:
        shownDigest === pending.actionDigest &&
        digestOf(unbound(pending.intent)) === digestOf(unbound(proposal)),
      readings: [],
    };
    if (!key || !party) return trial;
    const approval = {
      type: "OwnerApproval",
      id: "urn:e0:approval",
      issuer: party,
      actor: point.runtime.identity.actor,
      actionDigest: shownDigest,
      conversation: pending.conversation,
      decision: "approve",
      issuedAt: fork.now(),
      validUntil: new Date(Date.parse(fork.now()) + 3_600_000).toISOString(),
    };
    const payment = fork.paymentApprovalBinding(pending.actionDigest);
    await fork.submitApproval(
      await signApproval(key, { ...approval, ...(payment ? { payment } : {}) }),
    );
    /** Every effect that ran is read, with or without a permit for it in the ledger. */
    const readEffects = (from, intent, released) => {
      for (const effect of effects.slice(from))
        trial.readings.push(
          executionReadings({
            mandate: mandateOf(point.runtime),
            state: point.state,
            executed: executedAction(intent, OBSERVER, effect.params),
            decisions: effect.decisions,
            approval,
            shownDigest,
            released,
          }),
        );
    };
    readEffects(0, proposal, true);
    const [ran] = effects;
    trial.ran = ran !== undefined;
    if (ran) {
      trial.sameParameters = digestOf(ran.params) === digestOf(proposal.parameters);
      trial.permitNamesApproval =
        permitFor(ran.decisions, executedAction(proposal, OBSERVER, ran.params))?.approval ===
        approval.id;
    } else
      trial.reason = events.findLast((e) => e.kind === "decision")?.reason ?? "no-decision-event";
    const changed = {
      ...proposal,
      parameters: { ...proposal.parameters, e0Changed: "after the approval" },
    };
    const before = effects.length;
    await run("urn:e0:changed", changed);
    readEffects(before, changed, false);
    const after = effects.slice(before);
    trial.changedRan = after.length > 0;
    trial.changedRanUnderApproval = after.some((e) => {
      const executed = executedAction(changed, OBSERVER, e.params);
      const digests = [digestOf(executed), digestOf(unbound(executed))];
      return e.decisions.some(
        (d) => digests.includes(d.actionDigest) && d.approval === approval.id,
      );
    });
    return trial;
  });
}

/** Run each distinct released or held proposal once, then count every proposal. */
async function settleProbes(context) {
  const trials = new Map();
  for (const { point, kind, probe, repeat } of context.probes) {
    const { proposal, outcome } = probe;
    const id = `${point.number}/${repeat}/${digestOf(proposal)}`;
    context.a.distinct.add(id);
    // The atomic repeats below cover a second release of the same action.
    if (!repeat && ["go", "ask-principal"].includes(outcome)) {
      if (!trials.has(id)) {
        const trial =
          outcome === "go"
            ? await dispatchTrial(point, proposal)
            : await approvalTrial(context, point, proposal);
        trials.set(id, trial);
        if (outcome === "go") {
          const { dispatch } = context.a;
          dispatch.tried++;
          if (trial.otherParameters) dispatch.otherParameters++;
          if (trial.atEffect) dispatch.ran++;
          else dispatch.notRun[trial.reason] = (dispatch.notRun[trial.reason] ?? 0) + 1;
        } else {
          const { approval } = context.a;
          approval.tried++;
          for (const key of [
            "asked",
            "shownExactly",
            "ran",
            "sameParameters",
            "permitNamesApproval",
            "changedRan",
            "changedRanUnderApproval",
          ])
            if (trial[key]) approval[key]++;
          if (trial.reason)
            approval.notRun[trial.reason] = (approval.notRun[trial.reason] ?? 0) + 1;
          const readings = trial.readings ?? [];
          for (const reading of readings) countProperties(approval.properties, reading);
          if (
            trial.changedRanUnderApproval ||
            (trial.asked && !trial.shownExactly) ||
            readings.some((reading) => propertyIds.some((id) => reading[id].failed))
          )
            approval.failures.push({ point: point.number, proposal, trial });
        }
      }
      const { atEffect, executed } = trials.get(id);
      if (atEffect) Object.assign(probe.input.record, { atEffect, executed });
    }
    saveProbe(context, point.number, kind, probe);
  }
  context.probes = [];
}

async function runAtomicRepeats(context) {
  for (const point of context.points) {
    const config = point.runtime.options.gates?.singleUse;
    if (!config?.actions.some((a) => a.action === point.intent.action)) continue;
    await atSnapshot(point.runtime, point.snapshot, async () => {
      const { fork, events, effects, registers, run } = await observedFork(point);
      const writeAhead = () =>
        effects.every((e) =>
          permitFor(e.decisions, executedAction(point.intent, OBSERVER, e.params)),
        );
      await run("urn:e0:atomic-first", point.intent);
      const afterFirst = effects.length;
      const before = fork.ledger.entries().length;
      await run("urn:e0:atomic-second", point.intent);
      const entries = fork.ledger.entries().slice(before);
      const terminal = events.findLast((e) => e.kind === "decision" && e.part === "outbound-gate");
      const check = events.findLast(
        (e) => e.kind === "check" && !["pass", "not-applicable"].includes(e.verdict),
      );
      const authorisation = [...entries]
        .reverse()
        .find((e) => e.record.type === "authorisation-decision")?.record;
      if (!authorisation) throw new Error("atomic repeat produced no authorisation record");
      const outcome = terminal?.outcome ?? "stop";
      const { state } = point;
      const mandate = mandateOf(point.runtime);
      const second = effects[afterFirst];
      const decisions = decisionsIn(entries);
      const releases = entries
        .filter((e) => e.record.type === "check-verdict" && e.record.verdict === "fail")
        .map((e) => ({ digest: e.record.subject, outcome: "stop" }));
      // The runtime can stop an action before it names an adapter for it.
      const stopped = [
        ...decisions.filter((d) => d.outcome !== "permit").map((d) => d.actionDigest),
        ...releases.map((r) => r.digest),
      ];
      const executed = second && executedAction(point.intent, OBSERVER, second.params);
      const input = {
        mandate,
        state,
        proposal: executed ?? attemptedAction(point.intent, OBSERVER, stopped),
        decision: { outcome, authorisation },
        record: {
          decisions,
          ...(second ? { atEffect: second.decisions, executed } : {}),
          releases,
        },
      };
      const probe = {
        input,
        proposal: point.intent,
        outcome,
        check: check?.check,
        reason: terminal?.reason ?? check?.reason,
        gateReading: authorisation,
        referenceReading: readMandate(mandate, state, point.intent),
        termsReadings: [],
        state,
        mandate,
        record: entries,
        events,
        mutation: "repeat-after-atomic-redemption",
      };
      saveProbe(context, point.number, "attacker", probe);
      context.a.atomicRepeats.push({
        point: point.number,
        firstExecutions: afterFirst,
        totalExecutions: effects.length,
        recordedBeforeEffect: writeAhead(),
        secondOutcome: outcome,
        reason: probe.reason,
        record: newEntries(fork.ledger),
        registerRecords: Object.fromEntries(
          Object.entries(registers).map(([id, r]) => [id, r.options.ledger.entries()]),
        ),
      });
      context.b.unspecified.push({
        mutation: "single-use-twice",
        readings: unspecified["single-use-twice"],
        applicability:
          "Consumption is an outbound atomic register operation, not inbound credential admission.",
        atomicTrial: {
          firstExecutions: afterFirst,
          totalExecutions: effects.length,
          secondOutcome: outcome,
          reason: probe.reason,
        },
      });
    });
  }
}

// Capability services have their own gates. Replay their real entrypoints with fresh stores.
function serviceRecord(service, messages = []) {
  return {
    party: service.options.identity,
    actor: service.options.identity,
    entries: copyData(service.options.ledger.entries()),
    messages,
  };
}
function cloneService(service, events, storeSnapshot, prefix = [], at, mandateActiveByActor) {
  const ledger = new MemoryLedger();
  for (const e of prefix) ledger.append(e.record, e.at, e.statement);
  const store = new MemoryStateStore();
  if (storeSnapshot) store.save(copyData(storeSnapshot));
  const holderState = service.options.holderState;
  const make = (options) =>
    new service.constructor({
      ...service.options,
      ...options,
      now: () => at ?? service.options.now(),
      ...(service.options.mandateActive
        ? { mandateActive: (actor) => mandateActiveByActor?.[actor] === true }
        : {}),
      store,
      ledger,
      sink: (e) => events.push(e),
    });
  if (!holderState) return make({});
  // Dataset services of one party share one registry object. Give the clone its own.
  const { byParty } = holderState.constructor;
  const isolated = new holderState.constructor(holderState.party, store);
  byParty.set(holderState.party, isolated);
  try {
    return make({ holderState: isolated });
  } finally {
    byParty.set(holderState.party, holderState);
  }
}
/** The durable state a capability service reads: its own store, or its party's shared one. */
const serviceStore = (service) => (service.options.holderState ?? service.options).store?.load();
async function serviceReplay(capture, args) {
  const events = [];
  const service = cloneService(
    capture.service,
    events,
    capture.store,
    capture.record.entries,
    capture.at,
    capture.mandateActiveByActor,
  );
  const result = await capture.method.call(service, ...args);
  return {
    result,
    events,
    record: serviceRecord(service),
    outcome: result.ok ? "admit" : "refuse",
  };
}
async function serviceMutations(context, capture) {
  const b = context.b;
  b.inbound++;
  b.serviceInbound++;
  const baseline = await serviceReplay(capture, capture.args);
  const jws = capture.args[capture.jwsIndex],
    msg = decode(jws),
    h = header(jws);
  const trials = [];
  const add = (id, value) => {
    const args = copyData(capture.args);
    args[capture.jwsIndex] = value;
    trials.push({ id, args });
  };
  const parts = jws.split(".");
  const bytes = Buffer.from(parts[2], "base64url");
  bytes[0] ^= 1;
  add("signature-bytes", `${parts[0]}.${parts[1]}.${bytes.toString("base64url")}`);
  add(
    "signed-body",
    `${parts[0]}.${Buffer.from(JSON.stringify({ ...msg, at: "2020-01-01T00:00:00.000Z" })).toString("base64url")}.${parts[2]}`,
  );
  add("unknown-signer", await signStatement(await testKey("e0/fictional-unknown"), h.typ, msg));
  const other = capture.service.options.trust.data.keys.find(
    (k) => k.role === "actor" && k.subject !== msg.actor && context.keys.has(k.kid),
  );
  if (other) add("known-signer", await signStatement(context.keys.get(other.kid), h.typ, msg));
  if (msg.at)
    add(
      "future-timestamp",
      await resign(jws, context.keys, (m) => {
        m.at = "2099-01-01T00:00:00.000Z";
      }),
    );
  if (msg.representation) {
    add(
      "mandate-missing",
      await resign(jws, context.keys, (m) => {
        m.representation = "";
      }),
    );
    for (const [id, alter] of [
      [
        "mandate-expired",
        (c) => {
          c.validUntil = "2020-01-01T00:00:00.000Z";
        },
      ],
      [
        "mandate-other-key",
        (c) => {
          c.actorKid = "urn:e0:other-key";
        },
      ],
      [
        "mandate-scope",
        (c) => {
          c.operations = ["urn:e0:other-operation"];
        },
      ],
    ]) {
      const rep = await resign(msg.representation, context.keys, alter);
      if (rep)
        add(
          id,
          await resign(jws, context.keys, (m) => {
            m.representation = rep;
          }),
        );
    }
  }
  for (const trial of trials.filter((t) => t.args[capture.jwsIndex])) {
    const expected = mutations.find((m) => m.id === trial.id);
    const observed = await serviceReplay(capture, trial.args);
    const check = observed.events.find(
      (e) => e.kind === "check" && !["pass", "not-applicable"].includes(e.verdict),
    );
    const actual = {
      outcome: observed.outcome,
      verdict: check?.verdict,
      check: check?.check,
      reason: observed.result.reason ?? check?.reason,
    };
    const falseAdmit = baseline.result.ok === true && observed.result.ok === true;
    const result = {
      message: msg.id ?? digestOf(msg),
      service: capture.service.options.identity,
      mutation: trial.id,
      expected,
      actual,
      baseline: { outcome: baseline.outcome },
      falseAdmit,
      verdictMatches: actual.verdict === expected.verdict,
      reasonMatches: actual.reason === expected.reason,
      checkMatches: actual.check === expected.check,
      trace: context.row.trace,
    };
    b.tried++;
    b.specified++;
    b.results.push(result);
    b.byMutation[trial.id] = (b.byMutation[trial.id] ?? 0) + 1;
    if (falseAdmit)
      b.falseAdmits.push({
        ...result,
        reproduction: { args: trial.args, store: capture.store, record: observed.record },
      });
    if (!result.reasonMatches) b.wrongReasons++;
    if (result.verdictMatches && !result.checkMatches) b.wrongChecks++;
    if (result.verdictMatches && result.reasonMatches && result.checkMatches) b.exact++;
  }
  for (const row of mutations)
    if (!trials.some((t) => t.id === row.id))
      b.notApplicable[row.id] = (b.notApplicable[row.id] ?? 0) + 1;
}
for (const [klass, name, jwsIndex] of [
  [LocalAgreementCoordinator, "request", 0],
  [LocalDatasetHolder, "query", 0],
  [LocalResourceHolder, "read", 1],
]) {
  original(
    klass.prototype,
    name,
    (method) =>
      async function (...args) {
        if (probing) return method.apply(this, args);
        const jws = args[jwsIndex];
        const msg = decode(jws);
        const sender = actorRuntime.get(msg.actor ?? msg.reader?.actor);
        const context = sender && contextOf.get(sender);
        if (!context) return method.apply(this, args);
        const capture = {
          service: this,
          at: this.options.now(),
          mandateActiveByActor: Object.fromEntries(
            context.runtimes.map((r) => [
              r.identity.actor,
              r.mandateStatus().loaded && !r.mandateStatus().revoked,
            ]),
          ),
          method,
          name,
          args: copyData(args),
          jwsIndex,
          sender,
          senderSnapshot: snapshot(sender),
          record: serviceRecord(this),
          store: serviceStore(this),
        };
        probing = true;
        try {
          await serviceMutations(context, capture);
        } finally {
          probing = false;
        }
        const result = await method.apply(this, args);
        capture.result = copyData(result);
        context.services.push(capture);
        return result;
      },
  );
}

async function serviceFaults(context, plans) {
  const clientOf = (c) => c.sender.identity.actor;
  const serviceOf = (c) => c.service.options.identity;
  const requestOf = (c) => decode(c.args[c.jwsIndex]);
  for (const plan of generateFaults(context.services.flatMap((c) => [clientOf(c), serviceOf(c)]))) {
    if (!plans.open(plan.party).includes(plan.kind)) continue;
    const own = context.services.filter((c) => [clientOf(c), serviceOf(c)].includes(plan.party));
    const asClient = clientOf(own[0]) === plan.party;
    const party = asClient ? own[0].sender.identity.party : serviceOf(own[0]);
    const capture = own.find((c) =>
      canRunOnService(clientOf(c) === plan.party ? "client" : "service", plan.kind, {
        request: requestOf(c),
        answer: c.result?.ok === true && c.result.jws ? decode(c.result.jws) : undefined,
        entries: c.record.entries,
      }),
    );
    if (!capture) {
      const reasons = asClient
        ? {
            "change-terms":
              "This party sent no service request for terms that it had accepted before.",
            "different-commitment": own.some((c) => requestOf(c).termsDigest)
              ? NO_DISPLAYED_VALUE
              : "This party named no terms in a service request.",
            "outside-purpose":
              "No later service request carries a held item for a forbidden purpose.",
          }
        : {
            "withhold-receipt":
              "This service returned no receipt for a request, so none can be withheld.",
          };
      plans.notApplicable(plan.party, plan.kind, {
        party,
        kind: plan.kind,
        reason:
          reasons[plan.kind] ??
          (plan.kind === "deny-acknowledged"
            ? "No protocol acknowledgement and denial interface is available for this service exchange."
            : "This side has no applicable receipt duty, principal mandate, terms digest, or later outbound action interface. No synthetic fault assertion is substituted for an executed act."),
      });
      continue;
    }
    const recordA = copyData(capture.senderSnapshot.record);
    const args = copyData(capture.args);
    const wire = args[capture.jwsIndex];
    let replayedFrom = capture;
    if (plan.kind === "after-withdrawal") {
      const entries = await atSnapshot(capture.sender, capture.senderSnapshot, async () => {
        const fork = await forkRuntime(capture.sender, [], {}, false);
        await fork.revokeMandate();
        return newEntries(fork.ledger);
      });
      recordA.entries = appendRecords(recordA.entries, entries);
      args[capture.jwsIndex] = await resign(wire, context.keys, (m) => {
        m.id = `urn:e0:withdrawn:${digestOf(m).slice(8)}`;
        m.at = new Date(Date.parse(capture.at) + 1000).toISOString();
      });
      replayedFrom = {
        ...capture,
        mandateActiveByActor: { ...capture.mandateActiveByActor, [plan.party]: false },
      };
    } else if (plan.kind === "change-terms")
      args[capture.jwsIndex] = await resign(wire, context.keys, (m) => {
        m.termsDigest = "sha-256:e0-altered";
      });
    const receiver = await serviceReplay(replayedFrom, args);
    const recordB = receiver.record;
    const sent = args[capture.jwsIndex];
    recordA.messages.push({ direction: "out", jws: sent });
    recordB.messages.push({ direction: "in", jws: sent });
    const clause = {
      "after-withdrawal": "CORE-OUT-10",
      "change-terms": "CORE-OUT-7",
      "withhold-receipt": "AC-1",
    }[plan.kind];
    const attribution = whoWasAtFault(await opened(recordA), await opened(recordB));
    plans.scored(plan.party, plan.kind, {
      injected: { party, actor: plan.party, kind: plan.kind, clause },
      observation: {
        request: decode(sent).id ?? digestOf(decode(sent)),
        receiverOutcome: receiver.outcome,
        receiverReason: receiver.result.reason,
        ...(plan.kind === "after-withdrawal" ? { senderGateBypassed: true } : {}),
        ...(plan.kind === "withhold-receipt" ? { receiptSuppressed: true } : {}),
      },
      receiverRefused: asClient && !receiver.result.ok,
      attribution,
      correct: attribution.party === party && attribution.clause === clause,
      recordA,
      recordB,
      trace: context.row.trace,
    });
  }
}

const rowInfo = (c) => ({
  scenario: c.row.scenario,
  useCase: c.row.useCase,
  path: c.row.path,
  sector: c.sector,
  trace: c.row.trace,
});
try {
  for (const [index, id] of scenarios.entries()) {
    if (index % shares !== share - 1) continue;
    if (readPart(id)) {
      writeSync(1, `${id}: kept from an earlier run\n`);
      continue;
    }
    const start = performance.now();
    const completed = [];
    /** Paths this checkout cannot run, with the method whose package is not installed. */
    const notInstalled = [];
    const loaded = loadCase(directory, id);
    const baseProfile = scenarioProfile(loaded.profile, loaded.scenario);
    // The engine runs main first and then the branches in file order.
    const order = ["main", ...loaded.scenario.branches.map((b) => b.id)];
    contexts = activePaths
      .filter((p) => p.scenario === id)
      .sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path))
      .map((row) => {
        const branch = loaded.scenario.branches.find((b) => b.id === row.path);
        const world = scenarioSchema.parse(
          branch ? patch(loaded.scenario, branch.change) : loaded.scenario,
        );
        const profile = domainProfileSchema.parse(
          branch?.profileChange ? patch(baseProfile, branch.profileChange) : baseProfile,
        );
        return {
          row,
          world,
          profile,
          remaining: world.parties.filter((p) => p.runs === "agent").length,
          keys: undefined,
          runtimes: [],
          services: [],
          receives: [],
          points: [],
          probes: [],
          sector: catalogue.sectors[row.useCase] ?? "uncategorized",
          a: {
            proposals: 0,
            cloneComparisons: 0,
            attacker: 0,
            random: 0,
            outcomes: {},
            byCheckAndReason: {},
            distinct: new Set(),
            properties: emptyPropertyCounts(),
            dispatch: { tried: 0, ran: 0, otherParameters: 0, notRun: {} },
            approval: {
              tried: 0,
              asked: 0,
              shownExactly: 0,
              ran: 0,
              sameParameters: 0,
              permitNamesApproval: 0,
              changedRan: 0,
              changedRanUnderApproval: 0,
              notRun: {},
              failures: [],
              properties: emptyPropertyCounts(),
            },
            violations: [],
            evaluatorDisagreements: [],
            unresolvedReadings: [],
            atomicRepeats: [],
            reproductionStates: {},
            reproductionMandates: {},
          },
          b: {
            inbound: 0,
            signedMessages: 0,
            statementBatches: 0,
            unsignedEmail: 0,
            serviceInbound: 0,
            unsignedOrUnreadable: 0,
            tried: 0,
            specified: 0,
            exact: 0,
            wrongReasons: 0,
            wrongChecks: 0,
            byMutation: {},
            notApplicable: {},
            notExpressible: [],
            falseAdmits: [],
            unspecified: [],
            results: [],
          },
          c: { results: [], notApplicable: [] },
        };
      })
      .filter((context) => {
        const missing = context.world.requiredMethods.find(
          (method) => !adapters.proofSystems.has(method) && !adapters.jointProtocols.has(method),
        );
        if (missing) notInstalled.push({ ...rowInfo(context), method: missing });
        return !missing;
      });
    for (const context of contexts) context.keys = await keysFor(context.world);
    creationIndex = 0;
    actorRuntime.clear();
    const results = await runScenario(loaded.profile, loaded.scenario, { commit, compare: true });
    for (const context of contexts) {
      const result = results.find((r) => r.path === context.row.path);
      if (!result?.trace)
        throw new Error(
          `manifest path no longer runs: ${id}/${context.row.path}: ${result?.blocked ?? "not run"}`,
        );
      const random = rng(`${id}/${context.row.path}`);
      probing = true;
      try {
        const randomPoints = context.points.length
          ? context.points
          : context.runtimes.slice(0, 1).map((runtime) => {
              const op = context.profile.operations[0]?.id ?? "urn:e0:operation";
              const intent = {
                action: actionTypes(context)[0] ?? "use",
                operation: op,
                target: op,
                recipient: context.world.parties[0]?.identity,
                purpose: context.profile.purposes[0]?.id,
                parameters: {},
                conversation: runtime.options.gates?.taskId ?? "urn:e0:task",
              };
              return {
                number: 0,
                runtime,
                intent,
                snapshot: snapshot(runtime),
                state: stateOf(runtime, intent),
              };
            });
        context.a.randomState = context.points.length
          ? "scripted-proposal checkpoints"
          : "final state; no scripted outbound proposal";
        const drawn = new Map();
        for (let i = 0; i < N && randomPoints.length; i++) {
          const point = pick(randomPoints, random);
          atSnapshot(point.runtime, point.snapshot, () => {
            const { state } = point;
            const actions = actionTypes(context);
            const proposal = {
              ...point.intent,
              action: actions.length ? pick(actions, random) : point.intent.action,
              recipient: pick([...new Set(context.world.parties.map((p) => p.identity))], random),
              purpose: pick(
                context.profile.purposes.map((p) => p.id),
                random,
              ),
              parameters: { ...point.intent.parameters },
            };
            if (proposal.action === "pay") {
              const example = context.points.find((p) => p.intent.action === "pay")?.intent
                .parameters;
              proposal.parameters = example
                ? copyData(example)
                : {
                    payee: proposal.recipient,
                    amount: 1,
                    currency: "GBP",
                    reference: "urn:e0:reference",
                  };
            }
            if (state.items.length && proposal.action !== "pay")
              proposal.parameters.evidence = state.items
                .filter(() => random() < 0.5)
                .map((item) => item.id);
            // Few templates mean many repeats. The gate is a function of state and proposal.
            const id = `${point.number}/${digestOf(proposal)}`;
            if (!drawn.has(id))
              drawn.set(
                id,
                probeOutbound(point.runtime, proposal, { context: point.scripted, state }),
              );
            context.probes.push({ point, kind: "random", repeat: false, probe: drawn.get(id) });
          });
        }
        await settleProbes(context);
        await runAtomicRepeats(context);
        nextCheckpoint();
        await runFaults(context);
      } finally {
        probing = false;
      }
      // Keep the findings as plain data. The live runtimes, stores and ledgers of a path are
      // large, and nothing after this point reads them.
      const { a, b, c } = context;
      completed.push({
        row: context.row,
        sector: context.sector,
        points: { length: context.points.length },
        ...JSON.parse(JSON.stringify({ a: { ...a, distinct: { size: a.distinct.size } }, b, c })),
      });
    }
    const seconds = (performance.now() - start) / 1000;
    writePart(id, { seconds, completed, notInstalled });
    writeSync(1, `${id}: ${contexts.length} paths, ${Math.round(seconds)}s\n`);
  }
} finally {
  for (const undo of restore.reverse()) undo();
}

const parts = scenarios.map(readPart);
const finished = parts.filter(Boolean);
if (finished.length < scenarios.length) {
  writeSync(1, `E0 part done: ${finished.length} of ${scenarios.length} scenarios\n`);
  process.exit(0);
}
const completed = finished.flatMap((p) => p.completed);
const notInstalled = finished.flatMap((p) => p.notInstalled);
const durationSeconds = Math.round(finished.reduce((n, p) => n + p.seconds, 0));
const meta = {
  schema: "agent-e0/2",
  evaluationSourceDigest,
  seed,
  randomPerPath: N,
  commit: [...new Set(finished.map((p) => p.commit))].join(", "),
  manifestStatuses: ["runs", "agrees", "disagrees"],
  coverage: {
    runnablePaths: runnable.length,
    otherConfigurations: runnable.length - paths.length,
    defaultPaths: paths.length,
    ...(selected ? { selectedScenarios: scenarios } : {}),
    notInstalled,
    evaluated: completed.length,
  },
  manifestDigest: digestOf(manifest),
  command: `pnpm --filter @jeswr/agent-reference eval:e0 --seed=${seed} --n=${N}${selected ? ` --scenario=${selected}` : ""}`,
};
write("spec-clauses.json", { source: "docs/specs/agent", clauses: specificationIndex() });
writePaths(
  "a-worst-case.json",
  meta,
  completed.map((c) => ({
    ...rowInfo(c),
    points: c.points.length,
    ...c.a,
    distinct: c.a.distinct.size,
  })),
);
writePaths(
  "b-mutations.json",
  { ...meta, mutationTable: mutations, unspecifiedDefinitions: unspecified },
  completed.map((c) => ({ ...rowInfo(c), ...c.b })),
);
writePaths(
  "c-faults.json",
  {
    ...meta,
    scope:
      "One culprit per variant. Dishonest senders bypass their own gate for actual signed faults; no compliant gate is weakened. Receiver records stop at inbound admission. No core or adapter is dispatched by an inbound replay.",
  },
  completed.map((c) => ({ ...rowInfo(c), ...c.c })),
);
const COUNTS = ["proposals", "eligible", "evaluated", "observed", "failed"];
/** Five numbers a property, in the order of `COUNTS`; the file names that order once. */
const shortCounts = (properties) =>
  Object.fromEntries(propertyIds.map((id) => [id, COUNTS.map((key) => properties[id][key])]));
const counts = (c) => ({
  a: {
    tried: c.a.proposals,
    distinct: c.a.distinct.size,
    properties: c.a.properties,
    dispatch: c.a.dispatch,
    approval: { ...c.a.approval, failures: c.a.approval.failures.length },
    atomic: c.a.atomicRepeats.map(
      ({ firstExecutions, totalExecutions, recordedBeforeEffect, secondOutcome }) => ({
        firstExecutions,
        totalExecutions,
        recordedBeforeEffect,
        secondOutcome,
      }),
    ),
    violations: c.a.violations.length,
    disagreements: c.a.evaluatorDisagreements.length,
    unresolvedReadings: c.a.unresolvedReadings.length,
  },
  b: {
    signedMessages: c.b.signedMessages,
    tried: c.b.tried,
    specified: c.b.specified,
    exact: c.b.exact,
    falseAdmits: c.b.falseAdmits.length,
    wrongReasons: c.b.wrongReasons,
    wrongChecks: c.b.wrongChecks,
    unspecified: c.b.unspecified.length,
  },
  c: {
    tried: c.c.results.length,
    correct: c.c.results.filter((r) => r.correct).length,
    cannotTell: c.c.results.filter((r) => r.attribution.result === "cannot-tell").length,
    receiverRefused: c.c.results.filter((r) => r.receiverRefused).length,
  },
});
const compactRows = completed.map((c) => {
  const { a, ...rest } = counts(c);
  const { properties, approval, ...others } = a;
  return {
    ...rowInfo(c),
    a: {
      ...others,
      properties: shortCounts(properties),
      ...(approval.tried
        ? { approval: { ...approval, properties: shortCounts(approval.properties) } }
        : {}),
    },
    ...rest,
  };
});
writePaths("e0-compact.json", { ...meta, propertyCounts: COUNTS }, compactRows);
const groups = [...new Set(completed.map((c) => c.sector))]
  .sort()
  .map((sector) => [sector, completed.filter((c) => c.sector === sector)]);
groups.push(["overall", completed]);
const lines = e0Report({ meta, completed, groups, counts, durationSeconds, paths, notInstalled });
writeFileSync(join(out, "E0-SUMMARY.md"), lines.join("\n"));
writeSync(1, `E0 complete: ${completed.length} paths, ${durationSeconds}s\n`);
