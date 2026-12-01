// AUTHORED-BY Claude Fable 5.2
/**
 * Pins the vendored PKG reader (src/background/core/formfill-pkg.ts) against the real
 * `@jeswr/pkg-memory`: resources are written by `NanopubStore`, and the expected answer
 * comes from `classifyNanopublications`, never from this app's own rules.
 */
import {
  buildNanopublications,
  type Claim,
  classifyNanopublications,
  createFactAssertion,
  NanopubStore,
} from '@jeswr/pkg-memory';
import { createMemoryPodPort } from '@jeswr/pkg-memory/testing';
import { DataFactory } from 'n3';
import { describe, expect, it } from 'vitest';
import {
  PkgBudget,
  pkgNanopubFiles,
  qualifyingPkgAddress,
  readPkgNanopub,
} from '../src/background/core/formfill-pkg';
import { type FormFillFetch, loadFormFillData } from '../src/background/formfill-data-loader';

const root = 'https://pod.example/';
const webId = 'https://pod.example/profile/card#me';
const container = `${root}private/pkg/mcp/`;
const VCARD = 'http://www.w3.org/2006/vcard/ns#';
const LDP = 'http://www.w3.org/ns/ldp#';
const NOW = Date.parse('2026-11-01T00:00:00Z');
const profile = `<${webId}> <${VCARD}fn> "Avery Example" ;
  <http://www.w3.org/ns/pim/space#storage> <${root}> ;
  <${VCARD}hasAddress> <#profile-address> .
<#profile-address> <${VCARD}locality> "Profileville" .`;

type AddressClaim = Omit<Claim, 'assertion' | 'id'> & { id: string; home?: boolean };

function setup() {
  const pod = {
    ...createMemoryPodPort({ root, webId }),
    // The store writes owner-only ACLs first; they also appear in the listings read below.
    head: async (target: string) => ({ acl: `${target}.acl` }),
  };
  const store = new NanopubStore(pod);
  let clock = 0;
  /** One batch of address claims; each claim's locality is its id. */
  const put = async (batch: string, claims: AddressClaim[]) => {
    const built = await buildNanopublications(
      {
        batch_id: batch,
        worker: { agent_id: 'https://client.example/app', agent_label: 'Drift fixture' },
        sources: [{ id: 'doc', kind: 'document', url: `https://pod.example/documents/${batch}` }],
        claims: claims.map(({ home, ...claim }) => ({
          ...claim,
          assertion: createFactAssertion(webId, {
            template: 'address',
            value: {
              id: `https://pod.example/addresses/${claim.id}`,
              locality: claim.id,
              country: 'Exampleland',
              street: `1 ${claim.id} Street`,
              postalCode: 'EX1 1EX',
              home,
            },
          }),
        })),
      },
      { owner: webId, generatedAt: `2026-10-0${++clock}T12:00:00+00:00` },
    );
    await store.put(built);
    return built.nanopubs;
  };
  const text = async (url: string) => new TextDecoder().decode((await pod.read(url)).body);
  /** The extension's transport over the same pod: a Turtle listing and stored bytes. */
  const fetch: FormFillFetch = async (url, _authenticated, accept) => {
    if (url === webId) return { ok: true, status: 200, url, text: profile };
    if (url.endsWith('/')) {
      const members = await pod.list(url);
      if (!members.length) return { ok: false, status: 404, url, text: '' };
      return {
        ok: true,
        status: 200,
        url,
        text: members.map((m) => `<${url}> <${LDP}contains> <${m.url}> .`).join('\n'),
      };
    }
    expect(accept).toContain('application/trig');
    const stored = await pod.read(url);
    return {
      ok: true,
      status: 200,
      url,
      text: new TextDecoder().decode(stored.body),
      contentType: stored.contentType,
    };
  };
  /** Localities pkg-memory itself calls definitely true and Current. */
  const oracle = async () => {
    const listed = await store.list();
    return classifyNanopublications(listed)
      .filter((np) => np.belief === 'definitely' && np.validity === 'Current')
      .flatMap((np) =>
        [
          ...listed.dataset.match(
            null,
            DataFactory.namedNode(`${VCARD}locality`),
            null,
            DataFactory.namedNode(np.assertionId),
          ),
        ].map((q) => q.object.value),
      )
      .sort();
  };
  const filled = async () =>
    (await loadFormFillData(webId, new Set(['https://pod.example']), fetch, () => NOW)).address;
  return { pod, store, put, text, fetch, oracle, filled };
}

describe('vendored PKG reader against @jeswr/pkg-memory', () => {
  it('reads the same envelope metadata as the real parser', async () => {
    const { put, store, pod, text } = setup();
    await put('one', [
      { id: 'Oldtown', epistemic: 'SelfReportedExplicit', evidence: [{ source: 'doc' }] },
      { id: 'Newtown', epistemic: 'Documented', supersedes: ['Oldtown'], home: true },
      { id: 'Othertown', epistemic: 'SelfReportedExplicit', contradicts: ['Newtown'] },
    ]);
    const listing = (await pod.list(container))
      .map((m) => `<${container}> <${LDP}contains> <${m.url}> .`)
      .join('\n');
    const budget = new PkgBudget();
    const files = pkgNanopubFiles(container, listing, budget);
    const real = (await store.list()).nanopubs.sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(files.map((file) => file.id)).toEqual(real.map((np) => np.id));
    for (const [i, file] of files.entries()) {
      expect(file.url).toBe(store.url(file.id));
      const mine = readPkgNanopub(file, await text(file.url), webId, NOW, budget);
      const theirs = real[i];
      expect({
        id: mine.id,
        assertionId: mine.assertionId,
        provenanceId: mine.provenanceId,
        epistemic: mine.epistemic,
        validity: mine.validity,
        supersedes: [...mine.supersedes].sort(),
        contradicts: [...mine.contradicts].sort(),
        generatedAt: mine.generatedAt,
      }).toEqual({
        id: theirs.id,
        assertionId: theirs.assertionId,
        provenanceId: theirs.provenanceId,
        epistemic: theirs.epistemic,
        validity: theirs.validity,
        supersedes: theirs.supersedes,
        contradicts: theirs.contradicts,
        generatedAt: Date.parse(theirs.generatedAt),
      });
      expect(mine.addresses).toHaveLength(1);
    }
  });

  it('fills the template address of the one definite, Current fact', async () => {
    const { put, filled, oracle } = setup();
    await put('one', [{ id: 'Sampleton', epistemic: 'SelfReportedExplicit', home: true }]);
    expect(await oracle()).toEqual(['Sampleton']);
    expect(await filled()).toEqual({
      streetAddress: '1 Sampleton Street',
      extendedAddress: null,
      locality: 'Sampleton',
      region: null,
      postalCode: 'EX1 1EX',
      countryName: 'Exampleland',
    });
  });

  const scenarios: Record<string, (s: ReturnType<typeof setup>) => Promise<void>> = {
    'every epistemic status': async ({ put }) => {
      await put('one', [
        { id: 'Hedged', epistemic: 'SelfReportedHedged' },
        { id: 'ThirdParty', epistemic: 'ThirdPartyReported' },
        { id: 'Inferred', epistemic: 'Inferred' },
        { id: 'Mentioned', epistemic: 'Mentioned' },
      ]);
    },
    'every non-current validity': async ({ put }) => {
      await put('one', [
        { id: 'Superseded', epistemic: 'Documented', validity: 'Superseded' },
        { id: 'Contradicted', epistemic: 'Documented', validity: 'Contradicted' },
        { id: 'Retracted', epistemic: 'Documented', validity: 'Retracted' },
        { id: 'Historical', epistemic: 'Documented', validity: 'Historical' },
      ]);
    },
    'a revision in the same batch': async ({ put }) => {
      await put('one', [
        { id: 'Before', epistemic: 'Documented' },
        { id: 'After', epistemic: 'Documented', supersedes: ['Before'] },
      ]);
    },
    'a revision with dated evidence invalidates its target': async ({ put }) => {
      await put('one', [
        { id: 'Before', epistemic: 'SelfReportedExplicit' },
        {
          id: 'After',
          epistemic: 'SelfReportedHedged',
          supersedes: ['Before'],
          evidence: [{ source: 'doc', timestamp: '2026-09-01T00:00:00Z' }],
        },
      ]);
    },
    'an unresolved contradiction between explicit facts': async ({ put }) => {
      await put('one', [
        { id: 'This', epistemic: 'SelfReportedExplicit' },
        { id: 'That', epistemic: 'DocumentedViaSummary', contradicts: ['This'] },
      ]);
    },
    'a documented fact survives a contradiction': async ({ put }) => {
      await put('one', [
        { id: 'Documented', epistemic: 'Documented' },
        { id: 'Claimed', epistemic: 'SelfReportedExplicit', contradicts: ['Documented'] },
      ]);
    },
    'a retired contradiction does not block': async ({ put }) => {
      await put('one', [
        { id: 'Kept', epistemic: 'SelfReportedExplicit' },
        {
          id: 'Withdrawn',
          epistemic: 'SelfReportedExplicit',
          validity: 'Retracted',
          contradicts: ['Kept'],
        },
      ]);
    },
    'a store retraction': async ({ put, store }) => {
      const [np] = await put('one', [{ id: 'Gone', epistemic: 'Documented' }]);
      await store.retract(np.id, {
        batchId: 'retraction',
        clientId: 'https://client.example/app',
        generatedAt: '2026-10-20T00:00:00+00:00',
      });
    },
    'a retraction of one of two copies': async ({ put, store }) => {
      const [np] = await put('one', [{ id: 'Shared', epistemic: 'Documented' }]);
      await put('two', [{ id: 'Shared', epistemic: 'Documented' }]);
      await store.retract(np.id, {
        batchId: 'retraction',
        clientId: 'https://client.example/app',
        generatedAt: '2026-10-20T00:00:00+00:00',
      });
    },
    'a later batch after a retraction': async ({ put, store }) => {
      const [np] = await put('one', [{ id: 'First', epistemic: 'Documented' }]);
      await store.retract(np.id, {
        batchId: 'retraction',
        clientId: 'https://client.example/app',
        generatedAt: '2026-10-20T00:00:00+00:00',
      });
      await put('two', [{ id: 'Second', epistemic: 'SelfReportedExplicit' }]);
    },
  };
  for (const [name, arrange] of Object.entries(scenarios))
    it(`agrees with classifyNanopublications: ${name}`, async () => {
      const s = setup();
      await arrange(s);
      const expected = await s.oracle();
      const address = await s.filled();
      // A PKG exists, so the profile's own vCard address is never used.
      expect(address.locality).not.toBe('Profileville');
      if (expected.length === 0) expect(address.locality).toBeNull();
      else expect(expected).toContain(address.locality);
    });

  it('covers both outcomes across the scenarios', async () => {
    const outcomes = new Set<boolean>();
    for (const arrange of Object.values(scenarios)) {
      const s = setup();
      await arrange(s);
      outcomes.add((await s.oracle()).length > 0);
    }
    expect([...outcomes].sort()).toEqual([false, true]);
  });

  it('classifies the pooled store exactly as pkg-memory does', async () => {
    const s = setup();
    await s.put('one', [
      { id: 'A', epistemic: 'Documented' },
      { id: 'B', epistemic: 'SelfReportedExplicit', supersedes: ['A'] },
      { id: 'C', epistemic: 'Inferred' },
    ]);
    await s.put('two', [{ id: 'D', epistemic: 'Documented', home: true }]);
    const budget = new PkgBudget();
    const listing = (await s.pod.list(container))
      .map((m) => `<${container}> <${LDP}contains> <${m.url}> .`)
      .join('\n');
    const mine = await Promise.all(
      pkgNanopubFiles(container, listing, budget).map(async (file) =>
        readPkgNanopub(file, await s.text(file.url), webId, NOW, budget),
      ),
    );
    expect(await s.oracle()).toEqual(['B', 'D']);
    expect(qualifyingPkgAddress(mine)?.locality).toBe('D');
    expect(
      qualifyingPkgAddress(mine.filter((np) => np.addresses[0].home === false))?.locality,
    ).toBe('B');
  });
});
