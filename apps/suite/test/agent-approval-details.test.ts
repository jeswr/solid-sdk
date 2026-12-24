// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { Mandate } from "@jeswr/agent-mandate";
import { defaultMandate } from "@jeswr/agent-mandate/issue";
import { AGENT, solidOdrlEngine } from "@jeswr/agent-mandate/verify";
import type { ActionProposal } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountBinding } from "../src/apps/agent/lib/accounts";
import {
  approvalExplanation,
  approvalKind,
  approvedNote,
  earlierRequests,
  failureLabel,
  gateFacts,
  isEmailProposal,
  type Outlook,
  previewParts,
  proposalSentence,
  readablePreview,
} from "../src/apps/agent/lib/approval-details";
import type { DisplayApproval } from "../src/apps/agent/lib/readers";

const now = new Date("2026-11-01T12:00:00Z");
const proposal = {
  ...exampleRecords["action-proposal"],
  intent: {
    ...exampleRecords["action-proposal"].intent,
    action: `${AGENT}Remember`,
    recipientHash: `sha256:${"a".repeat(64)}`,
  },
};
const mandate = (): Mandate =>
  defaultMandate({
    id: "urn:permissions",
    ownerWebId: "https://owner.example/#me",
    agentWebId: "https://agent.example/#me",
    recipientHashes: [proposal.intent.recipientHash],
    now,
  });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each([
  ["SendMessage", "send"],
  ["BookAppointment", "book"],
  ["Transfer", "pay"],
  ["Remember", "remember"],
  ["Connect", "connect"],
  ["Sign", "sign"],
])("displays the canonical %s kind as %s without rewriting its signed action", (action, kind) => {
  expect(approvalKind(`${AGENT}${action}`)).toBe(kind);
  expect(approvalKind(kind)).toBe(kind);
});
it.each([
  "urn:unknown:action",
  "__proto__",
  "toString",
])("gives unknown action %s a plain label", (action) =>
  expect(approvalKind(action)).toBe("Another action"));
const mailbox = {
  ...exampleRecords.account,
  provider: "gmail",
  label: "Personal Gmail",
  bindingState: "connected" as const,
  restrictions: { read: true, triage: true, draft: true, send: true },
};
const outlook = (values: Partial<Outlook> = {}): Outlook => ({
  agent: "running",
  ownerHalted: false,
  permitted: true,
  accounts: [mailbox],
  ...values,
});
const by = (action: string) => ({ action, binding: accountBinding(mailbox) });
it.each([
  [`${AGENT}SendMessage`, "send"],
  ["send", "send"],
  [`${AGENT}Remember`, "save"],
  [`${AGENT}BookAppointment`, "do"],
  ["urn:unknown:action", "do"],
])("says what will happen once %s is approved", (action, verb) =>
  expect(approvedNote(by(action), outlook())).toEqual({
    text: `Approved. Your agent will ${verb} it within a minute.`,
  }));
it.each([
  ["paused", "Approved. Your agent will send it after its break.", "do", "save"],
  ["stopped", "Approved. Your agent will send it once it is resumed.", "do", "save"],
  ["offline", "Approved. Your agent will send it once it is running again.", "do", "save"],
  ["unknown", "Approved. Your agent hasn't sent it yet.", "done", "saved"],
] as const)("promises nothing soon from an agent that is %s", (agent, send, other, save) => {
  const now = outlook({ agent });
  expect(approvedNote(by("send"), now).text).toBe(send);
  expect(approvedNote(by("book"), now).text).toBe(send.replace(/send|sent/, other));
  // A memory waits for the agent just as an email does.
  expect(approvedNote("memory", now).text).toBe(send.replace(/send|sent/, save));
  expect(approvedNote("memory", now).fix).toBe(agent === "stopped" ? "resume" : undefined);
});
it("says an approval can't be acted on without permissions, and where to choose them", () => {
  for (const agent of ["running", "stopped", "offline"] as const) {
    const now = outlook({ agent, permitted: false });
    expect(approvedNote(by("send"), now)).toEqual({
      text: "Approved, but your agent has no permissions, so it can't send it.",
      fix: "permissions",
    });
    expect(approvedNote("memory", now)).toEqual({
      text: "Approved, but your agent has no permissions, so it can't use this yet.",
      fix: "permissions",
    });
  }
});
it("says when the account an approval needs is disconnected or may not send", () => {
  const off = { ...mailbox, bindingState: "disabled" as const };
  expect(approvedNote(by("send"), outlook({ accounts: [off] }))).toEqual({
    text: "Approved, but Personal Gmail isn't connected, so your agent can't send it.",
    fix: "accounts",
  });
  const { label: _, ...unnamed } = off;
  for (const accounts of [[unnamed], [off, { ...off, label: "Work Gmail" }]])
    expect(approvedNote(by("book"), outlook({ accounts })).text).toBe(
      "Approved, but the account it uses isn't connected, so your agent can't do it.",
    );
  // Another connected account through the same service is enough.
  expect(approvedNote(by("send"), outlook({ accounts: [off, mailbox] })).text).toContain(
    "within a minute",
  );
  const quiet = { ...mailbox, restrictions: { ...mailbox.restrictions, send: false } };
  expect(approvedNote(by("send"), outlook({ accounts: [quiet] }))).toEqual({
    text: "Approved, but sending is switched off for Personal Gmail, so your agent can't send it.",
    fix: "accounts",
  });
  const { label: __, ...quietUnnamed } = quiet;
  expect(approvedNote(by("send"), outlook({ accounts: [quietUnnamed] })).text).toContain(
    "switched off for the account it uses",
  );
  expect(approvedNote(by("book"), outlook({ accounts: [quiet] })).fix).toBeUndefined();
  // A memory goes through no account.
  expect(approvedNote("memory", outlook({ accounts: [off] })).text).toContain("within a minute");
});
it("doesn't say when while anything it needs is unknown", () => {
  for (const now of [
    outlook({ permitted: undefined }),
    outlook({ accounts: undefined }),
    outlook({ accounts: [] }),
  ])
    for (const overdue of [false, true])
      expect(approvedNote(by("send"), now, overdue)).toEqual({
        text: "Approved. Your agent hasn't sent it yet.",
      });
});
it("says when a running agent hasn't acted on an approval it should have by now", () => {
  expect(approvedNote(by("send"), outlook(), true).text).toContain("hasn't acted on it");
  expect(approvedNote(by("send"), outlook({ agent: "stopped" }), true).text).toContain(
    "once it is resumed",
  );
});
it("says why something didn't go through, as far as the record tells", () => {
  expect(failureLabel("send", "not-sent")).toBe(
    "Not sent. Your agent tried, but it didn't go through.",
  );
  expect(failureLabel("book", "not-sent")).toBe("Not done. Your agent tried, but it didn't work.");
  expect(failureLabel("send", "refused")).toBe(
    "Not sent. Your agent's last check before sending it said no.",
  );
  expect(failureLabel("book", "refused")).toBe(
    "Not done. Your agent's last check before doing it said no.",
  );
  expect(failureLabel("send", "uncertain")).toContain("can't tell whether it arrived");
  expect(failureLabel("book", "uncertain")).toContain("can't tell whether it worked");
  expect(failureLabel("send", undefined)).toBe("This didn't go through");
});
it.each([
  "",
  "Chat text\n  with whitespace and <script>literal markup</script>",
  "Subject: A\r\nTo: Alice\r\n\r\nFull body\r\n\r\n— Sent by an agent · https://jeswr.org/agent · spec: https://jeswr.org/agentic-web\r\n",
  "— Sent by an agent · https://jeswr.org/agent",
  "Body\n— Sent by an agent · https://jeswr.org/agent\n",
  "Body\nSent by a person",
  "Body\n— Sent by an agent · https://jeswr.org/agent\nThis is still the body",
])("preserves every preview character: %s", (text) => {
  const parts = previewParts(text);
  expect(parts.text + parts.footer).toBe(text);
  expect(parts.footer.length > 0).toBe(
    text.includes("https://jeswr.org/agent") && !text.endsWith("body"),
  );
});

describe("verified permission explanations", () => {
  it("identifies the matching approval rule, ignoring the proposal author's rule claim", async () => {
    const m = mandate();
    const rule = { type: "permission" as const, action: `${AGENT}Remember` };
    const explained = await approvalExplanation(
      {
        ...m,
        withApproval: {
          ...m.withApproval,
          permissions: [{ ...rule, action: `${AGENT}SendMessage` }, rule],
        },
      },
      {
        ...proposal,
        intent: { ...proposal.intent, parameters: { approvalRule: "Always allowed" } },
      },
      now,
    );
    expect(explained).toMatchObject({
      reason: "You asked to approve this kind of thing first",
      rule: "Asks you first: remember information",
    });
    expect(JSON.parse(explained.ruleDetails as string)).toEqual({
      policy: m.withApproval.id,
      rules: [rule],
    });
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(
      await approvalExplanation(
        { ...m, withApproval: { ...m.withApproval, permissions: [rule] } },
        proposal,
      ),
    ).toMatchObject({
      rule: "Asks you first: remember information",
    });
  });
  it.each([
    "throw",
    "empty",
  ])("falls back safely when per-rule evaluation is %s", async (failure) => {
    const base = mandate();
    const m: Mandate = {
      ...base,
      withApproval: {
        ...base.withApproval,
        permissions: [
          { type: "permission", action: `${AGENT}SendMessage` },
          { type: "permission", action: `${AGENT}Remember` },
        ],
      },
    };
    const evaluate = solidOdrlEngine.evaluate.bind(solidOdrlEngine);
    vi.spyOn(solidOdrlEngine, "evaluate").mockImplementation((policy, intent) => {
      if (policy.id === m.withApproval.id && policy.permissions?.length === 1) {
        if (failure === "throw") throw new Error("Rule evaluation failed");
        return { effect: "not-applicable" };
      }
      return evaluate(policy, intent);
    });
    expect(await approvalExplanation(m, proposal, now)).toEqual({
      reason: "Your permissions don't clearly cover this",
      rule: "Your permissions don't clearly cover this",
    });
  });
  it("uses the shared fallback wording for an action outside the editor", async () => {
    const m = mandate();
    const action = "use";
    expect(
      await approvalExplanation(
        {
          ...m,
          withApproval: {
            ...m.withApproval,
            permissions: [{ type: "permission", action }],
          },
        },
        { ...proposal, intent: { ...proposal.intent, action } },
        now,
      ),
    ).toMatchObject({
      rule: "Asks you first: another action",
    });
  });
  it("explains absent, expired, future, prohibited, indeterminate, autonomous and unmatched policies", async () => {
    const m = mandate();
    const allow = { type: "permission" as const, action: `${AGENT}Remember` };
    const cases: [Mandate | undefined, string][] = [
      [undefined, "Your agent has no permissions it can use"],
      [{ ...m, validUntil: now.toISOString() }, "Your agent's permissions have expired"],
      [
        { ...m, validFrom: new Date(now.getTime() + 1).toISOString() },
        "Your agent's permissions haven't started yet",
      ],
      [
        { ...m, prohibitions: [{ ...allow, type: "prohibition" }] },
        "Your permissions never allow this",
      ],
      [
        { ...m, withApproval: { ...m.withApproval, obligations: [{ action: "attribute" }] } },
        "Your permissions don't clearly cover this",
      ],
      [
        { ...m, autonomous: { ...m.autonomous, permissions: [allow] } },
        "Your agent still asked you about this one",
      ],
      [
        { ...m, withApproval: { id: "urn:ask" } },
        "Your permissions don't let your agent do this by itself",
      ],
    ];
    for (const [policy, reason] of cases)
      expect(await approvalExplanation(policy, proposal, now)).toEqual({ reason, rule: reason });
  });
});

describe("earlier requests", () => {
  const at = (offset: number) => new Date(now.getTime() + offset).toISOString();
  const open = { ...proposal, state: "proposed" as const, validUntil: at(1000) };
  const lapsed = { ...open, validUntil: at(-1) };
  const attempt = {
    ...exampleRecords.transmission,
    proposal: proposal.id,
    startedAt: at(-50),
    endedAt: at(-40),
  };
  const denial: DisplayApproval = {
    ...exampleRecords.approval,
    approves: proposal.id,
    termsDigest: proposal.intent.termsDigest,
    decision: "deny",
    verification: "verified",
    createdAt: at(-60),
    expires: at(-1),
  };
  const outcomes = (
    proposals: Parameters<typeof earlierRequests>[0],
    outbox: Parameters<typeof earlierRequests>[1] = [],
    approvals: Parameters<typeof earlierRequests>[2] = [],
    complete = true,
  ) =>
    earlierRequests(proposals, outbox, approvals, now.getTime(), complete).map(
      ({ proposal, outcome, at }) => [proposal.id, outcome, at],
    );
  it("leaves out anything still waiting", () => expect(outcomes([open])).toEqual([]));
  it("lists lapsed requests, newest first", () =>
    expect(outcomes([{ ...lapsed, id: "urn:older", validUntil: at(-100) }, lapsed])).toEqual([
      [proposal.id, "lapsed", at(-1)],
      ["urn:older", "lapsed", at(-100)],
    ]));
  it("only says nothing happened when everything could be read, and nothing was tried", () => {
    expect(outcomes([lapsed], [], [], false)).toEqual([]);
    expect(outcomes([lapsed], [{ ...attempt, status: "attempting" }])).toEqual([]);
  });
  it("says what was sent, even after the request lapsed or was declined", () => {
    expect(outcomes([lapsed], [{ ...attempt, status: "sent" }], [denial])).toEqual([
      [proposal.id, "done", at(-40)],
    ]);
    const { endedAt: _endedAt, ...unended } = attempt;
    expect(outcomes([open], [{ ...unended, status: "sent" }])).toEqual([
      [proposal.id, "done", at(-50)],
    ]);
  });
  it("tells a failure from an attempt that may have gone through, by the latest attempt", () => {
    const failed = { ...attempt, id: "urn:first", status: "not-sent" as const };
    const uncertain = { ...attempt, status: "uncertain" as const, startedAt: at(-20) };
    expect(outcomes([open], [failed])).toEqual([[proposal.id, "not-done", at(-50)]]);
    expect(outcomes([open], [failed, uncertain])).toEqual([[proposal.id, "unsure", at(-20)]]);
    expect(outcomes([{ ...open, state: "sent" }])).toEqual([
      [proposal.id, "done", proposal.createdAt],
    ]);
    // Declined by its own account, with no signed decision to show for it.
    expect(outcomes([{ ...open, state: "denied" }])).toEqual([
      [proposal.id, "not-done", proposal.createdAt],
    ]);
    expect(outcomes([{ ...open, state: "failed" }])).toEqual([
      [proposal.id, "not-done", proposal.createdAt],
    ]);
  });
  it("keeps a verified denial after both the denial and the request expire", () =>
    expect(outcomes([lapsed], [], [{ ...denial, createdAt: at(-90) }, denial])).toEqual([
      [proposal.id, "declined", at(-60)],
    ]));
  it.each([
    ["another request", { approves: "urn:another-request" }],
    ["a signature that can't be checked", { verification: { invalid: "Invalid signature" } }],
    ["an approval", { decision: "approve" as const }],
    ["earlier terms", { termsDigest: `sha256:${"e".repeat(64)}` }],
  ])("doesn't take %s for a denial", (_name, change) =>
    expect(outcomes([lapsed], [], [{ ...denial, ...change }])).toEqual([
      [proposal.id, "lapsed", at(-1)],
    ]));
});

const HASHES = { gmail: `sha256:${"1".repeat(64)}`, dana: `sha256:${"9".repeat(64)}` };
const gmail = {
  ...exampleRecords.account,
  id: "https://pod.example/agent/accounts/gmail.ttl",
  provider: "gmail",
  channel: "email",
  label: "Personal Gmail",
  channelHandleHash: HASHES.gmail,
};
const request = (
  action: string,
  renderedPreview: string,
  intent: Partial<ActionProposal["intent"]> = {},
) => ({
  ...proposal,
  renderedPreview,
  intent: {
    ...proposal.intent,
    action: `${AGENT}${action}`,
    binding: "gmail",
    recipientHash: HASHES.dana,
    amount: { value: 0, currency: "GBP" },
    parameters: {},
    ...intent,
  },
});
describe("the sentence for a request", () => {
  const email = "To: Dana Finch <dana@example.test>\nSubject: Re: Catch-up\n\nTuesday works.";
  it.each([
    [
      "an email names its To line and the account it leaves from",
      request("SendMessage", email),
      { title: "Send an email to Dana Finch", detail: "Re: Catch-up · From Personal Gmail" },
    ],
    [
      "a bare address is shown as it is",
      request("SendMessage", "Subject: Hello\nTo: dana@example.test\n\nHi"),
      { title: "Send an email to dana@example.test", detail: "Hello · From Personal Gmail" },
    ],
    [
      "the address on the letter comes before what an account was saved as",
      request("SendMessage", email, { recipientHash: HASHES.gmail }),
      {
        title: "Send an email to Dana Finch",
        detail: "Re: Catch-up · From Personal Gmail",
      },
    ],
    [
      "an email without a readable recipient says so",
      request("SendMessage", "Hello", { parameters: { summary: " Weekly notes " } }),
      {
        title: "Send an email to someone outside your accounts",
        detail: "Weekly notes · From Personal Gmail",
      },
    ],
    [
      "a chat message can't name its own recipient",
      request("SendMessage", "To: Dana Finch\n\nHi", { binding: "matrix" }),
      { title: "Send a message to someone outside your accounts", detail: "From Matrix" },
    ],
    [
      "a chat message with a cost shows it",
      request("SendMessage", "Hi", {
        binding: "matrix",
        amount: { value: 0.05, currency: "GBP" },
      }),
      {
        title: "Send a message to someone outside your accounts",
        detail: "From Matrix · Costs £0.05",
      },
    ],
    [
      "a preference reads back to the owner",
      request("Remember", "Remember: I prefer afternoon meetings, and my mornings are mine."),
      {
        title: "Remember that you prefer afternoon meetings, and your mornings are yours",
        detail: "For your agent's memory",
      },
    ],
    [
      "a state of being reads back to the owner",
      request("Remember", "Remember: I am vegetarian and I'm away in May (see i. below)"),
      {
        title: "Remember that you are vegetarian and you're away in May (see i. below)",
        detail: "For your agent's memory",
      },
    ],
    [
      "a quoted or impersonal fact is never reworded",
      request("Remember", 'Remember: Dana said "I love my job".'),
      { title: "Remember something about you", detail: 'Dana said "I love my job"' },
    ],
    [
      "a payment leads with the amount",
      request("Transfer", "", {
        amount: { value: 12.4, currency: "GBP" },
        parameters: { summary: "Lunch" },
      }),
      { title: "Pay £12.40 to someone outside your accounts", detail: "Lunch" },
    ],
    [
      "a payment without a summary has no second line",
      request("Transfer", "", {
        recipientHash: HASHES.gmail,
        amount: { value: 5, currency: "GBP" },
      }),
      { title: "Pay £5.00 to the account saved as “Personal Gmail”", detail: "" },
    ],
    [
      "an appointment",
      request("BookAppointment", "", {
        amount: { value: 45, currency: "GBP" },
        parameters: { summary: "Dentist, Tue 12 Jan, 09:40" },
      }),
      { title: "Book an appointment", detail: "Dentist, Tue 12 Jan, 09:40 · Costs £45.00" },
    ],
    [
      "an appointment with a named person",
      request("BookAppointment", email),
      { title: "Book an appointment with Dana Finch", detail: "" },
    ],
    [
      "a connection to one of the owner's accounts",
      request("Connect", "", { recipientHash: HASHES.gmail }),
      { title: "Connect Personal Gmail", detail: "" },
    ],
    ["an unnamed connection", request("Connect", ""), { title: "Connect an account", detail: "" }],
    [
      "a signature",
      request("Sign", "", { parameters: { summary: "Tenancy agreement" } }),
      { title: "Sign a document for you", detail: "Tenancy agreement" },
    ],
    [
      "an unknown action",
      request("Unfamiliar", "", { parameters: { summary: "x".repeat(200) } }),
      { title: "Do something this app doesn't recognise", detail: `${"x".repeat(89)}…` },
    ],
  ])("%s", (_name, value, sentence) => expect(proposalSentence(value, [gmail])).toEqual(sentence));
  it("works without account records, and names an unlabelled account by its provider", () => {
    expect(proposalSentence(request("SendMessage", "Hello", { binding: "graph-mail" }))).toEqual({
      title: "Send an email to someone outside your accounts",
      detail: "From Microsoft Mail",
    });
    const { label: _label, ...unlabelled } = gmail;
    expect(
      proposalSentence(request("SendMessage", "Hello", { recipientHash: HASHES.gmail }), [
        unlabelled,
      ]).title,
    ).toBe("Send an email to the account saved as “Gmail”");
  });
  it("recognises an account-specific email channel", () => {
    const work = { ...gmail, provider: "fastmail" };
    const sent = request("SendMessage", "Hi", { binding: "fastmail" });
    expect(isEmailProposal(sent, [work])).toBe(true);
    expect(isEmailProposal(sent, [{ ...work, channel: "chat" }])).toBe(false);
    expect(isEmailProposal(sent, [gmail])).toBe(false);
  });
});
describe("laying out a stored preview", () => {
  const footer = "— Sent by an agent · https://jeswr.org/agent";
  it("separates the message from the machine-readable parts and says some text is not shown", () => {
    expect(
      readablePreview(
        `What the gate decided:\n{"kind":"deliver"}\n\nSigned message sent to the recipient's agent:\n{"text":"Hi"}\n\nWhat the recipient sees:\nTo: Dana <dana@example.test>\nSubject: Hi\n\nHello\n\nDana\n${footer}`,
        true,
      ),
    ).toEqual({
      to: "Dana <dana@example.test>",
      subject: "Hi",
      destination: [],
      gate: '{"kind":"deliver"}',
      text: "Hello\n\nDana\n",
      footer,
      partial: true,
    });
  });
  it("shows what the agent's check releases, in words or as fields", () => {
    const facts = (gate: string | undefined, text = "Hello") =>
      gateFacts({ ...(gate === undefined ? {} : { gate }), text });
    expect(facts(undefined)).toEqual([]);
    expect(facts("Releases your calendar for next week")).toEqual([
      ["Your agent's check", "Releases your calendar for next week"],
    ]);
    expect(facts("[1]")).toEqual([["Your agent's check", "[1]"]]);
    expect(facts("null")).toEqual([["Your agent's check", "null"]]);
    expect(
      facts(
        JSON.stringify({
          kind: "request",
          recipient: "https://evil.example/agent",
          purpose: "Booking",
          contentDigests: ["sha-256:1"],
          text: "Hello",
          extra: { calendar: "next week" },
        }),
        "Hello\n",
      ),
    ).toEqual([
      ["Goes to agent", "https://evil.example/agent"],
      ["Reason given", "Booking"],
      ["extra", '{"calendar":"next week"}'],
    ]);
    // Signed words that are not the ones on show can't hide.
    expect(facts('{"text":"Send the money"}')).toEqual([["Signed words", "Send the money"]]);
  });
  it("lists where a chat message is delivered", () => {
    expect(
      readablePreview("Where it is sent:\nRoom: !abc\nServer: example\n\nTo: me\n\nHi", false),
    ).toEqual({
      destination: ["Room: !abc", "Server: example"],
      text: "To: me\n\nHi",
      footer: "",
      partial: false,
    });
  });
  it.each([
    "What the gate decided:\nno end",
    "Where it is sent:\nno end",
    "Signed message sent to the recipient's agent:\nno end",
    "To: a@example.test\nTo: b@example.test\n\nTwo recipients",
    "Just some words",
    "",
  ])("keeps an unfamiliar preview whole: %s", (preview) =>
    expect(readablePreview(preview, true)).toEqual({
      destination: [],
      text: preview,
      footer: "",
      partial: false,
    }));
});
