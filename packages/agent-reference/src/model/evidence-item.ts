// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
import type { Term } from "@jeswr/fetch-rdf";
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import { objectTerms } from "@jeswr/rdf-serialize/wrapper";
import { CredentialNode } from "@jeswr/solid-vc";
import { TermAs } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { canonicalJson, digestBytes } from "../core/canonical.js";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { AWP } from "../profile/vocabulary.js";
import { inspectEvidenceEnvelope, inspectEvidenceJws } from "../wire/evidence-jws.js";
import { type PublicKeyRecord, verifyCompact } from "../wire/jws-compact.js";
import { attachmentTerm, materializeAttachments } from "./attachments.js";
import { CoreNode, type ModelSpec, makeNode, registerModel } from "./core-node.js";
import type { EvidenceItem, JsonObject } from "./inputs.js";
import { NamedValuesNode, scopedId } from "./named-values.js";
import { RdfNode } from "./nodes.js";

const credentialResolvers = new WeakMap<Store, (digest: string) => string | undefined>();
export function bindCredentialResolver(
  dataset: Store,
  resolve: (digest: string) => string | undefined,
): void {
  credentialResolvers.set(dataset, resolve);
}

const VC = "https://www.w3.org/2018/credentials#";
const SEC = "https://w3id.org/security#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const roles = [
  "representation",
  "approval",
  "credential",
  "grant",
  "membership",
  "authorisation",
] as const;
export const evidenceItemSpec: ModelSpec = {
  type: AWP + "EvidenceItem",
  fields: {
    role: { term: AWP + "role", kind: "enum", prefix: AWP + "evidence-role/", values: roles },
    format: { term: AWP + "format", kind: "text" },
    terms: { term: AWP + "terms", kind: "open", optional: true },
    value: { term: VC + "verifiableCredential", kind: "node", model: "EmbeddedCredential" },
  },
};

export class EmbeddedCredentialNode extends RdfNode {
  get credential(): CredentialNode {
    return new CredentialNode(TermAs.term(this), this.dataset, DataFactory);
  }
  get originalJws(): string {
    const envelopeTerm = this.one(AWP + "envelopeBytes");
    const envelope = envelopeTerm ? attachmentTerm(this.dataset, envelopeTerm).value : undefined;
    if (envelope !== undefined) return envelope;
    const graph = this.one(SEC + "proof");
    if (!graph || graph.termType !== "NamedNode")
      throw new TypeError("Missing original proof graph");
    const proofs = this.dataset
      .getQuads(null, DataFactory.namedNode(AWP + "jws"), null, graph)
      .map((q) => ({ ...q, object: attachmentTerm(this.dataset, q.object) }));
    if (
      proofs.length !== 1 ||
      proofs[0]?.object.termType !== "Literal" ||
      proofs[0].object.datatype.value !== "http://www.w3.org/2001/XMLSchema#string"
    )
      throw new TypeError("Ambiguous original JWS proof");
    if (
      !this.dataset.countQuads(
        proofs[0].subject,
        DataFactory.namedNode(RDF_TYPE),
        DataFactory.namedNode(AWP + "CompactJwsProof"),
        graph,
      )
    )
      throw new TypeError("Wrong embedded proof type");
    return proofs[0].object.value;
  }
  static fromJws(jws: string, id: string, dataset: Store, format?: string): EmbeddedCredentialNode {
    const { header, payload } = inspectEvidenceJws(jws, format);
    const node = new EmbeddedCredentialNode(id, dataset);
    node.types.add(VC + "VerifiableCredential");
    // A JWT names its issuer in iss only for the two JWT profiles that use it
    // (federation entity statements, 26d; authorization-server grants, 26c).
    const issuer =
      payload.issuer ??
      payload.party ??
      (header.typ === "entity-statement+jwt" || header.typ === "at+jwt" ? payload.iss : undefined);
    if (typeof issuer !== "string" || !isSafeAbsoluteIri(issuer))
      throw new TypeError("JWS statement does not identify its issuer");
    node.setIri(VC + "issuer", issuer);
    for (const [field, term] of [
      ["validFrom", VC + "validFrom"],
      ["validUntil", VC + "validUntil"],
      ["issuedAt", "http://www.w3.org/ns/prov#generatedAtTime"],
    ] as const) {
      const value = payload[field];
      if (typeof value === "string") {
        dataset.addQuad(
          node as never,
          DataFactory.namedNode(term),
          DataFactory.literal(
            value,
            DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#dateTime"),
          ),
        );
      }
    }
    const subject = new EmbeddedSubjectNode(scopedId(id, "subject"), dataset);
    subject.types.add(AWP + "LegacyCredentialSubject");
    subject.payload = NamedValuesNode.from(payload, scopedId(id, "payload"), dataset);
    node.setNode(VC + "credentialSubject", subject);
    if (Array.isArray(payload.credentialStatus)) {
      for (const [index, raw] of payload.credentialStatus.entries()) {
        const entry = MandateStatusEntryNode.from(raw, scopedId(id, `status:${index}`), dataset);
        dataset.addQuad(
          node as never,
          DataFactory.namedNode(VC + "credentialStatus"),
          entry as never,
        );
      }
    }
    if (payload.type === "RepresentationStatement" && typeof payload.mandate === "string")
      node.setNode(
        AWP + "mandateCredential",
        EmbeddedCredentialNode.fromJws(payload.mandate, scopedId(id, "mandate"), dataset),
      );
    const graph = DataFactory.namedNode(scopedId(id, "proof"));
    const proof = DataFactory.namedNode(scopedId(id, "proof-statement"));
    node.setIri(SEC + "proof", graph.value);
    dataset.addQuad(
      DataFactory.quad(
        proof,
        DataFactory.namedNode(RDF_TYPE),
        DataFactory.namedNode(AWP + "CompactJwsProof"),
        graph,
      ),
    );
    dataset.addQuad(
      DataFactory.quad(proof, DataFactory.namedNode(AWP + "jws"), DataFactory.literal(jws), graph),
    );
    return node;
  }
  static fromEvidence(
    value: string,
    format: string,
    id: string,
    dataset: Store,
  ): EmbeddedCredentialNode {
    if (!value.startsWith("{") && !value.startsWith("["))
      return EmbeddedCredentialNode.fromJws(value, id, dataset, format);
    const envelope = inspectEvidenceEnvelope(value, format, { allowEmpty: true });
    const node = new EmbeddedCredentialNode(id, dataset);
    node.types.add(VC + "VerifiablePresentation");
    node.setText(AWP + "envelopeBytes", value);
    node.setNode(
      AWP + "statementPayload",
      NamedValuesNode.from(envelope.payload, scopedId(id, "payload"), dataset),
    );
    // The payment intent is an unsigned record carried alongside real signatures.
    // Retain those signed parts as credentials, without claiming that any of them
    // signed the intent. The outer message binds the presentation as a whole.
    if (format === "awp-action-intent/0.1" || !envelope.credentials.length) {
      const credentials = dataset.getSubjects(
        DataFactory.namedNode(RDF_TYPE),
        DataFactory.namedNode(VC + "VerifiableCredential"),
        DataFactory.defaultGraph(),
      );
      if (!credentials.length) throw new TypeError("Intent presentation needs its signed parts");
      for (const credential of credentials)
        dataset.addQuad(
          node as never,
          DataFactory.namedNode(VC + "verifiableCredential"),
          credential,
        );
    }
    for (const [index, jws] of envelope.credentials.entries()) {
      const credential = EmbeddedCredentialNode.fromJws(
        jws,
        scopedId(id, "credential:" + index),
        dataset,
      );
      dataset.addQuad(
        node as never,
        DataFactory.namedNode(VC + "verifiableCredential"),
        credential as never,
      );
    }
    return node;
  }
  get credentials(): readonly EmbeddedCredentialNode[] {
    return [...objectTerms(this, VC + "verifiableCredential")].map(
      (term) => new EmbeddedCredentialNode(TermAs.term(term), this.dataset),
    );
  }
  get subjectPayload(): NamedValuesNode {
    const subject = this.child(VC + "credentialSubject", EmbeddedSubjectNode);
    if (!subject) throw new TypeError("Missing embedded subject");
    return subject.payload;
  }
  get payload(): JsonObject {
    return this.subjectPayload.live as JsonObject;
  }
  /** The materialized subjects belonging to the exact projection of the original bytes. */
  projectionSubjects(format: string): ReadonlySet<string> {
    try {
      const bytes = this.originalJws;
      const externalLinks =
        this.types.has(VC + "VerifiablePresentation") &&
        (format === "awp-action-intent/0.1" ||
          inspectEvidenceEnvelope(bytes, format, { allowEmpty: true }).credentials.length === 0);
      const projection = new Store();
      // Seed external links for the renderer without attributing their graphs to these bytes.
      if (externalLinks)
        for (const credential of this.credentials)
          projection.addQuads(
            this.dataset.getQuads(
              TermAs.term(credential) as never,
              DataFactory.namedNode(RDF_TYPE),
              DataFactory.namedNode(VC + "VerifiableCredential"),
              DataFactory.defaultGraph(),
            ),
          );
      const rendered = EmbeddedCredentialNode.fromEvidence(bytes, format, this.id, projection);
      const expected = externalLinks ? credentialClosure(rendered, false) : projection;
      const actual = credentialClosure(this, !externalLinks);
      if (actual.size === expected.size && [...expected].every((quad) => actual.has(quad))) {
        const subjects = new Set([...actual].map((quad) => quad.subject.value));
        // A proof subject can also occur elsewhere in the packet, outside its proof graph.
        for (const quad of materializeAttachments(this.dataset))
          if (subjects.has(quad.subject.value) && !actual.has(quad)) return new Set();
        return subjects;
      }
    } catch {
      // An unreadable or altered projection is scanned as ordinary packet data.
    }
    return new Set();
  }
  /** Projection alone grants no source standing; original role/typ verification is separate. */
  projectionMatches(format?: string): boolean {
    try {
      if (this.types.has(VC + "VerifiablePresentation")) {
        if (!format) return false;
        const original = inspectEvidenceEnvelope(this.originalJws, format, { allowEmpty: true });
        const payload = this.child(AWP + "statementPayload", NamedValuesNode);
        const credentials = this.credentials;
        const sameParts =
          format === "awp-action-intent/0.1" ||
          !original.credentials.length ||
          canonicalJson(credentials.map((c) => c.originalJws).sort()) ===
            canonicalJson([...original.credentials].sort());
        return (
          !!payload &&
          sameParts &&
          canonicalJson(payload.toValue()) === canonicalJson(original.payload) &&
          credentials.every((c) => c.projectionMatches())
        );
      }
      const expected = EmbeddedCredentialNode.fromJws(
        this.originalJws,
        this.id,
        new Store(),
        format,
      );
      const actual = credentialClosure(this);
      return (
        actual.size === expected.dataset.size && [...expected.dataset].every((q) => actual.has(q))
      );
    } catch {
      return false;
    }
  }
  /** Verify the original bytes, then require exactly their deterministic RDF projection. */
  async verifyOriginal(options: {
    typ: string;
    resolve: (kid: string) => PublicKeyRecord | undefined;
  }): Promise<boolean> {
    try {
      const jws = this.originalJws;
      const result = await verifyCompact(jws, {
        ...options,
        allowedAlgs: ["EdDSA", "ES256"],
        limits: DEFAULT_LIMITS,
      });
      if (result.outcome !== "valid") return false;
      const expected = EmbeddedCredentialNode.fromJws(jws, this.id, new Store());
      // Exact term equality includes the proof graph; no unsigned projection field can drift.
      const actual = credentialClosure(this);
      return (
        actual.size === expected.dataset.size &&
        [...expected.dataset].every((quad) => actual.has(quad))
      );
    } catch {
      return false;
    }
  }
}
class MandateStatusEntryNode extends RdfNode {
  static from(raw: unknown, id: string, dataset: Store): MandateStatusEntryNode {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new TypeError("Invalid status entry");
    const entry = raw as Record<string, unknown>;
    if (
      entry.type !== "BitstringStatusListEntry" ||
      !["suspension", "revocation"].includes(String(entry.statusPurpose)) ||
      typeof entry.statusListIndex !== "string" ||
      !/^(0|[1-9][0-9]*)$/.test(entry.statusListIndex) ||
      typeof entry.statusListCredential !== "string"
    )
      throw new TypeError("Invalid status entry");
    const node = new MandateStatusEntryNode(id, dataset);
    const status = "https://www.w3.org/ns/credentials/status#";
    node.types.add(status + "BitstringStatusListEntry");
    node.setText(status + "statusPurpose", String(entry.statusPurpose));
    node.setText(status + "statusListIndex", entry.statusListIndex);
    node.setIri(status + "statusListCredential", entry.statusListCredential);
    return node;
  }
}
class EmbeddedSubjectNode extends RdfNode {
  get payload(): NamedValuesNode {
    return this.child(AWP + "statementPayload", NamedValuesNode) ?? missing();
  }
  set payload(value: NamedValuesNode) {
    this.setNode(AWP + "statementPayload", value);
  }
}
function credentialClosure(node: EmbeddedCredentialNode, followCredentials = true): Store {
  node = new EmbeddedCredentialNode(node.id, materializeAttachments(node.dataset));
  const output = new Store();
  const pending: Term[] = [TermAs.term(node)];
  const seen = new Set<string>();
  while (pending.length) {
    const term = pending.pop()!;
    if (seen.has(term.value)) continue;
    seen.add(term.value);
    for (const quad of node.dataset.getQuads(term as never, null, null, null)) {
      output.addQuad(quad);
      if (quad.predicate.value === SEC + "proof")
        for (const proofQuad of node.dataset.getQuads(null, null, null, quad.object as never))
          output.addQuad(proofQuad);
      else if (quad.object.termType === "NamedNode") {
        const structural = [
          VC + "credentialSubject",
          VC + "credentialStatus",
          AWP + "mandateCredential",
          AWP + "statementPayload",
          "https://schema.org/itemListElement",
        ].includes(quad.predicate.value);
        const nestedValue =
          quad.predicate.value === "https://schema.org/value" &&
          [AWP + "NamedValueCollection", AWP + "NullValue", "https://schema.org/ItemList"].some(
            (type) =>
              node.dataset.countQuads(
                quad.object as never,
                DataFactory.namedNode(RDF_TYPE),
                DataFactory.namedNode(type),
                null,
              ),
          );
        if (
          structural ||
          nestedValue ||
          (followCredentials && quad.predicate.value === VC + "verifiableCredential")
        )
          pending.push(quad.object);
      }
    }
  }
  return output;
}
export class EvidenceItemNode extends CoreNode<EvidenceItem> {
  readonly modelName = "EvidenceItem";
  get role(): EvidenceItem["role"] {
    return this.getField("role") as EvidenceItem["role"];
  }
  set role(value: EvidenceItem["role"]) {
    this.setField("role", value);
  }
  get format(): string {
    return this.getField("format") as string;
  }
  set format(value: string) {
    this.setField("format", value);
  }
  get terms(): NamedValuesNode | undefined {
    return this.getField("terms") as NamedValuesNode | undefined;
  }
  set terms(value: NamedValuesNode | JsonObject | undefined) {
    this.setField("terms", value);
  }
  get credential(): EmbeddedCredentialNode | undefined {
    return this.child(VC + "verifiableCredential", EmbeddedCredentialNode);
  }
  get credentialDigest(): string | undefined {
    return this.text(AWP + "credentialDigest");
  }
  get statement(): string {
    return (
      this.credential?.originalJws ??
      this.resolvePrior(credentialResolvers.get(this.dataset) ?? (() => undefined))
    );
  }
  set statement(value: string) {
    this.setNode(
      VC + "verifiableCredential",
      EmbeddedCredentialNode.fromEvidence(
        value,
        this.format,
        scopedId(this.id, "credential"),
        this.dataset,
      ),
    );
  }
  override setField(name: string, value: unknown): void {
    if (name === "value") {
      this.statement = value as string;
      return;
    }
    super.setField(name, value);
  }
  override getField(name: string): unknown {
    return name === "value" ? this.statement : super.getField(name);
  }
  override toObject(): EvidenceItem {
    return super.toObject();
  }
  static toNode(object: EvidenceItem, id?: string, dataset?: Store): EvidenceItemNode {
    return makeNode("EvidenceItem", object, id, dataset) as EvidenceItemNode;
  }
  static fromNode(
    node: EvidenceItemNode,
    resolve?: (digest: string) => string | undefined,
  ): EvidenceItem {
    if (node.credential) return node.toObject();
    return {
      role: node.role,
      format: node.format,
      value: node.resolvePrior(resolve ?? (() => undefined)),
      ...(node.terms && { terms: node.terms.toObject() }),
    };
  }
  static byDigest(
    object: { role: EvidenceItem["role"]; format: string; digest: string },
    id: string,
    dataset = new Store(),
  ): EvidenceItemNode {
    if (!/^sha-256:[a-f0-9]{64}$/.test(object.digest))
      throw new TypeError("Invalid credential digest");
    const node = new EvidenceItemNode(id, dataset);
    node.types.add(AWP + "EvidenceItem");
    node.role = object.role;
    node.format = object.format;
    node.setText(AWP + "credentialDigest", object.digest);
    return node;
  }
  resolvePrior(resolve: (digest: string) => string | undefined): string {
    const digest = this.credentialDigest;
    if (!digest || this.credential) throw new TypeError("Expected exclusive credential reference");
    const jws = resolve(digest);
    if (!jws || digestBytes(jws) !== digest)
      throw new TypeError("Prior credential missing or digest mismatch");
    return jws;
  }
}
registerModel("EvidenceItem", evidenceItemSpec, EvidenceItemNode);
export const toNode = EvidenceItemNode.toNode;
export const fromNode = EvidenceItemNode.fromNode;
function missing(): never {
  throw new TypeError("Missing embedded credential value");
}
