// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import type { Account, ActionProposal } from "@jeswr/agent-model";
import { proposalSentence, readablePreview } from "./approval-details";
import type { AuditEntry } from "./audit";
import { formatDay } from "./format";
import { resourceSlug } from "./paths";

type Kind = AuditEntry["record"]["type"];

/** What a person might look for in their agent's history. Every kind of entry is in one group. */
export const ACTIVITY_GROUPS = [
  { id: "received", label: "Messages it read", kinds: ["ingest"] },
  { id: "done", label: "Things it did", kinds: ["transmission", "receipt"] },
  { id: "approvals", label: "Requests and your answers", kinds: ["proposal", "approval-seen"] },
  {
    id: "permissions",
    label: "Permissions, stopping and resuming",
    kinds: ["decision", "gate-decision", "control", "mandate-change"],
  },
  { id: "personal", label: "Your saved information", kinds: ["personal-data-read"] },
  { id: "problems", label: "Problems", kinds: ["tamper-suspected"] },
  {
    id: "routine",
    label: "Behind the scenes",
    kinds: ["conversation", "model-call", "tool-call", "record-anchor", "ledger-checkpoint"],
  },
] as const satisfies readonly { id: string; label: string; kinds: readonly Kind[] }[];
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number]["id"];

export function activityGroup(entry: AuditEntry): ActivityGroup {
  const kind = entry.record.type;
  return ACTIVITY_GROUPS.find((group) => (group.kinds as readonly Kind[]).includes(kind))
    ?.id as ActivityGroup;
}

export interface ActivityContext {
  proposals: ReadonlyMap<string, ActionProposal>;
  accounts: readonly Account[];
}
const PAST: Record<string, string> = {
  Send: "Sent",
  Remember: "Remembered",
  Book: "Booked",
  Pay: "Paid",
  Connect: "Connected",
  Sign: "Signed",
};
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The request an entry is about: what it would do, and what it did once done. */
function request(entry: AuditEntry, { proposals, accounts }: ActivityContext) {
  const r = entry.record;
  if (r.type === "ledger-checkpoint") return undefined;
  const proposal = proposals.get(r.proposal ?? (r.type === "proposal" ? (r.id ?? "") : ""));
  if (!proposal) return undefined;
  const { title } = proposalSentence(proposal, accounts);
  const [verb = "", ...rest] = title.split(" ");
  const reply = /^Re:/i.test(readablePreview(proposal.renderedPreview, true).subject ?? "");
  const object = reply
    ? rest.join(" ").replace(/^(?:an email|a message)(?= to )/, "your reply")
    : rest.join(" ");
  // An action this app doesn't recognise keeps its own wording rather than a guessed tense.
  const past = PAST[verb];
  return { ask: lower(title), did: past ? `${past} ${object}` : undefined };
}

/** One entry as a sentence about the agent, naming the request when it is still on record. */
export function activitySentence(entry: AuditEntry, context: ActivityContext): string {
  const r = entry.record;
  const about = request(entry, context);
  switch (r.type) {
    case "ledger-checkpoint":
      return "Cleared older entries, as set on its computer";
    case "ingest": {
      const account = context.accounts.find(
        (a) => r.accountId !== undefined && resourceSlug(a.id) === r.accountId,
      );
      return `Read a new message${account?.label ? ` in ${account.label}` : ""}`;
    }
    case "proposal":
      if (r.reason === "expired") return "A request ran out of time";
      return about ? `Asked to ${about.ask}` : "Asked for your approval";
    case "decision": {
      const action = about ? `: ${about.ask}` : "";
      if (r.reason === "expired") return `A request ran out of time${action}`;
      if (r.decision === "prohibited" || r.decision === "refuse-all")
        return `Held back something your permissions don't allow${action}`;
      if (r.decision === "permit") return `Checked it was allowed${action}`;
      return `Checked your permissions${action}`;
    }
    case "approval-seen":
      if (r.reason === "expired") return "An approval ran out before it was used";
      return about ? `Got your answer about its request to ${about.ask}` : "Got your answer";
    case "transmission": {
      if (r.status === "sent")
        return `${about?.did ?? "Sent a message"}${r.approval ? ", which you approved" : r.mandate ? ", as your permissions allow" : ""}`;
      const what = about ? ` to ${about.ask}` : "";
      if (r.status === "attempting") return about ? `Started${what}` : "Started sending a message";
      if (r.status === "uncertain")
        return about
          ? `Tried${what}, but couldn't tell if it worked`
          : "Tried to send a message, but couldn't tell if it worked";
      if (r.status === "not-sent" || r.status === "refused")
        return about ? `Did not ${about.ask}` : "Did not send a message";
      return "Worked on sending a message";
    }
    case "receipt":
      return about?.did
        ? "Got confirmation that it went through"
        : "Got confirmation of something it did";
    case "control":
      return "Followed your instruction to stop, resume or change an account";
    case "mandate-change":
      return "Your permissions for it changed";
    case "gate-decision":
      if (r.direction === "in")
        return r.outcome === "refuse"
          ? "Turned away a message that failed its safety checks"
          : "Checked a message from another agent";
      return r.outcome === "stop"
        ? "Stopped a message that failed its safety checks"
        : "Checked a message before sending it";
    case "personal-data-read":
      return "Looked at information you have saved";
    case "tamper-suspected":
      return "Found something that didn't match its own records";
    case "conversation":
      return "Talked with you";
    case "model-call":
      return "Asked its AI model for help";
    case "tool-call":
      return "Used one of its tools";
    case "record-anchor":
      return "Sealed its history so later changes would show";
  }
}

export interface ActivityFilter {
  groups: readonly ActivityGroup[];
  accounts: readonly string[];
  /** Calendar days on the reader's own clock, as a date field gives them. */
  from: string;
  until: string;
}
export const NO_FILTER: ActivityFilter = { groups: [], accounts: [], from: "", until: "" };
export const filterCount = (filter: ActivityFilter) =>
  filter.groups.length + filter.accounts.length + (filter.from ? 1 : 0) + (filter.until ? 1 : 0);
export function filterActivity(
  entries: readonly AuditEntry[],
  { groups, accounts, from, until }: ActivityFilter,
): AuditEntry[] {
  const start = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
  const end = until ? new Date(`${until}T23:59:59.999`).getTime() : Infinity;
  return entries.filter((entry) => {
    const r = entry.record;
    const at = Date.parse(entry.at);
    return (
      (!groups.length || groups.includes(activityGroup(entry))) &&
      (!accounts.length ||
        (r.type !== "ledger-checkpoint" &&
          accounts.includes(r.accountId ?? r.terms?.accountId ?? ""))) &&
      at >= start &&
      at <= end
    );
  });
}

/** Each entry with the day heading it opens, if it is the first one shown for that day. */
export function withDays(
  entries: readonly AuditEntry[],
  now = Date.now(),
): { entry: AuditEntry; day?: string }[] {
  let previous: string | undefined;
  return entries.map((entry) => {
    // The date in a timestamp is UTC. Compare local days, and only translate
    // the heading when it will be shown.
    const local = new Date(entry.at).toDateString();
    if (local === previous) return { entry };
    previous = local;
    return { entry, day: formatDay(entry.at, now) };
  });
}
