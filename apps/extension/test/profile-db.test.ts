// AUTHORED-BY GPT-6.1-Sol (Codex)
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from 'vitest';
import { createDpopProof } from '../src/background/core/dpop';
import { ProfileStore } from '../src/background/core/profile-store';
import { ProfileDb } from '../src/background/profile-db';
import { fixtureIdb } from './fixture-idb';
import { noLegacy, profileCredentials } from './profile-fixtures';

describe('ProfileDb IndexedDB adapter', () => {
  it('persists profile-keyed tokens, default and non-extractable keys across close/reopen', async () => {
    const fixture = fixtureIdb();
    const db = await ProfileDb.open(fixture.factory);
    const store = new ProfileStore(db, async () => {});
    await store.initialise(noLegacy, async () => {});
    const a = await profileCredentials();
    const b = await profileCredentials('bob');
    await store.login(a.session, a.keyPair, a.display);
    await store.login(b.session, b.keyPair, b.display);
    await store.setDefault('2');
    db.close();
    expect(fixture.closed()).toBe(1);
    const reopened = await ProfileDb.open(fixture.factory);
    const restored = new ProfileStore(reopened, async () => {});
    expect((await restored.getDefault())?.session?.accessToken).toBe(b.session.accessToken);
    const aKey = (await restored.session('1'))!.keyPair;
    expect(aKey.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', aKey.privateKey)).rejects.toThrow();
    expect(
      await createDpopProof({ keyPair: aKey, htm: 'GET', htu: 'https://pod.example/private/' }),
    ).toBeTypeOf('string');
    expect([...fixture.stores.get('profiles')!.keys()]).toEqual(['1', '2']);
    expect((await restored.list()).profiles.map((p) => p.id)).toEqual(['1', '2']);
  });

  it('waits for commit and preserves the previous snapshot on transaction abort', async () => {
    const fixture = fixtureIdb();
    const db = await ProfileDb.open(fixture.factory);
    const before = await db.read();
    fixture.abort();
    await expect(db.write({ ...before, migrated: true })).rejects.toThrow('aborted');
    expect(await db.read()).toEqual(before);
    fixture.readError();
    await expect(db.read()).rejects.toThrow('read failed');
  });

  it.each([
    'before',
    'during',
    'after',
  ] as const)('rejects cancellation %s the transaction; aborts pending writes and preserves committed chains', async (phase) => {
    const fixture = fixtureIdb();
    const db = await ProfileDb.open(fixture.factory);
    const before = await db.read();
    const controller = new AbortController();
    if (phase === 'before') controller.abort();
    if (phase === 'during') fixture.onBeforeCommit(() => controller.abort());
    if (phase === 'after') fixture.onAfterCommit(() => controller.abort());
    await expect(db.write({ ...before, migrated: true }, controller.signal)).rejects.toThrow();
    expect(fixture.abortTransaction).toHaveBeenCalledTimes(phase === 'before' ? 0 : 1);
    expect((await db.read()).migrated).toBe(phase === 'after');
  });

  it('fails closed when IndexedDB is unavailable or opening fails', async () => {
    await expect(ProfileDb.open(undefined)).rejects.toThrow('requires IndexedDB');
    const factory = {
      open: () => {
        const req = {
          error: new Error('fixture open failure'),
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => req.onerror?.());
        return req;
      },
    } as unknown as IDBFactory;
    await expect(ProfileDb.open(factory)).rejects.toThrow('open failure');
  });
});
