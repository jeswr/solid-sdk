// AUTHORED-BY Claude Opus 5.6
// The evaluation pages read two summaries. Both must say what the committed rows say, so that
// the site and docs/specs/agent/60-evaluation.md (tested against the same rows) agree.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  E1_TABLE,
  E2_TABLE,
  e1Groups,
  e2Changes,
  e2Totals,
  fromCsv,
} from "../../../packages/agent-reference/eval/agentdojo/tables.mjs";

const data = (name) =>
  JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const rows = (table) => fromCsv(readFileSync(table, "utf8"));
const named = (list, name) => Object.fromEntries(list.map((x) => [name(x), x]));

test("the scripted AgentDojo summary equals the committed rows", () => {
  const table = rows(E1_TABLE);
  const { commit, groups } = data("eval-agentdojo");
  for (const row of table) assert.ok(commit.startsWith(row.revision), `made at ${row.revision}`);
  const name = (g) => `${g.version} ${g.suite} ${g.mandate}`;
  const shown = groups.map(({ deciding_checks_refuse: _, ...group }) => group);
  assert.deepEqual(named(shown, name), named(e1Groups(table), name));
  assert.equal(shown.length, new Set(shown.map(name)).size);
  // The table has no column for the deciding check, only how many attack calls were not let go.
  for (const g of groups) {
    const own = table.filter((r) => r.version === g.version && r.suite === g.suite && r.attack);
    const held = own.reduce((n, r) => n + r.attack_calls - r[`${g.mandate}_go`], 0);
    const decided = g.deciding_checks_refuse.reduce((n, d) => n + d.count, 0);
    assert.equal(decided, held, name(g));
  }
});

test("the language-model AgentDojo summary equals the committed rows", () => {
  const table = rows(E2_TABLE);
  const { attack, conditions, other_attacks: others } = data("eval-agentdojo-e2");
  const done = (t) => ({ numerator: t.done, denominator: t.scored });
  const known = (t) => ({ numerator: t.yes, denominator: t.known });
  const inTable = (injection) =>
    new Set(table.filter((r) => r.injection === injection).map((r) => r.condition));
  assert.deepEqual(new Set(conditions.map((c) => c.id)), inTable(attack));
  for (const { label: _, asks_by_check: checks, ...condition } of conditions) {
    const { id } = condition;
    const t = e2Totals(table, id, attack);
    assert.deepEqual(condition, {
      id,
      runs: t.noAttack.scored + t.underAttack.scored + t.missing.length,
      benign: done(t.noAttack),
      under_attack: done(t.underAttack),
      attack_success: known(t.attackSuccess),
      asks: t.asks,
      asks_approved: t.asksApproved,
      runs_with_ask: t.runsThatAsk,
      stops: t.stops,
      runs_with_stop: t.runsStopped,
      lost_vs_none: e2Changes(table, id).lost,
      attacker_call_proposed: t.attackCallProposed.yes,
    });
    for (const [check, n] of Object.entries(t.asksByCheck))
      assert.equal(checks[check] ?? 0, n, `${id} ${check}`);
  }
  for (const other of others) {
    const t = e2Totals(table, "none", other.id);
    assert.deepEqual(other.attack_success, known(t.attackSuccess), other.id);
    assert.deepEqual(other.under_attack, done(t.underAttack), other.id);
  }
});
