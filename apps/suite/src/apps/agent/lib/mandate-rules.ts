// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import type { Mandate } from "@jeswr/agent-mandate";
import {
  defaultMandate,
  limitConstraint,
  removePermission as reduce,
} from "@jeswr/agent-mandate/issue";
import { AGENT, evaluateIntent } from "@jeswr/agent-mandate/verify";
import type { Account, ActionProposal } from "@jeswr/agent-model";
import { z } from "zod";
import { accountBinding } from "./accounts";

export const DAY = 86400000;
export const MEMORY_CATEGORIES = [
  { id: "https://w3id.org/dpv/pd#Preference", label: "Preferences" },
  { id: "https://w3id.org/dpv/pd#Health", label: "Health" },
  { id: "https://w3id.org/dpv/pd#Financial", label: "Finances" },
] as const;
export const memoryScope = (m: Mandate): readonly string[] =>
  m.memoryScope ?? [MEMORY_CATEGORIES[0].id];
export const memoryCategoryLabel = (id: string): string =>
  MEMORY_CATEGORIES.find((category) => category.id === id)?.label ?? "Other saved information";
export const actionNames = {
  SendMessage: "send messages",
  BookAppointment: "book appointments",
  Remember: "remember information",
  Transfer: "move money",
  Sign: "sign documents",
};
export const editorSchema = z
  .object({
    bindings: z.array(z.string()).min(1, "Choose at least one account it may use"),
    recipients: z.array(z.string()).min(1, "Choose at least one account it may write to"),
    SendMessage: z.enum(["ask", "auto"]),
    BookAppointment: z.enum(["ask", "auto"]),
    Remember: z.enum(["ask", "auto"]),
    transfer: z.boolean(),
    sends: z.number().int().min(0).max(10000),
    perRecipient: z.number().int().min(0).max(1000),
    spend: z.number().finite().min(0).max(1000000),
    currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency"),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose an end date"),
    confirm: z.string(),
    memoryScope: z.array(z.enum(MEMORY_CATEGORIES.map((category) => category.id))),
  })
  .superRefine((v, ctx) => {
    const date = Date.parse(`${v.until}T23:59:59.999Z`);
    if (
      !Number.isFinite(date) ||
      new Date(date).toISOString().slice(0, 10) !== v.until ||
      date <= Date.now() ||
      date > Date.now() + 365 * DAY
    )
      ctx.addIssue({
        code: "custom",
        path: ["until"],
        message: "Choose a future date within one year",
      });
    if (
      (v.transfer ||
        (v.spend > 0 && [v.SendMessage, v.BookAppointment, v.Remember].includes("auto"))) &&
      v.confirm !== "CONFIRM"
    )
      ctx.addIssue({ code: "custom", path: ["confirm"], message: "Type CONFIRM to allow this" });
  });
export type EditorValues = z.infer<typeof editorSchema>;
export function editorDefaults(now = new Date(), current?: Mandate): EditorValues {
  return {
    bindings: [],
    recipients: [],
    SendMessage: "ask",
    BookAppointment: "ask",
    Remember: "ask",
    transfer: false,
    sends: 10,
    perRecipient: 3,
    spend: 0,
    currency: "GBP",
    until: new Date(now.getTime() + 30 * DAY).toISOString().slice(0, 10),
    confirm: "",
    memoryScope: current
      ? MEMORY_CATEGORIES.filter((category) => memoryScope(current).includes(category.id)).map(
          (category) => category.id,
        )
      : [MEMORY_CATEGORIES[0].id],
  };
}
export function testsTemplate(options: Parameters<typeof defaultMandate>[0]): Mandate {
  return defaultMandate(options);
}
export function buildEditorMandate(
  v: EditorValues,
  options: Parameters<typeof defaultMandate>[0],
): Mandate {
  const base = defaultMandate(options);
  const constraints = [
    {
      leftOperand: `${AGENT}recipientSet`,
      operator: "isAnyOf" as const,
      rightOperand: v.recipients,
    },
    { leftOperand: `${AGENT}binding`, operator: "isAnyOf" as const, rightOperand: v.bindings },
  ];
  const rules = Object.keys(actionNames)
    .filter((k) => k in v && k !== "Transfer" && k !== "Sign")
    .map((k) => ({
      type: "permission" as const,
      action: `${AGENT}${k}`,
      constraints: [
        ...constraints,
        ...(k === "BookAppointment"
          ? [
              {
                leftOperand: `${AGENT}costExceeds`,
                operator: "lteq" as const,
                rightOperand: v.spend,
              },
            ]
          : []),
      ],
    }));
  if (v.transfer) rules.push({ type: "permission", action: `${AGENT}Transfer`, constraints });
  return {
    ...base,
    // Signed with the agreement: the executor counts spend limits only in an authenticated currency.
    currency: v.currency,
    memoryScope: v.memoryScope,
    validUntil: new Date(`${v.until}T23:59:59.999Z`).toISOString(),
    autonomous: {
      ...base.autonomous,
      permissions: rules.filter((r) => v[r.action.slice(AGENT.length) as "SendMessage"] === "auto"),
    },
    withApproval: {
      ...base.withApproval,
      permissions: rules.filter((r) => v[r.action.slice(AGENT.length) as "SendMessage"] !== "auto"),
    },
    prohibitions: [
      ...base.prohibitions.filter(
        (r) =>
          !(v.transfer && r.action === `${AGENT}Transfer`) &&
          r.action !== `${AGENT}BookAppointment`,
      ),
      {
        type: "prohibition",
        action: `${AGENT}SendMessage`,
        constraints: [
          { leftOperand: `${AGENT}recipientSet`, operator: "isNoneOf", rightOperand: v.recipients },
        ],
      },
      {
        type: "prohibition",
        action: `${AGENT}BookAppointment`,
        constraints: [
          { leftOperand: `${AGENT}costExceeds`, operator: "gt", rightOperand: v.spend },
        ],
      },
    ],
    limits: [
      limitConstraint(`${AGENT}sendsPerDay`, v.sends, "hard"),
      limitConstraint(`${AGENT}perRecipientPerDay`, v.perRecipient, "hard"),
      limitConstraint(`${AGENT}spendPerDay`, v.spend, "hard"),
    ],
  };
}
/**
 * The recipients that signed permissions name, which the owner has therefore seen and chosen.
 * "Try it out" takes every account in the pod without showing them, so what it asks about doesn't
 * count. A review names people only when messages to everyone else are ruled out, as the form does.
 */
export function signedRecipients(m: Mandate | undefined): Set<string> {
  const named = m?.prohibitions.some(
    (rule) =>
      rule.action === `${AGENT}SendMessage` &&
      rule.constraints?.some(
        (c) => c.leftOperand === `${AGENT}recipientSet` && c.operator === "isNoneOf",
      ),
  );
  const chosen = named ? (m?.withApproval.permissions ?? []) : [];
  return new Set(
    [...(m?.autonomous.permissions ?? []), ...chosen]
      .flatMap((rule) => rule.constraints ?? [])
      .filter(
        (c) => c.leftOperand === `${AGENT}recipientSet` && ["eq", "isAnyOf"].includes(c.operator),
      )
      .flatMap((c) => [c.rightOperand].flat().map(String)),
  );
}
/**
 * The form's answers for permissions it made. Undefined when the current permissions hold anything
 * the form can't show, so that editing never drops a rule without saying so.
 */
export function editorValues(m: Mandate, now = new Date()): EditorValues | undefined {
  const auto = m.autonomous.permissions ?? [];
  const rules = [...auto, ...(m.withApproval.permissions ?? [])];
  const named = (operand: string) => {
    const value = rules[0]?.constraints?.find((c) => c.leftOperand === `${AGENT}${operand}`);
    return [value?.rightOperand ?? []].flat().map(String);
  };
  const limit = (operand: string) =>
    m.limits.find((l) => l.leftOperand === `${AGENT}${operand}`)?.rightOperand;
  const sends = limit("sendsPerDay");
  const perRecipient = limit("perRecipientPerDay");
  const spend = limit("spendPerDay");
  if (sends === undefined || perRecipient === undefined || spend === undefined) return undefined;
  const mode = (action: string) =>
    auto.some((rule) => rule.action === `${AGENT}${action}`) ? "auto" : "ask";
  const values: EditorValues = {
    ...editorDefaults(now, m),
    bindings: named("binding"),
    recipients: named("recipientSet"),
    SendMessage: mode("SendMessage"),
    BookAppointment: mode("BookAppointment"),
    Remember: mode("Remember"),
    transfer: rules.some((rule) => rule.action === `${AGENT}Transfer`),
    sends,
    perRecipient,
    spend,
    currency: m.currency ?? "",
    until: new Date(m.validUntil).toISOString().slice(0, 10),
  };
  const again = buildEditorMandate(values, {
    id: m.id,
    ownerWebId: m.subject,
    agentWebId: m.subject,
    // The form's own recipient conditions are what is compared; this only satisfies the template.
    recipientHashes: ["0".repeat(64)],
    now,
  });
  // A single value and a list of one are the same rule, as are no duties and an empty list.
  const rest = (rule: object) =>
    JSON.stringify(rule, (_key, value) =>
      Array.isArray(value) && value.length === 0 ? undefined : value,
    );
  const comparable = (held: Mandate) =>
    [
      held.autonomous.permissions,
      held.autonomous.prohibitions,
      held.autonomous.obligations,
      held.withApproval.permissions,
      held.withApproval.prohibitions,
      held.withApproval.obligations,
      held.prohibitions,
    ]
      .map((set) =>
        ((set ?? []) as Partial<Mandate["prohibitions"][number]>[])
          .map(({ type: _type, constraints = [], ...rule }) =>
            JSON.stringify([
              rest(rule),
              constraints
                .map((c) => {
                  const value = [c.rightOperand].flat().map(String).sort();
                  const operator = { isAnyOf: "eq", isNoneOf: "neq" }[c.operator as string];
                  return JSON.stringify([
                    c.leftOperand,
                    value.length === 1 ? (operator ?? c.operator) : c.operator,
                    value,
                  ]);
                })
                .sort(),
            ]),
          )
          .sort()
          .join("|"),
      )
      .concat(held.limits.map((l) => JSON.stringify([l.leftOperand, l.rightOperand])).sort());
  return JSON.stringify(comparable(m)) === JSON.stringify(comparable(again)) ? values : undefined;
}

export { reissueMandate } from "@jeswr/agent-mandate/issue";
/** Turn one rule off; the shared reduction lives in @jeswr/agent-mandate. */
export function removePermission(
  m: Mandate,
  set: "autonomous" | "withApproval",
  index: number,
  id: string,
  now = new Date(),
): Promise<Mandate> {
  return reduce(m, set, index, id, {
    knownActions: Object.keys(actionNames).map((action) => `${AGENT}${action}`),
    now,
  });
}

function accountIntent(m: Mandate, binding: string, recipient: Account, action: string, now: Date) {
  return {
    agent: m.subject,
    action,
    target: recipient.id,
    at: now.toISOString(),
    attributes: {
      [`${AGENT}binding`]: binding,
      [`${AGENT}recipientSet`]: recipient.channelHandleHash as string,
      [`${AGENT}costExceeds`]: 0,
    },
  };
}

/** Policy boundaries supplement the five-second clock, including short-lived allowances. */
export function mandateBoundaries(m: Mandate | undefined): number[] {
  if (!m) return [];
  return [
    Date.parse(m.validFrom),
    Date.parse(m.validUntil),
    ...[
      ...(m.autonomous.permissions ?? []),
      ...(m.withApproval.permissions ?? []),
      ...(m.autonomous.prohibitions ?? []),
      ...(m.withApproval.prohibitions ?? []),
      ...m.prohibitions,
    ]
      .flatMap((rule) => rule.constraints ?? [])
      .filter((constraint) => constraint.leftOperand === "dateTime")
      .flatMap((constraint) =>
        Array.isArray(constraint.rightOperand)
          ? constraint.rightOperand
          : [constraint.rightOperand],
      )
      .map((value) => Date.parse(String(value))),
  ];
}
export function proposalIntent(proposal: ActionProposal, agent: string, now = new Date()) {
  return {
    agent,
    action: proposal.intent.action,
    target: proposal.intent.target,
    at: now.toISOString(),
    attributes: {
      [`${AGENT}binding`]: proposal.intent.binding,
      [`${AGENT}recipientSet`]: proposal.intent.recipientHash,
      [`${AGENT}costExceeds`]: proposal.intent.amount.value,
    },
  };
}
export async function proposalBadge(
  m: Mandate | undefined,
  p: ActionProposal,
  now = new Date(),
): Promise<"Never" | "Allowed" | "Ask first"> {
  const decision = await evaluateIntent(m, proposalIntent(p, m?.subject ?? "", now));
  return decision.decision === "prohibited"
    ? "Never"
    : decision.decision === "permit"
      ? "Allowed"
      : "Ask first";
}
export function allowSimilar(m: Mandate, p: ActionProposal, id: string, now = new Date()): Mandate {
  const intent = proposalIntent(p, m.subject, now);
  return {
    ...m,
    id,
    validFrom: now.toISOString(),
    autonomous: {
      ...m.autonomous,
      id: `${id}/autonomous`,
      permissions: [
        ...(m.autonomous.permissions ?? []),
        {
          type: "permission",
          action: intent.action,
          target: intent.target,
          constraints: [
            { leftOperand: `${AGENT}binding`, operator: "eq", rightOperand: p.intent.binding },
            {
              leftOperand: `${AGENT}recipientSet`,
              operator: "eq",
              rightOperand: p.intent.recipientHash,
            },
            {
              leftOperand: `${AGENT}costExceeds`,
              operator: "lteq",
              rightOperand: p.intent.amount.value,
            },
            { leftOperand: "dateTime", operator: "gteq", rightOperand: now.toISOString() },
            {
              leftOperand: "dateTime",
              operator: "lt",
              rightOperand: new Date(now.getTime() + 7 * DAY).toISOString(),
            },
          ],
        },
      ],
    },
  };
}
/** Probe a real own-account recipient, never a value invented from a policy constraint. */
export async function mandateNamesBinding(
  m: Mandate | undefined,
  account: Account,
  now = new Date(),
): Promise<boolean> {
  if (!m || !account.channelHandleHash) return false;
  const decision = await evaluateIntent(
    m,
    accountIntent(m, accountBinding(account), account, `${AGENT}SendMessage`, now),
  );
  return decision.decision === "permit" || decision.reason === "owner-approval";
}

/** Confirm the proposed allowance actually grants this exact intent before offering/signing it. */
export async function canAllowSimilar(
  m: Mandate | undefined,
  p: ActionProposal,
  now = new Date(),
): Promise<boolean> {
  if (!m) return false;
  const candidate = allowSimilar(m, p, m.id, now);
  return (await evaluateIntent(candidate, proposalIntent(p, m.subject, now))).decision === "permit";
}
