// AUTHORED-BY Claude Opus 5.6 (sst-ans.337)
/**
 * The trust anchor store (document 21, section 2): the identifiers a principal accepts as starting
 * points, each for a stated scope and time. It holds no keys and no answers that were looked up.
 */
import { z } from "zod";
import { instantBefore, isIsoInstant } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import { isAuthorityIri } from "../resolver.js";

/** What the principal accepted. Every member is needed to know what a yes covers. */
export interface RootScope {
  readonly purposes: readonly Iri[];
  /** Exact kinds of claim. A pattern would cover kinds that nobody was asked about. */
  readonly claimTypes: readonly string[];
  readonly actions: readonly Iri[];
}

export const ROOT_KINDS = [
  "direct-party",
  "trust-framework",
  "register",
  "root-authority",
] as const;
export type RootKind = (typeof ROOT_KINDS)[number];

export interface AcceptedRoot extends RootScope {
  readonly root: Iri;
  /** A direct party answers for itself only. The others may delegate. */
  readonly kind: RootKind;
  readonly expiresAt: string;
  readonly addedBy: Iri;
  readonly addedAt: string;
  /** The approval that whoever added it acted on. */
  readonly approval: string;
  /**
   * The thumbprint of the only key that may authenticate this root. It narrows what the address
   * check of TA-2 accepts and never replaces it.
   */
  readonly onlyKey?: string;
}

export interface RootStoreData {
  readonly version: 1;
  readonly principal: Iri;
  readonly roots: readonly AcceptedRoot[];
}

const iri = z.string().max(512).refine(isAuthorityIri, "expected an absolute IRI");
const instant = z.string().max(64).refine(isIsoInstant, "expected an ISO-8601 instant with offset");

/** A method and a name within it, without a path or a key (DID Core, section 3.1). */
const DID =
  /^did:[a-z0-9]+:(?:[A-Za-z0-9._:-]|%[0-9A-Fa-f]{2})*(?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2})$/;

/** An HTTPS address in its usual spelling, or a DID. Which of them it can use, the profile says. */
export function isRootIdentifier(value: string): boolean {
  if (value.startsWith("did:")) return DID.test(value);
  if (!URL.canParse(value)) return false;
  const { protocol, origin } = new URL(value);
  // `origin` has no user name, no default port and no capitals, so other spellings do not match.
  return protocol === "https:" && (value === origin || value.startsWith(`${origin}/`));
}

export const rootSchema = z
  .strictObject({
    root: iri.refine(isRootIdentifier, "a trust root is an https address or a DID"),
    kind: z.enum(ROOT_KINDS),
    purposes: z.array(iri).min(1).max(64),
    claimTypes: z
      .array(
        z
          .string()
          .min(1)
          .max(256)
          .refine((type) => !type.includes("*"), "a trust root names exact kinds of claim"),
      )
      .max(64),
    actions: z.array(iri).max(64),
    expiresAt: instant,
    addedBy: iri,
    addedAt: instant,
    approval: z.string().min(3).max(512),
    onlyKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .optional(),
  })
  .refine(({ claimTypes, actions }) => claimTypes.length + actions.length > 0, {
    message: "a trust root names a kind of claim or an action",
  })
  .refine(({ addedAt, expiresAt }) => instantBefore(addedAt, expiresAt), {
    message: "a trust root expires after it was added",
  });
const storeSchema = z.strictObject({
  version: z.literal(1),
  principal: iri,
  roots: z.array(rootSchema).max(1024),
});

/** Validate the roots of `principal`. A store of anyone else is refused (CORE-K-4). */
export function loadRoots(value: unknown, principal: Iri): RootStoreData {
  const store = storeSchema.parse(value) as RootStoreData;
  if (store.principal !== principal)
    throw new Error("these trust roots belong to another principal");
  return store;
}
