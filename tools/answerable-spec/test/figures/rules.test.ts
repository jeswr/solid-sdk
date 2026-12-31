// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { describe, expect, it } from "vitest";
import { openContext } from "../../src/context.ts";
import { checks, checksOf } from "../../src/figures/checks.ts";
import { flowFacts } from "../../src/figures/facts.ts";
import { flowFaults } from "../../src/figures/flow-rules.ts";
import { type Flow, readFlows, readRules } from "../../src/figures/read.ts";
import type { Context } from "../../src/model.ts";
import { FORMAL } from "../../src/names.ts";
import part from "../../src/parts/figures.ts";
import { inspect } from "../../src/run.ts";

const FLOW = `${FORMAL}/figures/mortgage-flow.ttl`;
const APPLICATION = `${FORMAL}/figures/mortgage-application.ttl`;
const ACCEPTANCE = `${FORMAL}/figures/mortgage-acceptance.ttl`;
const APPROVAL = `${FORMAL}/figures/approval.ttl`;

/** Without the graphs, which are parsed when they are first read. */
const pick = ({ read, list, exists }: Context) => ({ read, list, exists });

/** What the part says after one change to one file, which has to be possible exactly once. */
async function faultsWith(path: string, before: string, now: string) {
  const source = openContext().read(path);
  expect(source.split(before)).toHaveLength(2);
  const changed = openContext(undefined, { [path]: source.replace(before, () => now) });
  // The figures need these two folders. Parsing every graph for each test would take a minute.
  const data = parseRdfSync("");
  for (const file of changed.list(`${FORMAL}/{flows,figures,key-change}/*.ttl`))
    data.addQuads([...parseRdfSync(changed.read(file))]);
  return (await inspect([part], { ...pick(changed), data, shapes: data })).findings;
}

const part_ = (name: string, rest = "") =>
  `[ a ans:StepPart ; ans:messagePart part:${name}${rest} ]`;

describe("the list of checks", () => {
  it("names the clauses that the rules check, and no other", () => {
    const { read } = openContext();
    const sources = ["flow-rules", "mandates", "figure", "sequence"].map((name) =>
      read(`tools/answerable-spec/src/figures/${name}.ts`),
    );
    const named = new Set(sources.join().match(/(?<=")(?:CORE-[A-Z]+|[A-Z]{2})-\d+(?=")/g));
    expect(checks.map((one) => one.clause).sort()).toEqual([...named].sort());
  });

  it("says for a figure what is not checked at all", () => {
    expect(checksOf(["CM-6"])).toBe("Not checked: CM-6 as a whole. [All checks](checks.md).");
  });
});

describe("a lookup", () => {
  it("lists someone only when its answer says so", async () => {
    const source = openContext().read(FLOW);
    const changed = openContext(undefined, {
      [FLOW]: source.replace(" ; ans:answerLists :lender", ""),
    });
    const flow = readFlows(changed.data).get("https://answerableagents.org/ns/flow/mortgage");
    const said = flowFacts(flow as Flow).filter((fact) => fact.property === "answerLists");
    expect(said.map((fact) => fact.verb)).toEqual(["lists"]);
  });
});

describe("the order of a flow", () => {
  it("refuses a figure whose steps could not happen in this order", async () => {
    const findings = await faultsWith(
      `${FORMAL}/flows/asking-for-more.ttl`,
      "( :request :challenge ",
      "( :challenge :request ",
    );
    const said = findings.filter(({ where }) => where.endsWith("/figure/asking-for-more"));
    expect(said.map(({ what }) => what).join("\n")).toContain(
      'cannot have sent this challenge in state "open"',
    );
  });

  it("allows a question about an action that never happens, only from who would do it", async () => {
    const findings = await faultsWith(
      `${FORMAL}/flows/withdrawal.ttl`,
      'rdfs:label "I accept these terms" ;\n    ans:sender :sams-agent',
      'rdfs:label "I accept these terms" ;\n    ans:sender :lenders-agent',
    );
    expect(findings.map(({ what }) => what).join("\n")).toContain(
      "is about an action that is not in the flow",
    );
  });
});

describe("a figure of cases is refused", () => {
  const Cases = `${FORMAL}/key-change/cases.ttl`;
  const Figure = `${FORMAL}/figures/key-change.ttl`;
  it.each<[string, string, string, string, string]>([
    [
      "when a case states a result that its rule does not give",
      Cases,
      'ans:publishedResult r:representation-invalid ; ans:proposedResult <https://w3id.org/jeswr/awp#result/authority-valid> ;\n    ans:relatedTheorem "change_witness"',
      'ans:publishedResult r:unknown-key ; ans:proposedResult <https://w3id.org/jeswr/awp#result/authority-valid> ;\n    ans:relatedTheorem "change_witness"',
      "the published rule gives another result",
    ],
    ["when no graph describes a case", Figure, "k:case-3", "k:case-99", "which no graph describes"],
    ["when it shows a case twice", Figure, "k:case-3", "k:case-1", "shows a case twice"],
    ["when it shows two new keys", Figure, "k:case-3", "k:case-18", "shows 2 new keys"],
  ])("%s", async (_, path, before, now, what) => {
    const findings = await faultsWith(path, before, now);
    const said = findings.filter(({ where }) => where.endsWith("/figure/key-change"));
    expect(said.map((finding) => finding.what).join("\n")).toContain(what);
  });
});

describe("a flow is refused", () => {
  it.each<[string, string, string, string, string]>([
    [
      "when a required part is missing",
      `        ${part_("terms", " ; ans:drawnFrom :mandate")},\n`,
      "",
      'lacks the part "Terms"',
      "propose",
    ],
    [
      "when a part does not belong to the kind",
      `${part_("content")},\n        ${part_("evidence", " ; ans:carries :balance")}`,
      `${part_("content")},\n        ${part_("carriage")}, ${part_("evidence", " ; ans:carries :balance")}`,
      'has the part "Carriage"',
      "propose",
    ],
    [
      "when a document travels in the wrong part",
      "part:evidence ; ans:carries :balance",
      "part:authority ; ans:carries :balance",
      'carries "Balance statement" in the part "Authority"',
      "CORE-M-6",
    ],
    [
      "when a message is signed with a key of someone else",
      "ans:kind kind:propose ;\n    ans:signingKey :agents-key",
      "ans:kind kind:propose ;\n    ans:signingKey :lenders-key",
      "is signed with a key that is not one of Sam's agent",
      "CORE-M-1",
    ],
    [
      "when a document is signed with a key of someone else",
      "ans:issuer :bank ; ans:signingKey :banks-key",
      "ans:issuer :bank ; ans:signingKey :agents-key",
      "is signed with a key that is not one of Chase",
      "CORE-D-2",
    ],
    [
      "when the issuer may not sign that kind of document",
      "ans:issuer :bank ; ans:signingKey :banks-key",
      "ans:issuer :sam ; ans:signingKey :sams-key",
      "is signed by Sam, who is no source",
      "CORE-M-6",
    ],
    [
      "when the issuer takes no part in the flow",
      "ans:issuer :bank ; ans:signingKey :banks-key",
      "ans:issuer :somebody ; ans:signingKey :banks-key",
      "comes from someone who is not in the flow",
      "CORE-M-6",
    ],
    [
      "when a document has no known type",
      "ans:documentType ans:Statement",
      "ans:documentType ans:Rumor",
      'The document "Balance statement" has no known type',
      "",
    ],
    [
      "when a document names something that is not there",
      "ans:refersTo :sam ",
      "ans:refersTo :nobody ",
      "names nobody, which is not in the flow",
      "",
    ],
    [
      "when a mandate is from someone the agent does not act for",
      "ans:namesAgent :sams-agent ;",
      "ans:namesAgent :lenders-agent ;",
      "for whom Rocket Mortgage's agent does not act",
      "AU-2",
    ],
    [
      "when a mandate names no agent",
      "ans:namesAgent :sams-agent ;",
      "",
      "does not name one agent",
      "AU-3",
    ],
    [
      "when a mandate names no key under version 0.1",
      "    ans:followsLaterRule <https://answerableagents.org/ns/later-rule/mandate-names-agent> ;\n",
      "",
      "does not name the key of the agent",
      "AU-3",
    ],
    [
      "when a mandate names a key under version 0.2",
      "ans:namesAgent :sams-agent ;",
      "ans:namesAgent :sams-agent ; ans:namesKey :agents-key ;",
      "names a key, although",
      "AU-3",
    ],
    [
      "when an approval names an action that was not asked about",
      "ans:namesAction :accept ;",
      "ans:namesAction :accept, :apply ;",
      "is for another action than the one that was asked about",
      "CORE-E-7",
    ],
    [
      "when an approval is for another action than was asked",
      "ans:namesAction :accept ;",
      "ans:namesAction :apply ;",
      "is for another action than the one that was asked about",
      "CORE-E-7",
    ],
    [
      "when the approver said no",
      "ans:approved true",
      "ans:approved false",
      "in no step in which the approver says yes",
      "CORE-E-7",
    ],
    [
      "when nobody asked for the approval",
      ":ask-sam :sam-approves",
      ":sam-approves",
      "answers no request for this action",
      "CORE-E-14",
    ],
    [
      "when the approval comes after the action",
      ":ask-sam :sam-approves :accept",
      ":accept :ask-sam :sam-approves",
      "comes before its approval",
      "CORE-E-7",
    ],
    [
      "when a message answers one that comes later",
      ":apply :look-up-bank :check-bank-key :offer :ask-sam :sam-approves :accept",
      ":apply :look-up-bank :check-bank-key :ask-sam :sam-approves :accept :offer",
      "answers a message that was not sent before it",
      "CORE-M-11",
    ],
    [
      "when the proof of a message does not cover its offer",
      "ans:issuer :lenders-agent ; ans:signingKey :lenders-key",
      "ans:issuer :sams-agent ; ans:signingKey :agents-key",
      "that its own proof does not cover",
      "CM-2",
    ],
    [
      "when the kind of a message is unknown",
      "ans:recipient :lenders-agent ; ans:kind kind:propose",
      "ans:kind kind:shout",
      "has no known kind of message",
      "CORE-M-7",
    ],
    [
      "when a message has no recipient in the flow",
      "ans:recipient :lenders-agent ; ans:kind kind:propose",
      "ans:recipient :nobody ; ans:kind kind:propose",
      "is addressed to someone who is not in the flow",
      "CORE-M-2",
    ],
    [
      "when a message goes to its own sender",
      "ans:recipient :lenders-agent ; ans:kind kind:propose",
      "ans:recipient :sams-agent ; ans:kind kind:propose",
      "is sent to its own sender",
      "CORE-M-2",
    ],
    [
      "when an identity provider without a key could issue the mandate",
      "ans:canBeIssuedBy :identity-provider",
      "ans:canBeIssuedBy :bank-register",
      "can be issued by FDIC, who has no key",
      "AU-2",
    ],
    [
      "when a second issuer needs a profile that the flow does not use",
      "profile/authority/mandate-credential>",
      "profile/authority/mandate-signed>",
      "has a second issuer, and the flow does not use mandate-credential",
      "AU-2",
    ],
    [
      "when an acceptance leaves out the approval that was asked for",
      "ans:carries :mandate, :approval",
      "ans:carries :mandate",
      "needed an approval and does not carry it",
      "CM-4",
    ],
    [
      "when an acceptance carries no mandate",
      "ans:carries :mandate, :approval",
      "ans:carries :approval",
      "accepts and carries no mandate",
      "CM-4",
    ],
    [
      "when an identity provider could issue a statement of someone else",
      "ans:issuer :bank ; ans:signingKey :banks-key",
      "ans:issuer :bank ; ans:signingKey :banks-key ; ans:canBeIssuedBy :identity-provider",
      "is no mandate, so an identity provider cannot issue it for Chase",
      "",
    ],
    [
      "when a register cites a number of something that is no register",
      "ans:citesNumberIn :bank-register",
      "ans:citesNumberIn :bank",
      "GLEIF cites a number in something that is no register",
      "TF-4",
    ],
  ])("%s", async (_, before, now, what, clause) => {
    const findings = await faultsWith(FLOW, before, now);
    const found = findings.filter((finding) => finding.what.includes(what));
    expect(found.map((finding) => finding.where)).toContain(
      "https://answerableagents.org/ns/flow/mortgage",
    );
    // The figures of that flow are refused with it.
    expect(found.map((finding) => finding.where)).toContain(
      "https://answerableagents.org/ns/figure/mortgage-application",
    );
    if (/^[A-Z]/.test(clause)) expect(found[0]?.what).toContain(clause);
  });

  it("when its published mandate is bound to a key of another agent", async () => {
    const path = `${FORMAL}/flows/approval-of-one-action.ttl`;
    const findings = await faultsWith(path, "ans:namesKey :agent-key", "ans:namesKey :team-key");
    expect(findings.map((finding) => finding.what).join()).toContain(
      "names a key that is not one of The operations team's agent (AU-3)",
    );
  });
});

describe("a figure is refused", () => {
  it.each<[string, string, string, string, string]>([
    [
      "when it shows something that is not in the flow",
      APPLICATION,
      "ans:depictionOf m:fibo",
      "ans:depictionOf m:dictionary",
      "shows dictionary, which is not in the flow",
    ],
    [
      "when it shows a thing twice",
      APPLICATION,
      "ans:depictionOf m:fibo",
      "ans:depictionOf m:bank",
      "shows bank twice",
    ],
    [
      "when it has words for an arrow that the flow does not support",
      APPLICATION,
      "ans:arrowFrom m:sam ; ans:arrowTo m:sams-key",
      "ans:arrowFrom m:bank ; ans:arrowTo m:sams-key",
      "and the flow states no such thing",
    ],
    [
      "when it leaves out a statement that the flow does not make",
      APPLICATION,
      "ans:arrowFrom m:balance ; ans:arrowTo m:sam ",
      "ans:arrowFrom m:balance ; ans:arrowTo m:lender ",
      "and the flow states no such thing",
    ],
    [
      "when it hides a part of the message",
      APPLICATION,
      `[ ans:messagePart part:terms ; ans:words "For this mortgage only" ],`,
      "",
      'leaves out the part "Terms"',
    ],
    [
      "when it shows a part that the message lacks",
      ACCEPTANCE,
      "None: no new claim of fact",
      "Chase's statement",
      'shows a part "Evidence" that the message lacks',
    ],
    [
      "when it gives two signers one color",
      APPLICATION,
      `ans:color "magenta"`,
      `ans:color "blue"`,
      "both sign and have one color",
    ],
    [
      "when it prints an identifier that is not the entity's",
      APPLICATION,
      "LEI 7H6GLXDRUGQFU57RNE97",
      "LEI 7H6GLXDRUGQFU57RNE98",
      "which is none of the identifiers in the flow (ID-1)",
    ],
    [
      "when it names an icon that does not exist",
      APPLICATION,
      `ans:icon "globe"`,
      `ans:icon "planet"`,
      'the icon "planet"',
    ],
    [
      "when it names a color that does not exist",
      APPLICATION,
      `ans:color "magenta"`,
      `ans:color "pink"`,
      'the color "pink"',
    ],
    [
      "when it gives no reason for an arrow outside the specifications",
      ACCEPTANCE,
      `rdfs:comment "The commitments`,
      `rdfs:seeAlso "The commitments`,
      "without two ends and a reason",
    ],
    [
      "when it draws no message of its flow",
      APPLICATION,
      "ans:drawsMessage m:apply",
      "ans:drawsMessage m:look-up-bank",
      "is not a message of its flow",
    ],
    [
      "when its flow does not exist",
      APPROVAL,
      "ns/flow/approval-of-one-action> ;",
      "ns/flow/other> ;",
      "draws a flow that no graph describes",
    ],
    [
      "when two things touch",
      APPLICATION,
      "m:lender ; ans:atX 438",
      "m:lender ; ans:atX 300",
      '"NMLS" touch',
    ],
    [
      "when a text does not fit its box",
      APPLICATION,
      "Apply to borrow $380,000",
      "Apply to borrow $380,000 for a house",
      "is wider than its box",
    ],
    [
      "when something stands outside the canvas",
      APPLICATION,
      "m:bank ; ans:atX 674",
      "m:bank ; ans:atX 780",
      "partly outside the canvas",
    ],
    [
      "when a name is almost cut off at the edge",
      APPLICATION,
      `ans:note "keeps the LEI list"`,
      `ans:note "keeps the whole list of LEIs"`,
      "almost cut off at the edge",
    ],
    [
      "when a label has no place without touching something",
      APPLICATION,
      "or passes\\na face\\ncheck",
      "or passes a long face check\\nwith a phone or a laptop\\nor a tablet at home",
      "no free place for the label",
    ],
    [
      "when it leaves out an arrow to one part that has no such arrow",
      ACCEPTANCE,
      "ans:inPart part:content",
      "ans:inPart part:header",
      "and the flow states no such thing",
    ],
  ])("%s", async (_, path, before, now, what) => {
    const findings = await faultsWith(path, before, now);
    expect(findings.map((finding) => finding.what).join("\n")).toContain(what);
  });

  it("when a document has no signer in the figure", async () => {
    const source = openContext().read(APPLICATION);
    const issuer = source.split("\n").find((line) => line.includes("m:lei-issuer ;")) as string;
    const findings = await faultsWith(APPLICATION, issuer, "");
    expect(findings.map((finding) => finding.what)).toContain(
      'it shows "vLEI credential" and not who signed it (CORE-M-6)',
    );
  });

  it("when a sequence leaves out someone who acts", async () => {
    const source = openContext().read(APPROVAL);
    const agent = source.split("\n").find((line) => line.includes("flow:agent ;")) as string;
    const findings = await faultsWith(APPROVAL, agent, "");
    expect(findings.map((finding) => finding.what).join()).toContain(
      "leaves out The operations team's agent, who takes part in a step (CORE-M-10)",
    );
  });

  describe("an approval of an acceptance and its delivery", () => {
    const offer = `${FORMAL}/flows/offer-and-acceptance.ttl`;
    // Whatever the flow says today, both the question and the approval are for the two actions.
    const both = (before = "", now = "") => {
      const text = openContext()
        .read(offer)
        .replace(/ans:reliesOn :sams-mandate, :approval ;/g, "")
        .replace(/ans:(namesAction|forAction) :accept\b(?!,)/g, "ans:$1 :accept, :send-evidence")
        .replace(":send-evidence a ans:MessageStep ;", relies);
      expect(text).toContain(before);
      const { data } = openContext(undefined, {
        [offer]: text.replaceAll(before || relies, () => now || relies),
      });
      const flow = readFlows(data).get("https://answerableagents.org/ns/flow/offer-and-acceptance");
      return flowFaults(flow as Flow, readRules(data)).map((one) => one.what);
    };
    const relies = ":send-evidence a ans:MessageStep ; ans:reliesOn :approval ;";

    it("may cover both", () => {
      expect(both()).toEqual([]);
    });

    it("covers no other two actions", () => {
      expect(both("ans:kind kind:deliver", "ans:kind kind:inform").join()).toContain(
        "only accepting an offer and delivering what it needs go together",
      );
    });

    it("covers a delivery only after the acceptance", () => {
      expect(both(":accept :send-evidence", ":send-evidence :accept").join()).toContain(
        "covers a delivery that comes before its acceptance",
      );
    });

    it("is what the delivery relies on", () => {
      expect(both(relies, ":send-evidence a ans:MessageStep ;").join()).toContain(
        "needed an approval and does not rely on it",
      );
    });
  });

  it.each([
    ["may follow the question", ":ask", undefined],
    ["needs a question", ":offer", "closes no question that was asked before it"],
  ])("the end of a question %s", (_, closes, what) => {
    const path = `${FORMAL}/flows/withdrawal.ttl`;
    const text = openContext()
      .read(path)
      .replace(/:withdraw( :cancel-approval)? \) \./, ":withdraw :end ) .");
    const { data } = openContext(undefined, {
      [path]: `${text}\n:end a ans:ApprovalCancellationStep ; rdfs:label "Never mind" ;
        ans:agent :sams-agent ; ans:approver :sam ; ans:forAction :accept ; ans:refersTo ${closes} ; ans:about :withdraw .`,
    });
    const flow = readFlows(data).get("https://answerableagents.org/ns/flow/withdrawal") as Flow;
    expect(flow.steps.at(-1)?.type).toBe("ApprovalCancellation");
    const faults = flowFaults(flow, readRules(data)).map((one) => one.what);
    if (what) expect(faults.join()).toContain(what);
    else expect(faults).toEqual([]);
  });
});
