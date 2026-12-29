// AUTHORED-BY Claude Opus 5.6
/**
 * What the agent may do, in groups a person thinks in. Every line comes from asking the same
 * evaluator that decides real requests, for every combination the signed rules can tell apart:
 * action, account used, recipient, cost and time. A rule whose conditions can't be asked about
 * here still gets a line, so nothing in the permissions goes unmentioned.
 */
import type { Constraint, Mandate, Rule } from "@jeswr/agent-mandate";
import { AGENT, evaluateIntent, solidOdrlEngine } from "@jeswr/agent-mandate/verify";
import type { Account } from "@jeswr/agent-model";
import { accountBinding, providerName } from "./accounts";
import { formatMoney } from "./approval-details";
import { personByHash } from "./demo-people";
import { formatDate, formatWhen } from "./format";
import { memoryCategoryLabel, memoryScope } from "./mandate-rules";

export type PermissionMode = "auto" | "ask" | "never";
/** Stands for every account or recipient the permissions and the person's accounts don't name. */
export const ANYTHING_ELSE = "urn:agent-permission-summary:anything-else";

export interface PermissionLine {
  mode: PermissionMode;
  text: string;
  /** What the line was read from. Absent when the rule's conditions can't be asked about here. */
  scope?: {
    action: string;
    /** Set when the line covers only the one item its rule names. */
    target?: string;
    from: readonly string[];
    to: readonly string[];
    costs: readonly number[];
  };
}
export interface PermissionSummary {
  /** Why these permissions give the agent nothing at all, when that is so. */
  problem?: string;
  auto: PermissionLine[];
  ask: PermissionLine[];
  never: PermissionLine[];
  limits: string[];
}

const RECIPIENT = `${AGENT}recipientSet`;
const BINDING = `${AGENT}binding`;
const COST = `${AGENT}costExceeds`;
const NAMED = ["eq", "neq", "isAnyOf", "isNoneOf", "isAllOf"];
const XSD = "http://www.w3.org/2001/XMLSchema#";
const MAX_VALUES = 8;
const ACTIONS: Record<
  string,
  { base: string; free: string; paid: string; from: string; to: string }
> = {
  SendMessage: {
    base: "Send messages",
    free: "Send messages that cost nothing",
    paid: "Send messages that cost money",
    from: "from",
    to: "to",
  },
  BookAppointment: {
    base: "Book appointments",
    free: "Book free appointments",
    paid: "Book anything that costs money",
    from: "through",
    to: "with",
  },
  Remember: {
    base: "Remember things about you",
    free: "Remember things about you at no cost",
    paid: "Remember things about you at a cost",
    from: "through",
    to: "involving",
  },
  Transfer: {
    base: "Move money",
    free: "Move money at no cost",
    paid: "Move money",
    from: "from",
    to: "to",
  },
  Sign: {
    base: "Sign documents",
    free: "Sign documents at no cost",
    paid: "Sign documents that cost money",
    from: "through",
    to: "for",
  },
};
const wording = (action: string) =>
  ACTIONS[action.startsWith(AGENT) ? action.slice(AGENT.length) : ""] ??
  (() => {
    const base = `Something else (“${action.split(/[/#:]/).at(-1)}”)`;
    return { base, free: base, paid: base, from: "through", to: "involving" };
  })();

const values = (constraint: Constraint): unknown[] =>
  Array.isArray(constraint.rightOperand) ? constraint.rightOperand : [constraint.rightOperand];
const unique = <T>(items: readonly T[]) => [...new Set(items)];
const list = (items: readonly string[]) =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(items);

interface HeldRule {
  mode: PermissionMode;
  rule: Rule;
  /** Conditions that this screen can't ask the evaluator about, in words. */
  terms: string[];
}
/** Every rule in the permissions, with what it does when it applies. */
export function heldRules(m: Mandate): HeldRule[] {
  const held = (
    mode: PermissionMode,
    rules: readonly Rule[] | undefined,
    policy: Partial<Mandate["autonomous"]> = {},
  ) =>
    (rules ?? []).map((rule) => ({
      mode,
      rule,
      terms: [
        ...([policy.assignee, rule.assignee].some((who) => who !== undefined && who !== m.subject)
          ? ["Only for a different agent"]
          : []),
        ...(policy.obligations?.length || rule.duties?.length
          ? ["Only once something else has been done first"]
          : []),
        ...(policy.profile !== undefined || (policy.conflict ?? "prohibit") !== "prohibit"
          ? ["Only under terms this app doesn't know"]
          : []),
      ],
    }));
  return [
    ...held("auto", m.autonomous.permissions, m.autonomous),
    ...held("ask", m.withApproval.permissions, m.withApproval),
    ...held("never", m.prohibitions),
    ...held("never", m.autonomous.prohibitions, m.autonomous),
    ...held("never", m.withApproval.prohibitions, m.withApproval),
  ];
}

interface Outcome {
  mode: PermissionMode;
  /** Every moment the answer changes, in order, and what it becomes. */
  changes: readonly { at: number; mode: PermissionMode }[];
  /** Answers that hold for a single instant only, which only the exact rules spell out. */
  odd: readonly PermissionMode[];
}
const PROBLEMS: Record<string, string> = {
  "mandate-invalid": "These permissions can't be used.",
  "mandate-expired": "These permissions have ended, so your agent can't do anything.",
  "mandate-not-yet-valid":
    "These permissions haven't started, so your agent can't do anything yet.",
};

export async function permissionSummary(
  m: Mandate,
  accounts: readonly Account[],
  now = new Date(),
  engine = solidOdrlEngine,
): Promise<PermissionSummary> {
  const summary: PermissionSummary = {
    auto: [],
    ask: [],
    never: [],
    limits: permissionLimits(m, now.getTime()),
  };
  const evaluate = async (
    action: string,
    target: string,
    from: string,
    to: string,
    cost: number,
    at: number,
  ) =>
    evaluateIntent(
      m,
      {
        agent: m.subject,
        action,
        target,
        at: new Date(at).toISOString(),
        attributes: { [BINDING]: from, [RECIPIENT]: to, [COST]: cost },
      },
      engine,
    );
  const usable = await evaluate(ANYTHING_ELSE, m.subject, "", "", 0, now.getTime());
  if (usable.decision === "refuse-all")
    return { ...summary, problem: PROBLEMS[usable.reason] as string };

  const rules = heldRules(m);
  const own = accounts.filter((a) => a.channelHandleHash);
  const bindings = unique(accounts.map(accountBinding));
  /** Whether anything it does by itself could cost money. */
  let spends = false;
  const add = (line: PermissionLine) => {
    if (!summary[line.mode].some((other) => other.text === line.text))
      summary[line.mode].push(line);
  };
  for (const action of unique([
    ...Object.keys(ACTIONS).map((name) => `${AGENT}${name}`),
    ...rules.map(({ rule }) => rule.action),
  ])) {
    // General ODRL actions cover one another ("use" covers "read"), so consider those together.
    const relevant = rules.filter(({ rule }) =>
      action.startsWith(AGENT) ? rule.action === action : !rule.action.startsWith(AGENT),
    );
    const constraints = relevant.flatMap(({ rule }) => rule.constraints ?? []);
    const named = (operand: string) =>
      unique(
        constraints.filter((c) => c.leftOperand === operand).flatMap((c) => values(c).map(String)),
      );
    const froms = unique([...bindings, ...named(BINDING), ANYTHING_ELSE]);
    const tos = unique([
      ...own.map((a) => a.channelHandleHash as string),
      ...named(RECIPIENT),
      ANYTHING_ELSE,
    ]);
    const thresholds = named(COST)
      .map(Number)
      .filter((value) => Number.isFinite(value) && value >= 0)
      .sort((a, b) => a - b);
    const costs = costPoints(thresholds.slice(0, MAX_VALUES));
    const moments = named("dateTime")
      .map((value) => Date.parse(value))
      .filter((at) => at > now.getTime() && at < Date.parse(m.validUntil))
      .sort((a, b) => a - b);
    const probed = moments.slice(0, MAX_VALUES);
    // A rule on one item, such as "allow similar", applies nowhere else.
    const targets = unique(relevant.flatMap(({ rule }) => rule.target ?? []));
    // Values no rule mentions are all treated alike, so one question answers for all of them.
    // That only holds for named values: "comes before gmail" sorts every value differently.
    const ordered = constraints.some(
      (c) => [BINDING, RECIPIENT].includes(c.leftOperand) && !NAMED.includes(c.operator),
    );
    const mentioned = new Set([...named(BINDING), ...named(RECIPIENT)]);
    const answers = new Map<string, Promise<Outcome>>();
    const outcome = (
      target: string | undefined,
      from: string,
      to: string,
      cost: number,
    ): Promise<Outcome> => {
      const probeFrom = ordered || mentioned.has(from) ? from : ANYTHING_ELSE;
      const probeTo = ordered || mentioned.has(to) ? to : ANYTHING_ELSE;
      const key = JSON.stringify([target, probeFrom, probeTo, cost]);
      const known = answers.get(key);
      if (known) return known;
      const ask = async (at: number): Promise<PermissionMode> => {
        const { decision } = await evaluate(
          action,
          target ?? ANYTHING_ELSE,
          probeFrom,
          probeTo,
          cost,
          at,
        );
        return decision === "permit" ? "auto" : decision === "prohibited" ? "never" : "ask";
      };
      const answer = (async (): Promise<Outcome> => {
        const mode = await ask(now.getTime());
        const changes: Outcome["changes"][number][] = [];
        const odd: PermissionMode[] = [];
        for (const at of probed) {
          const before = changes.at(-1)?.mode ?? mode;
          // Either side of the moment, because "until" may or may not include it.
          const [then, after] = [await ask(at), await ask(at + 1)];
          if (then !== before && then !== after) odd.push(then);
          if (after !== before) changes.push({ at, mode: after });
        }
        return { mode, changes, odd };
      })();
      answers.set(key, answer);
      return answer;
    };

    for (const target of [undefined, ...targets.slice(0, MAX_VALUES)]) {
      // One entry for each answer over a run of costs, holding the pairs it is true for.
      const groups = new Map<
        string,
        { outcome: Outcome; costs: number[]; pairs: Map<string, string[]> }
      >();
      for (const to of tos)
        for (const from of froms) {
          const runs: { outcome: Outcome; costs: number[] }[] = [];
          for (const cost of costs) {
            const found = await outcome(target, from, to, cost);
            const last = runs.at(-1);
            if (last && JSON.stringify(last.outcome) === JSON.stringify(found))
              last.costs.push(cost);
            else runs.push({ outcome: found, costs: [cost] });
          }
          for (const run of runs) {
            // Say what a rule on one item changes, not what is true without it.
            if (
              target !== undefined &&
              (
                await Promise.all(run.costs.map((cost) => outcome(undefined, from, to, cost)))
              ).every((plain) => JSON.stringify(plain) === JSON.stringify(run.outcome))
            )
              continue;
            const key = JSON.stringify(run);
            const group = groups.get(key) ?? { ...run, pairs: new Map<string, string[]>() };
            group.pairs.set(to, [...(group.pairs.get(to) ?? []), from]);
            groups.set(key, group);
          }
        }
      for (const group of groups.values()) {
        // Recipients reached from the same accounts share a line.
        const shared = new Map<string, { from: string[]; to: string[] }>();
        for (const [to, reached] of group.pairs) {
          const key = JSON.stringify(reached);
          const entry = shared.get(key) ?? { from: reached, to: [] };
          entry.to.push(to);
          shared.set(key, entry);
        }
        for (const { from, to } of shared.values()) {
          const { mode, changes, odd } = group.outcome;
          // The list closes with "anything not listed here asks you first".
          const onlyLater = from.every((value) => value === ANYTHING_ELSE);
          if (mode === "ask" && !changes.length && !odd.length && onlyLater && froms.length > 1)
            continue;
          const words = wording(action);
          const sender = fromPhrase(from, froms, accounts);
          const receiver =
            toPhrase(to, tos, own) || (action === `${AGENT}SendMessage` ? "anyone" : "");
          const when = (at: number) => formatWhen(at, now.getTime());
          const text = [
            costPhrase(words, group.costs, costs, thresholds, m.currency),
            sender && `${words.from} ${sender}`,
            receiver && `${words.to} ${receiver}`,
            target !== undefined && "for one particular task you chose",
          ]
            .filter(Boolean)
            .join(" ");
          const scope = {
            action,
            ...(target === undefined ? {} : { target }),
            from,
            to,
            costs: group.costs,
          };
          add({
            mode,
            text: [
              text,
              ...changes.map(({ at, mode: next }) => `until ${when(at)}, ${THEN[next]}`),
            ].join(" "),
            scope,
          });
          // What it will do by itself later belongs with what it does by itself, too.
          if (mode !== "auto")
            changes.forEach((change, index) => {
              const end = changes[index + 1];
              if (change.mode === "auto")
                add({
                  mode: "auto",
                  text: `${text} from ${when(change.at)}${end ? ` until ${when(end.at)}` : ""}`,
                  scope,
                });
            });
          for (const instant of odd) add({ mode: instant, text: otherCases(action) });
          // With no cost in the rules, one question stands for every cost.
          if ([mode, ...changes.map((change) => change.mode)].includes("auto"))
            spends ||= costs.length === 1 || group.costs.some((cost) => cost > 0);
        }
      }
    }
    for (const { mode, rule, terms } of relevant) {
      const known = (rule.constraints ?? []).every((c) =>
        c.datatype !== undefined && !c.datatype.startsWith(XSD)
          ? false
          : c.leftOperand === COST
            ? values(c).every((value) => costs.includes(Number(value)))
            : c.leftOperand === "dateTime"
              ? values(c).every(
                  (value) => !moments.slice(MAX_VALUES).includes(Date.parse(String(value))),
                )
              : [BINDING, RECIPIENT].includes(c.leftOperand) && NAMED.includes(c.operator),
      );
      const targeted =
        rule.target === undefined || targets.slice(0, MAX_VALUES).includes(rule.target);
      if (!known || !targeted || terms.length) {
        add({ mode, text: otherCases(action) });
        spends ||= mode === "auto";
      }
    }
  }
  return { ...summary, limits: permissionLimits(m, now.getTime(), spends) };
}
const otherCases = (action: string) =>
  `${wording(action).base}, in some other cases that only the exact rules spell out`;
const THEN: Record<PermissionMode, string> = {
  auto: "then does it by itself",
  ask: "then asks you first",
  never: "then never",
};

/** A cost at each threshold, one between each pair, and one above them all. */
function costPoints(thresholds: readonly number[]): number[] {
  const points = [0];
  let previous = 0;
  for (const threshold of thresholds) {
    if (threshold > previous) points.push((previous + threshold) / 2, threshold);
    previous = threshold;
  }
  if (thresholds.length) points.push(previous + 1);
  return points;
}
function costPhrase(
  words: ReturnType<typeof wording>,
  run: readonly number[],
  all: readonly number[],
  thresholds: readonly number[],
  currency = "GBP",
): string {
  const low = run[0] as number;
  const high = run.at(-1) as number;
  const top = high === all.at(-1);
  if (low === 0 && top) return words.base;
  const money = (value: number) => formatMoney(value, currency);
  const below = [...thresholds].reverse().find((value) => value < low) ?? 0;
  const above = thresholds.find((value) => value > high) as number;
  const exact = thresholds.includes(low);
  if (high === 0) return words.free;
  if (low > 0 && !exact && below === 0 && top) return words.paid;
  const lower =
    exact && low > 0 ? `at least ${money(low)}` : below > 0 ? `more than ${money(below)}` : "";
  const upper = top
    ? ""
    : thresholds.includes(high)
      ? `up to ${money(high)}`
      : `less than ${money(above)}`;
  return low === high && exact
    ? `${words.base} costing exactly ${money(low)}`
    : `${words.base} costing ${[lower, upper].filter(Boolean).join(" and ")}`;
}
function fromPhrase(
  from: readonly string[],
  all: readonly string[],
  accounts: readonly Account[],
): string {
  const label = (bindings: readonly string[]) =>
    list(
      bindings.flatMap((binding) => {
        const labels = accounts
          .filter((a) => accountBinding(a) === binding)
          .map((a) => a.label ?? `your ${providerName(a.provider)} account`);
        return labels.length ? unique(labels) : [providerName(binding)];
      }),
    );
  const known = from.filter((value) => value !== ANYTHING_ELSE);
  const missing = all.filter((value) => value !== ANYTHING_ELSE && !from.includes(value));
  if (from.includes(ANYTHING_ELSE))
    return !missing.length
      ? ""
      : known.length
        ? `any account except ${label(missing)}`
        : "any account you add later";
  return label(known);
}
function toPhrase(to: readonly string[], all: readonly string[], own: readonly Account[]): string {
  const hashes = unique(own.map((a) => a.channelHandleHash as string));
  const chosen = all.filter((value) => value !== ANYTHING_ELSE && !hashes.includes(value));
  const describe = (recipients: readonly string[]) => {
    const mine = hashes.filter((value) => recipients.includes(value));
    const others = chosen.filter((value) => recipients.includes(value)).length;
    const names = own
      .filter((a) => mine.includes(a.channelHandleHash as string))
      .map((a) => `“${a.label ?? providerName(a.provider)}”`);
    // An account in the pod can have been saved by any app, so this never says whose it is.
    return list([
      ...(mine.length
        ? [
            mine.length === hashes.length && mine.length > 1
              ? "the accounts saved in your pod"
              : mine.length > 1
                ? `the accounts saved as ${list(names)}`
                : `the account saved as ${list(names)}`,
          ]
        : []),
      ...(others
        ? [
            others < chosen.length
              ? `${others} of the people you chose`
              : others === 1
                ? "1 person you chose"
                : `${others} people you chose`,
          ]
        : []),
    ]);
  };
  if (!to.includes(ANYTHING_ELSE)) return describe(to);
  const missing = all.filter((value) => !to.includes(value));
  if (!missing.length) return "";
  return !chosen.length && missing.length === hashes.length
    ? "anyone except the accounts saved in your pod"
    : `anyone except ${describe(missing)}`;
}

/** The limits, end date and memory choice, which hold whatever the lines above say. */
export function permissionLimits(m: Mandate, now = Date.now(), spends = true): string[] {
  const held = (operand: string) =>
    m.limits.filter((limit) => limit.leftOperand === `${AGENT}${operand}`);
  const limits = m.limits.map((limit) => {
    const amount = limit.rightOperand;
    const warning =
      limit.enforcement === "soft" ? " (a warning only: it doesn't stop your agent)" : "";
    const spend = (period: string) =>
      m.currency
        ? `Can spend up to ${formatMoney(amount, m.currency)} a ${period}${warning}`
        : // The executor can't count spend without a signed currency, so it refuses these actions.
          `The spending limit for each ${period} has no currency, so your agent won't act under it. Save these permissions again to fix this.`;
    switch (limit.leftOperand) {
      case `${AGENT}spendPerDay`:
        return spend("day");
      case `${AGENT}spendPerWeek`:
        return spend("week");
      case `${AGENT}sendsPerDay`:
        return `Can send up to ${amount} ${amount === 1 ? "message" : "messages"} a day${warning}`;
      case `${AGENT}perRecipientPerDay`:
        return `Can contact the same person up to ${amount} ${amount === 1 ? "time" : "times"} a day${warning}`;
      default:
        return "Has another limit that only the exact rules spell out";
    }
  });
  const unset = [
    ...(held("sendsPerDay").length ? [] : ["messages a day"]),
    ...(held("perRecipientPerDay").length ? [] : ["messages to the same person"]),
    // Nothing that costs money happens without the person, so there is no limit to miss.
    ...(!spends || held("spendPerDay").length || held("spendPerWeek").length ? [] : ["spending"]),
  ];
  return unique([
    ...limits,
    ...(unset.length ? [`No limit is set on ${list(unset)}`] : []),
    `Memory it may use: ${memoryScope(m).map(memoryCategoryLabel).join(", ") || "none"}`,
    `These permissions end on ${formatDate(m.validUntil, now)}`,
  ]);
}

export interface ExactRule {
  mode: PermissionMode;
  action: string;
  conditions: string[];
}
const OPERATORS: Record<string, string> = {
  eq: "is",
  neq: "is not",
  isAnyOf: "is one of",
  isNoneOf: "is not one of",
  isAllOf: "includes all of",
  lt: "is before or below",
  lteq: "is at most",
  gt: "is after or above",
  gteq: "is at least",
};
/** Each signed rule in turn, with nothing merged or left out. */
export function exactRules(
  m: Mandate,
  accounts: readonly Account[],
  now = Date.now(),
): ExactRule[] {
  const describe = (c: Constraint) => {
    const [name, show]: [string, (value: unknown) => string] =
      c.leftOperand === RECIPIENT
        ? [
            "The recipient",
            (value) =>
              accounts.find((a) => a.channelHandleHash === value)?.label ??
              // An address is signed in a form nobody can read back; only the demo's are known.
              personByHash(String(value))?.name ??
              `a person recorded as ${String(value)
                .replace(/^sha256:/, "")
                .slice(0, 8)}`,
          ]
        : c.leftOperand === BINDING
          ? ["The account's service", (value) => providerName(String(value))]
          : c.leftOperand === COST
            ? ["The cost", (value) => formatMoney(Number(value), m.currency ?? "GBP")]
            : c.leftOperand === "dateTime"
              ? ["The time", (value) => formatWhen(String(value), now)]
              : [`“${c.leftOperand.split(/[/#]/).at(-1)}”`, String];
    if (c.leftOperand === COST && c.operator === "gt" && Number(c.rightOperand) === 0)
      return "It costs more than nothing";
    return `${name} ${OPERATORS[c.operator] ?? c.operator} ${values(c).map(show).join(", ")}`;
  };
  return heldRules(m).map(({ mode, rule, terms }) => ({
    mode,
    action: wording(rule.action).base,
    conditions: [
      ...(rule.constraints ?? []).map(describe),
      ...(rule.target === undefined ? [] : ["Only for one particular item"]),
      ...terms,
    ],
  }));
}
