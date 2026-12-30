// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * A fictional web for lookups from trust roots (TA-17): WebID documents and signed replies that are
 * the same on every run. It signs statements and serves bytes, and decides nothing.
 */
import { serialize } from "@jeswr/rdf-serialize";
import { addIriTriple } from "@jeswr/rdf-serialize/wrapper";
import { publishVerificationMethod } from "@jeswr/solid-vc";
import { LiteralFrom, RequiredAs } from "@rdfjs/wrapper";
import { importJWK } from "jose";
import { DataFactory, Store } from "n3";
import type { Iri } from "../core/types.js";
import { type SigningKey, signCompact } from "../mechanisms/jws.js";
import { RdfNode } from "../model/nodes.js";
import {
  type Dereference,
  type Dereferencer,
  type FetchedDocument,
  LookupNotMade,
  type NotMade,
} from "../trust/roots/dereference.js";
import type { Reply, ReplyScope } from "../trust/roots/register-chain.js";
import { documentAddress } from "../trust/roots/webid-document.js";

const SEC = "https://w3id.org/security#";

export interface PublishedKey {
  readonly key: SigningKey;
  readonly expiresAt?: string;
  /** What the WebID lists the key for. */
  readonly for: "authentication" | "assertionMethod";
}
export interface FictionalReply extends ReplyScope {
  readonly issuer: Iri;
  readonly by: SigningKey;
  readonly about: Iri;
  readonly keys: readonly SigningKey[];
  /** `null` leaves the status out, as version 0.1 of the profile allowed. */
  readonly status?: Reply["status"] | null;
  readonly signedAt: string;
  readonly expiresAt: string;
  readonly keysUntil?: string;
  readonly restrict?: ReplyScope;
}

const seconds = (instant: string) => Math.floor(Date.parse(instant) / 1000);

export function signReply(reply: FictionalReply): Promise<string> {
  const { status = "authorized", keysUntil, restrict } = reply;
  return signCompact(reply.by, "entity-statement+jwt", {
    iss: reply.issuer,
    sub: reply.about,
    iat: seconds(reply.signedAt),
    exp: seconds(reply.expiresAt),
    jwks: {
      keys: reply.keys.map(({ kid, alg, publicJwk }) => ({
        ...publicJwk,
        kid,
        alg,
        use: "sig",
        ...(keysUntil && { exp: seconds(keysUntil) }),
      })),
    },
    authority_hints: [],
    metadata: {
      answerable: {
        claim_types: reply.claimTypes,
        purposes: reply.purposes,
        ...(status && { status }),
      },
    },
    ...(restrict && {
      metadata_policy: {
        answerable: {
          claim_types: { subset_of: restrict.claimTypes },
          purposes: { subset_of: restrict.purposes },
        },
      },
    }),
  });
}

export interface FictionalRequest {
  readonly sender: Iri;
  readonly kind: "document" | "replies";
  readonly at: string;
  readonly about?: Iri;
}

export class FictionalTrustWeb implements Dereferencer {
  readonly requests: FictionalRequest[] = [];
  readonly #documents = new Map<string, FetchedDocument>();
  readonly #replies = new Map<string, readonly string[]>();
  readonly #unavailable = new Map<string, NotMade>();

  /** Publish a WebID with these keys. A second call replaces the document. */
  async publish(webId: Iri, keys: readonly PublishedKey[]): Promise<void> {
    const address = documentAddress(webId);
    const dataset = new Store();
    for (const [index, { key, for: relationship, expiresAt }] of keys.entries()) {
      const { quads, verificationMethod } = await publishVerificationMethod({
        controller: webId,
        key: (await importJWK(key.publicJwk, key.alg)) as CryptoKey,
        verificationMethod: `${address}#key-${index + 1}`,
      });
      dataset.addQuads([...quads]);
      if (expiresAt)
        RequiredAs.object(
          new RdfNode(verificationMethod, dataset),
          `${SEC}expiration`,
          new Date(expiresAt),
          LiteralFrom.dateTime,
        );
      if (relationship === "assertionMethod") continue;
      const { namedNode } = DataFactory;
      dataset.deleteMatches(
        undefined,
        namedNode(`${SEC}assertionMethod`),
        namedNode(verificationMethod),
      );
      addIriTriple(new RdfNode(webId, dataset), SEC + relationship, verificationMethod);
    }
    this.serve(address, await serialize([...dataset]));
  }
  serve(address: string, body: string, mediaType = "text/turtle"): void {
    this.#documents.set(address, { body, mediaType });
  }
  withdrawDocument(webId: Iri): void {
    this.#documents.delete(documentAddress(webId));
  }
  async reply(party: Iri, ...replies: readonly FictionalReply[]): Promise<void> {
    const [first] = replies;
    if (first) this.present(first.issuer, party, await Promise.all(replies.map(signReply)));
  }
  present(issuer: Iri, party: Iri, statements: readonly string[]): void {
    this.#replies.set(JSON.stringify([issuer, party]), statements);
  }
  /** Take one host away, or put it back. */
  outage(identifier: Iri, why: NotMade | undefined): void {
    const { host } = new URL(identifier);
    if (why) this.#unavailable.set(host, why);
    else this.#unavailable.delete(host);
  }

  begin(sender: Iri): Dereference {
    const reach = (at: string) => {
      const why = this.#unavailable.get(new URL(at).host);
      if (why) throw new LookupNotMade(why);
    };
    return {
      document: async (address) => {
        this.requests.push({ sender, kind: "document", at: address });
        reach(address);
        return this.#documents.get(address);
      },
      replies: async (issuer, party) => {
        this.requests.push({ sender, kind: "replies", at: issuer, about: party });
        reach(issuer);
        return this.#replies.get(JSON.stringify([issuer, party])) ?? [];
      },
    };
  }
}
