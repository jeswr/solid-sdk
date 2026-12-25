// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from 'vitest';
import { DpopKeyDb } from '../src/background/core/dpop-key-db';
import { ReplicaDb, type ReplicaMetadata } from '../src/background/core/replica-db';
import { fixtureIdb } from './fixture-idb';

const origin = 'https://pod.example';
function row(key: string, webId: string): ReplicaMetadata {
  return {
    key,
    webId,
    grantScope: origin,
    resourceUrl: `${origin}/${key}`,
    varyKey: 'accept=text/turtle',
    status: 200,
    fetchedAt: 10,
  };
}

it('persists replica metadata and nonces across reopen and scopes a profile purge by WebID', async () => {
  const fixture = fixtureIdb();
  const first = await ReplicaDb.open(fixture.factory);
  const a = row('a', `${origin}/alice#me`);
  const b = row('b', `${origin}/bob#me`);
  const c = row('c', a.webId);
  for (const record of [a, b, c]) await first.putMetadata(record);
  await first.setNonce(origin, 'fresh');
  first.close();
  expect(fixture.closed()).toBe(1);
  const db = await ReplicaDb.open(fixture.factory);
  expect(await db.getMetadata('b')).toEqual(b);
  expect(await db.getMetadataByWebId(a.webId)).toEqual([a, c]);
  await db.deleteMetadataByWebId(a.webId);
  expect(await db.getMetadataByWebId(a.webId)).toEqual([]);
  expect(await db.getMetadata('b')).toEqual(b);
  await db.deleteMetadata('b');
  expect(await db.getMetadata('b')).toBeUndefined();
  await db.putMetadata(c);
  await db.clearMetadata();
  expect(await db.getMetadata('c')).toBeUndefined();
  expect(await db.getNonce(origin)).toBe('fresh');
  await db.clearNonces();
  expect(await db.getNonce(origin)).toBeUndefined();
});

const adapters = [
  {
    name: 'replica',
    open: async (factory?: IDBFactory) => {
      const db = await ReplicaDb.open(factory);
      return {
        read: () => db.getNonce(origin),
        write: () => db.setNonce(origin, 'fresh'),
        close: () => db.close(),
      };
    },
  },
  {
    name: 'DPoP',
    open: async (factory?: IDBFactory) => {
      const db = await DpopKeyDb.open(factory);
      return { read: () => db.get(), write: () => db.clear(), close: () => db.close() };
    },
  },
];

describe.each(adapters)('$name IndexedDB adapter', ({ open }) => {
  it('reports unavailable storage and failed opens', async () => {
    await expect(open()).rejects.toThrow('no IndexedDB');
    const f = fixtureIdb();
    f.openError();
    await expect(open(f.factory)).rejects.toThrow('open failure');
  });

  it('propagates request errors, transaction errors and aborts', async () => {
    const f = fixtureIdb();
    const db = await open(f.factory);
    f.commitError();
    await expect(db.write()).rejects.toThrow('commit failed');
    f.abort();
    await expect(db.write()).rejects.toThrow('transaction aborted');
    f.readError();
    await expect(db.read()).rejects.toThrow('read failed');
    db.close();
    expect(f.closed()).toBe(1);
  });
});

it('keeps existing stores and their contents when an older database is upgraded', async () => {
  const fixture = fixtureIdb();
  // The fixture's first open runs onupgradeneeded; these stores are already there.
  const nonces = new Map<IDBValidKey, unknown>([[origin, 'kept']]);
  const metadata = new Map<IDBValidKey, unknown>([['a', row('a', `${origin}/alice#me`)]]);
  fixture.stores.set('replica-metadata', metadata);
  fixture.stores.set('dpop-nonces', nonces);
  const db = await ReplicaDb.open(fixture.factory);
  expect(await db.getNonce(origin)).toBe('kept');
  expect(await db.getMetadata('a')).toEqual(row('a', `${origin}/alice#me`));
});

it('keeps an existing DPoP key store when an older database is upgraded', async () => {
  const fixture = fixtureIdb();
  const keys = new Map<IDBValidKey, unknown>();
  fixture.stores.set('dpop-keypair', keys);
  await DpopKeyDb.open(fixture.factory);
  expect(fixture.stores.get('dpop-keypair')).toBe(keys);
});
