// AUTHORED-BY Claude Fable 5.2
/**
 * Vendored reader for personal-knowledge-graph (PKG) address facts (design D5: "when
 * `/private/pkg/` exists, only definitely-true ∧ Current address facts").
 *
 * `@jeswr/pkg-memory` is the source of truth. It is not imported at runtime because its
 * model imports `node:url` and pulls the builder, canonicaliser and ODRL policy code into
 * the service-worker bundle. `test/formfill-pkg-drift.test.ts` pins this reader against
 * resources written by the real `NanopubStore`, so the two cannot drift silently.
 *
 * Mirrored rules, by pkg-memory source:
 * - Layout (`src/store.ts`, `NanopubStore`): one TriG resource per nanopublication at
 *   `<storage>private/pkg/mcp/<uuid>.trig`, whose single head is `urn:uuid:<uuid>`
 *   (`url()`, `get()`, `resourceIds()`). Only immediate UUID children of the container are
 *   read; listing-provided URLs elsewhere are never followed.
 * - Envelope (`src/model.ts`, `nanopubIds()`, `readNanopublication()`, `readAssertion()`):
 *   the head graph links distinct, non-empty assertion, provenance and publication-info
 *   graphs; the provenance graph gives the assertion exactly one known
 *   `pkg:epistemicStatus` and `pkg:validityStatus`.
 * - Address shape (`src/templates.ts`, `createFactAssertion()` case "address"):
 *   `<owner> vcard:hasAddress <address>` with vCard parts and optional
 *   `schema:validFrom` / `schema:validThrough` in the assertion graph.
 * - Belief (`src/belief.ts`, `classifyNanopublications()`; README "Consumers acting on a
 *   fact must additionally require `validity === "Current"`"): see `qualifyingPkgAddress`.
 *
 * Less tolerant than pkg-memory: there is no skip mode. Any unreadable, malformed or
 * over-budget resource throws, and the loader then fills no address at all, because an
 * unread resource may be the retraction of a fact that looks current.
 *
 * Looser in validation than pkg-memory: it checks only the fields the rules above read.
 * It does not validate evidence annotations, literal parity, term safety, `pkg:batch` or
 * `dcterms:identifier`, and it ignores named graphs the envelope does not link, where
 * `NanopubStore.list()` throws "Undeclared nanopublication graph". Rejecting those would
 * need the store's SHA-1 batch-graph names (`pkgId()` in `src/ids.ts`). None of this can
 * occur in resources the store writes, and none makes a non-qualifying fact qualify:
 * each nanopublication is read from its own resource and only from its linked graphs, so
 * one resource cannot restate another's status.
 *
 * Not consulted: the store's ODRL policy (`private/pkg/mcp-policy.ttl`, `purposeFilter`)
 * and personal-data categories. They govern MCP clients; form-fill acts as the owner's
 * own agent behind per-site consent and a preview. Every nanopublication of the store is
 * fetched and parsed in the worker, whatever its subject, because any of them may retire
 * an address; only the chosen address leaves this module.
 */
import { parseRdfSync, type Quad, RdfFetchError, type Term } from '@jeswr/fetch-rdf';
import { DataFactory } from 'n3';
import { MAX_FORM_FILL_VALUE_LENGTH } from '../../shared/formfill-values';
import type { FormFillData } from './formfill-data';
import { BUFFERED_RDF_LIMITS } from './rdf-limits';

const NP = 'http://www.nanopub.org/nschema#';
const PKG = 'https://jeswr.org/ns/pkg#';
const PROV = 'http://www.w3.org/ns/prov#';
const VCARD = 'http://www.w3.org/2006/vcard/ns#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const LDP_CONTAINS = 'http://www.w3.org/ns/ldp#contains';
// pkg-memory writes https://schema.org/; the http spelling is honoured only to reject more.
const SCHEMA = ['https://schema.org/', 'http://schema.org/'];
const HEAD_LINKS = new Set(
  ['hasAssertion', 'hasProvenance', 'hasPublicationInfo'].map((name) => NP + name),
);
// `EPISTEMIC_STATUSES` and `VALIDITY_STATUSES` in pkg-memory `src/model.ts`.
const EPISTEMIC_STATUSES = [
  'Documented',
  'DocumentedViaSummary',
  'SelfReportedExplicit',
  'SelfReportedHedged',
  'ThirdPartyReported',
  'Inferred',
  'Mentioned',
];
const VALIDITY_STATUSES = ['Current', 'Superseded', 'Contradicted', 'Retracted', 'Historical'];
// `past` in pkg-memory `src/belief.ts`.
const PAST = new Set(['Superseded', 'Historical', 'Retracted']);
const EXPLICIT = new Set(['SelfReportedExplicit', 'DocumentedViaSummary']);
const NANOPUB_FILE = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.trig$/;
// `dateTime()` in pkg-memory `src/rdf.ts`: XSD allows 24:00:00 and offsets up to ±14:00.
const DATE_TIME =
  /^(\d{4})-(\d\d)-(\d\d)T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?|24:00:00(?:\.0+)?)(Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?$/;
const CALENDAR = new Map([
  [`${XSD}date`, /^\d{4}-\d\d-\d\d$/],
  [`${XSD}gYearMonth`, /^\d{4}-\d\d$/],
  [`${XSD}gYear`, /^\d{4}$/],
]);
const DAY = 86_400_000;
/** XSD timezones span -14:00 to +14:00; a zoneless bound may denote any of them. */
const ZONE_SLACK = 14 * 3_600_000;
const MALFORMED = 'Malformed PKG nanopublication';

/**
 * One PKG read, across every storage. The store holds one resource per fact of any kind
 * (about 2.5 kB each as written by `NanopubStore`), and all of them must be read, so these
 * are this read's own caps rather than the class resolver's. Exceeding any of them fails
 * the whole PKG read closed (no address is filled) and the preview says why.
 */
export const PKG_LIMITS = {
  /** Profile `pim:storage` roots probed; more valid roots than this fails closed. */
  storages: 4,
  /** Nanopublication resources listed; a larger store cannot be classified safely. */
  documents: 512,
  bytes: 4 * 1024 * 1024,
  quads: 200_000,
  milliseconds: 10_000,
  concurrency: 8,
} as const;

/** A `PKG_LIMITS` cap was reached, as opposed to an unreadable or malformed store. */
export class PkgBudgetError extends Error {
  constructor() {
    super('PKG budget exceeded');
    this.name = 'PkgBudgetError';
  }
}

/** Why form-fill offers no address although a knowledge store may hold one. */
export type PkgAddressWithheld = 'unreadable' | 'over-budget';

export type PkgAddress = FormFillData['address'];

/** What form-fill uses for address when a PKG exists but yields no qualifying fact. */
export const EMPTY_PKG_ADDRESS: PkgAddress = Object.freeze({
  streetAddress: null,
  extendedAddress: null,
  locality: null,
  region: null,
  postalCode: null,
  countryName: null,
});

/** Byte and quad totals shared by every listing and nanopublication of one PKG read. */
export class PkgBudget {
  private bytes: number = PKG_LIMITS.bytes;
  private quads: number = PKG_LIMITS.quads;

  /** Bytes still unspent: the most a transport may read for the next document. */
  get remainingBytes(): number {
    return this.bytes;
  }

  /** Whole-document parse; a syntax error throws, an exhausted budget throws PkgBudgetError. */
  parse(text: string, baseIRI: string, format: 'text/turtle' | 'application/trig'): Quad[] {
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > this.bytes) throw new PkgBudgetError();
    let parsed = 0;
    let quads: Quad[];
    try {
      quads = parseRdfSync(text, {
        ...BUFFERED_RDF_LIMITS,
        baseIRI,
        format,
        maxQuads: this.quads,
        onQuad: () => {
          parsed++;
        },
        // The store drops repeated statements, so "exactly one" checks count values.
      }).getQuads(null, null, null, null);
    } catch (error) {
      throw error instanceof RdfFetchError && error.code === 'PARSE_LIMIT'
        ? new PkgBudgetError()
        : error;
    }
    this.bytes -= bytes;
    this.quads -= parsed;
    return quads;
  }
}

export interface PkgNanopubFile {
  /** `urn:uuid:<uuid>`, the only head the resource may contain. */
  readonly id: string;
  readonly url: string;
}

/**
 * The container's immediate `<uuid>.trig` members, mirroring `NanopubStore.resourceIds()`.
 * Sub-containers, the policy, the write lock and any member outside the container
 * (another origin or path) are ignored rather than followed.
 */
export function pkgNanopubFiles(
  container: string,
  turtle: string,
  budget: PkgBudget,
): PkgNanopubFile[] {
  const files = new Map<string, PkgNanopubFile>();
  for (const q of budget.parse(turtle, container, 'text/turtle')) {
    const name = q.object.value.slice(container.length);
    if (
      q.subject.value === container &&
      q.predicate.value === LDP_CONTAINS &&
      q.object.termType === 'NamedNode' &&
      q.object.value.startsWith(container) &&
      NANOPUB_FILE.test(name)
    )
      files.set(name, { id: `urn:uuid:${name.slice(0, -5)}`, url: q.object.value });
  }
  if (files.size > PKG_LIMITS.documents) throw new PkgBudgetError();
  return [...files.values()].sort((a, b) => compare(a.id, b.id));
}

interface PkgAddressCandidate {
  /** Address node identity, the last tie-break. */
  readonly key: string;
  readonly home: boolean;
  readonly address: PkgAddress;
}

/** The fields of pkg-memory's `Nanopublication` that the belief rule reads. */
export interface PkgNanopub {
  readonly id: string;
  readonly assertionId: string;
  readonly provenanceId: string;
  readonly epistemic: string;
  readonly validity: string;
  /** `prov:wasRevisionOf` on the assertion: assertion-wide revision targets. */
  readonly supersedes: readonly string[];
  readonly contradicts: readonly string[];
  /** `prov:invalidatedAtTime` on the assertion. */
  readonly invalidated: boolean;
  /** `prov:wasRevisionOf` on the envelope: the envelopes this one replaces. */
  readonly revises: readonly string[];
  /** Publication-info `prov:generatedAtTime`, in milliseconds. */
  readonly generatedAt: number;
  /** The owner's in-period addresses in the assertion graph. */
  readonly addresses: readonly PkgAddressCandidate[];
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** UTC midnight of a calendar day, or null when that day does not exist. */
function utcDay(year: number, month: number, day: number): number | null {
  // setUTCFullYear, unlike Date.UTC, does not read years 0-99 as 1900-1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() : null;
}

/** An `xsd:dateTime` lexical form, as pkg-memory's `dateTime()` accepts it; else null. */
function dateTimeInstant(value: string): { instant: number; zoned: boolean } | null {
  const match = DATE_TIME.exec(value);
  const day = match && utcDay(Number(match[1]), Number(match[2]), Number(match[3]));
  if (!match || day === null) return null;
  const [hours, minutes, seconds] = value.slice(11, 19).split(':').map(Number);
  const zone = match[4] ?? 'Z';
  const offset =
    zone === 'Z'
      ? 0
      : (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4)));
  const milliseconds = Math.floor(Number(`0${/\.\d+/.exec(value)?.[0] ?? ''}`) * 1000);
  return {
    instant: day + ((hours * 60 + minutes - offset) * 60 + seconds) * 1000 + milliseconds,
    zoned: match[4] !== undefined,
  };
}

/**
 * The instants a `schema:validFrom` / `validThrough` bound certainly covers, or null.
 * Strictly the lexical forms the template writes (`temporal()` in pkg-memory
 * `src/templates.ts`): xsd:dateTime, and zoneless xsd:date, gYearMonth and gYear naming a
 * real calendar day, month or year. Anything else is unreadable and rejects the address.
 */
function period(term: Term): { start: number; end: number; slack: number } | null {
  if (term.termType !== 'Literal') return null;
  if (term.datatype.value === `${XSD}dateTime`) {
    const parsed = dateTimeInstant(term.value);
    return (
      parsed && {
        start: parsed.instant,
        end: parsed.instant,
        slack: parsed.zoned ? 0 : ZONE_SLACK,
      }
    );
  }
  if (!CALENDAR.get(term.datatype.value)?.test(term.value)) return null;
  const [year, month, day] = term.value.split('-').map(Number);
  const start = utcDay(year, month ?? 1, day ?? 1);
  if (start === null) return null;
  const end =
    day !== undefined
      ? start + DAY
      : month !== undefined
        ? (utcDay(year + Math.floor(month / 12), (month % 12) + 1, 1) as number)
        : (utcDay(year + 1, 1, 1) as number);
  return { start, end: end - 1, slack: ZONE_SLACK };
}

/**
 * Read one stored nanopublication. Throws unless the resource holds exactly the envelope
 * `file.id` with well-formed status metadata.
 *
 * Addresses are the `vcard:hasAddress` values of `webId` in the assertion graph. An address
 * is dropped when `now` is not certainly inside its `schema:validFrom`..`validThrough`
 * period (the template's `Period`), or a bound cannot be read: an expired or not-yet-valid
 * address is not a current one. This period check is form-fill's own, in addition to the
 * belief rule; pkg-memory records the period but does not classify by it. A zoneless
 * bound counts in whichever timezone makes the period shortest. A part with no value, or
 * with several different values, is left empty.
 */
export function readPkgNanopub(
  file: PkgNanopubFile,
  trig: string,
  webId: string,
  now: number,
  budget: PkgBudget,
): PkgNanopub {
  const graphs = new Map<string, Quad[]>();
  const heads = new Set<string>();
  for (const q of budget.parse(trig, file.url, 'application/trig')) {
    // Only IRI-named graphs can be nanopublication graphs; the rest is not read.
    if (q.graph.termType !== 'NamedNode') continue;
    const quads = graphs.get(q.graph.value) ?? [];
    quads.push(q);
    graphs.set(q.graph.value, quads);
    // `nanopubIds()`: a head links its component graphs from its own named graph.
    if (HEAD_LINKS.has(q.predicate.value) && q.subject.equals(q.graph)) heads.add(q.subject.value);
  }
  // `NanopubStore.get()`: "Nanopublication resource identity mismatch".
  if (heads.size !== 1 || !heads.has(file.id)) throw new Error(MALFORMED);
  const objects = (graph: string, subject: Term, predicate: string): Term[] =>
    (graphs.get(graph) as Quad[])
      .filter((q) => q.predicate.value === predicate && q.subject.equals(subject))
      .map((q) => q.object);
  const iri = (term: Term): string => {
    if (term.termType !== 'NamedNode') throw new Error(MALFORMED);
    return term.value;
  };
  const one = (graph: string, subject: Term, predicate: string): Term => {
    const values = objects(graph, subject, predicate);
    if (values.length !== 1) throw new Error(MALFORMED);
    return values[0];
  };
  const self = DataFactory.namedNode(file.id);
  if (!objects(file.id, self, RDF_TYPE).some((type) => type.value === `${NP}Nanopublication`))
    throw new Error(MALFORMED);
  const assertionId = iri(one(file.id, self, `${NP}hasAssertion`));
  const provenanceId = iri(one(file.id, self, `${NP}hasProvenance`));
  const pubinfoId = iri(one(file.id, self, `${NP}hasPublicationInfo`));
  const names = [file.id, assertionId, provenanceId, pubinfoId];
  // "Nanopub graphs must be distinct" and "Missing nanopub graph".
  if (new Set(names).size !== 4 || names.some((name) => !graphs.has(name)))
    throw new Error(MALFORMED);
  const assertion = DataFactory.namedNode(assertionId);
  const status = (predicate: string, known: readonly string[]): string => {
    const value = iri(one(provenanceId, assertion, PKG + predicate));
    if (!known.some((name) => PKG + name === value)) throw new Error(MALFORMED);
    return value.slice(PKG.length);
  };
  const generated = one(pubinfoId, self, `${PROV}generatedAtTime`);
  // `RdfNode.oneDateTime()`: a zoned xsd:dateTime literal.
  const published =
    generated.termType === 'Literal' && generated.datatype.value === `${XSD}dateTime`
      ? dateTimeInstant(generated.value)
      : null;
  if (!published?.zoned) throw new Error(MALFORMED);
  const generatedAt = published.instant;

  const text = (node: Term, name: string): string | null => {
    const values = new Set(
      objects(assertionId, node, VCARD + name)
        .filter((value) => value.termType === 'Literal')
        .map((value) => value.value.trim())
        .filter((value) => value && value.length <= MAX_FORM_FILL_VALUE_LENGTH),
    );
    return values.size === 1 ? ([...values][0] as string) : null;
  };
  const bounds = (node: Term, name: string) =>
    SCHEMA.flatMap((namespace) => objects(assertionId, node, namespace + name)).map(period);
  const addresses = objects(assertionId, DataFactory.namedNode(webId), `${VCARD}hasAddress`)
    .filter(
      (node) =>
        bounds(node, 'validFrom').every((p) => p !== null && now >= p.start + p.slack) &&
        bounds(node, 'validThrough').every((p) => p !== null && now <= p.end - p.slack),
    )
    .map((node) => ({
      key: `${node.termType} ${node.value}`,
      home: objects(assertionId, node, RDF_TYPE).some((type) => type.value === `${VCARD}Home`),
      address: {
        streetAddress: text(node, 'street-address'),
        extendedAddress: text(node, 'extended-address'),
        locality: text(node, 'locality'),
        region: text(node, 'region'),
        postalCode: text(node, 'postal-code'),
        countryName: text(node, 'country-name'),
      },
    }))
    .filter((candidate) => Object.values(candidate.address).some((value) => value !== null));

  return {
    id: file.id,
    assertionId,
    provenanceId,
    epistemic: status('epistemicStatus', EPISTEMIC_STATUSES),
    validity: status('validityStatus', VALIDITY_STATUSES),
    // `iriValues()`: a non-IRI update link is malformed, never ignored.
    supersedes: objects(provenanceId, assertion, `${PROV}wasRevisionOf`).map(iri),
    contradicts: objects(provenanceId, assertion, `${PKG}contradicts`).map(iri),
    invalidated: objects(provenanceId, assertion, `${PROV}invalidatedAtTime`).length > 0,
    // `classifyNanopublications()` reads only IRI envelope targets.
    revises: objects(provenanceId, self, `${PROV}wasRevisionOf`)
      .filter((target) => target.termType === 'NamedNode')
      .map((target) => target.value),
    generatedAt,
    addresses,
  };
}

/**
 * The address form-fill may use, or null when no fact qualifies.
 *
 * A fact qualifies when pkg-memory's `classifyNanopublications()` would call it
 * `definitely` AND its validity is `Current` (README: "Consumers acting on a fact must
 * additionally require `validity === "Current"`"). Given every nanopublication of the
 * store, that is:
 * 1. Not past. An envelope is past when its validity is Superseded, Historical or
 *    Retracted; its assertion carries `prov:invalidatedAtTime`; another envelope names it
 *    in an envelope-level `prov:wasRevisionOf` (the store's retraction link); or another
 *    envelope without envelope-level targets revises its assertion.
 * 2. Validity `Current` (so `Contradicted` never qualifies).
 * 3. Epistemic status `Documented`; or `SelfReportedExplicit` / `DocumentedViaSummary`
 *    with no unresolved contradiction in either direction: it contradicts no assertion
 *    that is unknown or still live, and no live envelope contradicts it.
 * `SelfReportedHedged`, `ThirdPartyReported`, `Inferred` and `Mentioned` never qualify.
 *
 * Each envelope is its own provenance group here: the store gives every envelope its own
 * provenance graph, and a reused identity or provenance graph throws, as
 * `NanopubStore.list()` does.
 *
 * Several addresses can qualify at once: every one of them is definite and Current (for
 * example a work address beside a home one, or a new address recorded without a revision
 * link to the old). pkg-memory does not rank them, so this order is form-fill's own. The
 * first is used whole (parts are never mixed across facts) and the preview shows it:
 * 1. `vcard:Home` addresses first. The template's `home` flag is the only statement in
 *    the data about which Current address is the person's own residence, which is what a
 *    form's address fields ask for. It therefore outranks recency: a Home address
 *    published earlier beats a non-Home address published later.
 * 2. Then the most recently published nanopublication (`prov:generatedAtTime`). That is
 *    when the fact was written to the store, not when the person moved, so it is only a
 *    tie-break.
 * 3. Then the lowest nanopublication IRI, then the lowest address node, in code-unit order.
 */
export function qualifyingPkgAddress(nanopubs: readonly PkgNanopub[]): PkgAddress | null {
  const byId = new Map(nanopubs.map((np) => [np.id, np]));
  if (
    byId.size !== nanopubs.length ||
    new Set(nanopubs.map((np) => np.provenanceId)).size !== nanopubs.length
  )
    throw new Error('Reused PKG nanopublication graph');
  const byAssertion = new Map<string, PkgNanopub[]>();
  for (const np of nanopubs) {
    const copies = byAssertion.get(np.assertionId) ?? [];
    copies.push(np);
    byAssertion.set(np.assertionId, copies);
  }
  const inactive = new Set<string>();
  const replacers = new Map<string, Set<string>>();
  for (const np of nanopubs) {
    if (PAST.has(np.validity) || np.invalidated) inactive.add(np.id);
    // Envelope targets take precedence over assertion-wide revision links.
    if (np.revises.length > 0) {
      for (const target of np.revises)
        if (target !== np.id && byId.has(target)) inactive.add(target);
    } else
      for (const target of np.supersedes) {
        if (!byAssertion.has(target)) continue;
        const ids = replacers.get(target) ?? new Set<string>();
        ids.add(np.id);
        replacers.set(target, ids);
      }
  }
  // An envelope is replaced when some other envelope revises its assertion.
  for (const [assertionId, ids] of replacers)
    for (const np of byAssertion.get(assertionId) as PkgNanopub[])
      if (ids.size > 1 || !ids.has(np.id)) inactive.add(np.id);
  const live = nanopubs.filter((np) => !inactive.has(np.id));
  const liveAssertions = new Set(live.map((np) => np.assertionId));
  const contradictedByLive = new Set(live.flatMap((np) => np.contradicts));
  const candidates = live
    .filter(
      (np) =>
        np.validity === 'Current' &&
        (np.epistemic === 'Documented' ||
          (EXPLICIT.has(np.epistemic) &&
            !np.contradicts.some(
              (target) => !byAssertion.has(target) || liveAssertions.has(target),
            ) &&
            !contradictedByLive.has(np.assertionId))),
    )
    .flatMap((np) => np.addresses.map((candidate) => ({ ...candidate, np })))
    .sort(
      (a, b) =>
        Number(b.home) - Number(a.home) ||
        b.np.generatedAt - a.np.generatedAt ||
        compare(a.np.id, b.np.id) ||
        compare(a.key, b.key),
    );
  return candidates[0]?.address ?? null;
}
