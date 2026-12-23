// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { accountBinding } from "./account-descriptors.js";
import type { Account, ControlStatement } from "./records.js";

type BindingFields = Pick<ControlStatement, "kind" | "bindingState" | "restrictions">;
const ACTIONS = ["read", "triage", "draft", "send"] as const;
/** Expiry for statements that only limit an account: they stand until the owner signs a later one. */
export const STANDING_EXPIRY = "9999-12-31T23:59:59.000Z";
/** Binding states in which the agent may not use the account at all. */
const isOff = (state: Account["bindingState"] | undefined) =>
  state === "disabled" || state === "none";

/** The fields of a SetBindingState that limit (or, with `limits` false, permit) an account. */
function fields<T extends BindingFields>(statement: T, limits: boolean): T | undefined {
  if (statement.kind !== "SetBindingState") return undefined;
  const { bindingState, restrictions, ...rest } = statement;
  const kept = ACTIONS.filter(
    (action) => restrictions?.[action] !== undefined && restrictions[action] !== limits,
  );
  const state = bindingState !== undefined && isOff(bindingState) === limits;
  if (!state && kept.length === 0) return undefined;
  return {
    ...rest,
    ...(state ? { bindingState } : {}),
    ...(kept.length > 0
      ? { restrictions: Object.fromEntries(kept.map((action) => [action, !limits])) }
      : {}),
  } as T;
}

/**
 * The part of a SetBindingState that only limits the account: a disabling state and the actions
 * it turns off. That part stands after the statement's expiry. Undefined when there is none.
 */
export function bindingLimits<T extends BindingFields>(statement: T): T | undefined {
  return fields(statement, true);
}

/**
 * Fold an append-only log of VERIFIED owner controls, starting with the account record.
 * The caller must verify signatures, owner attribution and acceptance before supplying
 * statements; this data-only fold does not establish authority.
 * Account targets isolate logs; omitted fields never overwrite another statement.
 *
 * Pass `at` (epoch milliseconds) to decide what holds at that time. A field that permits counts
 * only from its creation until its expiry and only for the account's own binding. A field that
 * limits counts as soon as it is known, whatever the signing device's clock said, and keeps
 * counting after its expiry until a later statement permits the same field. At equal instants
 * the limit wins. Without `at` every statement counts and the caller filters them.
 */
export function foldBindingControls(
  account: Account,
  statements: readonly ControlStatement[],
  at?: number,
): Account {
  const result = { ...account, restrictions: { ...account.restrictions } };
  const ordered = statements
    .filter((statement) => statement.kind === "SetBindingState" && statement.target === account.id)
    .flatMap((statement) => {
      if (at === undefined) return [{ statement, limits: false }];
      const permits =
        statement.binding === accountBinding(account) &&
        Date.parse(statement.createdAt) <= at &&
        Date.parse(statement.expires) > at &&
        fields(statement, false);
      const limits = fields(statement, true);
      return [
        ...(permits ? [{ statement: permits, limits: false }] : []),
        ...(limits ? [{ statement: limits, limits: true }] : []),
      ];
    })
    .toSorted(
      (a, b) =>
        compareInstants(a.statement.createdAt, b.statement.createdAt) ||
        Number(a.limits) - Number(b.limits) ||
        (a.statement.id < b.statement.id ? -1 : a.statement.id > b.statement.id ? 1 : 0),
    );
  for (const { statement } of ordered) {
    if (statement.bindingState !== undefined) result.bindingState = statement.bindingState;
    for (const field of ACTIONS) {
      const value = statement.restrictions?.[field];
      if (value !== undefined) result.restrictions[field] = value;
    }
  }
  return result;
}

/** Where an account's owner settings live, as the agent's host knows it. */
export interface AccountScope {
  /** The host's own account identifier. */
  readonly id: string;
  /** The transport binding in use, such as `gmail`. */
  readonly binding: string;
  /** The owner's account record. Its IRI is the target of the account's controls. */
  readonly record?: Account | undefined;
}

/**
 * What the owner lets the agent do with one account now, from VERIFIED owner statements
 * (including lapsed ones). A disconnected account allows nothing. Without a record, the host
 * can't say which account a statement is about, so a limit on any account of the same binding
 * applies.
 */
export function accountAccess(
  { id, binding, record }: AccountScope,
  statements: readonly ControlStatement[],
  at: number,
): Account["restrictions"] {
  const accounts: Account[] = record
    ? // "none" in the record is a setup observation; only the owner's own "none" turns it off.
      [record.bindingState === "none" ? { ...record, bindingState: "setup-required" } : record]
    : [
        ...new Set(
          statements
            .filter(
              (statement) =>
                statement.kind === "SetBindingState" &&
                (statement.binding === binding || statement.target === id),
            )
            .map((statement) => statement.target as string),
        ),
      ].map((target) => ({
        type: "account",
        id: target,
        channel: "account",
        provider: binding,
        bindingState: "connected",
        restrictions: { read: true, triage: true, draft: true, send: true },
      }));
  const settings = accounts.map((account) => foldBindingControls(account, statements, at));
  const allowed = (action: (typeof ACTIONS)[number]) =>
    settings.every((account) => !isOff(account.bindingState) && account.restrictions[action]);
  return {
    read: allowed("read"),
    triage: allowed("triage"),
    draft: allowed("draft"),
    send: allowed("send"),
  };
}

/** The newest SetBindingState for each account: whoever has read these has read the settings. */
export function latestBindingControls<
  T extends Pick<ControlStatement, "id" | "kind" | "target" | "createdAt">,
>(statements: readonly T[]): T[] {
  const latest = new Map<string, T>();
  for (const statement of statements) {
    if (statement.kind !== "SetBindingState" || statement.target === undefined) continue;
    const current = latest.get(statement.target);
    const order = current ? compareInstants(statement.createdAt, current.createdAt) : 1;
    if (!current || order > 0 || (order === 0 && statement.id > current.id))
      latest.set(statement.target, statement);
  }
  return [...latest.values()];
}

function compareInstants(a: string, b: string): number {
  return Date.parse(a) - Date.parse(b) || submillisecond(a) - submillisecond(b);
}

// The record schema preserves up to nanoseconds, beyond Date.parse's millisecond precision.
function submillisecond(instant: string): number {
  const fraction = /\.(\d+)/.exec(instant)?.[1] ?? "";
  return Number(fraction.padEnd(9, "0").slice(3));
}
