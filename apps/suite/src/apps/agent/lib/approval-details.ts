// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { Mandate } from "@jeswr/agent-mandate";
import { type Approval, readApprovalClaims } from "@jeswr/agent-mandate/approval";
import { AGENT, evaluateIntent, solidOdrlEngine } from "@jeswr/agent-mandate/verify";
import type { Account, ActionProposal, Transmission } from "@jeswr/agent-model";
import { accountBinding, providerName } from "./accounts";
import type { AgentClient } from "./client";
import { actionNames, proposalIntent } from "./mandate-rules";
import type { ProfileSession } from "./profile";
import { PROPOSAL_STATE_LABELS, type Problem, proposalCardState } from "./proposal-state";
import { type DisplayApproval, readApprovals } from "./readers";
import type { AgentStatus } from "./status";
import { createAgentVerifier } from "./verify";

/** Presentation aliases only: signed action names always reach the evaluator unchanged. */
export function approvalKind(action: string): string {
  const name = action.startsWith(AGENT) ? action.slice(AGENT.length) : action;
  return (
    new Map([
      ["SendMessage", "send"],
      ["send", "send"],
      ["BookAppointment", "book"],
      ["book", "book"],
      ["Transfer", "pay"],
      ["pay", "pay"],
      ["Remember", "remember"],
      ["remember", "remember"],
      ["Connect", "connect"],
      ["connect", "connect"],
      ["Sign", "sign"],
      ["sign", "sign"],
    ]).get(name) ?? "Another action"
  );
}

const WHEN: Record<AgentStatus["state"], string | undefined> = {
  running: "within a minute",
  paused: "after its break",
  stopped: "once it is resumed",
  offline: "once it is running again",
  unknown: undefined,
};
/** What decides when an approval is acted on. Undefined is what this screen doesn't know. */
export interface Outlook {
  agent: AgentStatus["state"];
  /** The owner stopped the agent here, so the owner can resume it here. */
  ownerHalted: boolean;
  /** Whether the agent has permissions at this moment. */
  permitted: boolean | undefined;
  /** The accounts with the owner's own changes applied. */
  accounts: readonly Account[] | undefined;
}
/** What is approved: something to remember, or an action through one of the accounts. */
export type ApprovedSubject = "memory" | Pick<ActionProposal["intent"], "action" | "binding">;
/**
 * What an approved request shows until the agent acts on it, and where to put right what stands in
 * the way. It says when only if everything that is needed for it is known to be there.
 */
export function approvedNote(
  subject: ApprovedSubject,
  { agent, permitted, accounts }: Outlook,
  overdue = false,
): { text: string; fix?: "permissions" | "accounts" | "resume" } {
  const kind = subject === "memory" ? "remember" : approvalKind(subject.action);
  const [doing, done] =
    kind === "send" ? ["send", "sent"] : kind === "remember" ? ["save", "saved"] : ["do", "done"];
  if (permitted === false)
    return {
      text: `Approved, but your agent has no permissions, so it can't ${kind === "remember" ? "use this yet" : `${doing} it`}.`,
      fix: "permissions",
    };
  // Something to remember goes through no account.
  const through =
    subject === "memory" || kind === "remember"
      ? undefined
      : accounts?.filter((account) => accountBinding(account) === subject.binding);
  const connected = through?.filter(({ bindingState }) => bindingState === "connected");
  if (through?.length && !connected?.length) {
    const name = through.length === 1 ? through[0]?.label : undefined;
    return {
      text: `Approved, but ${name ?? "the account it uses"} isn't connected, so your agent can't ${doing} it.`,
      fix: "accounts",
    };
  }
  if (kind === "send" && connected?.length && !connected.some((a) => a.restrictions.send))
    return {
      text: `Approved, but sending is switched off for ${connected[0]?.label ?? "the account it uses"}, so your agent can't send it.`,
      fix: "accounts",
    };
  const known = permitted && (kind === "remember" || through?.length);
  if (overdue && agent === "running" && known)
    return {
      text: "Approved, but your agent hasn't acted on it. Its copy may differ from the one shown here. You can still decline it.",
    };
  const when = known || agent !== "running" ? WHEN[agent] : undefined;
  if (!when) return { text: `Approved. Your agent hasn't ${done} it yet.` };
  return {
    text: `Approved. Your agent will ${doing} it ${when}.`,
    ...(agent === "stopped" ? { fix: "resume" as const } : {}),
  };
}
/** Why an approved request didn't go through, as far as the agent's own record says. */
export function failureLabel(action: string, problem: Problem | undefined): string {
  const send = approvalKind(action) === "send";
  switch (problem) {
    case "not-sent":
      return send
        ? "Not sent. Your agent tried, but it didn't go through."
        : "Not done. Your agent tried, but it didn't work.";
    case "refused":
      return `Not ${send ? "sent" : "done"}. Your agent's last check before ${send ? "sending" : "doing"} it said no.`;
    case "uncertain":
      return send
        ? "Your agent tried to send it, but can't tell whether it arrived. Check before you send it again."
        : "Your agent tried, but can't tell whether it worked. Check before you ask for it again.";
    default:
      return PROPOSAL_STATE_LABELS.failed;
  }
}

/** Split styling from the stored preview without reconstructing or trimming any text. */
export function previewParts(preview: string) {
  const withoutFinalNewline = preview.replace(/\r?\n$/, "");
  const lineStart = withoutFinalNewline.lastIndexOf("\n") + 1;
  const lastLine = withoutFinalNewline.slice(lineStart);
  const start =
    lastLine.includes("Sent by ") && lastLine.includes("https://jeswr.org/agent")
      ? lineStart
      : preview.length;
  return { text: preview.slice(0, start), footer: preview.slice(start) };
}

/** The fixed headings the agent's computer puts in a preview (agent-channels, agent-executor). */
const GATE_HEADING = "What the gate decided:\n";
const DESTINATION_HEADING = "Where it is sent:\n";
const SIGNED_HEADING = "Signed message sent to the recipient's agent:\n";
const HUMAN_HEADING = "\n\nWhat the recipient sees:\n";

export interface ReadablePreview {
  /** Email headers, only when the message goes by email. */
  to?: string;
  subject?: string;
  /** Where a chat message is delivered, as `label: value` lines. */
  destination: string[];
  /** What the agent's own checks said about sending it, such as what it reveals. */
  gate?: string;
  /** The words the recipient reads. */
  text: string;
  footer: string;
  /** Part of the stored preview isn't in the fields above, so the exact text must be offered. */
  partial: boolean;
}
/**
 * Lay a stored preview out the way a person reads a message. Any shape this doesn't recognise is
 * returned whole as `text`. Headers are read for email only, so the first line of a chat message
 * can never pose as its recipient.
 */
export function readablePreview(preview: string, email: boolean): ReadablePreview {
  const whole = { ...previewParts(preview), destination: [], partial: false };
  let rest = preview;
  let partial = false;
  let gate: { gate?: string } = {};
  if (rest.startsWith(GATE_HEADING)) {
    const end = rest.indexOf("\n\n");
    if (end < 0) return whole;
    gate = { gate: rest.slice(GATE_HEADING.length, end) };
    rest = rest.slice(end + 2);
    partial = true;
  }
  let destination: string[] = [];
  if (rest.startsWith(DESTINATION_HEADING)) {
    const end = rest.indexOf("\n\n");
    if (end < 0) return whole;
    destination = rest.slice(DESTINATION_HEADING.length, end).split("\n");
    rest = rest.slice(end + 2);
  }
  if (rest.startsWith(SIGNED_HEADING)) {
    const end = rest.indexOf(HUMAN_HEADING);
    if (end < 0) return whole;
    rest = rest.slice(end + HUMAN_HEADING.length);
    partial = true;
  }
  const headers: { to?: string; subject?: string } = {};
  const block = email ? /^(?:(?:To|Subject): .*\r?\n)+(?:\r?\n|$)/.exec(rest)?.[0] : undefined;
  if (block) {
    for (const line of block.trimEnd().split(/\r?\n/)) {
      const key = line.startsWith("To: ") ? "to" : "subject";
      // Two recipients or subjects are ambiguous: show the text as it was stored.
      if (headers[key] !== undefined) return whole;
      headers[key] = line.slice(line.indexOf(": ") + 2);
    }
    rest = rest.slice(block.length);
  }
  return { ...headers, ...gate, destination, ...previewParts(rest), partial };
}

const GATE_LABELS: Record<string, string> = {
  recipient: "Goes to agent",
  onBehalfOf: "Acting for",
  operation: "Asks it to",
  purpose: "Reason given",
  text: "Signed words",
};
/** Identifiers and fingerprints, which stay with the exact text one step away. */
const GATE_DETAILS = ["kind", "contentDigests", "inReplyTo", "approvalRule"];
/**
 * What the agent's own check says is released, as labels and values. The check is written either
 * in words or as fields (apps/agent-daemon, `summarizeGateDecision`). Anything unfamiliar is shown
 * as it stands, so nothing it says can go unseen.
 */
export function gateFacts({
  gate,
  text,
}: Pick<ReadablePreview, "gate" | "text">): [string, string][] {
  if (!gate) return [];
  let fields: unknown;
  try {
    fields = JSON.parse(gate);
  } catch {
    // Written in words.
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    return [["Your agent's check", gate]];
  return Object.entries(fields).flatMap(([key, value]): [string, string][] => {
    // Words that differ from the message shown beside them have to be seen.
    if (GATE_DETAILS.includes(key) || (key === "text" && value === text.trimEnd())) return [];
    return [
      [
        Object.hasOwn(GATE_LABELS, key) ? (GATE_LABELS[key] as string) : key,
        typeof value === "string" ? value : JSON.stringify(value),
      ],
    ];
  });
}

const EMAIL_BINDINGS = ["gmail", "graph-mail", "email"];
/** Whether a proposal goes out as an email rather than a chat message. */
export function isEmailProposal(proposal: ActionProposal, accounts: readonly Account[]): boolean {
  const { binding } = proposal.intent;
  return (
    EMAIL_BINDINGS.includes(binding) ||
    accounts.some((a) => a.channel === "email" && accountBinding(a) === binding)
  );
}
export function formatMoney(value: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
}
const shorten = (text: string, limit = 90) =>
  [...text].length > limit
    ? `${[...text]
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`
    : text;
/** "I prefer afternoons" as the owner reads it back: "you prefer afternoons". */
function toSecondPerson(text: string): string {
  const words: Record<string, string> = {
    "i am": "you are",
    "i'm": "you're",
    "i was": "you were",
    i: "you",
    me: "you",
    my: "your",
    mine: "yours",
    myself: "yourself",
  };
  return text.replace(/\b(?:i am|i'm|i was|i|me|my|mine|myself)\b/gi, (match) =>
    // A lower-case "i" is more likely an initial or a list marker than the owner.
    match === "i" ? match : (words[match.toLowerCase()] as string),
  );
}
/** What remembering a fact means, said back to the owner. Words that don't read so are quoted. */
export function rememberSentence(text: string): ProposalSentence {
  const fact = text.trim().replace(/\.$/, "");
  const personal = /^(?:I|My|I'm)\b/.test(fact) && !/["“\n]/.test(fact) && fact.length <= 120;
  return personal
    ? { title: `Remember that ${toSecondPerson(fact)}`, detail: "" }
    : { title: "Remember something about you", detail: shorten(fact) };
}
export interface ProposalSentence {
  /** What will happen, as an instruction: "Send an email to Dana Finch". */
  title: string;
  /** The line beneath it: the subject, the account used and any cost. May be empty. */
  detail: string;
}
/**
 * Say what approving a proposal would do. The recipient is read from the email's own To line, or
 * else from a saved account whose address matches the signed terms, never from the agent's
 * summary of the request.
 */
export function proposalSentence(
  proposal: ActionProposal,
  accounts: readonly Account[] = [],
): ProposalSentence {
  const { action, amount, binding, parameters, recipientHash } = proposal.intent;
  const kind = approvalKind(action);
  const email = isEmailProposal(proposal, accounts);
  const preview = readablePreview(proposal.renderedPreview, email);
  const saved = accounts.find((a) => a.channelHandleHash === recipientHash);
  const name = preview.to && (/^"?([^"<]+?)"?\s*<[^<>]+>$/.exec(preview.to)?.[1] ?? preview.to);
  // Any app that can write to the pod can save an account there, so a match says what it is
  // saved as, never that it belongs to the owner, and the address itself is shown beside it.
  const recipient = name
    ? shorten(name, 60)
    : saved
      ? `the account saved as “${shorten(saved.label ?? providerName(saved.provider), 60)}”`
      : undefined;
  const summary =
    typeof parameters.summary === "string" ? shorten(parameters.summary.trim()) : undefined;
  const money = formatMoney(amount.value, amount.currency);
  const senders = accounts.filter((a) => accountBinding(a) === binding);
  const sender = (senders.length === 1 && senders[0]?.label) || providerName(binding);
  const cost = amount.value > 0 ? `Costs ${money}` : undefined;
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
  switch (kind) {
    case "send":
      return {
        title: `Send ${email ? "an email" : "a message"} to ${recipient ?? "someone outside your accounts"}`,
        detail: join(shorten(preview.subject ?? summary ?? ""), `From ${sender}`, cost),
      };
    case "remember": {
      const { title, detail } = rememberSentence(
        proposal.renderedPreview.replace(/^Remember:\s*/i, ""),
      );
      return { title, detail: join(detail || "For your agent's memory", cost) };
    }
    case "book":
      return {
        title: `Book an appointment${recipient ? ` with ${recipient}` : ""}`,
        detail: join(summary, cost),
      };
    case "pay":
      return {
        title: `Pay ${money} to ${recipient ?? "someone outside your accounts"}`,
        detail: summary ?? "",
      };
    case "connect":
      return { title: `Connect ${saved?.label ?? "an account"}`, detail: join(summary, cost) };
    case "sign":
      return { title: "Sign a document for you", detail: join(summary, cost) };
    default:
      return {
        title: "Do something this app doesn't recognise",
        detail: join(summary, cost),
      };
  }
}

export interface ApprovalExplanation {
  reason: string;
  rule: string;
  ruleDetails?: string;
}
const REASONS = {
  "mandate-invalid": "Your agent has no permissions it can use",
  "mandate-expired": "Your agent's permissions have expired",
  "mandate-not-yet-valid": "Your agent's permissions haven't started yet",
  "wrong-agent": "These permissions belong to another agent",
  prohibition: "Your permissions never allow this",
  indeterminate: "Your permissions don't clearly cover this",
  autonomous: "Your agent still asked you about this one",
  "owner-approval": "You asked to approve this kind of thing first",
  "no-matching-rule": "Your permissions don't let your agent do this by itself",
};

/** Explain the verified policy, never a rule label supplied by the proposal's author. */
export async function approvalExplanation(
  mandate: Mandate | undefined,
  proposal: ActionProposal,
  now = new Date(),
): Promise<ApprovalExplanation> {
  const intent = proposalIntent(proposal, mandate?.subject ?? "", now);
  const decision = await evaluateIntent(mandate, intent);
  const reason = REASONS[decision.reason];
  if (decision.reason !== "owner-approval") return { reason, rule: reason };
  // owner-approval is returned only for a present, valid policy.
  const policy = (mandate as Mandate).withApproval;
  const rules = policy.permissions as NonNullable<typeof policy.permissions>;
  try {
    const matches = (
      await Promise.all(
        rules.map(async (rule) =>
          (await solidOdrlEngine.evaluate({ ...policy, permissions: [rule] }, intent)).effect ===
          "permit"
            ? rule
            : undefined,
        ),
      )
    ).filter((rule) => rule !== undefined);
    if (matches.length) {
      const labels = matches.map(
        (rule) =>
          Object.entries(actionNames).find(
            ([action]) => rule.action === `${AGENT}${action}`,
          )?.[1] ?? "another action",
      );
      return {
        reason,
        rule: `Asks you first: ${[...new Set(labels)].join(", ")}`,
        ruleDetails: JSON.stringify({ policy: policy.id, rules: matches }, null, 2),
      };
    }
  } catch {
    // A rule-level engine failure must not prevent the queue from loading.
  }
  return { reason: REASONS.indeterminate, rule: REASONS.indeterminate };
}

/** Activity-only history: a verified refusal remains a refusal after its validity window. */
export function readApprovalHistory(client: AgentClient, session: ProfileSession) {
  const verifier = createAgentVerifier(session);
  return readApprovals(client, {
    ...verifier,
    async verifyApproval(document, claims) {
      const result = await verifier.verifyApproval(document, claims);
      if (typeof result === "object" && result.invalid === "expired") {
        // readApprovals has already parsed these same claims successfully.
        const approval = (await readApprovalClaims(document, claims.id)) as Approval;
        if (approval.decision === "deny") {
          // Reverify the signature and current owner key within the signed validity window.
          // The actionable queue continues to use the verifier's current-time checks.
          return createAgentVerifier(
            session,
            () => new Date(Date.parse(approval.expires) - 1),
          ).verifyApproval(document, claims);
        }
      }
      return result;
    },
  });
}

export interface EarlierRequest {
  proposal: ActionProposal;
  outcome: "done" | "declined" | "lapsed" | "not-done" | "unsure";
  at: string;
}
/**
 * Requests that need nothing more from the person, newest first. Read from the requests and what
 * was decided and done about them, not written to the activity log by this app. "Lapsed" says
 * that nothing happened, so it needs complete evidence.
 */
export function earlierRequests(
  proposals: readonly ActionProposal[],
  outbox: readonly Transmission[],
  approvals: readonly DisplayApproval[],
  now: number,
  complete: boolean,
): EarlierRequest[] {
  const latest = <T>(items: T[], at: (item: T) => string) =>
    items.sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)))[0];
  return proposals
    .flatMap((proposal): EarlierRequest[] => {
      const attempts = outbox.filter((tx) => tx.proposal === proposal.id);
      const sent = attempts.find((tx) => tx.status === "sent");
      if (sent) return [{ proposal, outcome: "done", at: sent.endedAt ?? sent.startedAt }];
      // A request that changed after it was declined is asking again.
      const denial = latest(
        approvals.filter(
          (a) =>
            a.approves === proposal.id &&
            a.verification === "verified" &&
            a.decision === "deny" &&
            a.termsDigest === proposal.intent.termsDigest,
        ),
        (a) => a.createdAt,
      );
      if (denial) return [{ proposal, outcome: "declined", at: denial.createdAt }];
      const lapsed = Date.parse(proposal.validUntil) <= now;
      const state = proposalCardState(proposal, approvals, outbox, now);
      const attempt = latest(attempts, (tx) => tx.startedAt);
      if (state === "sent") return [{ proposal, outcome: "done", at: proposal.createdAt }];
      if (state === "failed" || state === "denied")
        return [
          {
            proposal,
            outcome: attempt?.status === "uncertain" ? "unsure" : "not-done",
            at: attempt?.startedAt ?? proposal.createdAt,
          },
        ];
      return complete && lapsed && !attempt
        ? [{ proposal, outcome: "lapsed", at: proposal.validUntil }]
        : [];
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
