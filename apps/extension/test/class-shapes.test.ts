// AUTHORED-BY Claude Fable 5.2
/**
 * The shapes shipped for C4 "Which shape" (src/background/core/class-shapes.ts).
 *
 * Pins, per shipped shape: the committed file equals a fresh projection of the federation
 * sector SHACL byte-for-byte; the shape compiles in shacl-lite with no unsupported
 * constraint; and its outcome for conforming, violating and type-only data, beside the
 * type-only check's outcome for the same data. Also pins why each sector class the suite
 * uses but the table refuses is refused.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseRdfSync } from '@jeswr/fetch-rdf';
import { Store } from 'n3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLASS_SHAPE_SOURCES,
  generatedModuleUrl,
  projectedNTriples,
  projectShape,
  readSector,
  renderClassShapesModule,
} from '../scripts/generate-class-shapes';
import { ResolutionBudget } from '../src/background/core/class-resolution-budget';
import { resolveClassTargets } from '../src/background/core/class-resolve';
import { checkClassCandidates } from '../src/background/core/class-resolve-check';
import { createInternalRead } from '../src/background/core/class-resolve-read';
import type { ResolvedTarget } from '../src/background/core/class-resolve-sai';
import { SHIPPED_SHAPE_CLASSES, shippedClassShape } from '../src/background/core/class-shapes';
import generated from '../src/background/core/class-shapes.generated.json';
import {
  type ClassShape,
  compileShaclLite,
  memberEvidence,
} from '../src/background/core/shacl-lite';

const SH = 'http://www.w3.org/ns/shacl#';
const NS = 'https://jeswr.org/ns/';
const MEDIA = `${NS}sectors/media#`;
const HEALTH = `${NS}sectors/health#`;
const FINANCE = `${NS}sectors/finance#`;
const SOSA = 'http://www.w3.org/ns/sosa/';
const PLAYBACK = `${MEDIA}PlaybackEvent`;
const OBSERVATION = `${HEALTH}Observation`;
const POD = 'https://pod.example';
const WEBID = `${POD}/profile#me`;
const TARGET = `${POD}/data/`;
const PREFIX = `@prefix media: <${MEDIA}> . @prefix health: <${HEALTH}> .
 @prefix finance: <${FINANCE}> . @prefix core: <${NS}core#> .
 @prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix sh: <${SH}> .
 @prefix ldp: <http://www.w3.org/ns/ldp#> . @prefix solid: <http://www.w3.org/ns/solid/terms#> .
 @prefix time: <http://www.w3.org/2006/time#> . @prefix pm: <https://jeswr.org/ns/pod-money#> .
 @prefix skos: <http://www.w3.org/2004/02/skos/core#> . @prefix schema: <http://schema.org/> .
`;

const budgets: ResolutionBudget[] = [];
const newBudget = (signal?: AbortSignal) => {
  const budget = new ResolutionBudget(signal);
  budgets.push(budget);
  return budget;
};
afterEach(() => {
  for (const b of budgets.splice(0)) b.dispose();
  vi.restoreAllMocks();
});
const data = (turtle: string): Store =>
  parseRdfSync(PREFIX + turtle, { baseIRI: `${TARGET}member` });
/** The evidence one member gives under a shape, and under today's type-only check. */
const evidence = (shape: ClassShape | undefined, classIRI: string, turtle: string) => {
  const budget = newBudget();
  const validate = shape && compileShaclLite(shape, budget);
  return memberEvidence(data(turtle), classIRI, budget, validate);
};
/** True when the shape has a constraint shacl-lite cannot evaluate. */
const unsupported = (shape: ClassShape): boolean =>
  compileShaclLite(shape, newBudget())(new Store(), 'urn:none').incomplete;
/** The projection of the one sector shape that targets `classIRI`. */
const projected = (sector: string, classIRI: string): ClassShape => {
  const store = readSector(sector);
  const shapes = store.getQuads(null, `${SH}targetClass`, classIRI, null);
  expect(shapes).toHaveLength(1);
  const iri = shapes[0].subject.value;
  return { iri, store: parseRdfSync(projectedNTriples(store, iri), { baseIRI: iri }) };
};
const musts = (shape: ClassShape): number =>
  shape.store.getQuads(shape.iri, `${SH}property`, null, null).length;

/**
 * Members as the suite writes them (shapes taken from `@jeswr/solid-listening`
 * `buildScrobble` and `@jeswr/solid-health` `buildObservation` output, canonical namespace),
 * members that break one MUST each, and a member that carries the type and nothing else.
 */
const CASES: Record<
  string,
  { conforming: string[]; violating: Record<string, string>; typeOnly: string }
> = {
  [PLAYBACK]: {
    conforming: [
      `<#it> a media:PlaybackEvent; media:playedWork <#track>; core:atTime <#playedAt> .
       <#playedAt> a time:Instant; time:inXSDDateTime "2026-12-10T00:53:58.092Z"^^xsd:dateTime .
       <#track> a media:Track; <http://purl.org/dc/terms/title> "T" .`,
      // Several plays in one history document, with properties the shape does not name.
      `<#a> a media:PlaybackEvent, schema:ListenAction; media:playedWork <#t>; core:atTime <#1>;
         media:msPlayed 194000; media:playedVia <https://open.spotify.com/> .
       <#b> a media:PlaybackEvent; media:playedWork <#t>; core:atTime <#2> .`,
    ],
    violating: {
      'no played work': '<#it> a media:PlaybackEvent; core:atTime <#playedAt> .',
      'two played works':
        '<#it> a media:PlaybackEvent; media:playedWork <#a>, <#b>; core:atTime <#playedAt> .',
      'a literal played work':
        '<#it> a media:PlaybackEvent; media:playedWork "Song"; core:atTime <#playedAt> .',
      'no time': '<#it> a media:PlaybackEvent; media:playedWork <#track> .',
      'a literal time':
        '<#it> a media:PlaybackEvent; media:playedWork <#t>; core:atTime "2026-12-10T00:00:00Z"^^xsd:dateTime .',
      'a blank-node time': '<#it> a media:PlaybackEvent; media:playedWork <#t>; core:atTime [] .',
      'one good and one bad play': `<#a> a media:PlaybackEvent; media:playedWork <#t>; core:atTime <#1> .
         <#b> a media:PlaybackEvent; media:playedWork <#t> .`,
    },
    typeOnly: '<#it> a media:PlaybackEvent .',
  },
  [OBSERVATION]: {
    conforming: [
      `<#o> a health:Observation, health:ClinicalEntry; health:value 12.0; health:unitCode "1";
         health:hasUnit <http://qudt.org/vocab/unit/NUM>; health:hasCode <#o-code>;
         health:effectiveTime <#o-time>; health:patient <#subject> .
       <#o-code> a health:CodeableConcept; core:value "55423-8" .
       <#o-time> a time:Instant; time:inXSDDateTimeStamp "2026-06-01T00:00:00.000Z"^^xsd:dateTime .
       <#subject> a core:Person .`,
      // The sector MUSTs do not fix the node kind or datatype of these values.
      `<#o> a health:Observation; health:value "72"^^xsd:double; health:hasCode [ core:value "8867-4" ];
         health:effectiveTime "2026-06-01T00:00:00Z"^^xsd:dateTime; health:patient <${WEBID}> .`,
    ],
    violating: {
      'no code':
        '<#o> a health:Observation; health:value 1; health:effectiveTime <#t>; health:patient <#p> .',
      'no patient':
        '<#o> a health:Observation; health:value 1; health:effectiveTime <#t>; health:hasCode <#c> .',
      'no value':
        '<#o> a health:Observation; health:hasCode <#c>; health:effectiveTime <#t>; health:patient <#p> .',
      'two values':
        '<#o> a health:Observation; health:value 1, 2; health:hasCode <#c>; health:effectiveTime <#t>; health:patient <#p> .',
      'no time':
        '<#o> a health:Observation; health:value 1; health:hasCode <#c>; health:patient <#p> .',
    },
    typeOnly: '<#o> a health:Observation .',
  },
};

describe('the generated file', () => {
  it('equals a fresh projection of the sector SHACL, byte for byte', () => {
    expect(readFileSync(generatedModuleUrl, 'utf8')).toBe(renderClassShapesModule());
  });

  it('is checked the same way by the script itself', () => {
    const script = new URL('../scripts/generate-class-shapes.ts', import.meta.url).pathname;
    const result = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('holds exactly the reviewed table, in the canonical namespace', () => {
    expect(generated.shapes.map((entry) => [entry.class, entry.shape])).toEqual(
      CLASS_SHAPE_SOURCES.map(({ classIri, shapeIri }) => [classIri, shapeIri]),
    );
    expect(SHIPPED_SHAPE_CLASSES).toEqual([PLAYBACK, OBSERVATION]);
    expect(Object.keys(CASES)).toEqual(SHIPPED_SHAPE_CLASSES);
    expect(new Set(SHIPPED_SHAPE_CLASSES).size).toBe(SHIPPED_SHAPE_CLASSES.length);
    for (const iri of SHIPPED_SHAPE_CLASSES) expect(iri.startsWith(NS)).toBe(true);
  });

  it('stays small: it is bundled into the service worker', () => {
    expect(readFileSync(generatedModuleUrl).byteLength).toBeLessThan(4096);
  });
});

describe('the projection', () => {
  const S = 'https://shapes.example/s#';
  const project = (body: string): string => {
    const store = parseRdfSync(
      `@prefix sh: <${SH}> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
       @prefix ex: <https://example.org/> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
       ${body}`,
      { baseIRI: S },
    );
    return projectedNTriples(store, `${S}Shape`);
  };
  const one = (line: string) =>
    project(`<${S}Shape> a sh:NodeShape; sh:targetClass ex:C; ${line} .`);

  it('keeps a MUST without its annotations, default severity and sh:class', () => {
    const text = one(`rdfs:label "A shape"@en; rdfs:comment "c"; sh:name "n"; sh:description "d";
      sh:property [ sh:path ex:p; sh:minCount 1; sh:class ex:D; sh:severity sh:Violation;
        sh:message "MUST"@en; sh:name "p"; sh:description "d"; rdfs:label "l"; rdfs:comment "c" ]`);
    expect(text.split('\n').filter(Boolean)).toEqual([
      `<${S}Shape> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <${SH}NodeShape> .`,
      `<${S}Shape> <${SH}targetClass> <https://example.org/C> .`,
      `<${S}Shape> <${SH}property> _:s0 .`,
      `_:s0 <${SH}path> <https://example.org/p> .`,
      `_:s0 <${SH}minCount> "1"^^<http://www.w3.org/2001/XMLSchema#integer> .`,
    ]);
  });

  it.each([
    ['a SHOULD', 'sh:property [ sh:path ex:p; sh:minCount 1; sh:severity sh:Warning ]'],
    ['a MAY', 'sh:property [ sh:path ex:p; sh:minCount 1; sh:severity sh:Info ]'],
    ['a property left with only sh:class', 'sh:property [ sh:path ex:p; sh:class ex:D ]'],
    ['a property with only a path', 'sh:property [ sh:path ex:p; sh:message "m" ]'],
  ])('drops %s whole', (_name, line) => {
    const text = one(line);
    expect(text).not.toContain('property');
    expect(text).not.toContain('_:');
  });

  it.each([
    ['sh:or on a property', 'sh:property [ sh:path ex:p; sh:or ( [ sh:datatype xsd:date ] ) ]'],
    ['sh:pattern', 'sh:property [ sh:path ex:p; sh:pattern "^a$" ]'],
    ['an unsupported datatype', 'sh:property [ sh:path ex:p; sh:datatype xsd:date ]'],
    ['a nested shape', 'sh:node ex:Other'],
    ['a shape graded below MUST as a whole', 'sh:severity sh:Warning'],
    ['a sequence path', 'sh:property [ sh:path ( ex:a ex:b ); sh:minCount 1 ]'],
  ])('copies %s, so that admission refuses the shape', (_name, line) => {
    const iri = `${S}Shape`;
    expect(unsupported({ iri, store: parseRdfSync(one(line), { baseIRI: iri }) })).toBe(true);
  });

  it('copies inverse paths and sh:in lists whole, and names blank nodes in order', () => {
    const text = one(`sh:property [ sh:path [ sh:inversePath ex:of ]; sh:minCount 1 ],
      [ sh:path ex:kind; sh:in ( ex:a "b" ) ]`);
    const iri = `${S}Shape`;
    const shape = { iri, store: parseRdfSync(text, { baseIRI: iri }) };
    expect(unsupported(shape)).toBe(false);
    expect(text).toContain(`_:s2 <${SH}inversePath> <https://example.org/of> .`);
    const budget = newBudget();
    const validate = compileShaclLite(shape, budget);
    const check = (turtle: string) =>
      validate(parseRdfSync(turtle, { baseIRI: S }), 'https://example.org/C').conforms;
    const ex = '@prefix ex: <https://example.org/> .';
    expect(check(`${ex} <#x> a ex:C; ex:kind ex:a, "b" . <#y> ex:of <#x> .`)).toBe(true);
    expect(check(`${ex} <#x> a ex:C; ex:kind ex:z . <#y> ex:of <#x> .`)).toBe(false);
    expect(check(`${ex} <#x> a ex:C .`)).toBe(false);
  });

  it('copies a node shared by two properties once', () => {
    const store = parseRdfSync(
      `@prefix sh: <${SH}> . @prefix ex: <https://example.org/> .
       <${S}Shape> sh:property ex:P, [ sh:path ex:q; sh:in ex:List ], [ sh:path ex:r; sh:in ex:List ] .
       ex:P sh:path ex:p; sh:minCount 1 . ex:List ex:note "shared" .`,
      { baseIRI: S },
    );
    const quads = projectShape(store, `${S}Shape`);
    expect(quads.filter((q) => q.subject.value === 'https://example.org/P')).toHaveLength(2);
    expect(quads.filter((q) => q.object.value === 'https://example.org/List')).toHaveLength(2);
  });

  it('only removes: every projected statement of a shipped shape is in its sector file', () => {
    for (const { sector, shapeIri } of CLASS_SHAPE_SOURCES) {
      const store = readSector(sector);
      for (const q of projectShape(store, shapeIri)) {
        expect(store.has(q)).toBe(true);
      }
    }
  });
});

describe.each(
  generated.shapes.map((entry) => ({ classIRI: entry.class, shapeIRI: entry.shape })),
)('the shape shipped for $classIRI', ({ classIRI, shapeIRI }) => {
  const cases = CASES[classIRI];
  const shape = () => shippedClassShape(classIRI) as ClassShape;

  it('is admitted: one sector shape targets the class, it compiles whole, it keeps a MUST', () => {
    const source = CLASS_SHAPE_SOURCES.find((s) => s.classIri === classIRI);
    expect(projected(source?.sector as string, classIRI).iri).toBe(shapeIRI);
    expect(shape().iri).toBe(shapeIRI);
    expect(unsupported(shape())).toBe(false);
    expect(musts(shape())).toBeGreaterThan(0);
    expect(shippedClassShape(classIRI)).toBe(shape()); // Parsed once.
  });

  it('never answers "incomplete", so it cannot turn a conforms into unchecked', () => {
    const members = [...cases.conforming, ...Object.values(cases.violating), cases.typeOnly, ''];
    for (const member of members)
      expect(evidence(shape(), classIRI, member)).not.toBe('incomplete');
  });

  it.each(cases.conforming)('accepts what the suite writes %#', (member) => {
    expect(evidence(shape(), classIRI, member)).toBe('conforms');
    expect(evidence(undefined, classIRI, member)).toBe('conforms'); // Same as today.
  });

  it.each(Object.entries(cases.violating))('rejects a member with %s', (_name, member) => {
    expect(evidence(shape(), classIRI, member)).toBe('non-conforming');
    expect(evidence(undefined, classIRI, member)).toBe('conforms'); // Today's gap.
  });

  it('rejects a member that has the type and none of the MUSTs', () => {
    expect(evidence(shape(), classIRI, cases.typeOnly)).toBe('non-conforming');
    expect(evidence(undefined, classIRI, cases.typeOnly)).toBe('conforms');
  });

  it('still needs the type: a member without it is no evidence either way', () => {
    const untyped = cases.conforming[0].replace(/ a [^;]+;/, ' ');
    expect(evidence(shape(), classIRI, untyped)).toBe('non-conforming');
    expect(evidence(undefined, classIRI, untyped)).toBe('non-conforming');
  });
});

describe('classes without a shipped shape keep the type-only check', () => {
  it.each([
    'https://example.org/Contact',
    'http://www.w3.org/2006/vcard/ns#Individual',
    // Legacy namespace: the sector files, and so the table, use https://jeswr.org/ns/.
    'https://w3id.org/jeswr/sectors/media#PlaybackEvent',
    `${MEDIA}playbackevent`,
    `${PLAYBACK}/`,
    '',
  ])('%s', (classIRI) => {
    expect(shippedClassShape(classIRI)).toBeUndefined();
  });
});

describe('sector classes the suite uses but the table refuses', () => {
  it.each([
    ['media', `${MEDIA}Track`],
    ['scheduling', `${NS}sectors/scheduling#CalendarEvent`],
    ['environment', `${SOSA}Sensor`],
    ['environment', `${SOSA}FeatureOfInterest`],
    ['environment', `${SOSA}Observation`],
  ])('%s %s: a constraint shacl-lite cannot evaluate', (sector, classIRI) => {
    const shape = projected(sector, classIRI);
    expect(unsupported(shape)).toBe(true);
    // Shipping it would be worse than today for a member that is typed and nothing else.
    expect(evidence(shape, classIRI, `<#x> a <${classIRI}> .`)).toBe('incomplete');
    expect(evidence(undefined, classIRI, `<#x> a <${classIRI}> .`)).toBe('conforms');
  });

  it.each([
    ['media', `${MEDIA}Artist`],
    ['scheduling', `${NS}sectors/scheduling#Calendar`],
  ])('%s %s: no MUST is left, so the shape equals the type-only check', (sector, classIRI) => {
    const shape = projected(sector, classIRI);
    expect(unsupported(shape)).toBe(false);
    expect(musts(shape)).toBe(0);
  });

  // What @jeswr/solid-money writes (packages/solid-money/codegen/money.shapes.ttl states each
  // omission). Each shape compiles, and would drop the suite's own data.
  it.each([
    [
      `${FINANCE}Transaction`,
      'a date-only posting time',
      `<#t> a finance:Transaction; finance:postingTime "2026-12-01"^^xsd:date;
         finance:hasMonetaryAmount [ a finance:MonetaryAmount; schema:value "1.00" ] .`,
    ],
    [
      `${FINANCE}FinancialAccount`,
      'no core:hasAccountHolder',
      '<#a> a finance:FinancialAccount; skos:prefLabel "Current" .',
    ],
    [
      `${FINANCE}Balance`,
      'pm:ofAccount in place of core:about',
      '<#b> a finance:Balance; pm:ofAccount <#a>; finance:hasMonetaryAmount [ schema:value "1.00" ] .',
    ],
    [
      `${FINANCE}BudgetCategory`,
      'no finance:allocated',
      '<#c> a finance:BudgetCategory; skos:prefLabel "Food" .',
    ],
  ])('finance %s: the suite writes %s', (classIRI, _why, member) => {
    const shape = projected('finance', classIRI);
    expect(unsupported(shape)).toBe(false);
    expect(evidence(shape, classIRI, member)).toBe('non-conforming');
    expect(evidence(undefined, classIRI, member)).toBe('conforms');
  });
});

describe('the shipped shape in the C4 check', () => {
  const candidate = (check: ResolvedTarget['check'] = 'unchecked'): ResolvedTarget => ({
    url: TARGET,
    kind: 'container',
    source: 'type-index',
    sources: ['type-index'],
    check,
  });
  function fixture(classIRI: string, members: string[], extra: Record<string, string> = {}) {
    const urls = members.map((_, i) => `${TARGET}${i}`);
    const docs: Record<string, string> = {
      [WEBID]: `<${WEBID}> solid:publicTypeIndex <${POD}/index> .`,
      [`${POD}/index`]: `<#r> solid:forClass <${classIRI}>; solid:instanceContainer <${TARGET}> .`,
      [TARGET]: `<${TARGET}> ldp:contains ${urls.map((url) => `<${url}>`).join(', ')} .`,
      ...Object.fromEntries(urls.map((url, i) => [url, members[i]])),
      ...extra,
    };
    const budget = newBudget();
    const send = vi.fn(async (url: string) =>
      docs[url] === undefined
        ? new Response(null, { status: 404 })
        : new Response(PREFIX + docs[url], { headers: { 'Content-Type': 'text/turtle' } }),
    );
    const origins = new Set([POD]);
    const read = createInternalRead({
      webId: WEBID,
      budget,
      send,
      authenticatedOrigins: origins,
      allowedOrigins: origins,
    });
    const resolve = () =>
      resolveClassTargets(classIRI, {
        webId: WEBID,
        fetch: async () => {
          throw new Error('unconfined transport used');
        },
        read,
        budget,
        authenticatedOrigins: origins,
        allowedOrigins: origins,
      });
    return { budget, read, send, resolve };
  }
  const shapeOf = (classIRI: string) => (shippedClassShape(classIRI) as ClassShape).iri;

  it.each(SHIPPED_SHAPE_CLASSES)('checks Type Index targets of %s against it', async (classIRI) => {
    const { conforming, violating, typeOnly } = CASES[classIRI];
    const broken = Object.values(violating)[0];
    const shape = shapeOf(classIRI);
    const run = (members: string[]) => fixture(classIRI, members).resolve();

    expect(await run(conforming)).toEqual({
      targets: [candidate('conforms')],
      shape,
      truncated: false,
    });
    expect(await run([conforming[0], broken])).toEqual({
      targets: [candidate('mixed')],
      shape,
      truncated: false,
    });
    // None conforms and all were read whole: dropped, where today's check keeps the target.
    expect(await run([broken, typeOnly])).toEqual({ targets: [], shape, truncated: false });
    // What the check could not read stays `unchecked`, as today.
    expect(await run([])).toEqual({ targets: [candidate()], shape, truncated: false });
  });

  it('makes no request of its own and keeps the sample limit', async () => {
    const members = Array.from({ length: 12 }, () => CASES[PLAYBACK].conforming[0]);
    const f = fixture(PLAYBACK, members);
    expect((await f.resolve()).targets).toEqual([candidate('conforms')]);
    const urls = f.send.mock.calls.map(([url]) => url);
    expect(urls).toHaveLength(3 + 8); // Profile, index, listing, then 8 sampled members.
    expect(urls.every((url) => url.startsWith(`${POD}/`))).toBe(true);
  });

  it('gives way to a shape the SAI rung found', async () => {
    const iri = 'https://trees.example/shapes#Play';
    const sai: ClassShape = {
      iri,
      store: data(`<${iri}> a sh:NodeShape; sh:targetClass media:PlaybackEvent;
        sh:property [ sh:path media:msPlayed; sh:minCount 1 ] .`),
    };
    // Conforms to the SAI shape and breaks the shipped one (no played work, no time).
    const f = fixture(PLAYBACK, ['<#it> a media:PlaybackEvent; media:msPlayed 1 .']);
    f.read.allowTarget(candidate());
    const check = (shapes: Map<string, ClassShape>) =>
      checkClassCandidates(PLAYBACK, [candidate()], shapes, f.read, f.budget);
    expect(await check(new Map([[`container ${TARGET}`, sai]]))).toEqual({
      targets: [candidate('conforms')],
      shape: iri,
    });
    // The SAI shape is also the fallback for targets it was not recorded on, as before.
    expect(await check(new Map([['container https://pod.example/other/', sai]]))).toEqual({
      targets: [candidate('conforms')],
      shape: iri,
    });
    expect(await check(new Map())).toEqual({ targets: [], shape: shapeOf(PLAYBACK) });
  });

  it('reports the shipped shape when the budget ends before the first target', async () => {
    const f = fixture(PLAYBACK, [CASES[PLAYBACK].conforming[0]]);
    f.budget.exhaust();
    expect(
      await checkClassCandidates(PLAYBACK, [candidate()], new Map(), f.read, f.budget),
    ).toEqual({ targets: [candidate()], shape: shapeOf(PLAYBACK) });
  });

  it('leaves a class without a shipped shape on the type-only check', async () => {
    const classIRI = 'https://w3id.org/jeswr/sectors/media#PlaybackEvent';
    const result = await fixture(classIRI, [`<#it> a <${classIRI}> .`]).resolve();
    expect(result).toEqual({ targets: [candidate('conforms')], truncated: false });
  });
});
