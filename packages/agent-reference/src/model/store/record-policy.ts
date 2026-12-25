// AUTHORED-BY Claude Opus 5.6
/**
 * RDF form of a published record policy (AC-4a): `ans:RecordPolicy` in
 * vocab/answerable-stores.ttl, checked by its shape in vocab/answerable-stores.shacl.ttl.
 */
import type { Term } from "@jeswr/fetch-rdf";
import { RequiredAs, SetFrom, TermFrom } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { type RecordPolicy, recordPolicySchema } from "../../mechanisms/record-policy.js";
import { XSD } from "../named-values.js";
import { RdfNode } from "../nodes.js";

const ANS = "https://answerableagents.org/ns#";
const CONCEPT = "https://answerableagents.org/ns/record-policy/";
const { literal, namedNode } = DataFactory;

class PolicyNode extends RdfNode {
  protected concept(property: string): string | undefined {
    const iri = this.iri(ANS + property);
    if (iri !== undefined && !iri.startsWith(CONCEPT))
      throw new TypeError(`Unknown record policy term at ${ANS + property}`);
    return iri?.slice(CONCEPT.length);
  }

  protected setConcept(property: string, code: string): void {
    this.setIri(ANS + property, CONCEPT + code);
  }

  protected setTyped(property: string, value: string, datatype: string): void {
    const term: Term = literal(value, namedNode(XSD + datatype));
    RequiredAs.object(this, ANS + property, term, TermFrom.itself);
  }
}

class RecordReaderNode extends PolicyNode {
  read() {
    const purpose = this.concept("readOnlyFor");
    return {
      reader: this.concept("readerClass"),
      entries: this.concept("mayRead"),
      ...(purpose === undefined ? {} : { purpose }),
    };
  }

  write(reader: RecordPolicy["readers"][number]): void {
    this.types.add(`${ANS}RecordReader`);
    this.setConcept("readerClass", reader.reader);
    this.setConcept("mayRead", reader.entries);
    if ("purpose" in reader) this.setConcept("readOnlyFor", reader.purpose);
  }
}

const READER_ORDER = ["principal", "operator", "other-party", "forum"];

export class RecordPolicyNode extends PolicyNode {
  private get readers(): Set<RecordReaderNode> {
    return SetFrom.subjectPredicate(
      this,
      `${ANS}recordReader`,
      (term) => new RecordReaderNode(term as Term, this.dataset),
      TermFrom.instance,
    );
  }

  /** Read the policy, or throw when the graph doesn't state one the profile allows. */
  toPolicy(): RecordPolicy {
    if (!this.types.has(`${ANS}RecordPolicy`)) throw new TypeError("Expected a record policy");
    const duration = this.text(`${ANS}timeForClaims`, `${XSD}duration`);
    const given = this.text(`${ANS}timeForClaimsGiven`, `${XSD}boolean`);
    if (given !== "true" && given !== "false")
      throw new TypeError("Expected whether a time for claims was given");
    return recordPolicySchema.parse({
      readers: [...this.readers]
        .map((reader) => reader.read())
        .sort(
          (a, b) => READER_ORDER.indexOf(a.reader ?? "") - READER_ORDER.indexOf(b.reader ?? ""),
        ),
      period: this.text(`${ANS}recordPeriod`, `${XSD}duration`),
      timeForClaims: {
        given: given === "true",
        ...(duration === undefined ? {} : { duration }),
      },
      afterDeletion: this.concept("afterDeletion"),
      endOfPeriod: this.concept("endOfPeriod"),
    });
  }

  /** Write a policy under `id`, with one node for each reader. */
  static write(id: string, policy: RecordPolicy, dataset: Store): RecordPolicyNode {
    const node = new RecordPolicyNode(id, dataset);
    node.types.add(`${ANS}RecordPolicy`);
    for (const reader of policy.readers) {
      const entry = new RecordReaderNode(`${id}:reader:${reader.reader}`, dataset);
      entry.write(reader);
      node.readers.add(entry);
    }
    node.setTyped("recordPeriod", policy.period, "duration");
    node.setTyped("timeForClaimsGiven", String(policy.timeForClaims.given), "boolean");
    if (policy.timeForClaims.given)
      node.setTyped("timeForClaims", policy.timeForClaims.duration, "duration");
    node.setConcept("afterDeletion", policy.afterDeletion);
    node.setConcept("endOfPeriod", policy.endOfPeriod);
    return node;
  }
}
