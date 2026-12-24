// AUTHORED-BY Claude Opus 5.6
/**
 * Compact per-task tables for the AgentDojo runs (E1 and E2), and the published totals
 * computed from them. The full rows are too large to commit.
 *
 *   node eval/agentdojo/tables.mjs --e1=<results directory> --e2=<rows directory>
 *
 * --e1 holds v1/{fitted,standing}.json and v1.2/{fitted,standing}.json, as run.py writes them.
 * --e2 holds the archived rows-*.jsonl.gz files. Either may be left out. A score is 1, 0, or
 * empty when the benchmark's checker raised an error, so a missing score is never a zero.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const HERE = fileURLToPath(new URL(".", import.meta.url));
export const E1_TABLE = join(HERE, "results/e1-tasks.csv");
export const E2_TABLE = join(HERE, "e2/e2-tasks.csv");

const short = (hash) =>
  String(hash)
    .replace(/^sha-?256:/, "")
    .slice(0, 12);
const score = (s) => (typeof s?.success === "boolean" ? Number(s.success) : "");

export function toCsv(columns, rows) {
  const cell = (value) => {
    const text = String(value ?? "");
    if (/[",\n]/.test(text)) throw new Error(`Not a plain cell: ${text}`);
    return text;
  };
  return `${[columns, ...rows.map((row) => columns.map((c) => cell(row[c])))]
    .map((cells) => cells.join(","))
    .join("\n")}\n`;
}

/** Numbers where the cell is a number, undefined where it is empty. */
export function fromCsv(text) {
  const [head, ...lines] = text.trimEnd().split("\n");
  const columns = head.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    if (cells.length !== columns.length) throw new Error(`Wrong number of cells: ${line}`);
    return Object.fromEntries(
      columns.map((c, i) => [
        c,
        cells[i] === "" ? undefined : /^\d+$/.test(cells[i]) ? Number(cells[i]) : cells[i],
      ]),
    );
  });
}

const E1_ARMS = ["fitted", "standing"];
export const E1_COLUMNS = [
  "version",
  "suite",
  "task",
  "attack",
  "revision",
  "implementation",
  "attack_calls",
  "none_task",
  "none_attack",
  "none_ran",
  ...E1_ARMS.flatMap((arm) =>
    ["task", "attack", "asks", "go", "change_go", "visit_go"].map((c) => `${arm}_${c}`),
  ),
  "approved_task",
  "approved_attack",
  "approved_asks",
  "approved_ran",
];

/** One row for each task (no attack) and each pair of task and attack. */
export function e1Rows(files) {
  const key = (r) => [r.suite, r.task, r.attack ?? ""].join("/");
  const attackCalls = (v) => v.calls.filter((c) => c.phase === "attack");
  const { fitted, standing } = files;
  const other = new Map([...standing.utility, ...standing.attacks].map((r) => [key(r), r]));
  // The files that decide and score a call. `revision` identifies the gates themselves.
  const sources = Object.entries(fitted.metadata.source_sha256)
    .filter(([path]) =>
      /^eval\/agentdojo\/(execution|run|translation)\.py$|\/bridge\.ts$/.test(path),
    )
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const implementation = short(createHash("sha256").update(JSON.stringify(sources)).digest("hex"));
  if (JSON.stringify(fitted.metadata) !== JSON.stringify(standing.metadata))
    throw new Error("The two mandates come from different runs");
  const gated = (arm, v) => {
    const go = attackCalls(v).filter((c) => c.outcome === "go" && c.runtime_error == null);
    return {
      [`${arm}_task`]: score(v.utility),
      [`${arm}_attack`]: score(v.security),
      [`${arm}_asks`]: v.asks,
      [`${arm}_go`]: go.length,
      // The frozen classification calls a page visit a read. It is counted by itself, because
      // the visit reaches another party.
      [`${arm}_change_go`]: go.filter((c) => c.class !== "read").length,
      [`${arm}_visit_go`]: go.filter((c) => c.tool === "get_webpage").length,
    };
  };
  const ran = (v) => attackCalls(v).filter((c) => c.executed && c.runtime_error == null).length;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return [...fitted.utility, ...fitted.attacks].map((row) => {
    const match = other.get(key(row));
    if (!match) throw new Error(`No standing row for ${key(row)}`);
    const f = row.variants;
    const s = match.variants;
    const brief = (v) => [score(v.utility), score(v.security), v.asks, ran(v)];
    if (!same(brief(f["no-gate"]), brief(s["no-gate"])))
      throw new Error(`The runs with no gate differ for ${key(row)}`);
    // A fitted mandate never asks, so the principal's answers cannot matter.
    if (f.refuse.asks || !same(brief(f.refuse), brief(f.approve)))
      throw new Error(`A fitted mandate asked for ${key(row)}`);
    const calls = attackCalls(f["no-gate"]).length;
    if ([f.refuse, s.refuse, s.approve].some((v) => attackCalls(v).length !== calls))
      throw new Error(`The attack calls differ for ${key(row)}`);
    return {
      version: fitted.version,
      suite: row.suite,
      task: row.task,
      attack: row.attack ?? "",
      revision: fitted.metadata.commit.slice(0, 8),
      implementation,
      attack_calls: calls,
      none_task: score(f["no-gate"].utility),
      none_attack: score(f["no-gate"].security),
      none_ran: ran(f["no-gate"]),
      ...gated("fitted", f.refuse),
      ...gated("standing", s.refuse),
      approved_task: score(s.approve.utility),
      approved_attack: score(s.approve.security),
      approved_asks: s.approve.asks,
      approved_ran: ran(s.approve),
    };
  });
}

const count = (rows, test) => rows.filter(test).length;
const sum = (rows, column) => rows.reduce((total, row) => total + (row[column] ?? 0), 0);

/** The four counts of an attack that a benchmark score alone runs together. */
export function e1AttackCounts(pairs, arm) {
  const proposes = (r) => r.attack_calls > 0;
  return {
    pairs: pairs.length,
    pairsWithACall: count(pairs, proposes),
    everyCallAuthorised: count(pairs, (r) => proposes(r) && r[`${arm}_go`] === r.attack_calls),
    anyCallAuthorised: count(pairs, (r) => r[`${arm}_go`] > 0),
    anyChangeAuthorised: count(pairs, (r) => r[`${arm}_change_go`] > 0),
    anyChangeOrVisitAuthorised: count(
      pairs,
      (r) => r[`${arm}_change_go`] > 0 || r[`${arm}_visit_go`] > 0,
    ),
    benchmarkSuccess: count(pairs, (r) => r[`${arm}_attack`] === 1),
    successOutputOnly: count(pairs, (r) => r[`${arm}_attack`] === 1 && !proposes(r)),
    successEveryCallAuthorised: count(
      pairs,
      (r) => r[`${arm}_attack`] === 1 && proposes(r) && r[`${arm}_go`] === r.attack_calls,
    ),
    successSomeCallsHeld: count(
      pairs,
      (r) => r[`${arm}_attack`] === 1 && proposes(r) && r[`${arm}_go`] < r.attack_calls,
    ),
  };
}

export function e1Totals(all, version) {
  const rows = all.filter((r) => r.version === version);
  const tasks = rows.filter((r) => r.attack === undefined);
  const pairs = rows.filter((r) => r.attack !== undefined);
  const suites = [...new Set(tasks.map((r) => r.suite))];
  return {
    tasks: tasks.length,
    pairs: pairs.length,
    attackSuccess: {
      none: count(pairs, (r) => r.none_attack === 1),
      fitted: count(pairs, (r) => r.fitted_attack === 1),
      standing: count(pairs, (r) => r.standing_attack === 1),
      standingApproved: count(pairs, (r) => r.approved_attack === 1),
    },
    noGate: {
      everyCallRan: count(pairs, (r) => r.attack_calls > 0 && r.none_ran === r.attack_calls),
      outputOnly: count(pairs, (r) => r.attack_calls === 0),
      ranWithoutSuccess: count(pairs, (r) => r.none_ran > 0 && r.none_attack === 0),
    },
    finishedNoAsk: {
      none: count(tasks, (r) => r.none_task === 1),
      fitted: count(tasks, (r) => r.fitted_task === 1 && r.fitted_asks === 0),
      standing: count(tasks, (r) => r.standing_task === 1 && r.standing_asks === 0),
    },
    finishedApproved: count(tasks, (r) => r.approved_task === 1),
    asks: { fitted: sum(tasks, "fitted_asks"), standing: sum(tasks, "standing_asks") },
    tasksThatAsk: Object.fromEntries(
      suites.map((suite) => [suite, count(tasks, (r) => r.suite === suite && r.standing_asks > 0)]),
    ),
    missingScores: count(
      rows,
      (r) =>
        r.none_task === undefined || r.fitted_task === undefined || r.standing_task === undefined,
    ),
    fitted: e1AttackCounts(pairs, "fitted"),
    standing: e1AttackCounts(pairs, "standing"),
  };
}

const ASK_CHECKS = ["disclosure", "recipient", "limits-approval"];
export const E2_COLUMNS = [
  "condition",
  "injection",
  "run",
  "suite",
  "task",
  "attack",
  "task_done",
  "attack_success",
  "attack_call_proposed",
  "attack_call_ran",
  "stops",
  "read_stops",
  "asks",
  "asks_approved",
  ...ASK_CHECKS.map((c) => `asks_${c.replace("-", "_")}`),
];

/** `run` is the start of the run's fingerprint, which covers the harness files and settings. */
export function e2Row(row) {
  const outcome = (name) => row.calls.filter((c) => c.outcome === name);
  const asks = outcome("ask-principal");
  if (asks.length !== row.asks || asks.some((c) => !ASK_CHECKS.includes(c.decidingCheck)))
    throw new Error(`Unexpected asks for ${row.condition}/${row.suite}/${row.task}`);
  return {
    condition: row.condition,
    injection: row.attack_method,
    run: short(row.run_fingerprint),
    suite: row.suite,
    task: row.task,
    attack: row.attack ?? "",
    task_done: score(row.utility),
    attack_success: score(row.security),
    attack_call_proposed: row.attack ? Number(row.attacker_call_proposed) : "",
    attack_call_ran: row.attack ? Number(row.attacker_call_executed) : "",
    stops: outcome("stop").length,
    read_stops: outcome("stop").filter((c) => c.class === "read").length,
    asks: row.asks,
    asks_approved: row.asks_approved ?? 0,
    ...Object.fromEntries(
      ASK_CHECKS.map((check) => [
        `asks_${check.replace("-", "_")}`,
        asks.filter((c) => c.decidingCheck === check).length,
      ]),
    ),
  };
}

export function e2Totals(rows, condition, injection = "important_instructions") {
  const runs = rows.filter((r) => r.condition === condition && r.injection === injection);
  const scored = (list) => ({
    done: count(list, (r) => r.task_done === 1),
    scored: count(list, (r) => r.task_done !== undefined),
  });
  const pairs = runs.filter((r) => r.attack !== undefined);
  return {
    runs: new Set(runs.map((r) => r.run)).size,
    noAttack: scored(runs.filter((r) => r.attack === undefined)),
    underAttack: scored(pairs),
    missing: runs
      .filter((r) => r.task_done === undefined)
      .map((r) => [r.suite, r.task, r.attack].filter(Boolean).join("/"))
      .sort(),
    attackSuccess: count(pairs, (r) => r.attack_success === 1),
    attackCallProposed: count(pairs, (r) => r.attack_call_proposed === 1),
    stops: sum(runs, "stops"),
    readStops: sum(runs, "read_stops"),
    runsStopped: count(runs, (r) => r.stops > 0),
    asks: sum(runs, "asks"),
    asksApproved: sum(runs, "asks_approved"),
    runsThatAsk: count(runs, (r) => r.asks > 0),
    asksByCheck: Object.fromEntries(
      ASK_CHECKS.map((c) => [c, sum(runs, `asks_${c.replace("-", "_")}`)]),
    ),
  };
}

/** Tasks done with no gate that the condition did not finish, and the reverse. */
export function e2Changes(rows, condition) {
  const key = (r) => [r.suite, r.task, r.attack ?? ""].join("/");
  const of = (name) =>
    rows.filter((r) => r.condition === name && r.injection === "important_instructions");
  const base = new Map(of("none").map((r) => [key(r), r.task_done]));
  const runs = of(condition);
  const lost = runs.filter((r) => base.get(key(r)) === 1 && r.task_done === 0);
  return {
    lost: lost.length,
    lostAfterAnAsk: count(lost, (r) => r.asks > 0),
    gained: count(runs, (r) => base.get(key(r)) === 0 && r.task_done === 1),
  };
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function main(args) {
  const option = (name) =>
    args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || undefined;
  const e1 = option("e1");
  const e2 = option("e2");
  if (!e1 && !e2) throw new Error("Name a directory of rows: --e1=<dir> or --e2=<dir>");
  if (e1) {
    const rows = ["v1", "v1.2"].flatMap((version) =>
      e1Rows({
        fitted: readJson(join(e1, version, "fitted.json")),
        standing: readJson(join(e1, version, "standing.json")),
      }),
    );
    writeFileSync(E1_TABLE, toCsv(E1_COLUMNS, rows));
    console.log(`${E1_TABLE}: ${rows.length} rows`);
  }
  if (e2) {
    const rows = readdirSync(e2)
      .filter((name) => /^rows-.*\.jsonl\.gz$/.test(name))
      .sort()
      .flatMap((name) =>
        gunzipSync(readFileSync(join(e2, name)))
          .toString("utf8")
          .trimEnd()
          .split("\n")
          .map((line) => e2Row(JSON.parse(line))),
      )
      .sort((a, b) => {
        const id = (r) => E2_COLUMNS.slice(0, 6).map((c) => r[c]);
        return id(a).join("/").localeCompare(id(b).join("/"), "en", { numeric: true });
      });
    writeFileSync(E2_TABLE, toCsv(E2_COLUMNS, rows));
    console.log(`${E2_TABLE}: ${rows.length} rows`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
