// AUTHORED-BY Claude Fable 5.2
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_PKG_ADDRESS, PKG_LIMITS } from '../src/background/core/formfill-pkg';
import { type FormFillFetch, loadFormFillData } from '../src/background/formfill-data-loader';

const origin = 'https://pod.example';
const webId = `${origin}/profile/card#me`;
const storage = `${origin}/`;
const root = `${storage}private/pkg/`;
const container = `${root}mcp/`;
const TRIG = 'application/trig, application/octet-stream;q=0.9';
const NOW = Date.parse('2026-11-01T12:00:00Z');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const member = (n: number, base = container) => `${base}${uuid(n)}.trig`;

const profile = (storages: string[] = [storage]) => `@prefix v: <http://www.w3.org/2006/vcard/ns#> .
<${webId}> v:fn "Avery Example" ; v:hasEmail <mailto:avery@example.org> ;
  v:hasAddress <${origin}/contacts/address#home> ${storages
    .map((s) => `; <http://www.w3.org/ns/pim/space#storage> ${s.startsWith('"') ? s : `<${s}>`}`)
    .join(' ')} .`;
const addressBook = `<${origin}/contacts/address#home>
  <http://www.w3.org/2006/vcard/ns#locality> "Profileville" ;
  <http://www.w3.org/2006/vcard/ns#street-address> "9 Profile Road" .`;
const listing = (members: string[], of = container) =>
  members.map((url) => `<${of}> <http://www.w3.org/ns/ldp#contains> <${url}> .`).join('\n');

/** A stored address fact in the shape `NanopubStore` writes (see the drift test). */
function nanopub(
  n: number,
  { locality = `Town ${n}`, epistemic = 'Documented', validity = 'Current', provenance = '' } = {},
): string {
  const id = `urn:uuid:${uuid(n)}`;
  return `@prefix np: <http://www.nanopub.org/nschema#> .
@prefix pkg: <https://jeswr.org/ns/pkg#> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix v: <http://www.w3.org/2006/vcard/ns#> .
<${id}> { <${id}> a np:Nanopublication ; np:hasAssertion <urn:a:${n}> ;
  np:hasProvenance <${id}#provenance> ; np:hasPublicationInfo <${id}#pubinfo> . }
<urn:a:${n}> { <${webId}> v:hasAddress <${origin}/addresses/${n}> .
  <${origin}/addresses/${n}> a v:Address ; v:locality "${locality}" ; v:country-name "Exampleland" . }
<${id}#provenance> { <urn:a:${n}> pkg:epistemicStatus pkg:${epistemic} ;
  pkg:validityStatus pkg:${validity} . ${provenance} }
<${id}#pubinfo> { <${id}> prov:generatedAtTime
  "2026-10-01T12:00:00+00:00"^^<http://www.w3.org/2001/XMLSchema#dateTime> . }`;
}

type Reply = Partial<Awaited<ReturnType<FormFillFetch>>> | string | number;
/** Unlisted URLs answer 404. A string is a 200 body, a number a failure status. */
function pod(resources: Record<string, Reply>) {
  const fetch = vi.fn<FormFillFetch>(async (url) => {
    const reply = resources[url] ?? 404;
    if (typeof reply === 'number') return { ok: false, status: reply, url, text: '' };
    const body = typeof reply === 'string' ? { text: reply } : reply;
    return {
      ok: true,
      status: 200,
      url,
      text: '',
      contentType: url.endsWith('.trig') ? 'application/trig' : 'text/turtle',
      ...body,
    };
  });
  const load = () => loadFormFillData(webId, new Set([origin]), fetch, () => NOW);
  /** Requests as [url, authenticated, accept], without the per-request signal and byte cap. */
  const calls = () =>
    fetch.mock.calls.map(([url, authenticated, options]) =>
      options ? [url, authenticated, options.accept] : [url, authenticated],
    );
  return { fetch, load, calls };
}
const base = (storages?: string[]): Record<string, Reply> => ({
  [webId]: profile(storages),
  [`${origin}/contacts/address`]: addressBook,
});
const withPkg = (nanopubs: Record<number, string | Reply>, extra: Record<string, Reply> = {}) => ({
  ...base(),
  [root]: '',
  [container]: listing(Object.keys(nanopubs).map((n) => member(Number(n)))),
  ...Object.fromEntries(Object.entries(nanopubs).map(([n, body]) => [member(Number(n)), body])),
  ...extra,
});
const contact = { name: 'Avery Example', email: 'avery@example.org' };
const town = (locality: string) => ({
  ...EMPTY_PKG_ADDRESS,
  locality,
  countryName: 'Exampleland',
});

afterEach(() => vi.useRealTimers());

describe('form-fill address from the personal knowledge graph', () => {
  it('uses the qualifying PKG fact instead of the profile address', async () => {
    const { fetch, load, calls } = pod(withPkg({ 1: nanopub(1, { locality: 'Sampleton' }) }));
    const data = await load();
    expect(data.address).toEqual(town('Sampleton'));
    expect(data.addressWithheld).toBeUndefined();
    expect(data.contact).toMatchObject(contact);
    // Every PKG read carries the deadline's signal and the remaining byte budget.
    const budgets = fetch.mock.calls.slice(2).map(([, , options]) => {
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      return options?.maxBytes;
    });
    expect(budgets[0]).toBe(PKG_LIMITS.bytes);
    expect(budgets[2]).toBeLessThan(PKG_LIMITS.bytes);
    // The profile is public; every PKG read is an authenticated GET chosen by the reader.
    expect(calls()).toEqual([
      [webId, false],
      [`${origin}/contacts/address`, true],
      [root, true, 'text/turtle'],
      [container, true, 'text/turtle'],
      [member(1), true, TRIG],
    ]);
  });

  it('accepts the store’s octet-stream fallback and parameterised media types', async () => {
    for (const contentType of ['application/octet-stream', 'Application/TriG; charset=utf-8']) {
      const { load } = pod(withPkg({ 1: { text: nanopub(1), contentType } }));
      expect((await load()).address).toEqual(town('Town 1'));
    }
  });

  it('falls back to the profile address only when no PKG exists', async () => {
    for (const status of [404, 410]) {
      const { load, calls } = pod({ ...base(), [root]: status });
      const data = await load();
      expect(data.address).toMatchObject({
        locality: 'Profileville',
        streetAddress: '9 Profile Road',
      });
      expect(data.addressWithheld).toBeUndefined();
      expect(data.contact).toMatchObject(contact);
      expect(calls().at(-1)).toEqual([root, true, 'text/turtle']);
    }
  });

  it('never fills the profile address once a PKG exists', async () => {
    const empty: Record<string, Record<string, Reply>> = {
      'no fact container': { ...base(), [root]: '' },
      'no facts': withPkg({}),
      'no qualifying fact': withPkg({
        1: nanopub(1, { epistemic: 'Inferred' }),
        2: nanopub(2, { validity: 'Retracted' }),
        3: nanopub(3, { validity: 'Superseded' }),
        4: nanopub(4, { validity: 'Contradicted' }),
        5: nanopub(5, { validity: 'Historical' }),
        6: nanopub(6, { epistemic: 'SelfReportedHedged' }),
        7: nanopub(7, { epistemic: 'Mentioned' }),
      }),
      'a fact retracted by a later resource': withPkg({
        1: nanopub(1),
        2: nanopub(2, {
          validity: 'Retracted',
          provenance: `<urn:uuid:${uuid(2)}> prov:wasRevisionOf <urn:uuid:${uuid(1)}> .`,
        }),
      }),
    };
    for (const [name, resources] of Object.entries(empty)) {
      const data = await pod(resources).load();
      expect(data.address, name).toEqual(EMPTY_PKG_ADDRESS);
      // The store was read completely: an empty address needs no explanation.
      expect(data.addressWithheld, name).toBeUndefined();
      expect(data.contact, name).toMatchObject(contact);
    }
  });

  it('chooses deterministically between several current facts', async () => {
    const home = nanopub(2).replace('a v:Address', 'a v:Address, v:Home');
    for (const order of [
      [1, 2, 3],
      [3, 2, 1],
    ]) {
      const { load } = pod(
        withPkg(
          { 1: nanopub(1), 2: home, 3: nanopub(3) },
          { [container]: listing(order.map((n) => member(n))) },
        ),
      );
      expect((await load()).address).toEqual(town('Town 2'));
    }
    // Equal standing: the lowest nanopublication IRI.
    expect((await pod(withPkg({ 2: nanopub(2), 1: nanopub(1) })).load()).address).toEqual(
      town('Town 1'),
    );
  });

  it('fails closed for address, and still fills contact, when the PKG cannot be read', async () => {
    const good = { 1: nanopub(1) };
    const unreadable: Record<string, Record<string, Reply>> = {
      // "May not read" is not "does not exist".
      'container forbidden': { ...base(), [root]: 403 },
      'container rate limited': { ...base(), [root]: 429 },
      'container redirected to a 404': {
        ...base(),
        [root]: { ok: false, status: 404, url: `${storage}elsewhere/` },
      },
      'container redirected to a 410': {
        ...base(),
        [root]: { ok: false, status: 410, url: `https://foreign.example/private/pkg/` },
      },
      'fact container redirected to a 404': withPkg(good, {
        [container]: { ok: false, status: 404, url: `${origin}/other/` },
      }),
      'container error': { ...base(), [root]: 500 },
      'container unauthenticated': { ...base(), [root]: 401 },
      'container without a status': { ...base(), [root]: { ok: false, status: undefined } },
      'container redirected': withPkg(good, { [root]: { url: `${storage}elsewhere/` } }),
      'fact container forbidden': withPkg(good, { [container]: 403 }),
      'fact container error': withPkg(good, { [container]: 503 }),
      'fact container redirected': withPkg(good, {
        [container]: { text: listing([member(1)]), url: `${origin}/other/` },
      }),
      'malformed listing': withPkg(good, { [container]: 'not turtle' }),
      'missing resource': withPkg(good, { [member(1)]: 404 }),
      'forbidden resource': withPkg({ 1: nanopub(1), 2: 403 }),
      'redirected resource': withPkg({ 1: { text: nanopub(1), url: member(9) } }),
      'foreign redirect': withPkg({
        1: { text: nanopub(1), url: `https://foreign.example/${uuid(1)}.trig` },
      }),
      'Turtle media type': withPkg({ 1: { text: nanopub(1), contentType: 'text/turtle' } }),
      'no media type': withPkg({ 1: { text: nanopub(1), contentType: undefined } }),
      'malformed TriG': withPkg({ 1: nanopub(1), 2: 'not trig' }),
      'another nanopublication’s content': withPkg({ 1: nanopub(1), 2: nanopub(3) }),
      'unknown status': withPkg({ 1: nanopub(1), 2: nanopub(2, { validity: 'Fresh' }) }),
    };
    for (const [name, resources] of Object.entries(unreadable)) {
      const data = await pod(resources).load();
      expect(data.address, name).toEqual(EMPTY_PKG_ADDRESS);
      expect(data.addressWithheld, name).toBe('unreadable');
      expect(data.contact, name).toMatchObject(contact);
    }
  });

  it('reports an over-budget store, cut off by the transport or by the parse', async () => {
    const overBudget: Record<string, Record<string, Reply>> = {
      'oversized resource': withPkg({
        1: nanopub(1),
        2: `${nanopub(2)}\n# ${'x'.repeat(PKG_LIMITS.bytes)}`,
      }),
      'resource cut off while streaming': withPkg({
        1: nanopub(1),
        2: { ok: false, limited: true },
      }),
      'listing cut off while streaming': withPkg(
        { 1: nanopub(1) },
        { [container]: { ok: false, limited: true } },
      ),
      'container cut off while streaming': { ...base(), [root]: { ok: false, limited: true } },
    };
    for (const [name, resources] of Object.entries(overBudget)) {
      const data = await pod(resources).load();
      expect(data.address, name).toEqual(EMPTY_PKG_ADDRESS);
      expect(data.addressWithheld, name).toBe('over-budget');
      expect(data.contact, name).toMatchObject(contact);
    }
  });

  it('ignores malformed storage and link IRIs without breaking contact fill', async () => {
    for (const bad of ['http://', 'https://pod.example:99999/', 'http://[::1/', 'https://%zz/']) {
      const text = `${profile([])}
        <${webId}> <http://www.w3.org/ns/pim/space#storage> <${bad}> ;
          <http://www.w3.org/2006/vcard/ns#hasTelephone> <${bad}> .`;
      const { fetch, load } = pod({ ...base(), [webId]: text });
      const data = await load();
      expect(data.contact, bad).toMatchObject(contact);
      expect(data.address.locality, bad).toBe('Profileville');
      expect(fetch, bad).toHaveBeenCalledTimes(2);
      // Beside a valid storage, the bad value is skipped and the PKG still governs address.
      const both = pod({
        ...withPkg({ 1: nanopub(1) }),
        [webId]: `${text}\n<${webId}> <http://www.w3.org/ns/pim/space#storage> <${storage}> .`,
      });
      expect((await both.load()).address, bad).toEqual(town('Town 1'));
    }
  });

  it('probes only profile storages on pod origins', async () => {
    const refused = [
      'https://foreign.example/',
      'http://pod.example/',
      `${origin}/no-trailing-slash`,
      `${origin}/?query`,
      `${origin}/#fragment`,
      'https://user:secret@pod.example/',
      'https://user@pod.example/',
      '"https://pod.example/"',
    ];
    const { fetch, load } = pod(base(refused));
    expect((await load()).address.locality).toBe('Profileville');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([webId, `${origin}/contacts/address`]);

    // A storage named by another subject, or in a linked private document, is not the profile's.
    const other = pod({
      [webId]: `${profile([])}\n<${origin}/other#me> <http://www.w3.org/ns/pim/space#storage> <${storage}> .`,
      [`${origin}/contacts/address`]: `${addressBook}\n<${webId}> <http://www.w3.org/ns/pim/space#storage> <${storage}> .`,
      [root]: '',
    });
    // A profile that names no storage at all keeps the profile address (documented limit).
    const none = pod({ ...base([]), [root]: '' });
    expect((await none.load()).address.locality).toBe('Profileville');
    expect(none.fetch).toHaveBeenCalledTimes(2);
    expect((await other.load()).address.locality).toBe('Profileville');
    expect(other.fetch).toHaveBeenCalledTimes(2);
  });

  it('pools every profile storage and reads nothing outside their fact containers', async () => {
    const storages = ['c', 'a', 'b', 'a', 'd'].map((name) => `${origin}/${name}/`);
    const a = `${origin}/a/private/pkg/`;
    const b = `${origin}/b/private/pkg/`;
    const c = `${origin}/c/private/pkg/`;
    const { load, calls } = pod({
      ...base(storages),
      [a]: '',
      [`${a}mcp/`]: listing(
        [
          member(1, `${a}mcp/`),
          `${a}mcp/nested/${uuid(4)}.trig`,
          `${a}${uuid(5)}.trig`,
          `${origin}/c/private/pkg/mcp/${uuid(6)}.trig`,
          `https://foreign.example/private/pkg/mcp/${uuid(7)}.trig`,
          `${a}mcp/notes.trig`,
        ],
        `${a}mcp/`,
      ),
      [member(1, `${a}mcp/`)]: nanopub(1),
      [c]: '',
      [`${c}mcp/`]: listing([member(2, `${c}mcp/`)], `${c}mcp/`),
      // A retraction in the last storage still retires the first storage's fact.
      [member(2, `${c}mcp/`)]: nanopub(2, {
        validity: 'Retracted',
        provenance: `<urn:uuid:${uuid(2)}> prov:wasRevisionOf <urn:uuid:${uuid(1)}> .`,
      }),
    });
    const data = await load();
    expect(data.address).toEqual(EMPTY_PKG_ADDRESS);
    expect(data.addressWithheld).toBeUndefined();
    expect(
      calls()
        .slice(2)
        .map(([url]) => url),
    ).toEqual([
      a,
      `${a}mcp/`,
      member(1, `${a}mcp/`),
      b,
      c,
      `${c}mcp/`,
      member(2, `${c}mcp/`),
      `${origin}/d/private/pkg/`,
    ]);

    // One storage without a PKG does not hide another's.
    const second = pod({
      ...base(storages),
      [b]: '',
      [`${b}mcp/`]: listing([member(2, `${b}mcp/`)], `${b}mcp/`),
      [member(2, `${b}mcp/`)]: nanopub(2),
    });
    expect((await second.load()).address).toEqual(town('Town 2'));
  });

  it('fails closed, probing nothing, when the profile names more storages than the cap', async () => {
    const storages = Array.from({ length: PKG_LIMITS.storages + 1 }, (_, i) => `${origin}/s${i}/`);
    const { fetch, load } = pod(base(storages));
    const data = await load();
    expect(data.address).toEqual(EMPTY_PKG_ADDRESS);
    expect(data.addressWithheld).toBe('unreadable');
    expect(data.contact).toMatchObject(contact);
    expect(fetch).toHaveBeenCalledTimes(2);
    // Exactly the cap is still read in full.
    const atCap = pod(base(storages.slice(1)));
    expect((await atCap.load()).address.locality).toBe('Profileville');
    expect(atCap.fetch).toHaveBeenCalledTimes(2 + PKG_LIMITS.storages);
  });

  it('fails closed, without reading facts, beyond the document budget', async () => {
    const members = (count: number, of = container) =>
      Array.from({ length: count }, (_, i) => member(i, of));
    const full = withPkg(
      Object.fromEntries(members(PKG_LIMITS.documents).map((_, i) => [i, nanopub(i)])),
    );
    const within = pod(full);
    expect((await within.load()).address.countryName).toBe('Exampleland');
    expect(within.fetch).toHaveBeenCalledTimes(4 + PKG_LIMITS.documents);

    const over = pod({ ...full, [container]: listing(members(PKG_LIMITS.documents + 1)) });
    const overData = await over.load();
    expect(overData.address).toEqual(EMPTY_PKG_ADDRESS);
    expect(overData.addressWithheld).toBe('over-budget');
    expect(over.fetch).toHaveBeenCalledTimes(4);

    // The cap spans storages.
    const a = `${origin}/a/private/pkg/`;
    const b = `${origin}/b/private/pkg/`;
    const pooled = pod({
      ...base([`${origin}/a/`, `${origin}/b/`]),
      [a]: '',
      [`${a}mcp/`]: listing([member(1, `${a}mcp/`)], `${a}mcp/`),
      [member(1, `${a}mcp/`)]: nanopub(1),
      [b]: '',
      [`${b}mcp/`]: listing(members(PKG_LIMITS.documents, `${b}mcp/`), `${b}mcp/`),
    });
    expect(await pooled.load()).toMatchObject({
      address: EMPTY_PKG_ADDRESS,
      addressWithheld: 'over-budget',
    });
    expect(pooled.fetch).toHaveBeenCalledTimes(7);
  });

  it('fails closed when the quad budget is exhausted across resources', async () => {
    const padding = `<urn:pad> { <urn:s> <urn:p> ${Array.from(
      { length: PKG_LIMITS.quads / 2 },
      (_, i) => `<a:${i}>`,
    ).join(',')} . }`;
    const { load } = pod(
      withPkg({ 1: `${nanopub(1)}\n${padding}`, 2: `${nanopub(2)}\n${padding}` }),
    );
    expect(await load()).toMatchObject({
      address: EMPTY_PKG_ADDRESS,
      addressWithheld: 'over-budget',
    });
  });

  it('fails closed at the time budget, aborting the request in flight', async () => {
    vi.useFakeTimers();
    let release!: (reply: Awaited<ReturnType<FormFillFetch>>) => void;
    let inFlight: AbortSignal | undefined;
    const { fetch } = pod(withPkg({ 1: nanopub(1) }));
    const slow = vi.fn<FormFillFetch>((url, authenticated, options) => {
      if (url !== container) return fetch(url, authenticated, options);
      inFlight = options?.signal;
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const loading = loadFormFillData(webId, new Set([origin]), slow, () => NOW);
    await vi.advanceTimersByTimeAsync(PKG_LIMITS.milliseconds - 1);
    expect(slow.mock.calls.at(-1)?.[0]).toBe(container);
    expect(inFlight?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const data = await loading;
    expect(inFlight?.aborted).toBe(true);
    expect(data.address).toEqual(EMPTY_PKG_ADDRESS);
    expect(data.addressWithheld).toBe('over-budget');
    expect(data.contact).toMatchObject(contact);
    // The late listing is discarded: its member is never requested.
    release({ ok: true, status: 200, url: container, text: listing([member(1)]) });
    await vi.runAllTimersAsync();
    expect(slow).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts sibling reads once one resource fails, and every signal when done', async () => {
    const { fetch, load } = pod(withPkg({ 1: 500, 2: nanopub(2), 3: nanopub(3) }));
    expect((await load()).addressWithheld).toBe('unreadable');
    const done = pod(withPkg({ 1: nanopub(1) }));
    await done.load();
    for (const mock of [fetch, done.fetch])
      for (const [, , options] of mock.mock.calls.slice(2))
        expect(options?.signal?.aborted).toBe(true);
  });

  it('clears its timer on the ordinary paths', async () => {
    vi.useFakeTimers();
    await pod(withPkg({ 1: nanopub(1) })).load();
    await pod({ ...base(), [root]: 500 }).load();
    expect(vi.getTimerCount()).toBe(0);
  });
});
