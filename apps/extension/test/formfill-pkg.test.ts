// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it } from 'vitest';
import {
  EMPTY_PKG_ADDRESS,
  PKG_LIMITS,
  PkgBudget,
  PkgBudgetError,
  type PkgNanopub,
  pkgNanopubFiles,
  qualifyingPkgAddress,
  readPkgNanopub,
} from '../src/background/core/formfill-pkg';

const webId = 'https://pod.example/profile/card#me';
const container = 'https://pod.example/private/pkg/mcp/';
const NOW = Date.parse('2026-11-01T12:00:00Z');
const PREFIXES = `@prefix np: <http://www.nanopub.org/nschema#> .
@prefix pkg: <https://jeswr.org/ns/pkg#> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix v: <http://www.w3.org/2006/vcard/ns#> .
@prefix s: <https://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const file = (n: number) => ({ id: `urn:uuid:${uuid(n)}`, url: `${container}${uuid(n)}.trig` });

interface Parts {
  head?: string;
  assertion?: string;
  provenance?: string;
  pubinfo?: string;
  extra?: string;
}
/** A stored nanopublication in the shape `NanopubStore.put()` writes; each part is replaceable. */
function trig(n: number, parts: Parts = {}): string {
  const id = `urn:uuid:${uuid(n)}`;
  const a = `<urn:assertion:${n}>`;
  return `${PREFIXES}
<${id}> { ${
    parts.head ??
    `<${id}> a np:Nanopublication ; np:hasAssertion ${a} ;
      np:hasProvenance <${id}#provenance> ; np:hasPublicationInfo <${id}#pubinfo> .`
  } }
${a} { ${
    parts.assertion ??
    `<${webId}> v:hasAddress <https://pod.example/addresses/${n}> .
     <https://pod.example/addresses/${n}> a v:Address ; v:locality "Town ${n}" ; v:country-name "Exampleland" .`
  } }
<${id}#provenance> { ${
    parts.provenance ?? `${a} pkg:epistemicStatus pkg:Documented ; pkg:validityStatus pkg:Current .`
  } }
<${id}#pubinfo> { ${
    parts.pubinfo ?? `<${id}> prov:generatedAtTime "2026-10-01T12:00:00+00:00"^^xsd:dateTime .`
  } }
${parts.extra ?? ''}`;
}
const read = (n: number, parts?: Parts, now = NOW) =>
  readPkgNanopub(file(n), trig(n, parts), webId, now, new PkgBudget());
const address = (n: number, body: string) =>
  read(n, {
    assertion: `<${webId}> v:hasAddress <#a> . <#a> v:locality "Sampleton" . ${body}`,
  }).addresses;

describe('pkgNanopubFiles', () => {
  it('keeps only immediate UUID TriG members of the container, in id order', () => {
    const listing = `@prefix ldp: <http://www.w3.org/ns/ldp#> .
      <${container}> a ldp:Container ; ldp:contains
        <${uuid(2)}.trig>, <${uuid(1)}.trig>, <${uuid(1)}.trig>,
        <.write-lock>, <nested/>, <nested/${uuid(3)}.trig>, <${uuid(4)}.ttl>,
        <ABCDEF00-0000-4000-8000-000000000005.trig>, <../mcp-policy.ttl>, <../../other/${uuid(6)}.trig>,
        <https://foreign.example/private/pkg/mcp/${uuid(7)}.trig>, "${uuid(8)}.trig" ;
        <http://www.w3.org/2000/01/rdf-schema#seeAlso> <${uuid(9)}.trig> .
      <https://pod.example/elsewhere/> ldp:contains <${uuid(10)}.trig> .`;
    expect(pkgNanopubFiles(container, listing, new PkgBudget())).toEqual([file(1), file(2)]);
  });

  it('rejects malformed listings and stores beyond the document budget', () => {
    expect(() => pkgNanopubFiles(container, 'not turtle', new PkgBudget())).toThrow();
    // A listing is Turtle; named graphs are not accepted.
    expect(() =>
      pkgNanopubFiles(container, `<urn:g> { <${container}> <urn:p> <urn:o> . }`, new PkgBudget()),
    ).toThrow();
    const members = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `<${container}> <http://www.w3.org/ns/ldp#contains> <${uuid(i)}.trig> .`,
      ).join('\n');
    expect(pkgNanopubFiles(container, members(PKG_LIMITS.documents), new PkgBudget())).toHaveLength(
      PKG_LIMITS.documents,
    );
    expect(() =>
      pkgNanopubFiles(container, members(PKG_LIMITS.documents + 1), new PkgBudget()),
    ).toThrow(PkgBudgetError);
    // A syntax error is not a budget error.
    try {
      pkgNanopubFiles(container, 'not turtle', new PkgBudget());
    } catch (error) {
      expect(error).not.toBeInstanceOf(PkgBudgetError);
    }
  });
});

describe('PkgBudget', () => {
  it('shares one byte total across documents', () => {
    const budget = new PkgBudget();
    const comment = `# ${'x'.repeat(PKG_LIMITS.bytes / 2)}\n`;
    expect(budget.remainingBytes).toBe(PKG_LIMITS.bytes);
    expect(budget.parse(comment, container, 'text/turtle')).toEqual([]);
    expect(budget.remainingBytes).toBe(PKG_LIMITS.bytes - comment.length);
    expect(() => budget.parse(comment, container, 'text/turtle')).toThrow(PkgBudgetError);
  });

  it('shares one quad total across documents, counting repeated statements', () => {
    const budget = new PkgBudget();
    const quads = (count: number) =>
      `<a:s> <a:p> ${Array.from({ length: count }, (_, i) => `<a:${i}>`).join(',')} .`;
    expect(budget.parse(quads(PKG_LIMITS.quads - 2), container, 'text/turtle')).toHaveLength(
      PKG_LIMITS.quads - 2,
    );
    expect(
      budget.parse('<urn:s> <urn:p> <urn:o> . <urn:s> <urn:p> <urn:o> .', container, 'text/turtle'),
    ).toHaveLength(1);
    expect(() => budget.parse('<urn:s> <urn:p> <urn:o> .', container, 'text/turtle')).toThrow(
      PkgBudgetError,
    );
  });
});

describe('readPkgNanopub', () => {
  it('reads the envelope, status, update links and the owner address', () => {
    const np = read(1, {
      assertion: `<${webId}> v:hasAddress <https://pod.example/addresses/home> .
        <https://pod.example/addresses/home> a v:Address, v:Home ;
          v:street-address " 1 Sample Street " ; v:extended-address "Flat 2" ;
          v:locality "Sampleton" ; v:region "Sampleshire" ; v:postal-code "EX1 1EX" ;
          v:country-name "Exampleland" .
        <https://pod.example/other#me> v:hasAddress <https://pod.example/addresses/other> .
        <https://pod.example/addresses/other> v:locality "Elsewhere" .`,
      provenance: `<urn:assertion:1> pkg:epistemicStatus pkg:SelfReportedExplicit ;
          pkg:validityStatus pkg:Current ; prov:invalidatedAtTime "2026-01-01T00:00:00Z"^^xsd:dateTime ;
          prov:wasRevisionOf <urn:assertion:0> ; pkg:contradicts <urn:assertion:9> .
        <urn:uuid:${uuid(1)}> prov:wasRevisionOf <urn:uuid:${uuid(0)}>, "ignored", _:ignored .`,
      // Statements outside the linked graphs, or in unnamed graphs, are never read.
      extra: `<urn:assertion:1> pkg:validityStatus pkg:Retracted .
        _:g { <urn:assertion:1> pkg:validityStatus pkg:Retracted . }
        <urn:other> { <urn:uuid:${uuid(1)}> np:hasAssertion <urn:assertion:2> . }`,
    });
    expect(np).toEqual({
      id: `urn:uuid:${uuid(1)}`,
      assertionId: 'urn:assertion:1',
      provenanceId: `urn:uuid:${uuid(1)}#provenance`,
      epistemic: 'SelfReportedExplicit',
      validity: 'Current',
      supersedes: ['urn:assertion:0'],
      contradicts: ['urn:assertion:9'],
      invalidated: true,
      revises: [`urn:uuid:${uuid(0)}`],
      generatedAt: Date.parse('2026-10-01T12:00:00Z'),
      addresses: [
        {
          key: 'NamedNode https://pod.example/addresses/home',
          home: true,
          address: {
            streetAddress: '1 Sample Street',
            extendedAddress: 'Flat 2',
            locality: 'Sampleton',
            region: 'Sampleshire',
            postalCode: 'EX1 1EX',
            countryName: 'Exampleland',
          },
        },
      ],
    });
    const plain = read(2);
    expect(plain).toMatchObject({
      invalidated: false,
      supersedes: [],
      contradicts: [],
      revises: [],
    });
    expect(plain.addresses[0].home).toBe(false);
  });

  it('leaves absent, unusable or ambiguous parts empty and drops empty addresses', () => {
    const [found] = read(1, {
      assertion: `<${webId}> v:hasAddress [ v:locality "Sampleton", " Sampleton " ;
          v:region "North", "South" ; v:postal-code <urn:not-text> ;
          v:street-address "${'x'.repeat(257)}" ; v:country-name "  " ] ,
        [ v:locality "" ], "literal" .`,
    }).addresses;
    expect(found.key).toMatch(/^BlankNode /);
    expect(found.address).toEqual({ ...EMPTY_PKG_ADDRESS, locality: 'Sampleton' });
    expect(read(1, { assertion: `<${webId}> v:fn "No address" .` }).addresses).toEqual([]);
  });

  it('uses an address only when now is certainly inside its validity period', () => {
    const cases: [string, boolean][] = [
      ['', true],
      // Zoned instants are exact.
      ['<#a> s:validFrom "2026-11-01T12:00:00Z"^^xsd:dateTime .', true],
      ['<#a> s:validFrom "2026-11-01T12:00:01Z"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2026-11-01T14:00:00+02:00"^^xsd:dateTime .', true],
      ['<#a> s:validThrough "2026-11-01T11:59:59Z"^^xsd:dateTime .', false],
      // A zoneless bound may fall in any timezone from -14:00 to +14:00.
      ['<#a> s:validFrom "2026-10-31T22:00:00"^^xsd:dateTime .', true],
      ['<#a> s:validFrom "2026-10-31T22:00:01"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2026-11-02T02:00:00"^^xsd:dateTime .', true],
      ['<#a> s:validThrough "2026-11-02T01:59:59"^^xsd:dateTime .', false],
      ['<#a> s:validFrom "2026-10-31"^^xsd:date .', true],
      ['<#a> s:validFrom "2026-11-01"^^xsd:date .', false],
      ['<#a> s:validThrough "2026-11-02"^^xsd:date .', true],
      ['<#a> s:validThrough "2026-11-01"^^xsd:date .', false],
      [
        '<#a> s:validFrom "2026-10"^^xsd:gYearMonth ; s:validThrough "2026-11"^^xsd:gYearMonth .',
        true,
      ],
      ['<#a> s:validThrough "2026-10"^^xsd:gYearMonth .', false],
      ['<#a> s:validFrom "2026-12"^^xsd:gYearMonth .', false],
      ['<#a> s:validFrom "2026"^^xsd:gYear ; s:validThrough "2026"^^xsd:gYear .', true],
      ['<#a> s:validThrough "2025"^^xsd:gYear .', false],
      ['<#a> s:validFrom "2027"^^xsd:gYear .', false],
      // Every bound must hold, in either schema.org spelling.
      ['<#a> s:validThrough "2027"^^xsd:gYear, "2025"^^xsd:gYear .', false],
      ['<#a> <http://schema.org/validThrough> "2025"^^xsd:gYear .', false],
      ['<#a> <http://schema.org/validFrom> "2027"^^xsd:gYear .', false],
      // A bound that cannot be read never counts as open-ended.
      ['<#a> s:validThrough "2027" .', false],
      ['<#a> s:validThrough "2027-01"^^xsd:date .', false],
      ['<#a> s:validThrough "soon"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2027-01-01T25:00:00Z"^^xsd:dateTime .', false],
      // Strictly the declared XSD lexical form, naming a real calendar date.
      ['<#a> s:validThrough "Dec 25, 2030"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2030"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2030-01-01T00:00:00+15:00"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2030-02-30T00:00:00Z"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2030-02-31"^^xsd:date .', false],
      ['<#a> s:validThrough "2030-13"^^xsd:gYearMonth .', false],
      ['<#a> s:validThrough "2030-00"^^xsd:gYearMonth .', false],
      ['<#a> s:validThrough "2030-01-01Z"^^xsd:date .', false],
      ['<#a> s:validThrough "2028-02-29"^^xsd:date .', true],
      ['<#a> s:validThrough "2026-12"^^xsd:gYearMonth .', true],
      ['<#a> s:validFrom "0099"^^xsd:gYear .', true],
      ['<#a> s:validThrough "0099"^^xsd:gYear .', false],
      // 24:00:00 is the following midnight; fractions and offsets are exact.
      ['<#a> s:validThrough "2026-10-31T24:00:00Z"^^xsd:dateTime .', false],
      ['<#a> s:validThrough "2026-11-01T24:00:00.0Z"^^xsd:dateTime .', true],
      ['<#a> s:validFrom "2026-11-01T12:00:00.000Z"^^xsd:dateTime .', true],
      ['<#a> s:validFrom "2026-11-01T12:00:00.001Z"^^xsd:dateTime .', false],
      ['<#a> s:validFrom "2026-11-01T07:00:00-05:00"^^xsd:dateTime .', true],
      ['<#a> s:validFrom "2026-11-01T07:00:01-05:00"^^xsd:dateTime .', false],
      ['<#a> s:validFrom "2026-11-02T02:00:00+14:00"^^xsd:dateTime .', true],
      ['<#a> s:validFrom "2026-11-02T02:00:01+14:00"^^xsd:dateTime .', false],
      ['<#a> s:validFrom <urn:not-a-literal> .', false],
    ];
    for (const [body, usable] of cases)
      expect(address(1, body).length === 1, body || 'no period').toBe(usable);
  });

  it('accepts every known status and rejects anything else', () => {
    for (const epistemic of [
      'Documented',
      'DocumentedViaSummary',
      'SelfReportedExplicit',
      'SelfReportedHedged',
      'ThirdPartyReported',
      'Inferred',
      'Mentioned',
    ])
      for (const validity of ['Current', 'Superseded', 'Contradicted', 'Retracted', 'Historical'])
        expect(
          read(1, {
            provenance: `<urn:assertion:1> pkg:epistemicStatus pkg:${epistemic} ; pkg:validityStatus pkg:${validity} .`,
          }),
        ).toMatchObject({ epistemic, validity });
  });

  it('fails closed on a malformed envelope', () => {
    const id = `urn:uuid:${uuid(1)}`;
    const a = '<urn:assertion:1>';
    const head = (body: string) => ({ head: `<${id}> ${body} .` });
    const links = `np:hasAssertion ${a} ; np:hasProvenance <${id}#provenance> ; np:hasPublicationInfo <${id}#pubinfo>`;
    const status = 'pkg:epistemicStatus pkg:Documented ; pkg:validityStatus pkg:Current';
    const malformed: Record<string, Parts> = {
      'not TriG': { extra: 'not trig' },
      'no head': { head: `<urn:other> a np:Nanopublication` },
      'another identity': { head: `<urn:uuid:${uuid(2)}> a np:Nanopublication ; ${links} .` },
      'a second head': { extra: `<urn:uuid:${uuid(2)}> { <urn:uuid:${uuid(2)}> ${links} . }` },
      'untyped head': head(links),
      'no assertion link': head(
        `a np:Nanopublication ; np:hasProvenance <${id}#provenance> ; np:hasPublicationInfo <${id}#pubinfo>`,
      ),
      'two assertion links': head(`a np:Nanopublication ; ${links} ; np:hasAssertion <urn:b>`),
      'literal provenance link': head(
        `a np:Nanopublication ; np:hasAssertion ${a} ; np:hasProvenance "x" ; np:hasPublicationInfo <${id}#pubinfo>`,
      ),
      'shared graphs': head(
        `a np:Nanopublication ; np:hasAssertion ${a} ; np:hasProvenance ${a} ; np:hasPublicationInfo <${id}#pubinfo>`,
      ),
      'missing graph': head(
        `a np:Nanopublication ; np:hasAssertion ${a} ; np:hasProvenance <${id}#provenance> ; np:hasPublicationInfo <urn:absent>`,
      ),
      'no status': { provenance: `${a} pkg:epistemicStatus pkg:Documented .` },
      'two validity statuses': {
        provenance: `${a} ${status} ; pkg:validityStatus pkg:Retracted .`,
      },
      'unknown validity': {
        provenance: `${a} pkg:epistemicStatus pkg:Documented ; pkg:validityStatus pkg:Fresh .`,
      },
      'foreign-namespace status': {
        provenance: `${a} pkg:epistemicStatus <https://other.example/ns#Documented> ; pkg:validityStatus pkg:Current .`,
      },
      'literal status': {
        provenance: `${a} pkg:epistemicStatus "Documented" ; pkg:validityStatus pkg:Current .`,
      },
      'literal revision link': { provenance: `${a} ${status} ; prov:wasRevisionOf "old" .` },
      'blank contradiction link': { provenance: `${a} ${status} ; pkg:contradicts [] .` },
      'no publication time': { pubinfo: `<${id}> pkg:batch "b" .` },
      'two publication times': {
        pubinfo: `<${id}> prov:generatedAtTime "2026-10-01T12:00:00Z"^^xsd:dateTime, "2026-10-02T12:00:00Z"^^xsd:dateTime .`,
      },
      'untyped publication time': {
        pubinfo: `<${id}> prov:generatedAtTime "2026-10-01T12:00:00Z" .`,
      },
      'zoneless publication time': {
        pubinfo: `<${id}> prov:generatedAtTime "2026-10-01T12:00:00"^^xsd:dateTime .`,
      },
      'invalid publication time': {
        pubinfo: `<${id}> prov:generatedAtTime "2026-13-01T12:00:00Z"^^xsd:dateTime .`,
      },
      'IRI publication time': { pubinfo: `<${id}> prov:generatedAtTime <urn:time> .` },
      'date publication time': {
        pubinfo: `<${id}> prov:generatedAtTime "2026-10-01"^^xsd:date .`,
      },
      'lenient publication time': {
        pubinfo: `<${id}> prov:generatedAtTime "Oct 1, 2026 12:00 Z"^^xsd:dateTime .`,
      },
    };
    for (const [name, parts] of Object.entries(malformed))
      expect(() => read(1, parts), name).toThrow();
  });
});

describe('qualifyingPkgAddress', () => {
  const town = (name: string) => ({ ...EMPTY_PKG_ADDRESS, locality: name });
  let next = 0;
  /** A current, documented fact about its own assertion unless overridden. */
  const np = (name: string, overrides: Partial<PkgNanopub> = {}): PkgNanopub => ({
    id: `urn:np:${name}`,
    assertionId: `urn:a:${name}`,
    provenanceId: `urn:np:${name}#provenance`,
    epistemic: 'Documented',
    validity: 'Current',
    supersedes: [],
    contradicts: [],
    invalidated: false,
    revises: [],
    generatedAt: ++next,
    addresses: [{ key: `NamedNode urn:address:${name}`, home: false, address: town(name) }],
    ...overrides,
  });
  const chosen = (...nanopubs: PkgNanopub[]) => qualifyingPkgAddress(nanopubs)?.locality ?? null;

  it('returns null without a qualifying address', () => {
    expect(qualifyingPkgAddress([])).toBeNull();
    expect(chosen(np('A', { addresses: [] }))).toBeNull();
  });

  it('uses definite, Current facts only', () => {
    expect(chosen(np('A'))).toBe('A');
    for (const epistemic of ['SelfReportedExplicit', 'DocumentedViaSummary'])
      expect(chosen(np('A', { epistemic }))).toBe('A');
    for (const epistemic of ['SelfReportedHedged', 'ThirdPartyReported', 'Inferred', 'Mentioned'])
      expect(chosen(np('A', { epistemic })), epistemic).toBeNull();
    for (const validity of ['Superseded', 'Contradicted', 'Retracted', 'Historical'])
      expect(chosen(np('A', { validity })), validity).toBeNull();
    expect(chosen(np('A', { invalidated: true }))).toBeNull();
  });

  it('retires facts replaced through envelope or assertion revisions', () => {
    // The store's retraction: a Retracted envelope naming the envelope it withdraws.
    const retraction = np('R', {
      assertionId: 'urn:a:A',
      validity: 'Retracted',
      invalidated: true,
      supersedes: ['urn:a:A'],
      revises: ['urn:np:A', 'urn:np:R', 'urn:np:unknown'],
      addresses: np('A').addresses,
    });
    expect(chosen(np('A'), retraction)).toBeNull();
    // Envelope-scoped: another copy of the same assertion stays current.
    expect(chosen(np('A'), np('A2', { assertionId: 'urn:a:A' }), retraction)).toBe('A2');
    // An envelope with envelope targets does not also replace by assertion.
    expect(chosen(np('A'), np('B', { supersedes: ['urn:a:A'], revises: ['urn:np:other'] }))).toBe(
      'B',
    );
    expect(
      chosen(
        np('A', { addresses: [{ ...np('A').addresses[0], home: true }] }),
        np('B', { supersedes: ['urn:a:A'], revises: ['urn:np:other'] }),
      ),
    ).toBe('A');
    // Assertion-wide revision, whatever the replacement's own standing or order.
    expect(chosen(np('B', { supersedes: ['urn:a:A', 'urn:a:unknown'] }), np('A'))).toBe('B');
    expect(chosen(np('A'), np('B', { supersedes: ['urn:a:A'], epistemic: 'Inferred' }))).toBeNull();
    expect(chosen(np('A'), np('B', { supersedes: ['urn:a:A'], validity: 'Retracted' }))).toBeNull();
    // A sole self-revision keeps itself and retires the other copies.
    expect(
      chosen(
        np('A', { supersedes: ['urn:a:A'] }),
        np('A2', { assertionId: 'urn:a:A', addresses: [] }),
      ),
    ).toBe('A');
    // Two revisers of one assertion retire every copy, themselves included.
    expect(
      chosen(
        np('A', { supersedes: ['urn:a:A'] }),
        np('A2', { assertionId: 'urn:a:A', supersedes: ['urn:a:A'] }),
      ),
    ).toBeNull();
  });

  it('requires explicit facts to have no unresolved contradiction in either direction', () => {
    const explicit = { epistemic: 'SelfReportedExplicit' };
    const b = (overrides: Partial<PkgNanopub> = {}) =>
      np('B', { addresses: [], contradicts: ['urn:a:A'], ...overrides });
    expect(chosen(np('A', explicit), b())).toBeNull();
    expect(
      chosen(np('A', { ...explicit, contradicts: ['urn:a:B'] }), np('B', { addresses: [] })),
    ).toBeNull();
    expect(chosen(np('A', { ...explicit, contradicts: ['urn:a:unknown'] }))).toBeNull();
    // Documented facts are definite regardless.
    expect(chosen(np('A'), b())).toBe('A');
    expect(chosen(np('A', { contradicts: ['urn:a:unknown'] }))).toBe('A');
    // A retired contradiction, in either direction, no longer blocks.
    expect(chosen(np('A', explicit), b({ validity: 'Retracted' }))).toBe('A');
    expect(
      chosen(
        np('A', { ...explicit, contradicts: ['urn:a:B'] }),
        np('B', { addresses: [], invalidated: true }),
      ),
    ).toBe('A');
  });

  it('orders several qualifying addresses: home, newest, lowest ids', () => {
    const at = (name: string, generatedAt: number, home = false, extra: string[] = []) =>
      np(name, {
        generatedAt,
        addresses: [name, ...extra].map((locality) => ({
          key: `NamedNode urn:address:${locality}`,
          home,
          address: town(locality),
        })),
      });
    const permutations = (items: PkgNanopub[]): PkgNanopub[][] =>
      items.length < 2
        ? [items]
        : items.flatMap((item, i) =>
            permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [
              item,
              ...rest,
            ]),
          );
    const first = (...nanopubs: PkgNanopub[]) => {
      const results = new Set(permutations(nanopubs).map((order) => chosen(...order)));
      expect(results.size).toBe(1);
      return [...results][0];
    };
    expect(first(at('C', 3), at('B', 1, true), at('A', 2))).toBe('B');
    expect(first(at('C', 1), at('B', 3), at('A', 2))).toBe('B');
    expect(first(at('C', 5), at('B', 5), at('A', 5))).toBe('A');
    expect(first(at('M', 5, false, ['Z', 'K']), at('N', 4))).toBe('K');
  });

  it('rejects reused envelope identities and provenance graphs', () => {
    expect(() => qualifyingPkgAddress([np('A'), np('A')])).toThrow();
    expect(() =>
      qualifyingPkgAddress([np('A'), np('B', { provenanceId: 'urn:np:A#provenance' })]),
    ).toThrow();
  });
});
