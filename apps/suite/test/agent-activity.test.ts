// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import type { ActionProposal } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { describe, expect, it, vi } from "vitest";
import {
  ACTIVITY_GROUPS,
  activityGroup,
  activitySentence,
  filterActivity,
  filterCount,
  NO_FILTER,
  withDays,
} from "../src/apps/agent/lib/activity";
import type { AuditEntry } from "../src/apps/agent/lib/audit";
import * as dates from "../src/apps/agent/lib/format";

const AT = "2026-11-03T12:00:00.000Z";
const entry = (record: Record<string, unknown>, at = AT, seq = 1): AuditEntry =>
  ({ seq, at, prev: "sha-256:0", hash: "sha-256:1", record }) as unknown as AuditEntry;
const gmail = {
  ...exampleRecords.account,
  id: "https://pod.example/agent/accounts/gmail.ttl",
  label: "Personal Gmail",
  provider: "gmail",
  channel: "email",
};
const proposal = (
  id: string,
  action: string,
  renderedPreview: string,
  amount = 0,
): ActionProposal => ({
  ...exampleRecords["action-proposal"],
  id,
  renderedPreview,
  intent: {
    ...exampleRecords["action-proposal"].intent,
    action,
    binding: "gmail",
    recipientHash: "sha256:someone",
    amount: { value: amount, currency: "GBP" },
    parameters: {},
  },
});
const context = {
  accounts: [gmail],
  proposals: new Map(
    [
      proposal("urn:reply", "send", "To: Dana Finch <d@example.test>\nSubject: Re: Lunch\n\nYes"),
      proposal("urn:new", "send", "To: Dana Finch <d@example.test>\nSubject: Lunch\n\nHi"),
      proposal("urn:odd", "urn:unfamiliar", ""),
    ].map((p) => [p.id, p]),
  ),
};
const say = (record: Record<string, unknown>) => activitySentence(entry(record), context);

describe("activity sentences", () => {
  it.each([
    [{ type: "ledger-checkpoint" }, "Cleared older entries, as set on its computer"],
    [{ type: "ingest", accountId: "gmail" }, "Read a new message in Personal Gmail"],
    [{ type: "ingest", accountId: "gone" }, "Read a new message"],
    [{ type: "ingest" }, "Read a new message"],
    [{ type: "proposal", id: "urn:new" }, "Asked to send an email to Dana Finch"],
    [{ type: "proposal", id: "urn:gone" }, "Asked for your approval"],
    [{ type: "proposal" }, "Asked for your approval"],
    [{ type: "proposal", reason: "expired", id: "urn:new" }, "A request ran out of time"],
    [
      { type: "decision", decision: "permit", proposal: "urn:new" },
      "Checked it was allowed: send an email to Dana Finch",
    ],
    [
      { type: "decision", decision: "prohibited" },
      "Held back something your permissions don't allow",
    ],
    [
      { type: "decision", decision: "refuse-all" },
      "Held back something your permissions don't allow",
    ],
    [{ type: "decision", decision: "confirm-required" }, "Checked your permissions"],
    [{ type: "decision", reason: "expired" }, "A request ran out of time"],
    [
      { type: "approval-seen", proposal: "urn:new" },
      "Got your answer about its request to send an email to Dana Finch",
    ],
    [{ type: "approval-seen" }, "Got your answer"],
    [{ type: "approval-seen", reason: "expired" }, "An approval ran out before it was used"],
    [
      { type: "transmission", status: "sent", proposal: "urn:reply", approval: "urn:a" },
      "Sent your reply to Dana Finch, which you approved",
    ],
    [
      { type: "transmission", status: "sent", proposal: "urn:new", mandate: "urn:m" },
      "Sent an email to Dana Finch, as your permissions allow",
    ],
    [{ type: "transmission", status: "sent" }, "Sent a message"],
    [{ type: "transmission", status: "sent", proposal: "urn:odd" }, "Sent a message"],
    [
      { type: "transmission", status: "attempting", proposal: "urn:new" },
      "Started to send an email to Dana Finch",
    ],
    [{ type: "transmission", status: "attempting" }, "Started sending a message"],
    [
      { type: "transmission", status: "uncertain", proposal: "urn:new" },
      "Tried to send an email to Dana Finch, but couldn't tell if it worked",
    ],
    [
      { type: "transmission", status: "uncertain" },
      "Tried to send a message, but couldn't tell if it worked",
    ],
    [
      { type: "transmission", status: "refused", proposal: "urn:new" },
      "Did not send an email to Dana Finch",
    ],
    [{ type: "transmission", status: "not-sent" }, "Did not send a message"],
    [{ type: "transmission" }, "Worked on sending a message"],
    [{ type: "receipt", proposal: "urn:new" }, "Got confirmation that it went through"],
    [{ type: "receipt" }, "Got confirmation of something it did"],
    [{ type: "control" }, "Followed your instruction to stop, resume or change an account"],
    [{ type: "mandate-change" }, "Your permissions for it changed"],
    [
      { type: "gate-decision", direction: "in", outcome: "refuse" },
      "Turned away a message that failed its safety checks",
    ],
    [
      { type: "gate-decision", direction: "in", outcome: "pass" },
      "Checked a message from another agent",
    ],
    [
      { type: "gate-decision", direction: "out", outcome: "stop" },
      "Stopped a message that failed its safety checks",
    ],
    [
      { type: "gate-decision", direction: "out", outcome: "pass" },
      "Checked a message before sending it",
    ],
    [{ type: "personal-data-read" }, "Looked at information you have saved"],
    [{ type: "tamper-suspected" }, "Found something that didn't match its own records"],
    [{ type: "conversation" }, "Talked with you"],
    [{ type: "model-call" }, "Asked its AI model for help"],
    [{ type: "tool-call" }, "Used one of its tools"],
    [{ type: "record-anchor" }, "Sealed its history so later changes would show"],
  ])("%j", (record, sentence) => expect(say(record)).toBe(sentence));
  it("names an account only when it has a name", () => {
    const { label: _label, ...unnamed } = gmail;
    expect(
      activitySentence(entry({ type: "ingest", accountId: "gmail" }), {
        ...context,
        accounts: [unnamed],
      }),
    ).toBe("Read a new message");
  });
});

describe("filtering", () => {
  const entries = [
    entry({ type: "ingest", accountId: "gmail" }, "2026-11-01T12:00:00.000Z", 1),
    entry(
      { type: "transmission", status: "sent", terms: { accountId: "matrix" } },
      "2026-11-02T12:00:00.000Z",
      2,
    ),
    entry({ type: "control" }, "2026-11-03T12:00:00.000Z", 3),
    entry({ type: "ledger-checkpoint" }, "2026-11-04T12:00:00.000Z", 4),
  ];
  const seqs = (filter: Partial<typeof NO_FILTER>) =>
    filterActivity(entries, { ...NO_FILTER, ...filter }).map((e) => e.seq);
  it("puts each kind of entry in exactly one group", () => {
    const kinds = ACTIVITY_GROUPS.flatMap((group) => group.kinds as readonly string[]);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const e of entries) expect(activityGroup(e)).toBeDefined();
  });
  it("shows everything until something is chosen", () => {
    expect(seqs({})).toEqual([1, 2, 3, 4]);
    expect(filterCount(NO_FILTER)).toBe(0);
  });
  it("narrows by kind, account and the reader's own calendar days, both ends included", () => {
    expect(seqs({ groups: ["received", "routine"] })).toEqual([1, 4]);
    expect(seqs({ accounts: ["gmail"] })).toEqual([1]);
    expect(seqs({ accounts: ["matrix"] })).toEqual([2]);
    expect(seqs({ from: "2026-11-02", until: "2026-11-03" })).toEqual([2, 3]);
    expect(
      filterCount({
        groups: ["received"],
        accounts: ["gmail"],
        from: "2026-11-02",
        until: "2026-11-03",
      }),
    ).toBe(4);
  });
  it("formats just two headings for 5,000 entries spanning local midnight", () => {
    const heading = vi.spyOn(dates, "formatDay");
    try {
      const entries = Array.from({ length: 5000 }, (_, seq) =>
        entry({ type: "ingest" }, new Date(2026, 10, 4, 0, 0, 2500 - seq).toISOString(), seq),
      );
      const rows = withDays(entries, new Date(2026, 10, 4, 12).getTime());
      expect(rows.filter(({ day }) => day).map(({ day }) => day)).toEqual(["Today", "Yesterday"]);
      expect(heading).toHaveBeenCalledTimes(2);
    } finally {
      heading.mockRestore();
    }
  });
  it("opens each day once", () => {
    const now = Date.parse("2026-11-04T13:00:00.000Z");
    const later = entry({ type: "control" }, "2026-11-04T12:30:00.000Z", 5);
    expect(
      withDays([later, ...entries.toReversed()], now).map(({ entry, day }) => [entry.seq, day]),
    ).toEqual([
      [5, "Today"],
      [4, undefined],
      [3, "Yesterday"],
      [2, expect.stringContaining("2 Nov")],
      [1, expect.stringContaining("1 Nov")],
    ]);
  });
});
