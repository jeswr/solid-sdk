// AUTHORED-BY Claude Opus 5.6
//
// Verifiable Presentations: a holder signs, for one verifier and one request, that they present a
// set of already-signed credentials. The proof is a Data Integrity proof with purpose
// `authentication`; `challenge` (the verifier's one-time value) and `domain` (who it is for) are
// part of the signed proof configuration, so a presentation made for one verifier or one request
// does not verify for another.
//
// The signed graph is the one the VC 2.0 JSON-LD context describes: the presentation and its
// holder in the default graph, each credential in its own named graph, and each credential's proof
// in another. The credentials' OWN proofs are therefore under the holder's signature too.
//
// NOT DONE HERE: replay protection. A verifier must issue an unguessable challenge, remember it,
// and accept it once. This module has no store, so the same presentation verifies again for as
// long as the caller keeps passing the same challenge.
//
// Producers throw on misuse. The verifier never throws on a bad presentation, and refuses anything
// the signature does not cover, such as an unknown member of the presentation, of a credential in it
// or of a proof.

import type { Quad } from "@rdfjs/types";
import { claimPredicate, credentialToRdf, typeIri, writeClaim } from "./credential.js";
import { escapeIri, requireObjectIri } from "./iri.js";
import {
  DataIntegritySuite,
  defaultSuiteRegistry,
  embeddedProofQuads,
  type ProofSuite,
  purposeIri,
} from "./proof.js";
import { proofsOf, unsigned } from "./proof-set.js";
import type {
  DataIntegrityProof,
  JsonValue,
  KeyPair,
  Presentation,
  VerifiableCredential,
  VerifiablePresentation,
  VerificationErrorCode,
  VerificationResult,
} from "./types.js";
import {
  controlledByFailClosed,
  defaultControlledBy,
  type VerifyCredentialOptions,
  verifyCredential,
  verifyOneProof,
} from "./verify.js";
import {
  RDF_TYPE,
  SEC,
  SEC_PROOF,
  VC_HOLDER,
  VC_PRESENTATION,
  VC_VERIFIABLE_CREDENTIAL,
} from "./vocab.js";
import { GraphBuilder, iriRef } from "./wrappers.js";

const PURPOSE = "authentication";
const MEMBERS: ReadonlySet<string> = new Set(["id", "type", "holder", "verifiableCredential"]);
const PROOF_MEMBERS: ReadonlySet<string> = new Set([
  "type",
  "cryptosuite",
  "verificationMethod",
  "proofPurpose",
  "created",
  "challenge",
  "domain",
  "proofValue",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const fail: (why: string) => never = (why) => {
  throw new Error(`@jeswr/solid-vc: ${why}`);
};

/** The purpose as a bare term or its full IRI; no other namespace's `#authentication`. */
const isAuthentication = ({ proofPurpose }: DataIntegrityProof): boolean =>
  proofPurpose === PURPOSE || proofPurpose === `${SEC}${PURPOSE}`;

/** Throw unless `proof` holds only members the proof configuration signs, all of them strings. */
function assertProofShape(proof: unknown): asserts proof is DataIntegrityProof {
  if (!isObject(proof)) return fail("a proof must be an object");
  for (const [member, value] of Object.entries(proof)) {
    if (value === undefined) continue;
    if (!PROOF_MEMBERS.has(member)) fail(`unsupported proof member ${JSON.stringify(member)}`);
    if (typeof value !== "string") fail(`proof.${member} must be a string`);
  }
  if (proof.type !== "DataIntegrityProof") fail("a proof must be a DataIntegrityProof");
  for (const member of ["cryptosuite", "verificationMethod", "proofPurpose", "proofValue"]) {
    if (!isText(proof[member])) fail(`a proof must have a ${member}`);
  }
}

/** Every proof of a signed document, each with a checked shape; throws when there is none. */
function checkedProofs(document: { proof?: unknown }, what: string): DataIntegrityProof[] {
  const proofs = proofsOf(document as VerifiableCredential);
  if (proofs.length === 0) fail(`${what} carries no proof`);
  for (const proof of proofs) assertProofShape(proof);
  return proofs;
}

const CREDENTIAL_MEMBERS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "issuer",
  "validFrom",
  "validUntil",
  "credentialSubject",
  "relatedResource",
  "credentialStatus",
  "proof",
]);
const RESOURCE_MEMBERS: ReadonlySet<string> = new Set(["id", "digestMultibase", "mediaType"]);
const STATUS_MEMBERS: ReadonlySet<string> = new Set([
  "id",
  "type",
  "statusPurpose",
  "statusListIndex",
  "statusListCredential",
]);

/** Throw unless `value` is an object with only these members, all but `nested` ones strings. */
function assertMembers(
  value: unknown,
  members: ReadonlySet<string>,
  what: string,
  nested: readonly string[] = [],
): void {
  if (!isObject(value)) fail(`${what} must be an object`);
  for (const [member, content] of Object.entries(value)) {
    if (content === undefined) continue;
    if (!members.has(member)) {
      fail(`unsupported ${what} member ${JSON.stringify(member)}: it is not signed`);
    }
    if (!nested.includes(member) && typeof content !== "string") {
      fail(`${what}.${member} must be a string`);
    }
  }
}

/** Throw when two of these IRIs are one in the signed graph, which then says it only once. */
function assertDistinct(iris: readonly string[], path: string): void {
  if (new Set(iris.map(escapeIri)).size < iris.length) {
    fail(`${path} repeats something: the repeat is not signed`);
  }
}

/**
 * Throw on a claim that the lowering to RDF leaves out or flattens: a null, a list with nothing in
 * it, a list inside a list, or a value or claim that is given twice, in one spelling or in two.
 */
function assertClaimSigned(value: unknown, path: string, claim = "type"): void {
  if (value === null) fail(`${path} is null: it is not signed`);
  if (typeof value !== "object" || value === null) return;
  if (!Array.isArray(value)) {
    const claims = Object.entries(value).filter(([, item]) => item !== undefined);
    assertDistinct(
      claims.map(([name]) => claimPredicate(name)),
      path,
    );
    for (const [name, item] of claims) assertClaimSigned(item, `${path}.${name}`, name);
    return;
  }
  if (value.length === 0) fail(`${path} is empty: it is not signed`);
  if (value.some(Array.isArray)) fail(`${path} has a list in a list: that is not signed`);
  for (const [index, item] of value.entries()) assertClaimSigned(item, `${path}.${index}`);
  // A graph holds each value once. Nested objects stay apart: each is its own blank node.
  const plain = value.filter((item) => !isObject(item) || Object.hasOwn(item, "@value"));
  const signed = new GraphBuilder();
  const node = signed.blankNode();
  for (const item of plain) writeClaim(signed, node, claim, item as JsonValue);
  if (signed.quads().length < plain.length) {
    fail(`${path} repeats a value: the repeat is not signed`);
  }
}

/**
 * Throw when a credential holds something that {@link credentialToRdf} leaves out or says only once:
 * a signature over that graph says nothing about it, so anybody who passed the credential on could
 * have added it. The order of a list, and which of its spellings a claim or value arrives in, are
 * not signed either and are not refused: no spelling is the wrong one. The README tells callers.
 */
function assertFullySigned(credential: Record<string, unknown>): void {
  const what = "credential";
  assertMembers(credential, CREDENTIAL_MEMBERS, what, [
    "type",
    "credentialSubject",
    "relatedResource",
    "credentialStatus",
    "proof",
  ]);
  const { type = [], credentialSubject, relatedResource = [], credentialStatus = [] } = credential;
  if (!Array.isArray(type)) fail("credential.type must be an array");
  for (const name of type) {
    if (!isText(name)) fail("credential.type must hold non-empty strings");
    requireObjectIri(typeIri(name), "credential.type");
  }
  if (!Array.isArray(relatedResource)) fail("credential.relatedResource must be an array");
  for (const related of relatedResource)
    assertMembers(related, RESOURCE_MEMBERS, "relatedResource");
  const statuses = Array.isArray(credentialStatus) ? credentialStatus : [credentialStatus];
  for (const status of statuses) assertMembers(status, STATUS_MEMBERS, "credentialStatus");
  const subjects = Array.isArray(credentialSubject) ? credentialSubject : [credentialSubject];
  for (const subject of subjects) {
    if (!isObject(subject)) fail("credentialSubject must be an object");
    // Lowered as no id at all, so any blank one could be added.
    if (typeof subject.id === "string" && subject.id.trim() === "") {
      fail("credentialSubject.id is blank: it is not signed");
    }
    if (subject.id !== undefined && typeof subject.id !== "string") {
      fail("credentialSubject.id must be a string");
    }
    const { id: _id, type: types, ...claims } = subject;
    assertClaimSigned(claims, "credentialSubject");
    if (types === undefined) continue;
    assertClaimSigned(types, "credentialSubject.type");
    const names = Array.isArray(types) ? types : [types];
    assertDistinct(names.filter(isText).map(typeIri), "credentialSubject.type");
    if (claims[RDF_TYPE] !== undefined) fail("credentialSubject has two lists of types");
  }
  // Two entries for one subject are one in the graph, so its claims could be split or repeated.
  const ids = subjects.map((subject) => (subject as { id?: unknown }).id).filter(isText);
  assertDistinct(ids, "credentialSubject");
}

/**
 * Lower an unsigned presentation to the graph its proof covers. THROWS on anything that could not
 * be signed faithfully: a missing or relative holder or id, no credentials, a credential without an
 * id or a proof, or a member of the presentation or of a credential that would not be signed.
 */
export function presentationToRdf(presentation: Presentation): Quad[] {
  if (!isObject(presentation)) return fail("a presentation must be an object");
  for (const [member, value] of Object.entries(presentation)) {
    if (value !== undefined && !MEMBERS.has(member)) {
      fail(`unsupported presentation member ${JSON.stringify(member)}: it would not be signed`);
    }
  }
  // Without a fixed id every lowering would mint another one, and no signature could be checked.
  const subject = iriRef(requireObjectIri(presentation.id, "presentation.id"));
  const b = new GraphBuilder();
  b.addType(subject, VC_PRESENTATION);
  const types: unknown = presentation.type ?? [];
  if (!Array.isArray(types)) return fail("presentation.type must be an array");
  for (const type of types) {
    if (!isText(type)) fail("presentation.type must hold non-empty strings");
    const iri = type === "VerifiablePresentation" ? VC_PRESENTATION : typeIri(type);
    b.addType(subject, requireObjectIri(iri, "presentation.type"));
  }
  b.addIri(subject, VC_HOLDER, requireObjectIri(presentation.holder, "holder"));
  const credentials: unknown = presentation.verifiableCredential;
  if (!Array.isArray(credentials) || credentials.length === 0) {
    return fail("a presentation must hold at least one credential, in an array");
  }
  for (const credential of credentials as VerifiableCredential[]) {
    if (!isObject(credential)) return fail("a presented credential must be an object");
    const id = iriRef(requireObjectIri(credential.id, "verifiableCredential.id"));
    assertFullySigned(credential);
    const proofs = checkedProofs(credential, "a presented credential");
    const graph = b.linkBlankNode(subject, VC_VERIFIABLE_CREDENTIAL);
    b.addGraph(graph, credentialToRdf(unsigned(credential)));
    for (const proof of proofs) {
      b.addGraph(b.linkBlankNode(id, SEC_PROOF, graph), embeddedProofQuads(proof));
    }
  }
  return b.quads();
}

/** Inputs to {@link signPresentation}. */
export interface SignPresentationInput {
  /** The presentation to sign. `holder` is required; an `id` is minted when absent. */
  readonly presentation: Presentation;
  /** The holder's signing key (the bundled suite expects a {@link KeyPair}). */
  readonly key: KeyPair | unknown;
  /** The verifier's one-time value for this request, exactly as received. Never make one up. */
  readonly challenge: string;
  /** Who the presentation is for, as the verifier names itself (usually its origin). */
  readonly domain: string;
  /** The proof suite. Defaults to the bundled `eddsa-rdfc-2022` suite. */
  readonly suite?: ProofSuite;
  /** The proof's `created` timestamp (default now). */
  readonly created?: Date;
}

/**
 * Sign a presentation as its holder, for one `challenge` and one `domain`. The embedded credentials
 * are signed over as they are; they are not verified here. THROWS on a missing challenge, domain or
 * holder, on anything {@link presentationToRdf} refuses, and when a pluggable suite returns a proof
 * that is not for this challenge, domain and purpose.
 */
export async function signPresentation(
  input: SignPresentationInput,
): Promise<VerifiablePresentation> {
  const { challenge, domain } = input;
  if (!isText(challenge)) fail("signPresentation needs the verifier's challenge");
  if (!isText(domain)) fail("signPresentation needs the verifier's domain");
  const presentation: Presentation = {
    ...input.presentation,
    id: input.presentation.id ?? `urn:uuid:${globalThis.crypto.randomUUID()}`,
  };
  const suite = input.suite ?? new DataIntegritySuite("eddsa-rdfc-2022");
  const proof = await suite.sign(presentationToRdf(presentation), {
    key: input.key,
    proofPurpose: PURPOSE,
    created: input.created ?? new Date(),
    challenge,
    domain,
  });
  assertProofShape(proof);
  if (proof.challenge !== challenge || proof.domain !== domain || !isAuthentication(proof)) {
    fail(`the suite "${suite.cryptosuite}" did not bind the challenge, domain and purpose`);
  }
  return { ...presentation, proof };
}

/**
 * Options for {@link verifyPresentation}. Everything inherited from {@link VerifyCredentialOptions}
 * (trusted issuers, status, related resources, clock) applies to every embedded credential.
 */
export interface VerifyPresentationOptions
  extends Omit<VerifyCredentialOptions, "expectedProofPurpose"> {
  /** The one-time value this verifier issued for this request. Spend it before trusting a pass. */
  readonly challenge: string;
  /** This verifier's own name, as given to the holder. Take it from configuration, not the request. */
  readonly domain: string;
  /** When set, the presentation must come from exactly this holder. */
  readonly expectedHolder?: string;
  /**
   * Whether a verification method belongs to the holder. Defaults to `isControlledBy`, or to that
   * option's own default. It is passed the purpose `authentication`, so
   * `createWebIdKeyResolver().isControlledBy` requires that relationship in the holder's document.
   */
  readonly isHolderControlledBy?: VerifyCredentialOptions["isControlledBy"];
}

/** Why a presentation failed: the credential categories, and those only a presentation has. */
export type PresentationErrorCode =
  | VerificationErrorCode
  | "HOLDER_MISMATCH" // the proof or the holder is not the (expected) holder's
  | "CHALLENGE_MISMATCH" // not made for this verifier's challenge
  | "DOMAIN_MISMATCH" // not made for this verifier
  | "CREDENTIAL_INVALID"; // an embedded credential did not verify

/** A structured presentation failure. */
export interface PresentationVerificationError {
  /** The failure category (so a caller can branch on it). */
  readonly code: PresentationErrorCode;
  /** A human-readable explanation. */
  readonly message: string;
}

/** The outcome of {@link verifyPresentation}. */
export interface PresentationVerificationResult {
  /** `true` IFF the holder's proof AND every embedded credential verified. */
  readonly verified: boolean;
  /** Distinct failure reasons (empty IFF `verified`). */
  readonly errors: readonly PresentationVerificationError[];
  /** The authenticated holder. Present only when `verified`. */
  readonly holder?: string;
  /** Each embedded credential's own result, in order. Empty when the shape was refused. */
  readonly credentials: readonly VerificationResult[];
}

/**
 * Verify a presentation for the `challenge` and `domain` this verifier issued. `verified` is `true`
 * IFF the presentation is well formed, has at least one proof, every proof has purpose
 * `authentication`, names exactly this challenge and domain, uses a method the holder controls and
 * is valid over the whole presentation, and every embedded credential verifies. Never throws on an
 * invalid presentation, and an empty or absent `challenge` or `domain` option always fails.
 *
 * Two decisions stay with the caller. REPLAY: accept each challenge once. SUBJECT: a pass says who
 * presents the credentials, not that they are about the presenter; compare `holder` with the
 * credential's subject (or authorized agent) where that matters, or anyone holding a copy of a
 * credential could present it.
 */
export async function verifyPresentation(
  vp: VerifiablePresentation,
  options: VerifyPresentationOptions,
): Promise<PresentationVerificationResult> {
  let quads: Quad[];
  let proofs: DataIntegrityProof[];
  try {
    const { proof, ...presentation } = vp;
    quads = presentationToRdf(presentation);
    if (proof === undefined || (Array.isArray(proof) && proof.length === 0)) {
      return {
        verified: false,
        errors: [{ code: "NO_PROOF", message: "presentation carries no proof" }],
        credentials: [],
      };
    }
    proofs = checkedProofs({ proof }, "the presentation");
  } catch (e) {
    return {
      verified: false,
      errors: [{ code: "MALFORMED", message: (e as Error).message }],
      credentials: [],
    };
  }
  // presentationToRdf refused a presentation without one.
  const holder = vp.holder as string;
  const { challenge, domain, expectedHolder, isHolderControlledBy, ...credentialOptions } = options;
  const controlledBy = isHolderControlledBy ?? options.isControlledBy ?? defaultControlledBy;
  const registry = options.registry ?? defaultSuiteRegistry();
  const errors: PresentationVerificationError[] = [];

  if (expectedHolder !== undefined && holder !== expectedHolder) {
    errors.push({
      code: "HOLDER_MISMATCH",
      message: `presentation is from ${holder}, not the expected holder ${expectedHolder}`,
    });
  }
  for (const proof of proofs) {
    if (!isAuthentication(proof)) {
      errors.push({
        code: "PROOF_PURPOSE_MISMATCH",
        message: `proofPurpose "${proof.proofPurpose}" != expected "${PURPOSE}"`,
      });
    }
    // An unset expectation must not match an unset member: both would be `undefined`.
    if (!isText(challenge) || proof.challenge !== challenge) {
      errors.push({
        code: "CHALLENGE_MISMATCH",
        message: "the proof is not for the challenge this verifier issued",
      });
    }
    if (!isText(domain) || proof.domain !== domain) {
      errors.push({
        code: "DOMAIN_MISMATCH",
        message: "the proof is not for this verifier's domain",
      });
    }
    if (
      !(await controlledByFailClosed(
        controlledBy,
        proof.verificationMethod,
        holder,
        purposeIri(PURPOSE),
      ))
    ) {
      errors.push({
        code: "HOLDER_MISMATCH",
        message: `verificationMethod ${proof.verificationMethod} is not controlled by holder ${holder}`,
      });
    }
    const suite = registry.get(proof.cryptosuite);
    if (suite === undefined) {
      errors.push({
        code: "UNKNOWN_CRYPTOSUITE",
        message: `no registered suite for cryptosuite "${proof.cryptosuite}"`,
      });
    } else if (
      !(await verifyOneProof(suite, quads, proof, (method) =>
        options.resolveKey(method, purposeIri(PURPOSE)),
      ))
    ) {
      errors.push({
        code: "INVALID_SIGNATURE",
        message: `signature did not verify for proof (${proof.cryptosuite})`,
      });
    }
  }

  const credentials: VerificationResult[] = [];
  for (const [index, credential] of vp.verifiableCredential.entries()) {
    // A JavaScript caller may still pass the omitted option; credentials are always assertions.
    const result = await verifyCredential(credential, {
      ...credentialOptions,
      expectedProofPurpose: "assertionMethod",
    });
    credentials.push(result);
    if (!result.verified) {
      errors.push({
        code: "CREDENTIAL_INVALID",
        message: `presented credential ${index} did not verify: ${result.errors
          .map((error) => error.code)
          .join(", ")}`,
      });
    }
  }
  return errors.length === 0
    ? { verified: true, errors: [], holder, credentials }
    : { verified: false, errors, credentials };
}
