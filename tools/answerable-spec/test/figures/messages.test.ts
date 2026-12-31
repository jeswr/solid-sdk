// AUTHORED-BY Codex GPT-6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { LiteralFrom, OptionalAs, SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { describe, expect, it } from "vitest";
import { openContext } from "../../src/context.ts";
import { flowFaults } from "../../src/figures/flow-rules.ts";
import { type Flow, readFlows, readRules, type Step } from "../../src/figures/read.ts";
import { checkOrder } from "../../src/flows/flow.ts";
import { Node, nodeOf } from "../../src/flows/graph.ts";
import { ANS, AWP, FORMAL, NS } from "../../src/names.ts";

const { data } = openContext();
const flows = readFlows(data);
const rules = readRules(data);
const reference = (name: string) => flows.get(`${NS}flow/${name}`) as Flow;
const findings = (flow: Flow) => flowFaults(flow, rules).map(({ what }) => what);
const part = (name: string) => `${NS}message-part/${name}`;
const kind = (name: string) => `${AWP}kind/${name}`;
const publicRead = `${NS}config/public-read/0.1`;

/** Change the two ends of a recorded request and answer together in the example graph. */
function example() {
  const context = openContext();
  const graph = parseRdfSync("");
  for (const file of context.list(`${FORMAL}/flows/*.ttl`))
    graph.addQuads([...parseRdfSync(context.read(file))]);
  const name = `${NS}flow/request-with-evidence`;
  const node = (iri: string) => nodeOf(graph, iri);
  const flow = node(name);
  const sent = node(`${name}/claim`);
  const reply = node(`${name}/received`);
  const links = (source: Node, property: string) =>
    SetFrom.subjectPredicate(source, ANS + property, TermAs.instance(Node), TermFrom.instance);
  const set = (source: Node, property: string, target?: Node) =>
    OptionalAs.object(source, ANS + property, target, TermFrom.instance);
  const unrestricted = (source: Node) => {
    set(source, "recipient");
    OptionalAs.object(source, `${ANS}unrestrictedAudience`, true, LiteralFrom.boolean);
  };
  const parts = (source: Node, ...names: string[]) => {
    const rows = links(source, "part");
    for (const row of [...rows])
      if (names.includes(row.optional("messagePart") ?? "")) rows.delete(row);
  };
  return {
    node,
    flow,
    sent,
    reply,
    set,
    links,
    unrestricted,
    parts,
    check: () =>
      flowFaults(readFlows(graph).get(name) as Flow, readRules(graph)).map(({ what }) => what),
    order: () => checkOrder(graph, name),
  };
}

describe("sender and audience", () => {
  function publicQuery() {
    const e = example();
    e.set(e.flow, "configuration", e.node(publicRead));
    e.set(e.sent, "sender");
    e.set(e.sent, "signingKey");
    e.parts(e.sent, "authority", "evidence", "provenance", "terms");
    e.unrestricted(e.reply);
    return e;
  }

  it("follows both ends of a public request and an answer for anyone", () => {
    const e = publicQuery();
    expect(e.check()).toEqual([]);
    expect(e.order()).toEqual([]);
  });

  it("keeps independent sender and receiver states for a message to self", () => {
    const e = example();
    e.set(e.sent, "recipient", e.sent.node("sender"));
    e.set(e.reply, "sender", e.sent.node("sender"));
    e.set(e.reply, "signingKey", e.sent.node("signingKey"));
    expect(e.check()).toEqual([]);
    expect(e.order()).toEqual([]);
  });

  it("allows only public kinds selected by the configuration", () => {
    const e = publicQuery();
    e.set(e.flow, "configuration", e.node(`${NS}config/baseline/0.1`));
    expect(e.check().join()).toContain("without a proof");
    e.set(e.flow, "configuration", e.node(publicRead));
    e.set(e.sent, "kind", e.node(kind("deliver")));
    expect(e.check().join()).toContain("without a proof");
  });

  it("checks what a public request leaves out", () => {
    const e = example();
    e.set(e.flow, "configuration", e.node(publicRead));
    e.set(e.sent, "signingKey");
    const notes = e.check().join();
    expect(notes).toContain("names a sender");
    expect(notes).toContain("Authority");
    expect(notes).toContain("Evidence");
  });

  it.each(["principal", "operator"])("leaves the %s out of a public request", (property) => {
    const e = publicQuery();
    e.set(e.sent, property, e.node(`${e.flow.value}/claimant`));
    expect(e.check().join()).toContain("names a sender, principal or operator");
  });

  it("distinguishes an absent recipient from an explicit unrestricted audience", () => {
    const e = example();
    const recipient = e.sent.node("recipient");
    e.set(e.sent, "recipient");
    expect(e.check().join()).toContain("addressed to someone who is not in the flow");
    e.unrestricted(e.sent);
    e.set(e.sent, "recipient", recipient);
    expect(e.check().join()).toContain("both a recipient and an unrestricted audience");
  });
});

describe("the parts selected by a kind", () => {
  it("includes the principal's terms on messages that convey statements", () => {
    const e = example();
    e.parts(e.sent, "terms");
    expect(e.check().join()).toContain('lacks the part "Terms"');
    e.parts(e.sent, "evidence");
    expect(e.check()).toEqual([]);
  });

  it("permits omission of an unneeded provenance row on a reply", () => {
    const e = example();
    e.parts(e.reply, "provenance");
    expect(e.check()).toEqual([]);
  });

  it("keeps one row per signed part", () => {
    const e = example();
    const header = e.reply
      .nodes("part")
      .find((row) => row.optional("messagePart") === "header") as Node;
    e.links(e.sent, "part").add(header);
    expect(e.check().join()).toContain('repeats the part "Header and proof"');
  });

  it("requires each row to identify just one signed part", () => {
    const e = example();
    const header = e.sent
      .nodes("part")
      .find((row) => row.optional("messagePart") === "header") as Node;
    e.links(header, "messagePart").add(e.node(part("content")));
    expect(e.check().join()).toContain("one part per row");
  });

  it("accepts an unsigned carriage outside the signed parts", () => {
    const e = example();
    e.set(e.sent, "carriage", e.node(part("carriage")));
    expect(e.check()).toEqual([]);
    e.set(e.sent, "carriage", e.node(part("content")));
    expect(e.check().join()).toContain("is not carriage");
  });

  it.each(["report", "propose"])("uses a domain kind named %s only under its profile", (name) => {
    const e = example();
    const profile = e.node("https://example.org/profiles/report");
    const report = e.node(`https://example.org/kinds/${name}`);
    e.set(e.reply, "kind", report);
    for (const row of ["header", "content", "terms"])
      e.links(report, "requiresPart").add(e.node(part(row)));
    e.set(report, "optionalPart", e.node(part("provenance")));
    expect(e.check().join()).toContain("has no known kind");
    e.set(profile, "addsKind", report);
    expect(e.check().join()).toContain("has no known kind");
    e.links(e.flow.node("configuration") as Node, "selects").add(profile);
    expect(e.check()).toEqual([]);
    expect(e.order()).toEqual([]);
    e.parts(e.reply, "content");
    expect(e.check().join()).toContain('lacks the part "Content"');
  });
});

function changed(name: string, id: string, change: (step: Step) => Step): Flow {
  const flow = reference(name);
  return {
    ...flow,
    steps: flow.steps.map((step) => (step.id === `${flow.id}/${id}` ? change(step) : step)),
  };
}

describe("documents and the action they support", () => {
  const flow = reference("request-with-evidence");
  const original = changed("request-with-evidence", "claim", (step) => ({
    ...step,
    parts: step.parts.map((row) =>
      row.part === part("content")
        ? { ...row, carries: [`${flow.id}/income`] }
        : { ...row, carries: row.carries.filter((id) => id !== `${flow.id}/income`) },
    ),
  }));

  it("carries a signed statement as original content", () => {
    expect(findings(original)).toEqual([]);
  });

  it("uses the issuer's key for an original statement made by the sender", () => {
    const signed = (key: string) => ({
      ...original,
      documents: original.documents.map((one) =>
        one.id === `${flow.id}/income`
          ? { ...one, issuer: `${flow.id}/claimants-agent`, signingKey: `${flow.id}/${key}` }
          : one,
      ),
    });
    expect(findings(signed("claimants-agent-key"))).toEqual([]);
    expect(findings(signed("employer-key")).join()).toContain(
      "is signed with a key that is not one of",
    );
  });

  it("includes a statement attesting the approval in Authority", () => {
    const attested = changed("asking-for-more", "ask-again", (step) => ({
      ...step,
      parts: step.parts
        .filter((row) => row.part !== part("evidence"))
        .map((row) =>
          row.part === part("authority")
            ? { ...row, carries: [...row.carries, `${NS}flow/asking-for-more/attestation`] }
            : row,
        ),
    }));
    expect(findings(attested)).toEqual([]);
  });

  it("distinguishes showing the other party's mandate from relying on it", () => {
    const name = "offer-and-acceptance";
    const mandate = `${NS}flow/${name}/sams-mandate`;
    const shown = (reliesOn: string[]) =>
      changed(name, "offer", (step) => ({
        ...step,
        reliesOn,
        parts: step.parts.map((row) =>
          row.part === part("authority") ? { ...row, carries: [...row.carries, mandate] } : row,
        ),
      }));
    expect(findings(shown([]))).toEqual([]);
    expect(findings(shown([mandate])).join()).toContain(
      "rests on a mandate that names another agent",
    );
  });

  it("can present an earlier mandate alongside the one that covers an acceptance", () => {
    const name = "offer-and-acceptance";
    const earlier = `${NS}flow/${name}/lenders-mandate`;
    const accept = changed(name, "accept", (step) => ({
      ...step,
      parts: step.parts.map((row) =>
        row.part === part("authority") ? { ...row, carries: [...row.carries, earlier] } : row,
      ),
    }));
    expect(findings(accept)).toEqual([]);
    const other = changed(name, "accept", (step) => ({
      ...step,
      parts: step.parts.map((row) =>
        row.part === part("authority")
          ? { ...row, carries: [earlier, `${NS}flow/${name}/approval`] }
          : row,
      ),
    }));
    expect(findings(other).join()).toContain("carries no mandate");
  });

  it("links the approved delivery to the acceptance the request showed", () => {
    const name = "offer-and-acceptance";
    expect(findings(reference(name))).toEqual([]);
    const different = changed(name, "send-evidence", (step) => ({
      ...step,
      namesAgreementFrom: `${NS}flow/${name}/apply`,
    }));
    expect(findings(different).join()).toContain("another acceptance");
  });
});
