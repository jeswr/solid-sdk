// AUTHORED-BY Claude Opus 5.6
import type { Constraint, Mandate, Rule } from "@jeswr/agent-mandate";
import { defaultMandate, limitConstraint } from "@jeswr/agent-mandate/issue";
import { AGENT, evaluateIntent } from "@jeswr/agent-mandate/verify";
import type { Account } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { describe, expect, it } from "vitest";
import { DEMO_CONTACTS } from "../src/apps/agent/lib/demo-people";
import {
  ANYTHING_ELSE,
  exactRules,
  type PermissionMode,
  type PermissionSummary,
  permissionLimits,
  permissionSummary,
} from "../src/apps/agent/lib/permission-summary";

const NOW = new Date("2026-11-01T12:00:00Z");
const hash = (n: string) => `sha256:${n.repeat(64)}`;
const account = (provider: string, label: string | undefined, n: string): Account => {
  const { label: _label, ...base } = exampleRecords.account;
  return {
    ...base,
    id: `https://pod.example/agent/accounts/${n}.ttl`,
    provider,
    channel: provider === "matrix" ? "matrix" : "email",
    channelHandleHash: hash(n),
    ...(label ? { label } : {}),
  };
};
const GMAIL = account("gmail", "Personal Gmail", "1");
const WORK = account("graph-mail", "Work mail", "2");
const MATRIX = account("matrix", "Matrix", "3");
const ALL = [GMAIL, WORK, MATRIX];
const base = (): Mandate =>
  defaultMandate({
    id: "urn:permissions",
    ownerWebId: "https://owner.example/#me",
    agentWebId: "https://agent.example/#me",
    recipientHashes: [hash("1")],
    now: NOW,
  });
const empty = (): Mandate => ({
  ...base(),
  withApproval: { id: "urn:ask" },
  prohibitions: [],
});
const rule = (
  type: "permission" | "prohibition",
  action: string,
  constraints: Constraint[] = [],
  extra: Partial<Rule> = {},
): Rule => ({ type, action: `${AGENT}${action}`, constraints, ...extra });
const on = (
  operand: string,
  operator: Constraint["operator"],
  rightOperand: Constraint["rightOperand"],
): Constraint => ({
  leftOperand: operand === "dateTime" ? operand : `${AGENT}${operand}`,
  operator,
  rightOperand,
});
const texts = (s: PermissionSummary) => ({
  auto: s.auto.map((line) => line.text),
  ask: s.ask.map((line) => line.text),
  never: s.never.map((line) => line.text),
});

describe("permissions in plain words", () => {
  it("covers the usual permissions in a handful of lines", async () => {
    const m = base();
    const summary = await permissionSummary(
      {
        ...m,
        prohibitions: [
          ...m.prohibitions,
          rule("prohibition", "SendMessage", [on("recipientSet", "isNoneOf", [hash("1")])]),
        ],
      },
      ALL,
      NOW,
    );
    expect(summary.problem).toBeUndefined();
    expect(texts(summary)).toEqual({
      auto: [],
      ask: [
        "Send messages to the account saved as “Personal Gmail”",
        "Book free appointments",
        "Remember things about you",
      ],
      never: [
        "Send messages to anyone except the account saved as “Personal Gmail”",
        "Book anything that costs money",
        "Move money",
        "Sign documents",
      ],
    });
  });
  it("names the accounts and people an automatic permission reaches, and asks about the rest", async () => {
    const summary = await permissionSummary(
      {
        ...empty(),
        autonomous: {
          id: "urn:auto",
          permissions: [
            rule("permission", "SendMessage", [
              on("recipientSet", "isAnyOf", [hash("1"), hash("2"), hash("3")]),
              on("binding", "isAnyOf", ["gmail", "graph-mail"]),
            ]),
            rule("permission", "SendMessage", [
              on("recipientSet", "isAnyOf", [hash("8"), hash("9")]),
              on("binding", "eq", "gmail"),
            ]),
          ],
        },
        prohibitions: [
          rule("prohibition", "SendMessage", [
            on("recipientSet", "eq", hash("9")),
            on("binding", "eq", "matrix"),
          ]),
        ],
      },
      ALL,
      NOW,
    );
    expect(texts(summary)).toEqual({
      auto: [
        "Send messages from Personal Gmail and Work mail to the accounts saved in your pod",
        "Send messages from Personal Gmail to 2 people you chose",
      ],
      ask: [
        "Send messages from any account except Personal Gmail and Work mail to the accounts saved in your pod",
        "Send messages from any account except Personal Gmail to 1 of the people you chose",
        "Send messages from any account except Personal Gmail and Matrix to 1 of the people you chose",
        "Send messages to anyone except the accounts saved in your pod and 2 people you chose",
        "Book appointments",
        "Remember things about you",
        "Move money",
        "Sign documents",
      ],
      never: ["Send messages from Matrix to 1 of the people you chose"],
    });
  });
  it("splits an action by cost and says when an allowance ends", async () => {
    const m = empty();
    const summary = await permissionSummary(
      {
        ...m,
        currency: "GBP",
        autonomous: {
          id: "urn:auto",
          permissions: [
            rule("permission", "BookAppointment", [
              on("costExceeds", "lteq", 5),
              on("dateTime", "lt", "2026-11-08T12:00:00Z"),
            ]),
            rule("permission", "Transfer", [on("costExceeds", "eq", 3)]),
          ],
        },
        prohibitions: [
          rule("prohibition", "BookAppointment", [on("costExceeds", "gt", 20)]),
          rule("prohibition", "Transfer", [on("costExceeds", "gteq", 10)]),
          rule("prohibition", "Remember", [on("costExceeds", "gt", 0)]),
        ],
      },
      [GMAIL],
      NOW,
    );
    expect(texts(summary)).toEqual({
      auto: [
        "Book appointments costing up to £5.00 until Sun 8 Nov, 12:00, then asks you first",
        "Move money costing exactly £3.00",
      ],
      ask: [
        "Send messages to anyone",
        "Book appointments costing more than £5.00 and up to £20.00",
        "Remember things about you at no cost",
        "Move money costing less than £3.00",
        "Move money costing more than £3.00 and less than £10.00",
        "Sign documents",
      ],
      never: [
        "Book appointments costing more than £20.00",
        "Remember things about you at a cost",
        "Move money costing at least £10.00",
      ],
    });
  });
  it("says what changes for one particular item, and nothing more", async () => {
    const m = base();
    const summary = await permissionSummary(
      {
        ...m,
        autonomous: {
          id: "urn:auto",
          permissions: [
            rule("permission", "SendMessage", [on("recipientSet", "eq", hash("1"))], {
              target: "https://pod.example/thread/1",
            }),
          ],
        },
      },
      [GMAIL],
      NOW,
    );
    expect(texts(summary).auto).toEqual([
      "Send messages to the account saved as “Personal Gmail” for one particular task you chose",
    ]);
    expect(texts(summary).ask).toContain("Send messages to anyone");
  });
  it.each([
    [
      "a purpose",
      rule("permission", "Remember", [
        on("dateTime", "gt", "2020-01-01T00:00:00Z"),
        { leftOperand: "purpose", operator: "eq", rightOperand: "urn:p" },
      ]),
    ],
    ["an ordering of services", rule("permission", "Remember", [on("binding", "lt", "gmail")])],
    [
      "an unknown kind of value",
      rule("permission", "Remember", [{ ...on("costExceeds", "gt", 0), datatype: "urn:unknown" }]),
    ],
    ["a duty", rule("permission", "Remember", [], { duties: [{ action: "inform" }] })],
    ["a negative cost", rule("permission", "Remember", [on("costExceeds", "gt", -1)])],
  ])("never hides a rule that depends on %s", async (_name, held) => {
    for (const [mode, m] of [
      ["auto", { ...empty(), autonomous: { id: "urn:auto", permissions: [held] } }],
      ["ask", { ...empty(), withApproval: { id: "urn:ask", permissions: [held] } }],
      ["never", { ...empty(), prohibitions: [{ ...held, type: "prohibition" as const }] }],
    ] as const)
      expect(texts(await permissionSummary(m, ALL, NOW))[mode]).toContain(
        "Remember things about you, in some other cases that only the exact rules spell out",
      );
  });
  it("mentions rules past the number it can ask about, rules it can't ask about and unknown actions", async () => {
    const spread = (make: (n: number) => Rule) => Array.from({ length: 10 }, (_, n) => make(n + 1));
    const m: Mandate = {
      ...empty(),
      autonomous: {
        id: "urn:auto",
        permissions: [
          ...spread((n) => rule("permission", "Transfer", [on("costExceeds", "eq", n)])),
          ...spread((n) => rule("permission", "Remember", [], { target: `urn:item:${n}` })),
          ...spread((n) =>
            rule("permission", "BookAppointment", [
              on("dateTime", "gteq", new Date(NOW.getTime() + n * 86400000).toISOString()),
            ]),
          ),
          { type: "permission", action: "read" },
        ],
        prohibitions: [rule("prohibition", "Sign")],
      },
      withApproval: {
        id: "urn:ask",
        permissions: [rule("permission", "SendMessage")],
        prohibitions: [{ type: "prohibition", action: "delete" }],
      },
    };
    const summary = texts(await permissionSummary(m, [GMAIL], NOW));
    for (const base of ["Move money", "Remember things about you", "Book appointments"])
      expect(summary.auto).toContain(
        `${base}, in some other cases that only the exact rules spell out`,
      );
    expect(summary.ask).toContain(
      "Book appointments until Mon 2 Nov, 12:00, then does it by itself",
    );
    expect(summary.never).toEqual(["Sign documents", "Something else (“delete”)"]);
  });
  describe("every change in time", () => {
    const day = (n: number) => new Date(NOW.getTime() + n * 86400000).toISOString();
    const booking = async (autonomous: Rule[], prohibitions: Rule[] = []) => {
      const summary = await permissionSummary(
        { ...empty(), autonomous: { id: "urn:auto", permissions: autonomous }, prohibitions },
        [GMAIL],
        NOW,
      );
      const about = (lines: { text: string }[]) =>
        lines.map(({ text }) => text).filter((text) => text.startsWith("Book"));
      return { auto: about(summary.auto), ask: about(summary.ask), never: about(summary.never) };
    };
    // The first change used to be the only one named, which hid a permission that came back.
    it("says that a permission ends and that it comes back by itself later", async () => {
      expect(
        await booking([
          rule("permission", "BookAppointment", [on("dateTime", "lt", day(1))]),
          rule("permission", "BookAppointment", [on("dateTime", "gteq", day(7))]),
        ]),
      ).toEqual({
        auto: [
          "Book appointments until Mon 2 Nov, 12:00, then asks you first until Sun 8 Nov, 12:00, then does it by itself",
        ],
        ask: [],
        never: [],
      });
    });
    it("lists what it will do by itself later under what it does by itself", async () => {
      expect(
        await booking([
          rule("permission", "BookAppointment", [
            on("dateTime", "gteq", day(1)),
            on("dateTime", "lt", day(7)),
          ]),
          rule("permission", "BookAppointment", [on("dateTime", "gteq", day(14))]),
        ]),
      ).toEqual({
        auto: [
          "Book appointments from Mon 2 Nov, 12:00 until Sun 8 Nov, 12:00",
          "Book appointments from Sun 15 Nov, 12:00",
        ],
        ask: [
          "Book appointments until Mon 2 Nov, 12:00, then does it by itself until Sun 8 Nov, 12:00, then asks you first until Sun 15 Nov, 12:00, then does it by itself",
        ],
        never: [],
      });
    });
    it("says when something allowed is ruled out for a while", async () => {
      const { auto } = await booking(
        [rule("permission", "BookAppointment")],
        [
          rule("prohibition", "BookAppointment", [
            on("dateTime", "gteq", day(1)),
            on("dateTime", "lt", day(7)),
          ]),
        ],
      );
      expect(auto).toEqual([
        "Book appointments until Mon 2 Nov, 12:00, then never until Sun 8 Nov, 12:00, then does it by itself",
      ]);
    });
    it("mentions an answer that holds for a single moment", async () => {
      const { auto } = await booking([
        rule("permission", "BookAppointment", [on("dateTime", "eq", day(1))]),
      ]);
      expect(auto).toEqual([
        "Book appointments, in some other cases that only the exact rules spell out",
      ]);
    });
  });
  it("mentions the limit on spending only when it can do something by itself that costs money", async () => {
    const limits = async (autonomous: Rule[]) =>
      (
        await permissionSummary(
          { ...empty(), autonomous: { id: "urn:auto", permissions: autonomous } },
          [GMAIL],
          NOW,
        )
      ).limits.map((limit) => JSON.stringify(limit));
    expect((await limits([])).join()).not.toContain("spend");
    expect((await limits([rule("permission", "BookAppointment")])).join()).toContain("spend");
  });
  it.each([
    [{ profile: "urn:unknown:profile" }, "Only under terms this app doesn't know"],
    [{ conflict: "perm" as const }, "Only under terms this app doesn't know"],
    [{ assignee: "https://other.example/#agent" }, "Only for a different agent"],
  ])("never presents rules under other terms (%j) as settled", async (policy, words) => {
    const m: Mandate = {
      ...empty(),
      autonomous: { id: "urn:auto", permissions: [rule("permission", "Remember")], ...policy },
    };
    expect(texts(await permissionSummary(m, ALL, NOW)).auto).toEqual([
      "Remember things about you, in some other cases that only the exact rules spell out",
    ]);
    expect(exactRules(m, ALL)[0]?.conditions).toEqual([words]);
  });
  it("mentions a set of rules that waits for something to be done first", async () => {
    const m: Mandate = {
      ...empty(),
      autonomous: {
        id: "urn:auto",
        obligations: [{ action: "inform" }],
        permissions: [rule("permission", "Remember")],
      },
    };
    const summary = texts(await permissionSummary(m, ALL, NOW));
    expect(summary.ask).toContain("Remember things about you");
    expect(summary.auto).toEqual([
      "Remember things about you, in some other cases that only the exact rules spell out",
    ]);
  });
  it("covers services and accounts it can't name", async () => {
    const unnamed = account("gmail", undefined, "5");
    const m: Mandate = {
      ...empty(),
      autonomous: {
        id: "urn:auto",
        permissions: [rule("permission", "SendMessage", [on("binding", "isNoneOf", ["gmail"])])],
      },
      prohibitions: [
        rule("prohibition", "Remember", [on("binding", "isNoneOf", ["gmail", "slack"])]),
        rule("prohibition", "Sign", [on("binding", "eq", "slack")]),
      ],
    };
    const summary = texts(await permissionSummary(m, [unnamed], NOW));
    expect(summary.auto).toEqual(["Send messages from any account you add later to anyone"]);
    expect(summary.ask).toContain("Send messages from your Gmail account to anyone");
    expect(summary.never).toEqual([
      "Remember things about you through any account you add later",
      "Sign documents through Slack",
    ]);
    expect(
      texts(
        await permissionSummary(
          {
            ...empty(),
            prohibitions: [
              rule("prohibition", "SendMessage", [on("recipientSet", "isAnyOf", [hash("5")])]),
            ],
          },
          [unnamed],
          NOW,
        ),
      ).never,
    ).toEqual(["Send messages to the account saved as “Gmail”"]);
    // With no accounts at all the summary still answers for any account.
    expect(texts(await permissionSummary(empty(), [], NOW)).ask).toContain(
      "Send messages to anyone",
    );
    expect(texts(await permissionSummary(m, [GMAIL, MATRIX], NOW)).auto).toEqual([
      "Send messages from any account except Personal Gmail to anyone",
    ]);
  });
  it.each([
    ["2025-01-01T00:00:00.000Z", "These permissions haven't started"],
    ["2028-01-01T00:00:00.000Z", "These permissions have ended"],
    ["never", "These permissions can't be used"],
  ])("gives no line when nothing is allowed at %s", async (at, problem) => {
    const m = at === "never" ? { ...base(), validUntil: "never" } : base();
    const summary = await permissionSummary(m, ALL, at === "never" ? NOW : new Date(at));
    expect(summary.problem).toContain(problem);
    expect(texts(summary)).toEqual({ auto: [], ask: [], never: [] });
  });
  it("uses the current time by default", async () => {
    expect(
      (await permissionSummary({ ...base(), validUntil: "2020-01-01T00:00:00Z" }, [])).problem,
    ).toContain("have ended");
  });
});

const summaryRules = (m: Mandate) =>
  [m.autonomous, m.withApproval, m]
    .flatMap((set) => [
      ...("permissions" in set ? (set.permissions ?? []) : []),
      ...(set.prohibitions ?? []),
    ])
    .filter((held) => held !== undefined);
/** A small deterministic generator, so a failure names the seed that repeats it. */
function random(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * limit);
  };
}
it("agrees with the evaluator for every combination under randomly mixed rules", async () => {
  const actions = ["SendMessage", "BookAppointment", "Remember", "Transfer", "Sign"];
  const recipients = [hash("1"), hash("2"), hash("3"), hash("9")];
  const bindings = ["gmail", "graph-mail", "matrix", "slack"];
  for (let seed = 1; seed <= 60; seed++) {
    const pick = random(seed);
    const some = <T>(items: readonly T[]) => {
      const chosen = items.filter(() => pick(2) === 0);
      return chosen.length ? chosen : [items[pick(items.length)] as T];
    };
    const make = (type: "permission" | "prohibition") =>
      rule(
        type,
        actions[pick(actions.length)] as string,
        [
          ...(pick(2)
            ? [on("recipientSet", pick(3) ? "isAnyOf" : "isNoneOf", some(recipients))]
            : []),
          ...(pick(2) ? [on("binding", pick(3) ? "isAnyOf" : "isNoneOf", some(bindings))] : []),
          ...(pick(3)
            ? []
            : [
                on(
                  "costExceeds",
                  (["lteq", "gt", "eq", "lt", "gteq"] as const)[pick(5)] as "lteq",
                  pick(3) * 5,
                ),
              ]),
        ],
        pick(6) ? {} : { target: `urn:item:${pick(2)}` },
      );
    const m: Mandate = {
      ...empty(),
      autonomous: {
        id: "urn:auto",
        permissions: Array.from({ length: pick(4) }, () => make("permission")),
        prohibitions: Array.from({ length: pick(2) }, () => make("prohibition")),
      },
      withApproval: {
        id: "urn:ask",
        permissions: Array.from({ length: pick(4) }, () => make("permission")),
      },
      prohibitions: Array.from({ length: pick(4) }, () => make("prohibition")),
    };
    const summary = await permissionSummary(m, ALL, NOW);
    const lines = [...summary.auto, ...summary.ask, ...summary.never];
    for (const action of actions) {
      const thresholds = [...summaryRules(m)]
        .filter((held) => held.action === `${AGENT}${action}`)
        .flatMap((held) => held.constraints ?? [])
        .filter((c) => c.leftOperand === `${AGENT}costExceeds`)
        .map((c) => Number(c.rightOperand));
      for (const target of [undefined, "urn:item:0", "urn:item:1"])
        for (const binding of [...bindings, "some-later-service"])
          for (const recipient of [...recipients, hash("e")])
            for (const cost of [0, 2.5, 5, 7.5, 10, 11]) {
              const { decision } = await evaluateIntent(m, {
                agent: m.subject,
                action: `${AGENT}${action}`,
                target: target ?? "urn:any-other-item",
                at: NOW.toISOString(),
                attributes: {
                  [`${AGENT}binding`]: binding,
                  [`${AGENT}recipientSet`]: recipient,
                  [`${AGENT}costExceeds`]: cost,
                },
              });
              const truth: PermissionMode =
                decision === "permit" ? "auto" : decision === "prohibited" ? "never" : "ask";
              const covers = (line: (typeof lines)[number], item: string | undefined) => {
                const scope = line.scope;
                if (scope?.action !== `${AGENT}${action}` || scope.target !== item) return false;
                const every = lines.flatMap((l) =>
                  l.scope?.action === scope.action ? [l.scope] : [],
                );
                const known = (field: "from" | "to", value: string) =>
                  every.some((s) => s[field].includes(value)) ? value : ANYTHING_ELSE;
                // Costs are alike when every cost a rule names is on the same side of both.
                const alike = scope.costs.some((point) =>
                  thresholds.every((t) => Math.sign(point - t) === Math.sign(cost - t)),
                );
                return (
                  scope.from.includes(known("from", binding)) &&
                  scope.to.includes(known("to", recipient)) &&
                  alike
                );
              };
              const found =
                (target && lines.filter((line) => covers(line, target))[0]) ||
                lines.filter((line) => covers(line, undefined))[0];
              // Only an "asks first" answer may go unlisted: the list closes by saying so.
              expect(
                [seed, action, target, binding, recipient, cost, found?.mode ?? "ask"].join(" "),
              ).toBe([seed, action, target, binding, recipient, cost, truth].join(" "));
            }
    }
  }
}, 120_000);

describe("limits and the exact rules", () => {
  it("states each limit, what isn't limited, the memory choice and the end date", () => {
    const m = base();
    expect(permissionLimits(m, NOW.getTime())).toEqual([
      "No limit is set on messages a day, messages to the same person and spending",
      "Memory it may use: Preferences",
      "These permissions end on Tue 1 Dec",
    ]);
    expect(
      permissionLimits(
        {
          ...m,
          currency: "GBP",
          memoryScope: [],
          limits: [
            limitConstraint(`${AGENT}spendPerDay`, 12.5, "hard"),
            limitConstraint(`${AGENT}spendPerWeek`, 20, "soft"),
            limitConstraint(`${AGENT}sendsPerDay`, 1, "hard"),
            limitConstraint(`${AGENT}perRecipientPerDay`, 3, "hard"),
            {
              leftOperand: "urn:other",
              operator: "lteq",
              rightOperand: 1,
              enforcement: "hard",
            },
          ],
        },
        NOW.getTime(),
      ),
    ).toEqual([
      "Can spend up to £12.50 a day",
      "Can spend up to £20.00 a week (a warning only: it doesn't stop your agent)",
      "Can send up to 1 message a day",
      "Can contact the same person up to 3 times a day",
      "Has another limit that only the exact rules spell out",
      "Memory it may use: none",
      "These permissions end on Tue 1 Dec",
    ]);
    const other = permissionLimits({
      ...m,
      limits: [
        limitConstraint(`${AGENT}spendPerDay`, 5, "hard"),
        limitConstraint(`${AGENT}sendsPerDay`, 2, "hard"),
        limitConstraint(`${AGENT}perRecipientPerDay`, 1, "hard"),
      ],
    });
    expect(other[0]).toContain("has no currency, so your agent won't act under it");
    expect(other).toContain("Can send up to 2 messages a day");
    expect(other).toContain("Can contact the same person up to 1 time a day");
  });
  it("lists every signed rule with every condition", () => {
    const m = base();
    const rules = exactRules(
      {
        ...m,
        currency: "USD",
        autonomous: {
          id: "urn:auto",
          obligations: [{ action: "inform" }],
          permissions: [
            rule(
              "permission",
              "SendMessage",
              [
                on("recipientSet", "isAnyOf", [hash("1"), hash("9")]),
                on("binding", "eq", "gmail"),
                on("costExceeds", "lteq", 5),
                on("dateTime", "lt", "2026-11-08T12:00:00Z"),
                { leftOperand: "purpose", operator: "eq", rightOperand: "urn:p" },
                { leftOperand: "purpose", operator: "odd" as "eq", rightOperand: "urn:p" },
              ],
              { target: "urn:item", assignee: "urn:someone-else" },
            ),
          ],
        },
      },
      ALL,
      NOW.getTime(),
    );
    expect(rules).toHaveLength(5);
    expect(rules[0]).toEqual({
      mode: "auto",
      action: "Send messages",
      conditions: [
        "The recipient is one of Personal Gmail, a person recorded as 99999999",
        "The account's service is Gmail",
        "The cost is at most US$5.00",
        "The time is before or below Sun 8 Nov, 12:00",
        "“purpose” is urn:p",
        "“purpose” odd urn:p",
        "Only for one particular item",
        "Only for a different agent",
        "Only once something else has been done first",
      ],
    });
    const known = DEMO_CONTACTS[0] as (typeof DEMO_CONTACTS)[number];
    const named = {
      type: "permission" as const,
      action: `${AGENT}SendMessage`,
      constraints: [
        { leftOperand: `${AGENT}recipientSet`, operator: "eq" as const, rightOperand: known.hash },
        { leftOperand: `${AGENT}costExceeds`, operator: "gt" as const, rightOperand: 2 },
      ],
    };
    expect(
      exactRules(
        { ...m, autonomous: { ...m.autonomous, permissions: [named] } },
        ALL,
        NOW.getTime(),
      )[0]?.conditions,
    ).toEqual([`The recipient is ${known.name}`, "The cost is after or above £2.00"]);
    expect(exactRules(m, ALL).map((r) => r.mode)).toEqual(["ask", "never", "never", "never"]);
    expect(exactRules(m, ALL).at(-1)?.conditions).toEqual(["It costs more than nothing"]);
  });
});
