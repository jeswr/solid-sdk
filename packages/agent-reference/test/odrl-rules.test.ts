// AUTHORED-BY Codex GPT-6.2 Sol
import {
  ODRL,
  type OdrlConstraint,
  type OdrlPolicy,
  type OdrlRule,
  parsePolicy,
  policyToTurtle,
} from "@jeswr/solid-odrl";
import { expect, it, vi } from "vitest";
import {
  checkRetention,
  evaluateTerms,
  listDuties,
  loadTermsVocabulary,
  rewriteTimeLimits,
  type TermsUse,
  type TermsVocabulary,
  UnrepresentableTimeLimitsError,
} from "../src/mechanisms/odrl-rules.js";
import * as platform from "../src/platform/index.js";

const ns = "https://answerableagents.org/ns/";
const versions = ["uses", "purposes", "purposes/mortgage"].map((name) => `${ns}vocab/${name}/0.1`);
const vocabulary = loadTermsVocabulary(versions);
const mortgage = "https://w3id.org/jeswr/awp#purpose/mortgage-application";
const assessment = "https://w3id.org/jeswr/awp#purpose/credit-assessment";
const credit = `${ns}purpose/credit-checking`;
const marketing = `${ns}purpose/marketing`;
const service = `${ns}purpose/service-provision`;
const lender = "urn:kind:regulated-lender";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const use: TermsUse = {
  action: "use",
  target: "urn:item:balance",
  agent: "urn:agent:sam",
  purpose: assessment,
  recipient: "urn:party:north",
  recipientKinds: [lender],
  count: 10,
  admittedAt: "2026-11-13T12:00:00Z",
  at: "2026-12-01T12:00:00Z",
};
const policy = { id: "urn:policy:balance", assigner: "urn:party:harbour" };
function constraint(
  leftOperand: OdrlConstraint["leftOperand"],
  operator: OdrlConstraint["operator"],
  rightOperand: OdrlConstraint["rightOperand"],
  datatype?: string,
): OdrlConstraint {
  return { leftOperand, operator, rightOperand, datatype };
}
function permit(action: OdrlRule["action"], ...constraints: OdrlConstraint[]): OdrlRule {
  return { type: "permission", action, constraints, id: "urn:rule:allow" };
}
function ban(action: OdrlRule["action"], ...constraints: OdrlConstraint[]): OdrlRule {
  return { ...permit(action, ...constraints), type: "prohibition", id: "urn:rule:ban" };
}
function decide(p: unknown, context: Partial<TermsUse> = {}, vocab = vocabulary) {
  return evaluateTerms(p, { ...use, ...context }, vocab);
}
const permitted = { result: "permitted" };
const prohibited = { result: "prohibited" };
const unsupported = { result: "not-decided", reason: "unsupported-term" };
const missing = { result: "not-decided", reason: "missing-context" };
const indeterminate = { result: "not-decided", reason: "indeterminate-policy" };
const elapsed = constraint("elapsedTime", "lteq", "P90D", `${xsd}duration`);
const purpose = constraint("purpose", "eq", mortgage);
const recipient = constraint("recipient", "eq", lender);
const deleteDuty = { action: "delete", constraints: [elapsed] } as const;

it.each([
  ["store", elapsed, 10, permitted],
  [
    "store",
    constraint("dateTime", "lt", "2026-11-30T00:00:00Z", `${xsd}dateTime`),
    10,
    indeterminate,
  ],
  ["aggregate", constraint("count", "gteq", 10, `${xsd}integer`), 9, indeterminate],
  ["aggregate", constraint("count", "gteq", 10, `${xsd}integer`), 10, permitted],
  ["use", constraint("purpose", "isAnyOf", [marketing, mortgage]), 10, permitted],
  ["use", constraint("count", "lteq", "3", `${xsd}decimal`), 10, unsupported],
  ["store", constraint("elapsedTime", "gteq", "P1D", `${xsd}duration`), 10, unsupported],
] as const)("0.2 fixture %s %j with count %i", (action, c, count, expected) => {
  const rule = permit(action === "store" ? "archive" : action, c);
  expect(decide({ ...policy, permissions: [rule] }, { action, count })).toMatchObject(expected);
});

it("keeps the RDF datatype even when the decimal has an integral value", async () => {
  const p = {
    ...policy,
    permissions: [permit("use", constraint("count", "lteq", "3", `${xsd}decimal`))],
  };
  const decoded = await parsePolicy(await policyToTurtle(p));
  expect(decoded?.permissions?.[0]?.constraints?.[0]).toMatchObject({
    rightOperand: 3,
    datatype: `${xsd}decimal`,
  });
  expect(decide(decoded, { count: 2 })).toMatchObject(unsupported);
});

it("round-trips derive as an allowed ODRL action IRI", async () => {
  const action = `${ODRL}derive` as const;
  const source = await policyToTurtle({ ...policy, permissions: [permit(action, purpose)] });
  const p = await parsePolicy(source, undefined, undefined, { allowedActionIris: [action] });
  expect(decide(p, { action: "derive" })).toMatchObject(permitted);
  expect(decide(p, { action: "derive", purpose: marketing })).toMatchObject(indeterminate);
});

it.each([
  "use",
  "read",
  "archive",
  `${ODRL}derive`,
  "distribute",
  "aggregate",
] as const)("evaluates %s on both sides", (action) => {
  expect(decide({ ...policy, permissions: [permit(action)] }, { action })).toMatchObject(permitted);
  expect(decide({ ...policy, prohibitions: [ban(action)] }, { action })).toMatchObject(prohibited);
});

const before = "2026-11-30T00:00:00Z";
const after = "2026-12-02T00:00:00Z";
const forms = [
  ...(["purpose", "recipient"] as const).flatMap((left) => {
    const match = left === "purpose" ? mortgage : lender;
    const other = left === "purpose" ? marketing : "urn:party:other";
    return [
      constraint(left, "eq", match),
      constraint(left, "neq", other),
      constraint(left, "isAnyOf", [other, match]),
      constraint(left, "isNoneOf", [other]),
    ];
  }),
  constraint("dateTime", "lt", after),
  constraint("dateTime", "lteq", use.at),
  constraint("dateTime", "gt", before),
  constraint("dateTime", "gteq", use.at),
  constraint("elapsedTime", "lt", "P19D"),
  constraint("elapsedTime", "lteq", "P18D"),
  constraint("count", "lt", 11),
  constraint("count", "lteq", 10),
  constraint("count", "gt", 9),
  constraint("count", "gteq", 10),
  constraint("count", "eq", 10),
];
it.each(forms)("supports $leftOperand $operator on both sides", (c) => {
  expect(decide({ ...policy, permissions: [permit("use", c)] })).toMatchObject(permitted);
  expect(decide({ ...policy, prohibitions: [ban("use", c)] })).toMatchObject(prohibited);
});

it("needs only the facts a potentially matching rule tests", () => {
  const missingFacts = [
    [constraint("count", "eq", 0), { count: undefined }],
    [elapsed, { admittedAt: undefined }],
    [constraint("dateTime", "lt", after), { at: undefined }],
  ] as const;
  for (const [c, context] of missingFacts) {
    expect(decide({ ...policy, permissions: [permit("use", c)] }, context)).toMatchObject({
      ...missing,
      term: c.leftOperand,
    });
    expect(
      decide({ ...policy, permissions: [permit("use")], prohibitions: [ban("use", c)] }, context),
    ).toMatchObject({ ...missing, term: c.leftOperand });
    expect(
      decide({ ...policy, permissions: [permit("use")], prohibitions: [ban("read", c)] }, context),
    ).toMatchObject(permitted);
  }
  expect(
    decide({ ...policy, permissions: [permit("use", constraint("count", "eq", 0))] }, { count: 0 }),
  ).toMatchObject(permitted);
});

it("gives a readable matching prohibition priority over all other findings", () => {
  const p = {
    ...policy,
    conflict: "perm",
    permissions: [permit("use")],
    prohibitions: [ban("write"), ban("use", recipient), ban("use", purpose)],
    obligations: [{ action: "pay" }],
  };
  expect(decide(p, { recipient: undefined, recipientKinds: undefined })).toMatchObject({
    ...prohibited,
    rule: "urn:rule:ban",
    term: "purpose",
  });
  expect(decide(p, { purpose: undefined })).toMatchObject({ ...prohibited, term: "recipient" });
  expect(
    decide(p, { purpose: undefined, recipient: undefined, recipientKinds: undefined }),
  ).toMatchObject(unsupported);
});

it("does not let a missing fact or an unreadable constraint create a prohibition", () => {
  const permissions = [permit("use")];
  const context = { purpose: undefined };
  const p = { ...policy, permissions, prohibitions: [ban("use", purpose)] };
  expect(decide(p, context)).toMatchObject({ ...missing, term: "purpose" });
  expect(
    decide(
      {
        ...p,
        prohibitions: [ban("read", purpose), ban("use", purpose, constraint("count", "gt", 100))],
      },
      context,
    ),
  ).toMatchObject(permitted);
  expect(decide({ ...p, prohibitions: [ban("use", purpose, purpose)] })).toMatchObject(unsupported);
  expect(
    decide({ ...p, permissions: [permit("use", purpose)], prohibitions: [] }, context),
  ).toMatchObject(missing);
  const unknown = permit("use", purpose);
  const known = { ...permit("use"), id: "urn:rule:known" };
  for (const permissions of [
    [unknown, known],
    [known, unknown],
  ]) {
    expect(decide({ ...policy, permissions }, context)).toMatchObject({
      ...permitted,
      rule: known.id,
    });
    expect(decide({ ...p, permissions }, context)).toMatchObject(missing);
  }
  const failed = permit("use", constraint("count", "gt", 100));
  expect(decide({ ...policy, permissions: [failed, unknown] }, context)).toMatchObject(missing);
});

it("checks the whole policy, including rules outside the request scope", () => {
  const permissions = [permit("use")];
  const other = { ...permit("read"), target: "urn:item:other" };
  for (const extra of [
    { conflict: "perm" },
    { delegatedUnder: "urn:policy:parent" },
    { unknown: true },
    { permissions: [...permissions, { ...other, refinement: [] }] },
    { permissions: [...permissions, { ...other, action: "write" }] },
    { permissions: [...permissions, { ...other, duties: [{ action: "delete" }] }] },
    { obligations: [{ action: "inform", unknown: true }] },
    { obligations: [{ action: "delete", constraints: [constraint("dateTime", "gt", after)] }] },
    { prohibitions: [{ ...ban("read"), duties: [deleteDuty] }] },
    { prohibitions: [{ ...ban("read"), type: "permission" }] },
  ])
    expect(decide({ ...policy, permissions, ...extra })).toMatchObject(unsupported);
  expect(decide({ ...policy, permissions, assignee: "urn:agent:other" })).toMatchObject(
    indeterminate,
  );
  expect(decide({ ...policy, permissions: [{ ...other, action: "use" }] })).toMatchObject(
    indeterminate,
  );
});

it("rejects invalid pairings, cardinalities, literals and logical constraints", () => {
  for (const c of [
    constraint("count", "neq", 1),
    constraint("count", "gteq", -1),
    constraint("count", "lt", 1.5),
    constraint("count", "lt", "3", `${xsd}string`),
    constraint("count", "eq", [3, 4]),
    constraint("elapsedTime", "lteq", "PT24H"),
    constraint("elapsedTime", "lt", "P1.5D"),
    constraint("elapsedTime", "lt", "P1D", `${xsd}string`),
    constraint("dateTime", "lteq", "2026-12-01T00:00:00"),
    constraint("dateTime", "lt", "2026-02-30T00:00:00Z"),
    constraint("dateTime", "gt", after, `${xsd}date`),
    constraint("dateTime", "eq", after),
    constraint("purpose", "eq", [mortgage, credit]),
    constraint("purpose", "isAnyOf", []),
    constraint("purpose", "eq", mortgage, `${xsd}anyURI`),
    constraint("recipient", "eq", "party"),
    constraint("recipient", "isPartOf", lender),
    constraint("spatial", "eq", lender),
    { ...purpose, or: [purpose] },
    { ...purpose, refinement: [] },
    { and: [purpose] },
  ])
    expect(
      decide({ ...policy, permissions: [permit("use"), { ...permit("read"), constraints: [c] }] }),
    ).toMatchObject(unsupported);
});

it("handles non-policies without throwing", () => {
  for (const p of [
    null,
    undefined,
    true,
    "use",
    [],
    {},
    { id: 1 },
    { id: "" },
    { ...policy, permissions: null },
    { ...policy, permissions: [null] },
    { ...policy, prohibitions: [{}] },
    { ...policy, obligations: [null] },
    { ...policy, permissions: [{ ...permit("use"), constraints: [null] }] },
    Object.create({ id: policy.id, permissions: [permit("use")] }),
  ])
    expect(decide(p)).toMatchObject(unsupported);
});

it("lists nothing for vocabulary versions absent from the registry", () => {
  const absent = versions.map((version) => version.replace("/0.1", "/0.2"));
  expect(loadTermsVocabulary(absent)).toEqual({
    actions: { listed: new Set(), broader: new Map(), explicit: new Set() },
    purposes: { listed: new Set(), broader: new Map() },
  });
  const mixed = loadTermsVocabulary([absent[0] as string, ...versions.slice(1)]);
  expect(mixed.actions.listed.size).toBe(0);
  expect(mixed.purposes.listed).toEqual(vocabulary.purposes.listed);
});

it("does not give an older pin the concepts of the current scheme", () => {
  const registry = platform.packageText("vocab/answerable-registries.ttl");
  const current = registry.replace(
    'owl:versionInfo "0.1" ;\n    dcterms:hasVersion <https://answerableagents.org/ns/vocab/uses/0.1>',
    'owl:versionInfo "0.2" ;\n    dcterms:hasVersion <https://answerableagents.org/ns/vocab/uses/0.1>, <https://answerableagents.org/ns/vocab/uses/0.2>',
  );
  const mock = vi.spyOn(platform, "packageText").mockReturnValue(current);
  try {
    expect(loadTermsVocabulary([versions[0] as string]).actions.listed.size).toBe(0);
    expect(loadTermsVocabulary([`${ns}vocab/uses/0.2`]).actions.listed).toEqual(
      vocabulary.actions.listed,
    );
  } finally {
    mock.mockRestore();
  }
});

it("uses only configured scheme versions and checks both mortgage branches", () => {
  const p = { ...policy, permissions: [permit("use", purpose)] };
  expect(decide(p)).toMatchObject(permitted);
  for (const broader of [credit, mortgage, service]) {
    expect(
      decide({ ...p, prohibitions: [ban("use", constraint("purpose", "eq", broader))] }),
    ).toMatchObject(prohibited);
  }
  expect(decide(p, {}, loadTermsVocabulary(versions.slice(0, 2)))).toMatchObject(unsupported);
  expect(
    decide({ ...policy, permissions: [permit("use")] }, { purpose: "urn:purpose:unlisted" }),
  ).toMatchObject(unsupported);
  expect(
    decide({
      ...p,
      prohibitions: [ban("read", constraint("purpose", "eq", "urn:purpose:unlisted"))],
    }),
  ).toMatchObject(unsupported);
  expect(
    decide(p, {}, loadTermsVocabulary(versions.filter((_, index) => index !== 1))),
  ).toMatchObject(missing);
  expect(
    decide(
      { ...p, prohibitions: [ban("use", purpose)] },
      {},
      loadTermsVocabulary(versions.filter((_, index) => index !== 1)),
    ),
  ).toMatchObject(prohibited);
});

it("follows every branch through cycles and requires explicit sharing permissions", () => {
  const forward = "urn:action:forward";
  const relay = "urn:action:relay";
  const vocab: TermsVocabulary = {
    ...vocabulary,
    actions: {
      ...vocabulary.actions,
      listed: new Set([...vocabulary.actions.listed, forward, relay]),
      broader: new Map([
        ...vocabulary.actions.broader,
        [forward, [relay, "distribute"]],
        [relay, [forward, "read"]],
      ]),
    },
    purposes: {
      ...vocabulary.purposes,
      broader: new Map([...vocabulary.purposes.broader, [service, [assessment]]]),
    },
  };
  const p = { ...policy, permissions: [permit("use"), permit("distribute")] };
  expect(decide(p, { action: "read" }, vocab)).toMatchObject(permitted);
  expect(decide(p, { action: relay }, vocab)).toMatchObject(indeterminate);
  const explicit = { ...p, permissions: [permit(relay)] };
  expect(decide(explicit, { action: relay }, vocab)).toMatchObject(permitted);
  for (const action of ["read", "distribute", "use"] as const)
    expect(
      decide({ ...explicit, prohibitions: [ban(action)] }, { action: relay }, vocab),
    ).toMatchObject(prohibited);
  expect(
    decide({ ...p, prohibitions: [ban("use", constraint("purpose", "eq", service))] }, {}, vocab),
  ).toMatchObject(prohibited);
});

it("uses known broader prohibitions while refusing unknown permissions", () => {
  const unknown = "urn:action:unknown";
  const unknownPurpose = "urn:purpose:unknown";
  const vocab: TermsVocabulary = {
    actions: {
      ...vocabulary.actions,
      broader: new Map([...vocabulary.actions.broader, [unknown, ["read"]]]),
    },
    purposes: {
      ...vocabulary.purposes,
      broader: new Map([...vocabulary.purposes.broader, [unknownPurpose, [credit]]]),
    },
  };
  const p = { ...policy, permissions: [permit("use")] };
  expect(decide({ ...p, prohibitions: [ban(unknown)] }, { action: "read" }, vocab)).toMatchObject(
    prohibited,
  );
  expect(decide({ ...p, permissions: [permit(unknown)] }, { action: "read" }, vocab)).toMatchObject(
    unsupported,
  );
  expect(
    decide(
      { ...p, prohibitions: [ban("use", constraint("purpose", "eq", unknownPurpose))] },
      {},
      vocab,
    ),
  ).toMatchObject(prohibited);
  expect(
    decide(
      { ...p, prohibitions: [ban("use", constraint("purpose", "neq", credit))] },
      { purpose: unknownPurpose },
      vocab,
    ),
  ).toMatchObject(unsupported);
  expect(
    decide(
      { ...p, prohibitions: [ban("use", constraint("purpose", "neq", credit))] },
      { purpose: "urn:purpose:other" },
    ),
  ).toMatchObject(unsupported);
});

it("does not infer absence from a gap in the hierarchy", () => {
  const vocab = loadTermsVocabulary(versions.filter((_, index) => index !== 1));
  const p = {
    ...policy,
    prohibitions: [ban("use", constraint("purpose", "isNoneOf", [mortgage]))],
  };
  expect(
    decide(p, { purpose: "https://w3id.org/jeswr/awp#purpose/product-search" }, vocab),
  ).toMatchObject(missing);
  expect(decide({ ...policy, permissions: [permit("use")] }, {}, vocab)).toMatchObject(missing);
  const incomplete = {
    ...vocabulary,
    actions: {
      ...vocabulary.actions,
      broader: new Map([...vocabulary.actions.broader, ["read", ["use", "urn:action:unknown"]]]),
    },
  };
  expect(
    decide({ ...policy, permissions: [permit("read")] }, { action: "read" }, incomplete),
  ).toMatchObject(missing);
  expect(decide({ ...policy, prohibitions: [ban("use")] }, { action: "write" })).toMatchObject(
    prohibited,
  );
});

it("distinguishes unknown recipient kinds from a known empty set", () => {
  const p = { ...policy, permissions: [permit("distribute", recipient)] };
  expect(decide(p, { action: "share", recipientKinds: undefined })).toMatchObject(missing);
  expect(decide(p, { action: "share", recipientKinds: [] })).toMatchObject(indeterminate);
  expect(
    decide(p, { action: "share", recipientKinds: undefined, recipient: lender }),
  ).toMatchObject(permitted);
  expect(decide({ ...policy, permissions: [permit("use")] }, { action: "share" })).toMatchObject(
    indeterminate,
  );
  expect(decide({ ...p, prohibitions: [ban("use")] }, { action: "share" })).toMatchObject(
    prohibited,
  );
});

it("evaluates Harbour Bank's balance for a lender, marketing and an insurance quote", () => {
  const insurance = "urn:purpose:insurance-quote";
  const vocab = {
    ...vocabulary,
    purposes: {
      ...vocabulary.purposes,
      listed: new Set([...vocabulary.purposes.listed, insurance]),
    },
  };
  const p = {
    ...policy,
    permissions: [permit("use", purpose), permit("distribute", purpose, recipient)],
    prohibitions: [ban("distribute", constraint("purpose", "eq", marketing))],
    obligations: [deleteDuty],
  };
  expect(decide(p, { action: "read" })).toMatchObject(permitted);
  expect(decide(p, { action: "share" })).toMatchObject(permitted);
  expect(decide(p, { action: "share", purpose: marketing })).toMatchObject(prohibited);
  expect(decide(p, { action: "share", purpose: insurance }, vocab)).toMatchObject({
    ...indeterminate,
    term: "purpose",
  });
  expect(listDuties(p, use.admittedAt)).toMatchObject([
    { action: "delete", dueAt: "2027-02-11T12:00:00Z" },
  ]);
});

it("checks each duty form on the policy and on a permission", () => {
  for (const duty of [
    deleteDuty,
    { action: "delete", constraints: [constraint("dateTime", "lteq", after)] },
    { action: "inform" },
  ] as const) {
    expect(decide({ ...policy, permissions: [permit("use")], obligations: [duty] })).toMatchObject(
      permitted,
    );
    expect(
      decide({ ...policy, permissions: [{ ...permit("use"), duties: [duty] }] }),
    ).toMatchObject(permitted);
  }
});

it("checks storage under the same purpose, target and agent across overlapping permissions", () => {
  const p = {
    ...policy,
    permissions: [
      permit("use", constraint("elapsedTime", "lteq", "P18D")),
      { ...permit("archive", purpose), assignee: use.agent, target: use.target },
    ],
    prohibitions: [ban("archive", constraint("purpose", "eq", marketing))],
  };
  const reading = { ...use, action: "read" };
  expect(checkRetention(p, reading, after, vocabulary)).toEqual({ keeps: true });
  for (const change of [
    { agent: "urn:agent:other" },
    { target: "urn:item:other" },
    { purpose: marketing },
  ]) {
    const context = { ...reading, ...change };
    const result = checkRetention(p, context, after, vocabulary);
    expect(result).toMatchObject({
      keeps: false,
      decision: change.purpose ? prohibited : indeterminate,
    });
    if (!result.keeps && "at" in result) {
      expect(result.decision).toEqual(decide(p, { ...context, action: "store", at: result.at }));
    }
  }
});

it("finds a prohibition inside the interval, immediately after a fractional lower bound", () => {
  const lower = "2026-12-01T13:00:00.000000000123+01:00";
  const upper = "2026-12-01T12:00:00.000000000124Z";
  const p = {
    ...policy,
    permissions: [permit("archive")],
    prohibitions: [
      ban("use", constraint("dateTime", "gt", lower), constraint("elapsedTime", "lteq", "P19D")),
    ],
  };
  expect(checkRetention(p, use, lower, vocabulary)).toEqual({ keeps: true });
  const until = "2026-12-03T00:00:00Z";
  expect(decide(p, { action: "store", at: until })).toMatchObject(permitted);
  const result = checkRetention(p, use, until, vocabulary);
  expect(result).toMatchObject({ keeps: false, decision: prohibited });
  if (!result.keeps && "at" in result) {
    expect(decide(p, { action: "store", at: result.at })).toEqual(result.decision);
    const beforeEnd = permit("archive", constraint("dateTime", "lt", upper));
    expect(
      decide({ ...policy, permissions: [beforeEnd] }, { action: "store", at: result.at }),
    ).toMatchObject(permitted);
  }
});

it("checks exact boundaries and gaps in storage permissions", () => {
  const end = "2026-12-02T12:00:00Z";
  const early = permit("archive", constraint("elapsedTime", "lt", "P19D"));
  const p = {
    ...policy,
    permissions: [early, permit("archive", constraint("dateTime", "gt", end))],
  };
  expect(checkRetention(p, use, "2026-12-03T00:00:00Z", vocabulary)).toMatchObject({
    keeps: false,
    at: end,
    decision: indeterminate,
  });
  expect(
    checkRetention(
      { ...p, permissions: [early, permit("archive", constraint("dateTime", "gteq", end))] },
      use,
      end,
      vocabulary,
    ),
  ).toEqual({ keeps: true });
});

it("keeps a matching storage permission when another lacks the admission time", () => {
  const context = { ...use, admittedAt: "" };
  const p = { ...policy, permissions: [permit("archive", elapsed), permit("archive")] };
  expect(checkRetention(p, context, after, vocabulary)).toEqual({ keeps: true });
  expect(
    checkRetention({ ...p, obligations: [deleteDuty] }, context, after, vocabulary),
  ).toMatchObject({
    keeps: false,
    at: use.at,
    decision: missing,
  });
});

it("requires storage permission even for a single instant and rejects unreadable policies", () => {
  for (const p of [
    null,
    { ...policy, permissions: [permit("read")] },
    { ...policy, permissions: [permit("archive"), null] },
  ]) {
    expect(checkRetention(p, use, use.at, vocabulary)).toEqual({
      keeps: false,
      at: use.at,
      decision: decide(p, { action: "store" }),
    });
  }
});

it("reports readable duties separately from the decision and checks retention at the boundary", () => {
  const oneDay = constraint("elapsedTime", "lteq", "P1D");
  const dueAt = "2026-11-14T12:00:00Z";
  const p: OdrlPolicy = {
    ...policy,
    permissions: [{ ...permit("use"), duties: [{ action: "inform" }] }],
    obligations: [
      { action: "delete", constraints: [oneDay] },
      { action: "delete", constraints: [constraint("dateTime", "lteq", after)] },
    ],
  };
  expect(decide(p)).toMatchObject(permitted);
  expect(listDuties(p, use.admittedAt, use.at)).toMatchObject([
    { action: "delete", dueAt },
    { action: "delete", dueAt: after },
    { action: "inform", dueAt: use.at, assigner: policy.assigner },
  ]);
  expect(checkRetention(p, { ...use, at: dueAt }, dueAt, vocabulary)).toEqual({ keeps: true });
  expect(
    checkRetention(p, { ...use, at: dueAt }, "2026-11-20T12:00:00Z", vocabulary),
  ).toMatchObject({
    keeps: false,
    term: "delete",
    dueAt,
  });
  expect(
    checkRetention(
      { ...policy, permissions: [permit("archive", constraint("dateTime", "lt", dueAt))] },
      { ...use, at: dueAt },
      dueAt,
      vocabulary,
    ),
  ).toMatchObject({ keeps: false, at: dueAt, decision: { ...indeterminate, term: "dateTime" } });
  expect(
    checkRetention(
      { ...policy, permissions: [permit("archive", oneDay)] },
      { ...use, at: dueAt },
      after,
      vocabulary,
    ),
  ).toMatchObject({ keeps: false, decision: { ...indeterminate, term: "elapsedTime" } });
});

it("reports a readable deadline alongside an unsupported duty", () => {
  const p: OdrlPolicy = {
    ...policy,
    permissions: [permit("use")],
    obligations: [{ action: "compensate" }, deleteDuty],
  };
  expect(decide(p)).toMatchObject({ ...unsupported, term: "compensate" });
  expect(listDuties(p, use.admittedAt)).toMatchObject([
    { action: "delete", dueAt: "2027-02-11T12:00:00Z" },
  ]);
  expect(checkRetention(p, use, "2027-02-12T12:00:00Z", vocabulary)).toMatchObject({
    keeps: false,
    term: "delete",
  });
});

it("does not restart a deletion period on the next admission", () => {
  const p = { ...policy, obligations: [deleteDuty] };
  const forwarded = rewriteTimeLimits(p, use.admittedAt);
  expect(listDuties(forwarded, use.at)).toEqual(listDuties(p, use.admittedAt));
  expect(
    checkRetention(forwarded, { ...use, admittedAt: use.at }, "2027-02-12T12:00:00Z", vocabulary),
  ).toMatchObject({
    keeps: false,
    term: "delete",
  });
});

it("forwards the earlier upper limit and keeps the strict operator on a tie", () => {
  const admitted = "2026-11-13T12:00:00.000000000123Z";
  const tie = "2026-12-01T13:00:00.000000000123+01:00";
  const earlier = constraint("dateTime", "lteq", "2026-12-01T12:00:00.000000000122Z");
  const later = constraint("dateTime", "lt", "2026-12-01T12:00:00.000000000124Z");
  const strict = constraint("elapsedTime", "lt", "P18D");
  const inclusive = constraint("elapsedTime", "lteq", "P18D");
  const p = {
    ...policy,
    permissions: [permit("archive", strict, purpose, earlier), permit("archive", later, inclusive)],
    prohibitions: [
      ban("read", strict, constraint("dateTime", "lteq", tie)),
      ban("use", inclusive, constraint("dateTime", "lt", tie)),
    ],
  };
  const forwarded = rewriteTimeLimits(p, admitted);
  expect(forwarded.permissions).toEqual([
    permit("archive", earlier, purpose),
    permit(
      "archive",
      constraint("dateTime", "lteq", "2026-12-01T12:00:00.000000000123Z", `${xsd}dateTime`),
    ),
  ]);
  for (const rule of forwarded.prohibitions ?? []) {
    expect(rule.constraints).toHaveLength(1);
    expect(rule.constraints?.[0]).toMatchObject({ leftOperand: "dateTime", operator: "lt" });
    expect(decide({ ...policy, prohibitions: [rule] }, { at: tie })).toMatchObject(indeterminate);
  }
});

it("does not silently merge two different limits into the same operand", () => {
  for (const operator of ["gt", "gteq"] as const) {
    const p = {
      ...policy,
      permissions: [permit("archive", elapsed, constraint("dateTime", operator, before))],
    };
    expect(decide(p, { action: "store" })).toMatchObject(permitted);
    expect(() => rewriteTimeLimits(p, use.admittedAt)).toThrow(UnrepresentableTimeLimitsError);
  }
});

it("preserves exact instants, strict bounds and all other fields on forwarding", () => {
  const admitted = "2026-11-13T13:00:00.000000000123+01:00";
  const strict = constraint("elapsedTime", "lt", "P18D");
  const p: OdrlPolicy = {
    ...policy,
    permissions: [{ ...permit("archive", strict, purpose), duties: [deleteDuty] }],
    prohibitions: [ban("read", elapsed)],
    obligations: [deleteDuty],
  };
  const original = structuredClone(p);
  const forwarded = rewriteTimeLimits(p, admitted);
  const absolute = constraint(
    "dateTime",
    "lteq",
    "2027-02-11T12:00:00.000000000123Z",
    `${xsd}dateTime`,
  );
  expect(forwarded).toEqual({
    ...policy,
    permissions: [
      {
        ...permit(
          "archive",
          constraint("dateTime", "lt", "2026-12-01T12:00:00.000000000123Z", `${xsd}dateTime`),
          purpose,
        ),
        duties: [{ action: "delete", constraints: [absolute] }],
      },
    ],
    prohibitions: [ban("read", absolute)],
    obligations: [{ action: "delete", constraints: [absolute] }],
  });
  expect(p).toEqual(original);
  expect(rewriteTimeLimits(forwarded, use.at)).toEqual(forwarded);
  for (const at of ["2026-12-01T12:00:00.000000000122Z", "2026-12-01T12:00:00.000000000123Z"]) {
    const context = { admittedAt: admitted, at, action: "store" };
    const originalDecision = decide(p, context);
    const nextDecision = decide(forwarded, { ...context, admittedAt: use.at });
    expect(nextDecision.result).toBe(originalDecision.result);
    if (originalDecision.result === "not-decided") {
      expect(nextDecision).toMatchObject({ reason: originalDecision.reason, term: "dateTime" });
    }
  }
});

it("adding a prohibition or an unreadable term never creates a permission", () => {
  let seed = 20261201;
  function pick<T>(values: readonly T[]): T {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return values[seed % values.length] as T;
  }
  const actions = ["use", "read", "archive", "aggregate", "distribute", `${ODRL}derive`] as const;
  const conditions = [
    ...forms,
    constraint("count", "gt", 100),
    constraint("purpose", "eq", marketing),
  ];
  const results = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const p = {
      ...policy,
      permissions: Array.from({ length: pick([0, 1, 2, 3]) }, () =>
        permit(pick(actions), pick(conditions)),
      ),
      prohibitions: Array.from({ length: pick([0, 1, 2]) }, () =>
        ban(pick(actions), pick(conditions)),
      ),
    };
    const context = {
      action: pick(actions),
      purpose: pick([assessment, marketing, undefined]),
      count: pick([0, 10, 20, undefined]),
    };
    const result = decide(p, context).result;
    results.add(result);
    const added = decide(
      { ...p, prohibitions: [...p.prohibitions, ban(pick(actions), pick(conditions))] },
      context,
    );
    if (result !== "permitted") expect(added.result).not.toBe("permitted");
    expect(decide({ ...p, obligations: [{ action: "unreadable" }] }, context).result).not.toBe(
      "permitted",
    );
    expect(
      decide({ ...p, permissions: [...p.permissions, permit("write")] }, context).result,
    ).not.toBe("permitted");
  }
  expect(results).toEqual(new Set(["permitted", "prohibited", "not-decided"]));
});
