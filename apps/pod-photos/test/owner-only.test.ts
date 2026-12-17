// AUTHORED-BY Claude Opus 5.5
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ check: vi.fn(), open: vi.fn() }));
vi.mock('@jeswr/pod-access', () => ({ checkOwnerOnlyAuto: mocks.check }));
vi.mock('@jeswr/storage-client', () => ({ createPodClient: mocks.open }));
const { ownerOnlyVerifier } = await import('../src/pod/owner-only.js');
const { ensureTypeRegistrations } = await import('../src/pod/type-index.js');
const { TypeIndexNotPrivateError } = await import('../src/pod/errors.js');
const { MockPod } = await import('./helpers/mock-pod.js');

const POD = 'https://alice.example/';
const WEBID = 'https://alice.example/profile/card#me';
const INDEX = 'https://alice.example/settings/privateTypeIndex.ttl';
const storage = { root: POD };

beforeEach(() => {
  mocks.check.mockReset();
  mocks.open.mockReset();
  mocks.open.mockResolvedValue({ storage });
});

describe('ownerOnlyVerifier', () => {
  it("passes the owner's WebID and the URL to pod-access, over one storage client", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    mocks.check.mockResolvedValue({ private: true });
    const verify = ownerOnlyVerifier({ podRoot: POD, webId: WEBID, fetchImpl });
    expect(await verify(INDEX)).toBe(true);
    expect(await verify(INDEX)).toBe(true);
    expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(mocks.open).toHaveBeenCalledWith({ fetch: fetchImpl, storage: POD });
    expect(mocks.check).toHaveBeenCalledWith({ storage, url: INDEX, ownerWebId: WEBID });
  });
  it('refuses a resource that is not shown private', async () => {
    mocks.check.mockResolvedValue({ private: false, reasons: [] });
    expect(await ownerOnlyVerifier({ podRoot: POD, webId: WEBID })(INDEX)).toBe(false);
  });
  it('refuses when the check or the storage open fails, then opens storage again', async () => {
    mocks.open.mockRejectedValueOnce(new Error('discovery failed'));
    mocks.check.mockRejectedValueOnce(new Error('unreadable')).mockResolvedValue({ private: true });
    const verify = ownerOnlyVerifier({ podRoot: POD, webId: WEBID });
    expect(await verify(INDEX)).toBe(false);
    expect(await verify(INDEX)).toBe(false);
    expect(await verify(INDEX)).toBe(true);
    expect(mocks.open).toHaveBeenCalledTimes(3);
  });
  it('defaults to the global fetch', async () => {
    const global = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    mocks.check.mockResolvedValue({ private: true });
    await ownerOnlyVerifier({ podRoot: POD, webId: WEBID })(INDEX);
    const transport = mocks.open.mock.calls[0]?.[0].fetch as typeof fetch;
    await transport(INDEX);
    expect(global).toHaveBeenCalledWith(INDEX, undefined);
    global.mockRestore();
  });
});

describe('ensureTypeRegistrations uses the pod-access check by default', () => {
  it('refuses to register when pod-access does not show the index private', async () => {
    const pod = new MockPod();
    pod.seed(WEBID, `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${INDEX}> .`);
    pod.seed(INDEX, '');
    mocks.check.mockResolvedValue({ private: false, reasons: [] });
    await expect(
      ensureTypeRegistrations({
        webId: WEBID,
        podRoot: POD,
        registrations: [{ forClass: 'https://schema.org/Photograph', container: `${POD}photos/` }],
        fetchImpl: pod.fetch,
      }),
    ).rejects.toBeInstanceOf(TypeIndexNotPrivateError);
    expect(mocks.open.mock.calls[0]?.[0]).toEqual({ fetch: pod.fetch, storage: POD });
    expect(mocks.check.mock.calls[0]?.[0].url).toBe(INDEX);
  });
});
