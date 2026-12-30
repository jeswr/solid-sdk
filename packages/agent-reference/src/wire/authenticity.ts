// AUTHORED-BY Codex GPT-6

import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import {
  canonicalNQuads,
  type DataIntegrityProof,
  DataIntegritySuite,
  digestQuads,
} from "@jeswr/solid-vc";
import { importJWK } from "jose";
import { DataFactory, type Store } from "n3";
import { canonicalJson, digestBytes, isIri } from "../core/canonical.js";
import { DEFAULT_LIMITS, type PilotLimits, parseBoundedJson } from "../core/limits.js";
import { isIsoInstant } from "../core/schema.js";
import {
  checkPinnedRecord,
  type PublicKeyRecord,
  peekHeader,
  type SigningKey,
  signCompact,
  signCompactBytes,
  verifyCompact,
} from "../mechanisms/jws.js";
import { Buffer } from "../platform/index.js";
import { AWP } from "../profile/vocabulary.js";
import { checkDocumentTerms, DocumentError } from "./contexts.js";
import { outerProof, withoutOuterProof } from "./data-integrity-proof.js";
import {
  assertBlankNodeLimit,
  type DocumentNode,
  documentDataset,
  type JsonLdDocument,
  type ReadResult,
  readDocument,
  readJson,
  refusal,
  writeDocument,
} from "./document.js";

export type Authenticity = "jws" | "data-integrity";
export interface SignOptions {
  readonly suite: Authenticity;
  readonly jwsVersion?: string;
  readonly omitJwsPayload?: boolean;
  readonly key: SigningKey;
  readonly verificationMethod: string;
  readonly created: string;
  readonly limits?: PilotLimits;
}
export interface VerifyOptions {
  readonly suite: Authenticity;
  readonly jwsVersion?: string;
  readonly resolve: (id: string) => PublicKeyRecord | undefined;
  readonly limits?: PilotLimits;
}
const TYP = "awp-jsonld+jws";
const rdfc = new DataIntegritySuite("eddsa-rdfc-2022");
const { namedNode } = DataFactory;
const rdfType = namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");

function isMessage(dataset: Store, root: string): boolean {
  return !!dataset.countQuads(namedNode(root), rdfType, namedNode(`${AWP}Message`), null);
}

export function assertEmbeddedJwsPayloads(dataset: Store, root: string): void {
  const detached = /^[A-Za-z0-9_-]+\.\.[A-Za-z0-9_-]+$/;
  const outer = dataset.getObjects(
    namedNode(root),
    namedNode("https://w3id.org/security#proof"),
    null,
  );
  for (const { subject, object, graph } of dataset.getQuads(
    null,
    namedNode(`${AWP}jws`),
    null,
    null,
  )) {
    if (object.termType !== "Literal" || !detached.test(object.value)) continue;
    if (
      outer.some((term) => term.equals(graph)) &&
      dataset.countQuads(subject, rdfType, namedNode(`${AWP}JwsProof`), graph)
    )
      continue;
    throw new DocumentError("nested-jws-payload-required", "evidence-invalid");
  }

  const inEnvelope = (value: unknown): boolean => {
    if (typeof value === "string") return detached.test(value) && !!peekHeader(value).alg;
    return !!value && typeof value === "object" && Object.values(value).some(inEnvelope);
  };
  for (const object of dataset.getObjects(null, namedNode(`${AWP}envelopeBytes`), null)) {
    if (object.termType !== "Literal") continue;
    let envelope: unknown;
    try {
      envelope = parseBoundedJson(object.value);
    } catch {
      continue; // Format-specific parsers check the envelope itself.
    }
    if (inEnvelope(envelope))
      throw new DocumentError("nested-jws-payload-required", "evidence-invalid");
  }
}

function assertSuite(suite: Authenticity, jwsVersion = "0.1"): void {
  if (suite !== "data-integrity" && (suite !== "jws" || !["0.1", "0.2"].includes(jwsVersion)))
    throw new DocumentError("configuration-mismatch");
}

async function documentOf(
  input: JsonLdDocument | DocumentNode,
  limits?: PilotLimits,
): Promise<JsonLdDocument> {
  return "dataset" in input
    ? writeDocument(input as DocumentNode, { limits })
    : (input as JsonLdDocument);
}

function withoutProof(document: JsonLdDocument): JsonLdDocument {
  const { proof: _proof, ...unsigned } = document;
  return unsigned;
}

/** One canonical-form seam for every document digest and signature. */
export async function canonicalise(
  input: JsonLdDocument | DocumentNode,
  suite: Authenticity,
): Promise<string> {
  assertSuite(suite);
  const original = await documentOf(input);
  const document = readJson(JSON.stringify(suite === "jws" ? withoutProof(original) : original));
  checkDocumentTerms(document);
  if (suite === "jws") return canonicalJson(document);
  let dataset = await documentDataset(document);
  assertBlankNodeLimit(dataset);
  const root = document.id ?? document["@id"];
  if (
    typeof root === "string" &&
    dataset.countQuads(
      DataFactory.namedNode(root),
      DataFactory.namedNode("https://w3id.org/security#proof"),
      null,
      DataFactory.defaultGraph(),
    )
  )
    dataset = withoutOuterProof(dataset, root);
  assertBlankNodeLimit(dataset);
  await digestQuads([...dataset]);
  return canonicalNQuads([...dataset]);
}

export async function digest(
  input: JsonLdDocument | DocumentNode,
  suite: Authenticity,
): Promise<string> {
  return digestBytes(await canonicalise(input, suite));
}

/** Emit a signed JSON-LD document. The proof never supplies verification material. */
export async function sign(
  input: JsonLdDocument | DocumentNode,
  options: SignOptions,
): Promise<JsonLdDocument> {
  assertSuite(options.suite, options.jwsVersion);
  if (options.suite === "data-integrity" && options.key.alg !== "EdDSA")
    throw new DocumentError("configuration-mismatch");
  if (
    !isSafeAbsoluteIri(options.verificationMethod) ||
    !isIri(options.verificationMethod) ||
    !isIsoInstant(options.created)
  )
    throw new DocumentError("malformed-proof-options");
  const document = readJson(
    JSON.stringify(withoutProof(await documentOf(input, options.limits))),
    options.limits,
  );
  const admitted = await readDocument(JSON.stringify(document), "application/ld+json", options);
  if (!admitted.ok)
    throw new DocumentError(
      admitted.detail,
      admitted.reason === "bounds-exceeded" ? "bounds-exceeded" : "malformed",
    );
  if (options.suite === "jws") {
    const canonical = canonicalJson(document);
    const current = options.jwsVersion === "0.2";
    if (current) {
      if (!(await checkPinnedRecord(options.key)))
        throw new DocumentError("malformed-proof-options");
      assertEmbeddedJwsPayloads(admitted.dataset, admitted.root);
    }
    const signed = {
      ...document,
      proof: {
        type: "JwsProof",
        jws: await (current
          ? signCompactBytes(options.key, TYP, canonical)
          : signCompact(options.key, TYP, JSON.parse(canonical))),
      },
    };
    const limits = options.limits ?? DEFAULT_LIMITS;
    // Detach the redundant JCS payload when its encoded copy would exceed the
    // document's existing string/envelope bounds. The exact document is carried once.
    if (
      (!current || isMessage(admitted.dataset, admitted.root)) &&
      ((current && options.omitJwsPayload) ||
        signed.proof.jws.length > limits.maxStringLength ||
        Buffer.byteLength(JSON.stringify(signed)) > limits.maxEnvelopeBytes)
    ) {
      const [header, , signature] = signed.proof.jws.split(".");
      signed.proof.jws = `${header}..${signature}`;
    }
    if (current) assertBlankNodeLimit(await documentDataset(signed, options.limits));
    else readJson(JSON.stringify(signed), options.limits);
    return signed;
  }
  assertBlankNodeLimit(admitted.dataset);
  await digestQuads([...admitted.dataset]);
  const proof = await rdfc.sign([...admitted.dataset], {
    key: { privateKey: options.key.privateKey, verificationMethod: options.verificationMethod },
    proofPurpose: "assertionMethod",
    created: new Date(options.created),
  });
  const signed = { ...document, proof };
  const final = await readDocument(JSON.stringify(signed), "application/ld+json", options);
  if (!final.ok)
    throw new DocumentError(
      final.detail,
      final.reason === "bounds-exceeded" ? "bounds-exceeded" : "malformed",
    );
  return signed;
}

function proofOf(document: JsonLdDocument): Record<string, unknown> {
  if (!document.proof || typeof document.proof !== "object" || Array.isArray(document.proof))
    throw new DocumentError("malformed-proof");
  return document.proof as Record<string, unknown>;
}

/** Context/key admission precedes JWS verification; JWS verification precedes RDF conversion. */
export async function verify(
  bytes: string | Uint8Array,
  mediaType: string,
  options: VerifyOptions,
): Promise<ReadResult> {
  try {
    assertSuite(options.suite, options.jwsVersion);
    if (mediaType.split(";")[0]?.trim().toLowerCase() !== "application/ld+json")
      throw new DocumentError("unsupported-media-type");
    const limits = options.limits ?? DEFAULT_LIMITS;
    const current = options.suite === "jws" && options.jwsVersion === "0.2";
    if (current && Buffer.byteLength(bytes) > limits.maxEnvelopeBytes)
      throw new DocumentError("too-large", "bounds-exceeded");
    const document = readJson(bytes, limits);
    const unsigned = withoutProof(document);
    if (options.suite === "jws") {
      const proof = proofOf(document);
      if (proof.type !== "JwsProof" || typeof proof.jws !== "string")
        throw new DocumentError("malformed-proof");
      if (Object.keys(proof).some((key) => key !== "type" && key !== "jws"))
        throw new DocumentError("malformed-proof");
      const parts = proof.jws.split(".");
      const detached = parts.length === 3 && parts[1] === "";
      const canonical = canonicalJson(unsigned);
      const compact =
        detached && !current
          ? `${parts[0]}.${Buffer.from(canonical, "utf8").toString("base64url")}.${parts[2]}`
          : proof.jws;
      const checked = await verifyCompact(compact, {
        resolve: options.resolve,
        typ: TYP,
        allowedAlgs: ["EdDSA", "ES256"],
        // Only base64 expansion of the already default-bounded document is allowed.
        ...(current ? { canonicalMessage: canonical } : {}),
        limits:
          detached && !current
            ? { ...limits, maxEnvelopeBytes: Math.ceil((limits.maxEnvelopeBytes * 4) / 3) + 2048 }
            : limits,
      });
      if (checked.outcome !== "valid")
        return {
          ok: false,
          reason:
            checked.reason === "unknown-key"
              ? "unknown-key"
              : checked.reason === "bounds-exceeded"
                ? "bounds-exceeded"
                : "bad-signature",
          detail: checked.reason,
        };
      if (current) {
        const admitted = await readDocument(bytes, "application/ld+json", {
          limits,
          suite: "jws",
          receivedBounds: true,
        });
        if (!admitted.ok) return admitted;
        assertBlankNodeLimit(admitted.dataset);
        if (detached && !isMessage(admitted.dataset, admitted.root))
          throw new DocumentError("nested-jws-payload-required", "evidence-invalid");
        assertEmbeddedJwsPayloads(admitted.dataset, admitted.root);
        return admitted;
      }
      const payload = Buffer.from(compact.split(".")[1] ?? "", "base64url").toString("utf8");
      if (payload !== canonical || canonicalJson(checked.payload) !== canonical)
        return {
          ok: false,
          reason: "bad-signature",
          detail: "document-differs-from-signed-payload",
        };
      return readDocument(JSON.stringify(document), "application/ld+json", {
        limits,
        suite: "jws",
      });
    }
    const admitted = await readDocument(JSON.stringify(document), "application/ld+json", {
      limits,
      suite: "data-integrity",
    });
    if (!admitted.ok) return admitted;
    const extracted = outerProof(admitted.dataset, admitted.root);
    const proof = extracted.proof;
    if (
      !isSafeAbsoluteIri(proof.verificationMethod) ||
      typeof proof.created !== "string" ||
      !isIsoInstant(proof.created)
    )
      throw new DocumentError("malformed-proof-options");
    const dataset = extracted.unsigned;
    assertBlankNodeLimit(dataset);
    await digestQuads([...dataset]);
    const pinned = options.resolve(proof.verificationMethod);
    if (!pinned || pinned.alg !== "EdDSA")
      return { ok: false, reason: "unknown-key", detail: "verification-method-not-pinned" };
    const publicKey = await importJWK(pinned.publicJwk, "EdDSA");
    const valid = await rdfc.verify([...dataset], proof as unknown as DataIntegrityProof, {
      resolveKey: () => publicKey as CryptoKey,
    });
    return valid
      ? admitted
      : { ok: false, reason: "bad-signature", detail: "signature-did-not-verify" };
  } catch (error) {
    return refusal(error);
  }
}
