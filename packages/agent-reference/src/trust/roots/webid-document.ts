// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Keys from a WebID document (TA-2, TA-4). The document must come from the WebID's own HTTPS
 * address, list the key under the relationship that the role needs, and the key must name exactly
 * that WebID as its controller. A key in another document is not read, so no document can send the
 * gate to an address of its choice.
 */
import { parseRdf, type Term } from "@jeswr/fetch-rdf";
import { resolveWebIdKey } from "@jeswr/solid-vc";
import { calculateJwkThumbprint, exportJWK } from "jose";
import { Store } from "n3";
import { type Digest, digestOf } from "../../core/canonical.js";
import type { Iri } from "../../core/types.js";
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import type { KeyRole } from "../../mechanisms/trust.js";
import { RdfNode } from "../../model/nodes.js";
import type { FetchedDocument } from "./dereference.js";

const SEC = "https://w3id.org/security#";
const MAX_METHODS = 16;

/** An agent signs in with its key. A party, an issuer or a root makes statements with it. */
const RELATIONSHIP: Readonly<Record<KeyRole | "root", string>> = {
  actor: "authentication",
  party: "assertionMethod",
  issuer: "assertionMethod",
  root: "assertionMethod",
};

class WebIdNode extends RdfNode {
  methods(relationship: string): readonly string[] {
    const terms: readonly Term[] = this.objects(SEC + relationship);
    return terms.flatMap((term) => (term.termType === "NamedNode" ? [term.value] : []));
  }
  /** When the key ends. `resolveWebIdKey` has already refused an end that cannot be read. */
  get expiration(): string | undefined {
    const ends = ["expiration", "revoked"].flatMap((property) => {
      const end = this.one(SEC + property);
      return end ? [new Date(end.value).toISOString()] : [];
    });
    return ends.sort()[0];
  }
}

export interface DocumentKey extends PublicKeyRecord {
  readonly method: Iri;
  readonly validUntil?: string;
}
export interface WebIdKeys {
  readonly digest: Digest;
  /** The keys that may be used now in this role. */
  readonly keys: readonly DocumentKey[];
  /** Thumbprints of keys that the document gives this WebID for another use only. */
  readonly otherwise: readonly string[];
}

// The same bytes can mean different things under different media types.
export const documentDigest = ({ body, mediaType }: FetchedDocument) => digestOf([mediaType, body]);

export const documentAddress = (webId: Iri): string => {
  const url = new URL(webId);
  url.hash = "";
  return url.href;
};

/** Undefined when the document cannot be read as the WebID's own. */
export async function webIdKeys(
  webId: Iri,
  role: KeyRole | "root",
  { body, mediaType }: FetchedDocument,
  algorithms: readonly string[],
  at: string,
): Promise<WebIdKeys | undefined> {
  const address = documentAddress(webId);
  try {
    const dataset = new Store(
      await parseRdf(body, mediaType, { baseIRI: address, maxBytes: 65536, maxQuads: 1024 }),
    );
    const node = new WebIdNode(webId, dataset);
    const listed = async (relationship: string): Promise<DocumentKey[]> => {
      const methods = [...new Set(node.methods(relationship))].filter(
        (method) => URL.canParse(method) && documentAddress(method) === address,
      );
      if (methods.length > MAX_METHODS) throw new TypeError("The document lists too many keys");
      const keys = await Promise.all(
        methods.map((method) => readKey(webId, method, relationship, dataset)),
      );
      return keys.flatMap((key) => (key && algorithms.includes(key.alg) ? [key] : []));
    };
    const readKey = async (
      controller: Iri,
      method: Iri,
      proofPurpose: string,
      from: Store,
    ): Promise<DocumentKey | undefined> => {
      const key = await resolveWebIdKey(controller, method, {
        // The bytes that were fetched once, so both readings are of the same document.
        fetch: async () => new Response(body, { headers: { "content-type": mediaType } }),
        now: new Date(at),
        proofPurpose,
      });
      if (!key) return undefined;
      const publicJwk = await exportJWK(key.publicKey);
      const validUntil = new WebIdNode(method, from).expiration;
      return {
        method,
        kid: await calculateJwkThumbprint(publicJwk),
        alg: key.keyType === "Ed25519" ? "EdDSA" : "ES256",
        publicJwk,
        ...(validUntil === undefined ? {} : { validUntil }),
      };
    };
    const wanted = RELATIONSHIP[role];
    const keys = await listed(wanted);
    const others = await Promise.all(
      [...new Set(Object.values(RELATIONSHIP))]
        .filter((relationship) => relationship !== wanted)
        .map(listed),
    );
    return {
      digest: documentDigest({ body, mediaType }),
      keys,
      otherwise: others
        .flat()
        .map(({ kid }) => kid)
        .filter((kid) => !keys.some((key) => key.kid === kid)),
    };
  } catch {
    return undefined;
  }
}
