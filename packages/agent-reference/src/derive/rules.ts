// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29j)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29h)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6
/** A closed, deterministic template set. These rules contain data, never executable text. */
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import { instantNanoseconds } from "../core/schema.js";
import type { JsonObject } from "../core/types.js";
import type { ContextItem, GateMemory } from "../gates/common.js";
import {
  claimTime,
  distinctSubjects,
  evaluateDerivationTerms,
  fitnessOf,
  termsForForwarding,
} from "../gates/quality.js";
import { StatementQualityNode } from "../model/quality.js";
import { type Configuration, profileVersion } from "../suites/registry.js";

const name = z.string().min(1);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const periodBoundary = z.string().refine((value) => periodTime(value) !== undefined);
const period = z.strictObject({
  start: periodBoundary,
  end: periodBoundary,
});
const common = {
  id: z.string().regex(/^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]+$/i),
  output: name,
  inputsFrom: z.array(name).min(1),
  /** Exact host-installed query; unsupported profiles retain it while blocked. */
  proofQuery: z.string().min(1).optional(),
  assurances: z
    .array(z.enum(["recomputed", "by-source", "proved", "joint", "attested"]))
    .default(["recomputed"]),
};
const aggregate = { input: name, field: name.default("value"), period, completeness: name };
export const ruleSchema = z.discriminatedUnion("template", [
  z.strictObject({
    ...common,
    template: z.enum(["sum", "count", "min", "max"]),
    params: z.strictObject(aggregate),
  }),
  z.strictObject({
    ...common,
    template: z.literal("annualise-consecutive-months"),
    params: z.strictObject({
      input: name,
      months: z.number().int().min(1).max(120),
      field: name.default("value"),
      period: period.optional(),
    }),
  }),
  z.strictObject({
    ...common,
    template: z.literal("ratio"),
    params: z.strictObject({ numerator: name, denominator: name }),
  }),
  z.strictObject({
    ...common,
    template: z.literal("threshold"),
    params: z
      .strictObject({
        input: name,
        operator: z.enum(["lt", "lte", "eq", "gte", "gt"]),
        value: z.number().optional(),
        compareWith: name.optional(),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        aggregate: z.enum(["min", "max", "sum", "count"]).optional(),
      })
      .refine(
        (p) => [p.value, p.compareWith, p.date].filter((v) => v !== undefined).length === 1,
        "exactly one comparison operand",
      ),
  }),
  z.strictObject({
    ...common,
    template: z.enum(["all-of", "any-of"]),
    params: z.strictObject({
      inputs: z.array(name).min(1),
      conditions: z
        .array(
          z.strictObject({
            input: name,
            operator: z.enum(["gte", "lte", "eq", "not-in"]),
            value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
          }),
        )
        .optional(),
    }),
  }),
  z.strictObject({
    ...common,
    template: z.literal("membership"),
    params: z.strictObject({
      input: name,
      values: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1),
    }),
  }),
]);
export type DerivationRule = z.infer<typeof ruleSchema>;
export function isBooleanRule(rule: DerivationRule): boolean {
  return ["threshold", "membership", "all-of", "any-of"].includes(rule.template);
}
/** A closed SELECT counterpart of the installed rule; the holder never chooses its text. */
export function queryFor(rule: DerivationRule): string {
  if (rule.proofQuery) return rule.proofQuery;
  const term = (value: string | number | boolean) =>
    typeof value === "string" ? JSON.stringify(value) : String(value);
  const predicate = (kind: string) => `<urn:claim:${encodeURIComponent(kind)}>`;
  const p = rule.params;
  if (rule.template === "threshold" && "operator" in p) {
    const operand = p.compareWith
      ? "?other"
      : p.date
        ? `${term(p.date)}^^<http://www.w3.org/2001/XMLSchema#date>`
        : term(p.value as number);
    if (p.aggregate)
      return `SELECT DISTINCT ((${p.aggregate.toUpperCase()}(?value) ${{ lt: "<", lte: "<=", eq: "=", gte: ">=", gt: ">" }[p.operator]} ${operand}) AS ?result) WHERE { ?subject ${predicate(p.input)} ?value . }`;
    return `SELECT DISTINCT ?result WHERE { ?subject ${predicate(p.input)} ?value . ${p.compareWith ? `?subject ${predicate(p.compareWith)} ?other . ` : ""}BIND((?value ${{ lt: "<", lte: "<=", eq: "=", gte: ">=", gt: ">" }[p.operator]} ${operand}) AS ?result) }`;
  }
  if ("inputs" in p) {
    if (p.conditions) {
      const parts = p.conditions.map((c, i) =>
        c.operator === "not-in"
          ? `BIND(NOT EXISTS { ?subject ${predicate(c.input)} ?excluded${i} . FILTER(?excluded${i} IN (${(c.value as string[]).map(term).join(", ")})) } AS ?test${i})`
          : `?subject ${predicate(c.input)} ?v${i} . BIND((?v${i} ${{ gte: ">=", lte: "<=", eq: "=" }[c.operator]} ${term(c.value as string | number | boolean)}) AS ?test${i})`,
      );
      return `SELECT DISTINCT ?result WHERE { ${parts.join(" ")} BIND((${p.conditions.map((_, i) => `?test${i}`).join(rule.template === "all-of" ? " && " : " || ")}) AS ?result) }`;
    }
    const patterns = p.inputs.map((kind, i) => `?subject ${predicate(kind)} ?v${i} .`).join(" ");
    return `SELECT DISTINCT ?result WHERE { ${patterns} BIND((${p.inputs.map((_, i) => `?v${i}`).join(rule.template === "all-of" ? " && " : " || ")}) AS ?result) }`;
  }
  if ("values" in p)
    return `SELECT DISTINCT ?result WHERE { ?subject ${predicate(p.input)} ?value . BIND((?value IN (${p.values.map(term).join(", ")})) AS ?result) }`;
  if (["sum", "count", "min", "max"].includes(rule.template) && "input" in p)
    return `SELECT DISTINCT (${rule.template.toUpperCase()}(?value) AS ?result) WHERE { ?subject ${predicate(p.input)} ?value . }`;
  throw new Error(`No proof query compiler for ${rule.template}`);
}
export function ruleInputs(r: DerivationRule): string[] {
  const p = r.params;
  if ("inputs" in p) return p.inputs;
  if ("numerator" in p) return [p.numerator, p.denominator];
  return [
    p.input,
    ...("compareWith" in p && p.compareWith ? [p.compareWith] : []),
    ...("completeness" in p ? [p.completeness] : []),
  ];
}
/** The rule that gives a kind which another rule reads, if one does. */
export function ruleDependency(
  rules: readonly DerivationRule[],
  kind: string,
): DerivationRule | undefined {
  return rules.find((rule) => rule.output === kind || rule.id === kind);
}
/** The issuers a rule reads from, by the names that the trust rules use. */
export function ruleSources(
  rule: DerivationRule,
  aliases?: Readonly<Record<string, string>>,
): string[] {
  return rule.inputsFrom.map((source) => aliases?.[source] ?? source);
}
/** The deepest chain of rules that `evaluateRule` follows. */
export const MAX_RULE_DEPTH = 3;
export function validateRules(rules: readonly DerivationRule[]): void {
  const ids = new Set(rules.map((r) => r.id));
  if (ids.size !== rules.length || new Set(rules.map((r) => r.output)).size !== rules.length)
    throw new Error("duplicate rule id or output");
  for (const { id, output } of rules) {
    if (id !== output && ids.has(output))
      throw new Error(`rule output collides with another rule id: ${output}`);
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (r: DerivationRule) => {
    if (visiting.has(r.id)) throw new Error("rule cycle");
    if (done.has(r.id)) return;
    visiting.add(r.id);
    for (const input of ruleInputs(r)) {
      const dependency = ruleDependency(rules, input);
      if (dependency) visit(dependency);
    }
    visiting.delete(r.id);
    done.add(r.id);
  };
  rules.forEach(visit);
}
export type DerivedResult =
  | { ok: true; statement: JsonObject; inputs: readonly ContextItem[] }
  | {
      ok: false;
      reason:
        | "completeness-not-established"
        | "rule-not-accepted"
        | "derivation-not-verified"
        | "deriver-not-accepted"
        | "source-not-authoritative"
        | "purpose-not-permitted"
        | "terms-not-acceptable"
        | "unsupported-term"
        | "missing-context"
        | "indeterminate-policy";
    };
function monthIndex(value: string): number {
  if (!month.safeParse(value).success) return NaN;
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1;
}

function inputRow(row: unknown): Readonly<Record<string, unknown>> {
  return row && typeof row === "object" && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : {};
}

const timeOf = (row: unknown) => {
  const { month, date, asOf } = inputRow(row);
  return String(month ?? date ?? asOf ?? "");
};

/** Read the operand selected by an aggregate rule. */
export function ruleInputValue(input: unknown, field: string): unknown {
  return inputRow(input)[field];
}

/** Calendar months and dates cover their full UTC span at an end boundary. */
function periodTime(value: string, end = false): bigint | undefined {
  if (month.safeParse(value).success) {
    const start = `${value}-01T00:00Z`;
    if (!end) return instantNanoseconds(start);
    const nextMonth = new Date(start);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    return BigInt(nextMonth.getTime()) * 1_000_000n - 1n;
  }
  if (!dateOnly.test(value)) return instantNanoseconds(value);
  const start = instantNanoseconds(`${value}T00:00Z`);
  return end && start !== undefined ? start + 86_400_000_000_000n - 1n : start;
}

function inRulePeriod(row: unknown, period: { start: string; end: string }): boolean {
  const when = periodTime(timeOf(row));
  const start = periodTime(period.start);
  const end = periodTime(period.end, true);
  return (
    when !== undefined && start !== undefined && end !== undefined && when >= start && when <= end
  );
}

export function ruleInputRows(statement: Readonly<Record<string, unknown>>): unknown[] {
  return Array.isArray(statement.monthly) ? statement.monthly : [statement];
}

export function currentRuleInput(
  statement: Readonly<Record<string, unknown>>,
  at: string,
): boolean {
  return !statement.validUntil || Date.parse(String(statement.validUntil)) > Date.parse(at);
}

/** The records a statement supplies to this rule's calculation. */
export function ruleInputRecords(
  statement: Readonly<Record<string, unknown>>,
  rule: DerivationRule,
) {
  const p = rule.params;
  if (!("field" in p)) return [statement];
  const rows = ruleInputRows(statement);
  return "months" in p ? rows : rows.filter((row) => inRulePeriod(row, p.period));
}

/** Whether a dated input supplies any rows to this rule's calculation. */
export function contributesRuleInput(
  statement: Readonly<Record<string, unknown>>,
  rule: DerivationRule,
): boolean {
  return ruleInputRecords(statement, rule).length > 0;
}

/** Add binary64 values in units of the smallest subnormal, then round once. */
function exactSum(values: number[]): number {
  const bits = new DataView(new ArrayBuffer(8));
  const hiddenBit = 1n << 52n;
  let total = 0n;
  for (const value of values) {
    bits.setFloat64(0, value);
    const binary = bits.getBigUint64(0);
    const exponent = (binary >> 52n) & 0x7ffn;
    const fraction = binary & (hiddenBit - 1n);
    const units = exponent ? (hiddenBit | fraction) << (exponent - 1n) : fraction;
    total += binary >> 63n ? -units : units;
  }
  const magnitude = total < 0n ? -total : total;
  const shift = BigInt(Math.max(0, magnitude.toString(2).length - 53));
  let rounded = magnitude >> shift;
  if (shift > 0n) {
    const remainder = magnitude - (rounded << shift);
    const half = 1n << (shift - 1n);
    if (remainder > half || (remainder === half && (rounded & 1n) !== 0n)) rounded++;
  }
  return (total < 0n ? -1 : 1) * Number(rounded) * 2 ** (Number(shift) - 1074);
}

/** Called only with the runtime's memory. Unadmitted or foreign-task items are never inputs. */
export function evaluateRule(options: {
  configuration?: Configuration;
  rules: readonly DerivationRule[];
  rule: string;
  memory: GateMemory;
  /** The caller's current authority for each input, including inputs of nested rules. */
  canRead?: (item: ContextItem) => boolean;
  task: string;
  subject: string;
  deriver: string;
  party?: string;
  at: string;
  purpose: string;
  assurance?: "recomputed" | "by-source" | "attested";
  sumContributionsExactly?: boolean;
  recordAt?: string;
  attestedDerivers?: readonly { deriver: string; rule: string; purposes: readonly string[] }[];
  sources?: Readonly<Record<string, string>>;
  reliance?: import("../gates/common.js").RelianceProfile;
}): DerivedResult {
  const { rules, memory, task, subject, deriver, at, purpose } = options;
  validateRules(rules);
  // Dataset answers must depend on the contribution multiset, even when
  // floating-point rounding would make summation depend on statement order.
  const sum = (numbers: number[]) =>
    options.sumContributionsExactly && numbers.every(Number.isFinite)
      ? exactSum(numbers)
      : numbers.reduce((total, value) => total + value, 0);
  const seen = new Set<string>();
  const evaluate = (id: string, depth: number): DerivedResult => {
    const r = rules.find((candidate) => candidate.id === id || candidate.output === id);
    if (!r) return { ok: false, reason: "rule-not-accepted" };
    if (depth > MAX_RULE_DEPTH || seen.has(r.id))
      return { ok: false, reason: "completeness-not-established" };
    const assurance = options.assurance ?? "recomputed";
    if (!r.assurances.includes(assurance)) return { ok: false, reason: "rule-not-accepted" };
    seen.add(r.id);
    const inputs: ContextItem[] = [];
    const chain: JsonObject[] = [];
    const pool = memory.context(task).filter(
      (i) =>
        i.accepted === true &&
        memory.facts.get(i.id)?.digest === i.digest &&
        i.subject === subject &&
        (!options.canRead || options.canRead(i)) &&
        i.statement &&
        (!options.reliance ||
          fitnessOf(
            StatementQualityNode.from({
              ...i.statement,
              claimType: i.claimType,
              method:
                i.method ??
                (typeof i.statement.method === "string" ? i.statement.method : undefined),
            }),
            options.reliance,
            at,
          ).verdict === "pass") &&
        currentRuleInput(i.statement, at),
    );
    const get = (kind: string): JsonObject[] | undefined => {
      const dependency = ruleDependency(rules, kind);
      if (dependency) {
        const result = evaluate(dependency.id, depth + 1);
        if (!result.ok) return undefined;
        inputs.push(...result.inputs);
        chain.push(result.statement);
        return [result.statement];
      }
      const matching = pool
        .toSorted((a, b) => a.digest.localeCompare(b.digest))
        .filter((i) => i.claimType === kind && ruleSources(r, options.sources).includes(i.source));
      if (!matching.length) return undefined;
      inputs.push(...matching);
      return matching.map((i) => i.statement as JsonObject);
    };
    const scalar = (kind: string): number | boolean | undefined => {
      const values = get(kind);
      if (values?.length !== 1) return undefined;
      const value = values[0]?.value;
      return typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))
        ? value
        : undefined;
    };
    let value: number | boolean | undefined;
    const qualifiers: JsonObject = {};
    const p = r.params;
    if ("inputs" in p) {
      const values = p.conditions
        ? p.conditions.map((c) => {
            const claims = get(c.input);
            if (claims?.length !== 1) return undefined;
            const v = claims[0]?.value;
            if (c.operator === "not-in")
              return (
                Array.isArray(v) && v.every((item) => !(c.value as string[]).includes(String(item)))
              );
            if (typeof v === "number" && typeof c.value === "number")
              return c.operator === "gte"
                ? v >= c.value
                : c.operator === "lte"
                  ? v <= c.value
                  : v === c.value;
            return c.operator === "eq" ? v === c.value : undefined;
          })
        : p.inputs.map(scalar);
      if (values.every((v) => typeof v === "boolean"))
        value = r.template === "all-of" ? values.every(Boolean) : values.some(Boolean);
    } else if ("numerator" in p) {
      const n = scalar(p.numerator),
        d = scalar(p.denominator);
      if (typeof n === "number" && typeof d === "number" && d !== 0) value = n / d;
    } else if ("values" in p) {
      const values = get(p.input);
      if (values?.length === 1) value = p.values.some((v) => v === values[0]?.value);
    } else if ("operator" in p) {
      const aggregateValues = p.aggregate ? get(p.input)?.map((c) => c.value) : undefined;
      const numbers = aggregateValues?.every((v) => typeof v === "number")
        ? (aggregateValues as number[])
        : undefined;
      const a =
          p.aggregate && numbers?.length
            ? p.aggregate === "count"
              ? numbers.length
              : p.aggregate === "sum"
                ? sum(numbers)
                : p.aggregate === "min"
                  ? Math.min(...numbers)
                  : Math.max(...numbers)
            : scalar(p.input),
        b = p.value ?? (p.compareWith ? scalar(p.compareWith) : undefined);
      if (typeof a === "number" && typeof b === "number")
        value = { lt: a < b, lte: a <= b, eq: a === b, gte: a >= b, gt: a > b }[p.operator];
    } else {
      const statements = get(p.input);
      const allRows = statements?.flatMap(ruleInputRows);
      const rows =
        "months" in p
          ? allRows
          : statements?.flatMap((statement) => ruleInputRecords(statement, r));
      const numeric =
        r.template === "count" ? undefined : rows?.map((row) => ruleInputValue(row, p.field));
      const currency = new Set(statements?.map((s) => s.currency).filter((c) => c !== undefined));
      const dates = rows?.map((row) =>
        row && typeof row === "object" && !Array.isArray(row)
          ? String((row as Record<string, unknown>).month)
          : "",
      );
      const orderedMonths = dates?.sort();
      const ordered = orderedMonths?.map(monthIndex);
      const consecutive = ordered?.every(
        (m, i) => Number.isFinite(m) && (i === 0 || m === (ordered[i - 1] as number) + 1),
      );
      const bounded =
        !p.period ||
        (!!ordered?.length &&
          ordered[0] === monthIndex(p.period.start) &&
          ordered.at(-1) === monthIndex(p.period.end));
      let complete = false;
      if ("months" in p) complete = !!consecutive && numeric?.length === p.months && bounded;
      else {
        const completeness = get(p.completeness);
        const start = periodTime(p.period.start);
        const end = periodTime(p.period.end, true);
        complete =
          !!completeness?.some(
            (s) =>
              s.complete === true &&
              s.forClaim === p.input &&
              digestOf(s.period) === digestOf(p.period),
          ) &&
          start !== undefined &&
          end !== undefined &&
          start <= end &&
          !!allRows?.every((row) => periodTime(timeOf(row)) !== undefined);
      }
      if (
        complete &&
        currency.size <= 1 &&
        (r.template === "count"
          ? rows !== undefined
          : numeric?.every((v) => typeof v === "number" && Number.isFinite(v)))
      ) {
        const ns = numeric as number[];
        if (r.template === "count") value = rows?.length;
        else if (r.template === "min") value = Math.min(...ns);
        else if (r.template === "max") value = Math.max(...ns);
        else value = sum(ns) * ("months" in p ? 12 / p.months : 1);
        // The annualised figure keeps the reporting interval and currency of its inputs.
        const [first] = orderedMonths ?? [];
        const last = orderedMonths?.at(-1);
        if ("months" in p && first !== undefined && last !== undefined) {
          qualifiers.period = { start: first, end: last };
          const [code] = currency;
          if (
            currency.size === 1 &&
            typeof code === "string" &&
            statements?.every((s) => s.currency === code)
          )
            qualifiers.currency = code;
        }
      }
    }
    seen.delete(r.id);
    if (
      value === undefined ||
      (typeof value === "number" && !Number.isFinite(value)) ||
      !inputs.length
    )
      return { ok: false, reason: "completeness-not-established" };
    const unique = [...new Map(inputs.map((input) => [input.digest, input])).values()].sort(
      (a, b) => a.digest.localeCompare(b.digest),
    );
    if (unique.some((i) => !ruleSources(r, options.sources).includes(i.source)))
      return { ok: false, reason: "completeness-not-established" };
    if (new Set(unique.map((i) => i.statement?.currency).filter((c) => c !== undefined)).size > 1)
      return { ok: false, reason: "completeness-not-established" };
    if (unique.some((i) => !i.terms && i.admittedPurpose !== purpose))
      return { ok: false, reason: "purpose-not-permitted" };
    const current = profileVersion(options.configuration, "usage-control") === "0.2";
    for (const i of unique) {
      const terms = evaluateDerivationTerms(
        i.terms,
        {
          agent: deriver,
          party: options.party,
          action: "use",
          target: i.id,
          purpose,
          at,
          admittedAt: i.admittedAt,
          ...(current
            ? { aggregateCount: distinctSubjects(unique.map((item) => item.subject)) }
            : { count: unique.length }),
        },
        unique.length,
        options.configuration,
      );
      if (terms.verdict !== "pass") {
        const reason = terms.reason;
        if (
          current &&
          (reason === "missing-context" ||
            reason === "unsupported-term" ||
            reason === "indeterminate-policy" ||
            reason === "terms-not-acceptable")
        )
          return { ok: false, reason };
        return { ok: false, reason: "purpose-not-permitted" };
      }
    }
    if (assurance === "by-source" && unique.some((i) => i.source !== deriver))
      return { ok: false, reason: "deriver-not-accepted" };
    let inherited: { target: string; terms: ContextItem["terms"] | null }[];
    try {
      inherited = unique.map((i) => ({
        target: i.id,
        terms:
          current && i.terms ? termsForForwarding(i.terms, i.admittedAt ?? "") : (i.terms ?? null),
      }));
    } catch {
      return { ok: false, reason: "terms-not-acceptable" };
    }
    const terms = {
      policy: { id: `urn:derived-terms:${digestOf(unique.map((i) => i.digest)).slice(8)}` },
      inherited,
    };
    const oldest = unique
      .map(
        (i) =>
          i.asOf ??
          (i.statement
            ? claimTime(
                StatementQualityNode.from(
                  i.statement as unknown as import("../gates/quality.js").QualityClaim,
                ),
              )
            : undefined) ??
          "",
      )
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    if (!oldest || !Number.isFinite(Date.parse(oldest)))
      return { ok: false, reason: "completeness-not-established" };
    const statement: JsonObject = {
      id: `urn:derived:${digestOf({ rule: r, inputs: unique.map((i) => i.digest), subject, value }).slice(8)}`,
      issuer: deriver,
      ...((): JsonObject => {
        const expiries = unique
          .map((i) => i.statement?.validUntil)
          .filter((v): v is string => typeof v === "string")
          .sort((a, b) => Date.parse(a) - Date.parse(b));
        return expiries[0] ? { validUntil: expiries[0] } : {};
      })(),
      subject,
      claimType: r.output,
      value,
      ...qualifiers,
      method: "derived",
      asOf: oldest ?? at,
      terms: terms as unknown as JsonObject,
      derivation: {
        rule: r.id,
        ruleDigest: digestOf(r),
        params: r.params as unknown as JsonObject,
        chain,
        inputs: unique.map((i) => ({
          id: i.id,
          digest: i.digest,
          issuer: i.source,
          claimType: i.claimType,
          method: i.method ?? "unknown",
          asOf:
            i.asOf ??
            (i.statement
              ? claimTime(
                  StatementQualityNode.from(
                    i.statement as unknown as import("../gates/quality.js").QualityClaim,
                  ),
                )
              : undefined) ??
            at,
          period: i.statement?.period ?? null,
          currency: i.statement?.currency ?? null,
          validUntil: i.statement?.validUntil ?? null,
        })),
        assurance,
        deriver,
        at: options.recordAt ?? at,
        outputDigest: digestOf(value),
        basis: unique.map((i) => i.method ?? "unknown"),
      },
    };
    return { ok: true, statement, inputs: unique };
  };
  return evaluate(options.rule, 1);
}
/**
 * IE-7 (PR 886 review M1): an annualised statement states the reporting period it covers and,
 * when its inputs share a currency, that currency. A statement that drops either, or names a
 * currency its inputs do not share, is not the figure the rule computed, whatever its assurance.
 */
function qualifiersHold(
  rule: DerivationRule,
  qualifiers: { readonly period: unknown; readonly currency: unknown },
  inputCurrencies: readonly unknown[],
): boolean {
  if (rule.template !== "annualise-consecutive-months") return true;
  if (!period.safeParse(qualifiers.period).success) return false;
  const [code] = inputCurrencies;
  return typeof code === "string" && inputCurrencies.every((currency) => currency === code)
    ? qualifiers.currency === code
    : qualifiers.currency === undefined;
}

export function verifyDerivation(
  statement: JsonObject,
  options: Omit<Parameters<typeof evaluateRule>[0], "rule" | "deriver" | "assurance">,
): DerivedResult {
  const d = statement.derivation;
  if (!d || typeof d !== "object" || Array.isArray(d))
    return { ok: false, reason: "derivation-not-verified" };
  const rule = options.rules.find(
    (r) => r.id === d.rule && digestOf(r) === d.ruleDigest && r.output === statement.claimType,
  );
  if (!rule) return { ok: false, reason: "rule-not-accepted" };
  if (d.assurance !== "recomputed" && d.assurance !== "by-source" && d.assurance !== "attested")
    return { ok: false, reason: "derivation-not-verified" };
  if (
    statement.method !== "derived" ||
    digestOf(d.params) !== digestOf(rule.params) ||
    !Number.isFinite(Date.parse(String(d.at))) ||
    Date.parse(String(d.at)) > Date.parse(options.at) ||
    (typeof statement.value !== "number" && typeof statement.value !== "boolean") ||
    ["threshold", "all-of", "any-of", "membership"].includes(rule.template) !==
      (typeof statement.value === "boolean")
  )
    return { ok: false, reason: "derivation-not-verified" };
  if (statement.issuer !== d.deriver)
    return {
      ok: false,
      reason: d.assurance === "by-source" ? "deriver-not-accepted" : "derivation-not-verified",
    };
  if (!rule.assurances.includes(d.assurance)) return { ok: false, reason: "rule-not-accepted" };
  if (
    !Array.isArray(d.inputs) ||
    !d.inputs.length ||
    d.inputs.some(
      (i) =>
        !i ||
        typeof i !== "object" ||
        Array.isArray(i) ||
        typeof i.id !== "string" ||
        typeof i.digest !== "string" ||
        typeof i.issuer !== "string" ||
        typeof i.claimType !== "string" ||
        typeof i.method !== "string" ||
        !Number.isFinite(Date.parse(String(i.asOf))),
    )
  )
    return { ok: false, reason: "derivation-not-verified" };
  const inputRecords = d.inputs as JsonObject[];
  const expiry = inputRecords
    .map((input) => input.validUntil)
    .filter((v): v is string => typeof v === "string")
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  if (statement.validUntil !== expiry) return { ok: false, reason: "derivation-not-verified" };
  const oldest = inputRecords
    .map((input) => String(input.asOf))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  if (
    statement.asOf !== oldest ||
    digestOf(d.basis) !== digestOf(inputRecords.map((input) => input.method))
  )
    return { ok: false, reason: "derivation-not-verified" };
  const leaves = (r: DerivationRule): string[] =>
    ruleInputs(r).flatMap((kind) => {
      const dependency = ruleDependency(options.rules, kind);
      return dependency ? leaves(dependency) : [kind];
    });
  validateRules(options.rules);
  const declared = new Set(leaves(rule));
  if (d.inputs.some((input) => !declared.has(String((input as JsonObject).claimType))))
    return { ok: false, reason: "derivation-not-verified" };
  // Checked after who may derive, so a refused deriver keeps its own reason.
  const qualified = () =>
    qualifiersHold(
      rule,
      { period: statement.period, currency: statement.currency },
      (d.inputs as JsonObject[]).map((input) => input.currency),
    );
  if (d.assurance === "attested") {
    if (
      !options.attestedDerivers?.some(
        (a) =>
          a.deriver === d.deriver && a.rule === rule.id && a.purposes.includes(options.purpose),
      )
    )
      return { ok: false, reason: "source-not-authoritative" };
    return digestOf(statement.value) === d.outputDigest && qualified()
      ? { ok: true, statement, inputs: [] }
      : { ok: false, reason: "derivation-not-verified" };
  }
  if (d.assurance === "by-source") {
    if (
      statement.issuer !== d.deriver ||
      !ruleSources(rule, options.sources).includes(String(statement.issuer)) ||
      !Array.isArray(d.inputs) ||
      !d.inputs.length ||
      d.inputs.some(
        (i) => !i || typeof i !== "object" || Array.isArray(i) || i.issuer !== statement.issuer,
      )
    )
      return { ok: false, reason: "deriver-not-accepted" };
    return digestOf(statement.value) === d.outputDigest && qualified()
      ? { ok: true, statement, inputs: [] }
      : { ok: false, reason: "derivation-not-verified" };
  }
  const result = evaluateRule({
    ...options,
    rule: rule.id,
    deriver: String(statement.issuer),
    assurance: "recomputed",
    recordAt: String(d.at),
  });
  if (!result.ok) return result;
  const expected = result.statement.derivation as JsonObject;
  return digestOf(statement.value) === d.outputDigest &&
    d.outputDigest === expected.outputDigest &&
    digestOf(d.inputs) === digestOf(expected.inputs) &&
    digestOf(d.chain) === digestOf(expected.chain) &&
    digestOf(statement.terms) === digestOf(result.statement.terms) &&
    digestOf(statement.currency ?? null) === digestOf(result.statement.currency ?? null) &&
    digestOf(statement.period ?? null) === digestOf(result.statement.period ?? null) &&
    statement.asOf === result.statement.asOf
    ? { ok: true, statement, inputs: result.inputs }
    : { ok: false, reason: "derivation-not-verified" };
}
