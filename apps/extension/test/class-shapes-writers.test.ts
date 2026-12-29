// AUTHORED-BY Claude Fable 5.2
/**
 * Rule 5 of the shipped-shape table (scripts/generate-class-shapes.ts): a class has a shipped
 * shape only if what the suite really writes under that class satisfies it.
 *
 * Nothing here is hand-written pod data. Each writer below is the suite's own code, run into
 * an in-memory pod or a dataset, and its output goes through the same `resolveClassTargets`
 * and `checkClassCandidates` the worker runs. A writer that drifts from a shipped shape fails
 * this file, and so does shipping a shape for a class one of these writers does not satisfy.
 *
 * The Home app's writer is imported from `apps/suite` source by path: it is application code
 * with no package of its own. This file runs with the extension's tests, so a change to the
 * Home template is caught here the next time the extension gate runs.
 * Its workspace imports (`@jeswr/suite-vocab`, `@jeswr/rdf-serialize`, `@jeswr/guarded-fetch`) are
 * built as dependencies of `@jeswr/pod-connectors`, a devDependency of this app.
 */
import { readFileSync } from 'node:fs';
import { parseRdfSync } from '@jeswr/fetch-rdf';
import { spotifyAdapter } from '@jeswr/pod-connectors/adapters/spotify';
import { whoopAdapter } from '@jeswr/pod-connectors/adapters/whoop';
import { canonicalizeJeswrDataset } from '@jeswr/pod-connectors/core/canonical-vocab';
import { fileAdapterById } from '@jeswr/pod-connectors/file-adapters';
import { BASIC_HISTORY, EXTENDED_HISTORY } from '@jeswr/pod-connectors/spotify/file-fixtures';
import {
  demoImport,
  fileImport,
  type MemoryPod,
  memoryFile,
  TEST_POD_ROOT,
  TEST_WEBID,
} from '@jeswr/pod-connectors/testing';
import { buildSymptom } from '@jeswr/solid-health-diary';
import { buildScrobble } from '@jeswr/solid-listening';
import { DataFactory, type Store, Writer } from 'n3';
import { afterEach, describe, expect, it } from 'vitest';
import { autoFormFor } from '../../suite/src/apps/home/lib/forms/auto-form';
import { applyFieldEdits } from '../../suite/src/apps/home/lib/forms/subject-edit';
import { DOMAINS } from '../../suite/src/apps/home/lib/model/domains';
import { serializeTurtle } from '../../suite/src/apps/home/lib/model/rdf';
import { loadTemplate } from '../../suite/src/apps/home/lib/templates';
import { projectedNTriples, readSector } from '../scripts/generate-class-shapes';
import { ResolutionBudget } from '../src/background/core/class-resolution-budget';
import { resolveClassTargets } from '../src/background/core/class-resolve';
import { checkClassCandidates } from '../src/background/core/class-resolve-check';
import { createInternalRead } from '../src/background/core/class-resolve-read';
import type { ResolvedTarget } from '../src/background/core/class-resolve-sai';
import { SHIPPED_SHAPE_CLASSES, shippedClassShape } from '../src/background/core/class-shapes';
import type { ClassShape } from '../src/background/core/shacl-lite';

const NS = 'https://jeswr.org/ns/sectors/';
const PLAYBACK = `${NS}media#PlaybackEvent`;
const OBSERVATION = `${NS}health#Observation`;
const LEGACY_PLAYBACK = 'https://w3id.org/jeswr/sectors/media#PlaybackEvent';
const CONTROL = 'https://example.org/vocab#UnlistedClass';
const LDP_CONTAINS = 'http://www.w3.org/ns/ldp#contains';
const ORIGIN = new URL(TEST_POD_ROOT).origin;
const { namedNode, quad } = DataFactory;

const budgets: ResolutionBudget[] = [];
afterEach(() => {
  for (const budget of budgets.splice(0)) budget.dispose();
});

const turtle = (store: Store): string => new Writer().quadsToString([...store]);

/** The documents a writer left behind, by URL. */
type Documents = ReadonlyMap<string, string>;
const documentsOf = (pod: MemoryPod): Documents =>
  new Map(
    pod.urls().flatMap((url) => (pod.get(url) === undefined ? [] : [[url, pod.get(url)]])),
  ) as Documents;

/** The listing an LDP server gives for `container`: its direct children among `documents`. */
function listing(container: string, documents: Documents): string {
  const children = new Set<string>();
  for (const url of documents.keys()) {
    if (!url.startsWith(container) || url === container) continue;
    const [first, ...rest] = url.slice(container.length).split('/');
    children.add(`${container}${first}${rest.length ? '/' : ''}`);
  }
  return new Writer().quadsToString(
    [...children].map((child) =>
      quad(namedNode(container), namedNode(LDP_CONTAINS), namedNode(child)),
    ),
  );
}

/** The worker's confined reader over a writer's documents, with listings for containers. */
function reader(documents: Documents) {
  const budget = new ResolutionBudget();
  budgets.push(budget);
  const origins = new Set([ORIGIN]);
  const send = async (requested: string) => {
    const url = requested.split('#')[0]; // As HTTP does: the WebID's fragment is not sent.
    const body = documents.get(url) ?? (url.endsWith('/') ? listing(url, documents) : undefined);
    return body === undefined
      ? new Response(null, { status: 404 })
      : new Response(body, { headers: { 'Content-Type': 'text/turtle' } });
  };
  const read = createInternalRead({
    webId: TEST_WEBID,
    budget,
    send,
    authenticatedOrigins: origins,
    allowedOrigins: origins,
  });
  return { budget, read, origins };
}

/** The whole resolution, from the WebID profile, as a site's `requestAccess` triggers it. */
function resolve(classIRI: string, documents: Documents) {
  const { budget, read, origins } = reader(documents);
  return resolveClassTargets(classIRI, {
    webId: TEST_WEBID,
    fetch: async () => {
      throw new Error('unconfined transport used');
    },
    read,
    budget,
    authenticatedOrigins: origins,
    allowedOrigins: origins,
  });
}

const container = (url: string, check: ResolvedTarget['check'] = 'unchecked'): ResolvedTarget => ({
  url,
  kind: 'container',
  source: 'type-index',
  sources: ['type-index'],
  check,
});

/** The projection of the sector shape for `classIRI`, whether or not it is shipped. */
function sectorShape(sector: string, classIRI: string): ClassShape {
  const store = readSector(sector);
  const [shape] = store.getQuads(null, 'http://www.w3.org/ns/shacl#targetClass', classIRI, null);
  const iri = shape.subject.value;
  return { iri, store: parseRdfSync(projectedNTriples(store, iri), { baseIRI: iri }) };
}

/**
 * The C4 check of one registered container, under `shape` and under the type-only check.
 * A class with a shipped shape cannot be checked type-only through the worker's entry point,
 * so `shape` is passed the way the SAI rung passes one, which takes the same path.
 */
async function checked(
  classIRI: string,
  target: string,
  documents: Documents,
  shape: ClassShape | undefined,
) {
  const { budget, read } = reader(documents);
  read.allowTarget(container(target));
  const shapes = new Map(shape ? [[`container ${target}`, shape]] : []);
  const result = await checkClassCandidates(classIRI, [container(target)], shapes, read, budget);
  return result.targets.map((found) => found.check);
}

/** A real writer of a class: where it writes, and the container the suite registers for it. */
interface Writer5 {
  readonly name: string;
  /** Runs the writer and returns its documents and the registered container. */
  readonly write: () => Promise<{ documents: Documents; target: string }>;
}

const SPOTIFY_MUSIC = `${TEST_POD_ROOT}integrations/spotify/music/`;
const HOME_HEALTH = (() => {
  const types = DOMAINS.flatMap((domain) => domain.dataTypes).filter(
    (type) => type.manualForm === OBSERVATION,
  );
  if (types.length !== 1 || !types[0].container) throw new Error('Home form for Observation moved');
  return { type: types[0], url: new URL(types[0].container, TEST_POD_ROOT).href };
})();

/**
 * What Home's "Add manually" sheet does for one item (add-manually-sheet.tsx and
 * `createManualItem` in manual-data.ts): load the class template at the new item's URL,
 * derive the form from it, apply the entered values, serialise. The values are one of each
 * kind of field the form shows.
 */
async function homeManualItem(url: string): Promise<string> {
  const template = await loadTemplate(
    OBSERVATION,
    url,
    async (input) => new Response(readFileSync(input as URL)),
  );
  const fields = autoFormFor(template, `${url}#it`);
  const entered: Record<string, string> = { date: '2026-12-01', decimal: '72.5', text: 'Weight' };
  const values = Object.fromEntries(fields.map((field) => [field.id, entered[field.kind]]));
  expect(Object.values(values)).not.toContain(undefined);
  return serializeTurtle(applyFieldEdits(template, `${url}#it`, fields, values));
}

const WRITERS: Readonly<Record<string, readonly Writer5[]>> = {
  [PLAYBACK]: [
    {
      name: 'the Spotify connector, API import',
      write: async () => ({
        documents: documentsOf((await demoImport(spotifyAdapter)).pod),
        target: SPOTIFY_MUSIC,
      }),
    },
    {
      name: 'the Spotify connector, streaming-history files',
      write: async () => {
        const adapter = fileAdapterById('spotify');
        if (!adapter) throw new Error('no Spotify file adapter');
        const { pod } = await fileImport(
          adapter,
          memoryFile('StreamingHistory_music_0.json', JSON.stringify(BASIC_HISTORY)),
        );
        await fileImport(
          adapter,
          memoryFile('Streaming_History_Audio_2026.json', JSON.stringify(EXTENDED_HISTORY)),
          { pod },
        );
        return { documents: documentsOf(pod), target: `${SPOTIFY_MUSIC}history/` };
      },
    },
    {
      // The package writes the legacy namespace; readers canonicalise it, as here.
      name: '@jeswr/solid-listening buildScrobble, canonicalised',
      write: async () => {
        const target = `${TEST_POD_ROOT}listening/`;
        const plays = [
          { trackTitle: 'One', artistName: 'A', playedAt: new Date('2026-12-01T10:00:00Z') },
          { trackTitle: 'Two', msPlayed: 1234.5, listener: TEST_WEBID },
        ];
        return {
          documents: new Map(
            plays.map((play, i) => {
              const url = `${target}play-${i}.ttl`;
              return [url, turtle(canonicalizeJeswrDataset(buildScrobble(url, play)))];
            }),
          ),
          target,
        };
      },
    },
  ],
  [OBSERVATION]: [
    {
      name: 'the WHOOP connector',
      write: async () => {
        const { pod } = await demoImport(whoopAdapter);
        const index = pod.dataset(`${TEST_POD_ROOT}settings/privateTypeIndex.ttl`);
        const [registration] = index.getSubjects(
          'http://www.w3.org/ns/solid/terms#forClass',
          OBSERVATION,
          null,
        );
        const [target] = index.getObjects(
          registration,
          'http://www.w3.org/ns/solid/terms#instanceContainer',
          null,
        );
        return { documents: documentsOf(pod), target: target.value };
      },
    },
    {
      name: 'the Home app, "Add manually"',
      write: async () => {
        const urls = ['weight-1a2b3c4d.ttl', 'height-5e6f7a8b.ttl'].map(
          (name) => `${HOME_HEALTH.url}${name}`,
        );
        const items = await Promise.all(urls.map(homeManualItem));
        return {
          documents: new Map(urls.map((url, i) => [url, items[i]])),
          target: HOME_HEALTH.url,
        };
      },
    },
    {
      name: '@jeswr/solid-health-diary buildSymptom',
      write: async () => {
        const target = `${TEST_POD_ROOT}health/diary/symptoms/`;
        const url = `${target}2026-12-01.ttl`;
        const symptom = buildSymptom(url, {
          symptomType: 'bloating',
          onset: new Date('2026-12-01T10:00:00Z'),
          severity: 4,
          patient: TEST_WEBID,
        });
        return { documents: new Map([[url, turtle(symptom)]]), target };
      },
    },
  ],
};

/** Each writer's verdict under the sector shape, and under the type-only check. */
const verdicts = async (classIRI: string, sector: string) =>
  Object.fromEntries(
    await Promise.all(
      WRITERS[classIRI].map(async ({ name, write }) => {
        const { documents, target } = await write();
        const shape = sectorShape(sector, classIRI);
        return [
          name,
          {
            shape: await checked(classIRI, target, documents, shape),
            typeOnly: await checked(classIRI, target, documents, undefined),
          },
        ] as const;
      }),
    ),
  );

describe('rule 5: a shipped shape accepts what the suite writes', () => {
  it('lists real writers for every shipped class', () => {
    for (const classIRI of SHIPPED_SHAPE_CLASSES)
      expect(WRITERS[classIRI]?.length, classIRI).toBeGreaterThan(0);
  });

  it.each(
    SHIPPED_SHAPE_CLASSES.flatMap((classIRI) =>
      (WRITERS[classIRI] ?? []).map((writer) => ({ classIRI, ...writer })),
    ),
  )('$classIRI: $name keeps its target, as under the type-only check', async (writer) => {
    const { documents, target } = await writer.write();
    const shape = shippedClassShape(writer.classIRI) as ClassShape;
    // The worker's entry point uses the shipped shape when no SAI shape is passed.
    const { budget, read } = reader(documents);
    read.allowTarget(container(target));
    const shipped = await checkClassCandidates(
      writer.classIRI,
      [container(target)],
      new Map(),
      read,
      budget,
    );
    expect(shipped.shape).toBe(shape.iri);
    expect(shipped.targets.map((found) => found.url)).toEqual([target]);
    expect(shipped.targets[0].check).not.toBe('unchecked');
    // The same verdict as the type-only check gives the same data under an unlisted class.
    expect(shippedClassShape(CONTROL)).toBeUndefined();
    expect([shipped.targets[0].check]).toEqual(
      await checked(CONTROL, target, retyped(documents, writer.classIRI), undefined),
    );
  });

  it('resolves the Spotify connector’s own registration to a kept target', async () => {
    const { pod } = await demoImport(spotifyAdapter);
    const resolution = await resolve(PLAYBACK, documentsOf(pod));
    expect(resolution.shape).toBe((shippedClassShape(PLAYBACK) as ClassShape).iri);
    // The registered folder also holds playlists and top tracks, which carry no play.
    expect(resolution.targets).toEqual([container(SPOTIFY_MUSIC, 'mixed')]);
  });

  it('@jeswr/solid-listening writes the legacy class, which keeps the type-only check', () => {
    const url = `${TEST_POD_ROOT}listening/play.ttl`;
    const written = buildScrobble(url, { trackTitle: 'One' });
    expect(written.getQuads(null, null, LEGACY_PLAYBACK, null)).toHaveLength(1);
    expect(written.getQuads(null, null, PLAYBACK, null)).toHaveLength(0);
    expect(shippedClassShape(LEGACY_PLAYBACK)).toBeUndefined();
  });
});

describe('rule 5: health:Observation is refused', () => {
  it('is not shipped', () => {
    expect(SHIPPED_SHAPE_CLASSES).not.toContain(OBSERVATION);
    expect(shippedClassShape(OBSERVATION)).toBeUndefined();
  });

  it('Home registers the folder its manual form writes to for exactly that class', () => {
    expect(HOME_HEALTH.type.manualForm).toBe(OBSERVATION);
    expect(HOME_HEALTH.url).toBe(`${TEST_POD_ROOT}health/`);
  });

  it('would drop what Home and the health diary write, which the type-only check keeps', async () => {
    expect(await verdicts(OBSERVATION, 'health')).toEqual({
      'the WHOOP connector': { shape: ['conforms'], typeOnly: ['conforms'] },
      'the Home app, "Add manually"': { shape: [], typeOnly: ['conforms'] },
      '@jeswr/solid-health-diary buildSymptom': { shape: [], typeOnly: ['conforms'] },
    });
  });

  it('Home’s form has no field for a code, a patient or a sector value and time', async () => {
    const written = parseRdfSync(await homeManualItem(`${HOME_HEALTH.url}weight-1a2b3c4d.ttl`), {
      baseIRI: HOME_HEALTH.url,
    });
    const predicates = new Set(
      written.getQuads(null, null, null, null).map((q) => q.predicate.value),
    );
    for (const must of ['hasCode', 'patient', 'value', 'effectiveTime'])
      expect(predicates.has(`${NS}health#${must}`), must).toBe(false);
    expect(written.getQuads(null, null, OBSERVATION, null)).toHaveLength(1);
  });
});

/** The same documents with `classIRI` replaced by a class that has no shipped shape. */
function retyped(documents: Documents, classIRI: string): Documents {
  return new Map(
    [...documents].map(([url, text]) => {
      const store = parseRdfSync(text, { baseIRI: url });
      for (const q of store.getQuads(null, null, namedNode(classIRI), null)) {
        store.removeQuad(q);
        store.addQuad(q.subject, q.predicate, namedNode(CONTROL), q.graph);
      }
      return [url, turtle(store)];
    }),
  );
}
