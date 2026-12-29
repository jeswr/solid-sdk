// AUTHORED-BY Claude Opus 5.6
//
// What the signature covers. A proof signs the RDF a credential lowers to, not its JSON
// text, so a member the lowering leaves out is not signed. These checks name the first such
// member: `issue()` refuses to sign over one, and `verifyCredential` refuses a credential
// that carries one, so everything a reader finds in a verified credential was signed.

import { credentialStatusesOf, typeIri } from "./credential.js";
import { safeObjectIri } from "./iri.js";
import type { BitstringStatusListEntry, Credential } from "./types.js";

const CREDENTIAL_MEMBERS = new Set([
  "@context",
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
const RELATED_RESOURCE_MEMBERS = new Set(["id", "digestMultibase", "mediaType"]);
const STATUS_MEMBERS = new Set([
  "id",
  "type",
  "statusPurpose",
  "statusListIndex",
  "statusListCredential",
]);
/** The proof members every suite signs, with `proofValue` itself. */
const PROOF_MEMBERS = new Set([
  "@context",
  "type",
  "cryptosuite",
  "verificationMethod",
  "proofPurpose",
  "created",
  "proofValue",
]);

type Members = Record<string, unknown>;

function isRecord(value: unknown): value is Members {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The members that are present: JSON has no `undefined`, so such a member is not there. */
function membersOf(value: Members): [string, unknown][] {
  return Object.entries(value).filter(([, member]) => member !== undefined);
}

function unknownMember(value: Members, known: ReadonlySet<string>, at: string): string | undefined {
  const extra = membersOf(value).find(([name]) => !known.has(name));
  return extra === undefined ? undefined : `${at}${JSON.stringify(extra[0])} is not signed`;
}

function isFilledString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** RDF has no `null` and no empty list, so neither leaves a trace in the signed graph. */
function unsignedValue(value: unknown, at: string): string | undefined {
  if (value === null) return `${at} is null, which is not signed`;
  if (Array.isArray(value)) {
    if (value.length === 0) return `${at} is an empty list, which is not signed`;
    for (const item of value) {
      const problem = unsignedValue(item, at);
      if (problem !== undefined) return problem;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  for (const [name, member] of membersOf(value)) {
    const problem = unsignedValue(member, `${at}.${name}`);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

function unsignedInSubject(subject: unknown): string | undefined {
  if (!isRecord(subject)) return "credentialSubject must be an object";
  if (subject.id !== undefined && !isFilledString(subject.id)) {
    return "credentialSubject.id is not an IRI, so it is not signed";
  }
  return unsignedValue(subject, "credentialSubject");
}

function unsignedInList(
  value: unknown,
  known: ReadonlySet<string>,
  at: string,
): string | undefined {
  const entries: unknown[] = Array.isArray(value) ? value : [value];
  if (entries.length === 0) return `${at} is an empty list, which is not signed`;
  const ids = new Set<unknown>();
  for (const entry of entries) {
    if (!isRecord(entry)) return `${at} entry must be an object`;
    const problem = unknownMember(entry, known, `${at} member `);
    if (problem !== undefined) return problem;
    for (const [name, member] of membersOf(entry)) {
      if (typeof member !== "string") return `${at}.${name} must be a string`;
    }
    // Entries with one id are one node, which does not record which value belongs to which.
    if (entry.id !== undefined && ids.has(entry.id)) return `${at} repeats an id`;
    ids.add(entry.id);
  }
  return undefined;
}

/**
 * Why some member of `credential` (its proof aside) is not covered by a signature over
 * {@link credentialToRdf}, or `undefined` when all of it is.
 */
export function uncoveredMember(credential: Credential): string | undefined {
  const members = credential as unknown as Members;
  const unknown = unknownMember(members, CREDENTIAL_MEMBERS, "credential member ");
  if (unknown !== undefined) return unknown;
  if (members.id !== undefined && !isFilledString(members.id)) return "id must be an IRI";
  if (members.type !== undefined) {
    if (!Array.isArray(members.type)) return "type must be a list";
    for (const type of members.type) {
      if (!isFilledString(type) || safeObjectIri(typeIri(type)) === undefined) {
        return `type ${JSON.stringify(type)} is not a type name or an IRI, so it is not signed`;
      }
    }
  }
  if (members.relatedResource !== undefined) {
    if (!Array.isArray(members.relatedResource)) return "relatedResource must be a list";
    const problem = unsignedInList(
      members.relatedResource,
      RELATED_RESOURCE_MEMBERS,
      "relatedResource",
    );
    if (problem !== undefined) return problem;
  }
  if (members.credentialStatus !== undefined) {
    const problem = unsignedInList(members.credentialStatus, STATUS_MEMBERS, "credentialStatus");
    if (problem !== undefined) return problem;
  }
  const subjects: unknown[] = Array.isArray(members.credentialSubject)
    ? members.credentialSubject
    : [members.credentialSubject];
  if (subjects.length === 0) return "credentialSubject is an empty list";
  for (const subject of subjects) {
    const problem = unsignedInSubject(subject);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/**
 * Why `proof` is not a Data Integrity proof all of whose members are signed, or `undefined`
 * when it is. `signedMembers` are the further members its suite says it signs.
 */
export function malformedProof(
  proof: unknown,
  signedMembers: readonly string[] = [],
): string | undefined {
  if (!isRecord(proof)) return "proof must be an object";
  for (const name of ["type", "cryptosuite", "verificationMethod", "proofPurpose", "proofValue"]) {
    if (!isFilledString(proof[name])) return `proof.${name} must be a non-empty string`;
  }
  if (proof.created !== undefined && !isFilledString(proof.created)) {
    return "proof.created must be a non-empty string";
  }
  return unknownMember(proof, new Set([...PROOF_MEMBERS, ...signedMembers]), "proof member ");
}

/** `value` without what {@link unsignedValue} finds; `undefined` when nothing is left. */
function signedValue(value: unknown): unknown {
  if (value === null) return undefined;
  if (Array.isArray(value)) {
    const items = value.map(signedValue).filter((item) => item !== undefined);
    return items.length === 0 ? undefined : items;
  }
  // Dropping a null here would hide it from the check of typed literals, which refuses it.
  if (!isRecord(value) || Object.hasOwn(value, "@value")) return value;
  return Object.fromEntries(
    membersOf(value)
      .map(([name, member]) => [name, signedValue(member)] as const)
      .filter(([, member]) => member !== undefined),
  );
}

/**
 * The credential with every `null` and empty list left out of its subjects, and an empty
 * related-resource or status list left out altogether: the form `issue()` signs and returns.
 */
export function withoutEmptyMembers(credential: Credential): Credential {
  const { relatedResource, credentialStatus, credentialSubject, ...rest } = credential;
  const statuses: readonly BitstringStatusListEntry[] = credentialStatusesOf(credentialStatus);
  return {
    ...rest,
    ...(relatedResource !== undefined && relatedResource.length > 0 ? { relatedResource } : {}),
    ...(credentialStatus !== undefined && statuses.length > 0 ? { credentialStatus } : {}),
    credentialSubject: (Array.isArray(credentialSubject)
      ? credentialSubject.map(signedValue)
      : signedValue(credentialSubject)) as Credential["credentialSubject"],
  };
}
