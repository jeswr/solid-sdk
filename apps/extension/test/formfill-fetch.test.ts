// AUTHORED-BY Claude Fable 5.2
/**
 * The real worker transport behind form-fill reads: the knowledge-store reader depends on
 * its status, media type, Accept header, byte cap and abort signal (formfill-data-loader.ts).
 */
import { describe, expect, it, vi } from 'vitest';
import type { FetchSession } from '../src/background/core/authenticated-fetch';
import { generateDpopKeyPair } from '../src/background/core/dpop';
import { EMPTY_PKG_ADDRESS } from '../src/background/core/formfill-pkg';
import { loadFormFillData } from '../src/background/formfill-data-loader';
import { makeFormFillFetch } from '../src/background/formfill-fetch';
import { opaqueRedirect, redirectProbe } from './redirect-fixtures';

const origin = 'https://pod.example';
const webId = `${origin}/profile/card#me`;
const root = `${origin}/private/pkg/`;
const container = `${root}mcp/`;
const uuid = '00000000-0000-4000-8000-000000000001';
const member = `${container}${uuid}.trig`;
const TRIG = 'application/trig, application/octet-stream;q=0.9';
const profile = `<${webId}> <http://www.w3.org/2006/vcard/ns#fn> "Avery Example" ;
  <http://www.w3.org/ns/pim/space#storage> <${origin}/> ;
  <http://www.w3.org/2006/vcard/ns#hasAddress> [ <http://www.w3.org/2006/vcard/ns#locality> "Profileville" ] .`;
const nanopub = `@prefix np: <http://www.nanopub.org/nschema#> .
@prefix pkg: <https://jeswr.org/ns/pkg#> .
@prefix v: <http://www.w3.org/2006/vcard/ns#> .
<urn:uuid:${uuid}> { <urn:uuid:${uuid}> a np:Nanopublication ; np:hasAssertion <urn:a> ;
  np:hasProvenance <urn:uuid:${uuid}#provenance> ; np:hasPublicationInfo <urn:uuid:${uuid}#pubinfo> . }
<urn:a> { <${webId}> v:hasAddress [ v:locality "Sampleton" ] . }
<urn:uuid:${uuid}#provenance> { <urn:a> pkg:epistemicStatus pkg:Documented ; pkg:validityStatus pkg:Current . }
<urn:uuid:${uuid}#pubinfo> { <urn:uuid:${uuid}> <http://www.w3.org/ns/prov#generatedAtTime>
  "2026-10-01T12:00:00+00:00"^^<http://www.w3.org/2001/XMLSchema#dateTime> . }`;

type Transport = (url: string, init: RequestInit) => Response | Promise<Response>;
async function setup(respond: Transport, operation?: AbortSignal) {
  const session: FetchSession = {
    accessToken: 'access-token',
    dpopKeyPair: await generateDpopKeyPair(),
    allowedOrigins: new Set([origin]),
    tokenEndpoint: 'https://idp.example/token',
  };
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    respond(input.toString(), init ?? {}),
  );
  const beforeRequest = vi.fn(async () => {});
  const read = makeFormFillFetch(session, webId, operation, beforeRequest, transport);
  const header = (call: number, name: string) =>
    new Headers(transport.mock.calls[call][1]?.headers).get(name);
  return { read, transport, beforeRequest, header };
}
const turtle = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/turtle; charset=utf-8' } });
/** A body delivered in chunks, recording whether the reader cancelled it. */
function chunked(chunks: string[], headers: Record<string, string> = {}) {
  let cancelled = false;
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent < chunks.length) controller.enqueue(new TextEncoder().encode(chunks[sent++]));
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    response: new Response(body, { headers }),
    cancelled: () => cancelled,
    sent: () => sent,
  };
}

describe('form-fill worker transport', () => {
  it('fetches the public profile without credentials and Turtle by default', async () => {
    const { read, header, transport } = await setup(() => turtle(profile));
    expect(await read(webId, true)).toEqual({
      ok: true,
      text: profile,
      url: webId,
      status: 200,
      contentType: 'text/turtle; charset=utf-8',
    });
    expect(header(0, 'Accept')).toBe('text/turtle');
    expect(header(0, 'Authorization')).toBeNull();
    expect(transport.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'manual' });
  });

  it('sends the requested Accept with DPoP credentials and reports status and media type', async () => {
    const { read, header } = await setup((url) =>
      url === member
        ? new Response(nanopub, { headers: { 'Content-Type': 'application/trig' } })
        : new Response('gone', { status: 410, headers: { 'Content-Type': 'text/plain' } }),
    );
    expect(await read(member, true, { accept: TRIG })).toEqual({
      ok: true,
      text: nanopub,
      url: member,
      status: 200,
      contentType: 'application/trig',
    });
    expect(header(0, 'Accept')).toBe(TRIG);
    expect(header(0, 'Authorization')).toBe('DPoP access-token');
    expect(header(0, 'DPoP')).toBeTruthy();
    // A failure keeps its status and never exposes the error body.
    expect(await read(root, true)).toEqual({
      ok: false,
      text: '',
      url: root,
      status: 410,
      contentType: 'text/plain',
    });
  });

  it('reports the final URL of a redirected read', async () => {
    const { read } = await setup((url, init) => {
      if (init.method === 'HEAD') return redirectProbe(`${origin}/elsewhere/`);
      return url === root ? opaqueRedirect() : new Response('', { status: 404 });
    });
    expect(await read(root, true)).toMatchObject({
      ok: false,
      status: 404,
      url: `${origin}/elsewhere/`,
    });
  });

  it('answers without a status when the request fails or leaves the allowed paths', async () => {
    const failing = await setup(() => {
      throw new TypeError('network');
    });
    expect(await failing.read(root, true)).toEqual({ ok: false, text: '', url: root });
    const { read, transport } = await setup(() => turtle(''));
    expect(await read('https://idp.example/token', true)).toEqual({
      ok: false,
      text: '',
      url: 'https://idp.example/token',
    });
    expect(await read(`${origin}/a/../private/`, true)).toMatchObject({ ok: false });
    expect(transport).not.toHaveBeenCalled();
  });

  it('stops reading and cancels the body once it exceeds the byte cap', async () => {
    const body = chunked(['12345', '67890', 'never read', 'never read']);
    const { read } = await setup(() => body.response);
    expect(await read(member, true, { accept: TRIG, maxBytes: 9 })).toEqual({
      ok: false,
      limited: true,
      text: '',
      url: member,
      status: 200,
      contentType: undefined,
    });
    expect(body.cancelled()).toBe(true);
    expect(body.sent()).toBeLessThan(4);

    const exact = chunked(['12345', '6789€'], { 'Content-Type': 'application/trig' });
    const fits = await setup(() => exact.response);
    expect(await fits.read(member, true, { maxBytes: 12 })).toMatchObject({
      ok: true,
      text: '123456789€',
    });
    const empty = await setup(() => new Response(null, { status: 200 }));
    expect(await empty.read(member, true, { maxBytes: 0 })).toMatchObject({ ok: true, text: '' });
  });

  it('aborts an in-flight request and body read with the caller’s or the operation’s signal', async () => {
    for (const source of ['caller', 'operation'] as const) {
      const caller = new AbortController();
      const operation = new AbortController();
      let seen: AbortSignal | undefined;
      const hanging = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) });
      const { read } = await setup((_url, init) => {
        seen = init.signal ?? undefined;
        return new Response(hanging);
      }, operation.signal);
      const pending = read(member, true, { signal: caller.signal, maxBytes: 100 });
      await vi.waitFor(() => expect(seen).toBeDefined());
      expect(seen?.aborted).toBe(false);
      (source === 'caller' ? caller : operation).abort();
      expect(await pending).toEqual({ ok: false, text: '', url: member });
      expect(seen?.aborted).toBe(true);
      // Nothing further is sent on an aborted signal.
      expect(await read(root, true, { signal: caller.signal })).toMatchObject({ ok: false });
    }
  });

  it('rechecks the live session before each send and before releasing the body', async () => {
    const { read, beforeRequest } = await setup(() => turtle(profile));
    await read(root, true);
    expect(beforeRequest.mock.calls).toEqual([
      [root, true],
      [root, true],
      [root, true],
    ]);
    beforeRequest.mockRejectedValueOnce(new Error('signed out'));
    expect(await read(root, true)).toEqual({ ok: false, text: '', url: root });
  });

  it('drives a whole knowledge-store read through the real transport', async () => {
    const responses: Record<string, () => Response> = {
      [webId]: () => turtle(profile),
      [root]: () => turtle(''),
      [container]: () => turtle(`<${container}> <http://www.w3.org/ns/ldp#contains> <${member}> .`),
      [member]: () => new Response(nanopub, { headers: { 'Content-Type': 'application/trig' } }),
    };
    const respond: Transport = (url) => responses[url]?.() ?? new Response('', { status: 404 });
    const { read, transport, header } = await setup(respond);
    const now = () => Date.parse('2026-11-01T00:00:00Z');
    const data = await loadFormFillData(webId, new Set([origin]), read, now);
    expect(data.address).toEqual({ ...EMPTY_PKG_ADDRESS, locality: 'Sampleton' });
    expect(data.contact.name).toBe('Avery Example');
    expect(transport.mock.calls.map(([url]) => url)).toEqual([webId, root, container, member]);
    expect([0, 1, 2, 3].map((call) => header(call, 'Accept'))).toEqual([
      'text/turtle',
      'text/turtle',
      'text/turtle',
      TRIG,
    ]);
    expect([0, 1, 2, 3].map((call) => header(call, 'Authorization') !== null)).toEqual([
      false,
      true,
      true,
      true,
    ]);

    // The same pod answering 403 for the store: fail closed, with the reason, contact intact.
    responses[root] = () => new Response('', { status: 403 });
    const forbidden = await loadFormFillData(webId, new Set([origin]), read, now);
    expect(forbidden).toMatchObject({ address: EMPTY_PKG_ADDRESS, addressWithheld: 'unreadable' });
    // A missing media type on a fact fails closed too.
    responses[root] = () => turtle('');
    responses[member] = () => new Response(nanopub);
    const untyped = await loadFormFillData(webId, new Set([origin]), read, now);
    expect(untyped.addressWithheld).toBe('unreadable');
    // And a store that does not exist keeps the profile address.
    responses[root] = () => new Response('', { status: 404 });
    const absent = await loadFormFillData(webId, new Set([origin]), read, now);
    expect(absent.address.locality).toBe('Profileville');
    expect(absent.addressWithheld).toBeUndefined();
  });
});
