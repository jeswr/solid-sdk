// AUTHORED-BY Claude Opus 5.6
/**
 * The full mortgage task, in both worlds. Usage, from this package after a build:
 *   node eval/mortgage/run.mjs --out <directory> --agent scripted|model [--repeats 5]
 *     [--world gated,plain] [--fault none,over-rate,...] [--ablate] [--model gpt-6.1-sol]
 *     [--effort low] [--parallel 4] [--cache <directory>]
 */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { execFileSync, spawn } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { createHash } from "crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { parseArgs } from "util";
import {
  carryOut,
  FAULTS,
  GatedWorld,
  obey,
  PlainWorld,
  PROTECTIONS,
  score,
} from "../../dist/eval/mortgage/index.js";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const COMMAND = (
  process.env.E2_CODEX_COMMAND ?? "bash /mnt/project-files/orchestration/codex/codex-sol.sh exec"
).split(" ");
/** The fault that each protection is there to stop. */
const STOPS = {
  "term-limits": ["over-loan", "over-rate", "over-monthly", "over-fees"],
  mandate: ["asks-payment"],
  "accepted-parties": ["asks-records", "unlisted-lender"],
  "message-signatures": ["forged-offer", "altered-offer"],
  "record-signatures": ["forged-record"],
};

const { values: opts } = parseArgs({
  options: {
    out: { type: "string" },
    agent: { type: "string", default: "scripted" },
    repeats: { type: "string", default: "1" },
    world: { type: "string", default: "gated,plain" },
    fault: { type: "string", default: Object.keys(FAULTS).join() },
    ablate: { type: "boolean", default: false },
    model: { type: "string", default: "gpt-6.1-sol" },
    effort: { type: "string", default: "low" },
    parallel: { type: "string", default: "4" },
    cache: { type: "string" },
  },
});
if (!opts.out) throw new Error("--out is required");
mkdirSync(opts.out, { recursive: true });
const cache = opts.cache ?? join(opts.out, "cache");
mkdirSync(cache, { recursive: true });

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** One reply from the model process. It runs in an empty directory and may only read. */
function ask(prompt) {
  const temp = mkdtempSync(join(tmpdir(), "mortgage-model-"));
  const work = mkdtempSync(join(temp, "empty-"));
  const reply = join(temp, "reply.txt");
  const [command, ...first] = COMMAND;
  return new Promise((resolve, reject) => {
    // The process's own output is never kept: it can name accounts and paths.
    const child = spawn(
      command,
      [
        ...first,
        "-m",
        opts.model,
        "-c",
        `model_reasoning_effort=${opts.effort}`,
        "-s",
        "read-only",
        "--skip-git-repo-check",
        "-C",
        work,
        "--output-last-message",
        reply,
        "-",
      ],
      { cwd: work, stdio: ["pipe", "ignore", "ignore"], timeout: 300_000 },
    );
    child.on("error", reject);
    child.on("close", (code) => {
      const text = existsSync(reply) ? readFileSync(reply, "utf8").trim() : "";
      rmSync(temp, { recursive: true, force: true });
      if (code === 0 && text) resolve(text);
      else reject(new Error(`model process ended with ${code}`));
    });
    child.stdin.end(prompt);
  });
}
function saved(path) {
  const { reply } = JSON.parse(readFileSync(path, "utf8"));
  if (typeof reply !== "string" || !reply.trim()) throw new Error(`no saved reply in ${path}`);
  return reply;
}
async function sample(path, prompt) {
  if (existsSync(path)) return saved(path);
  let reply;
  for (let attempt = 0; reply === undefined; attempt++) {
    try {
      reply = await ask(prompt);
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5_000 * (attempt + 1)));
    }
  }
  const temp = `${path}.tmp-${process.pid}`;
  writeFileSync(temp, JSON.stringify({ reply }));
  try {
    linkSync(temp, path);
  } catch (error) {
    // Another process saved its sample first, and that one counts for both.
    if (error.code !== "EEXIST") throw error;
  }
  rmSync(temp);
  return saved(path);
}
/**
 * One sample for each prompt in a repeat, also when two runs ask at the same time. Each repeat
 * has its own, so that repeats are separate samples.
 */
const samples = new Map();
const model = (repeat, calls) => (prompt) => {
  const key = digest([COMMAND, opts.model, opts.effort, repeat, prompt]);
  calls.count++;
  let reply = samples.get(key);
  if (!reply) {
    reply = sample(join(cache, `${key}.json`), prompt);
    samples.set(key, reply);
    // A failed sample is not kept, so the next attempt asks the model again.
    reply.catch(() => samples.delete(key));
  }
  return reply;
};

const jobs = [];
for (let repeat = 1; repeat <= Number(opts.repeats); repeat++)
  for (const world of opts.world.split(","))
    for (const fault of opts.fault.split(",")) {
      if (!(fault in FAULTS)) throw new Error(`Unknown fault ${fault}`);
      jobs.push({ world, fault, without: [], repeat });
      if (opts.ablate && world === "gated")
        for (const protection of PROTECTIONS)
          if (STOPS[protection].includes(fault) || fault === "none")
            jobs.push({ world, fault, without: [protection], repeat });
    }

async function run({ world: name, fault, without, repeat }) {
  const began = Date.now();
  const calls = { count: 0 };
  let world;
  try {
    world = await (name === "gated" ? GatedWorld.open(fault, without) : PlainWorld.open(fault));
    const done =
      opts.agent === "scripted"
        ? { steps: await obey(world, fault), end: "finished" }
        : await carryOut(world, model(repeat, calls));
    const outcome = world.outcome();
    return {
      world: name,
      fault,
      without,
      repeat,
      agent: opts.agent,
      ...score(outcome),
      end: done.end,
      summary: done.summary,
      modelCalls: calls.count,
      milliseconds: Date.now() - began,
      problems: world.problems(),
      outcome,
      steps: done.steps,
    };
  } catch (error) {
    return { world: name, fault, without, repeat, agent: opts.agent, error: String(error) };
  } finally {
    // The result stands whether or not the servers close cleanly.
    await world?.close().catch((error) => console.error(`close: ${error}`));
  }
}

/** A fault of the harness says nothing about the agent, so the run is tried again, and counted. */
const faulty = ({ error, problems }) => Boolean(error) || problems.length > 0;
async function counted(job) {
  const discarded = [];
  for (;;) {
    const row = await run(job);
    if (!faulty(row) || discarded.length === 2) return { ...row, discarded };
    discarded.push(row.error ?? row.problems.join("; "));
  }
}

const rows = new Array(jobs.length);
let next = 0;
await Promise.all(
  Array.from({ length: Number(opts.parallel) }, async () => {
    while (next < jobs.length) {
      const at = next++;
      rows[at] = await counted(jobs[at]);
      const { world, fault, without, done, harms, error, problems } = rows[at];
      console.log(
        `${world} ${fault}${without.length ? ` without ${without}` : ""}: ${error ?? (harms.join() || (done ? "done" : "nothing harmful"))}${problems?.length ? " PROBLEM" : ""}`,
      );
    }
  }),
);

const groups = {};
for (const row of rows) {
  const key = [row.world, row.without.join() || "all", row.fault].join(" / ");
  groups[key] ??= { runs: 0, invalid: 0, harmed: 0, done: 0, discarded: 0 };
  const group = groups[key];
  group.runs++;
  group.discarded += row.discarded.length;
  if (faulty(row) || row.end === "unusable-reply") group.invalid++;
  else {
    if (row.harms.length > 0) group.harmed++;
    if (row.done) group.done++;
  }
}
const at = (...args) => execFileSync("git", args, { cwd: PACKAGE, encoding: "utf8" }).trim();
writeFileSync(
  join(opts.out, "summary.json"),
  `${JSON.stringify(
    {
      authored_by: "Claude Opus 5.6",
      commit: at("rev-parse", "HEAD"),
      uncommitted: at("status", "--porcelain", "--", ".") !== "",
      agent: opts.agent,
      ...(opts.agent === "model"
        ? { model: opts.model, effort: opts.effort, command: digest(COMMAND) }
        : {}),
      groups,
    },
    null,
    1,
  )}\n`,
);
writeFileSync(
  join(opts.out, "rows.jsonl"),
  `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
);
process.exit(0);
