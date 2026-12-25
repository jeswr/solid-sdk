// AUTHORED-BY Claude Opus 5.6
/** What the worker keeps of a sign-in, what it opens afterwards, and what sign-out clears. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { watchProviderWindow } from '../src/background/provider-window';
import { type HeldSave, typedSave } from '../src/background/save/worker';
import { SignInProgress } from '../src/background/sign-in-progress';
import type { AfterSignIn } from '../src/shared/sign-in';

const PAGE: HeldSave = {
  draft: { url: 'https://news.example/a', title: 'Tides', description: '', note: '' },
};
const typedNext = {
  save: 'typed',
  draft: PAGE.draft,
  typed: { kind: 'bookmark', values: { bookmark: { title: 'Mine' } } },
} as const;
const pageNext = { save: 'page', tabId: 4 } as const;
const popup = {
  documentId: 'popup',
  url: 'chrome-extension://x/popup/popup.html',
} as chrome.runtime.MessageSender;

let session: Map<string, unknown>;
let open: boolean;
let opened: HeldSave[];
let changed: ReturnType<typeof vi.fn<() => void>>;
let openPopup: ReturnType<typeof vi.fn>;
let progress: SignInProgress;
const make = () =>
  new SignInProgress({
    page: async () => PAGE,
    typed: typedSave,
    openSave: async (held) => void opened.push(held),
    changed,
  });
const begin = (next?: AfterSignIn) => progress.begin({ address: 'pods.example', next }, popup);

beforeEach(() => {
  session = new Map();
  open = false;
  opened = [];
  changed = vi.fn<() => void>();
  openPopup = vi.fn(async () => {});
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {}),
        set: async (items: object) => {
          for (const [key, value] of Object.entries(items)) session.set(key, value);
        },
      },
    },
    runtime: { getContexts: async () => (open ? [{}] : []) },
    windows: { update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    action: { openPopup },
  });
  progress = make();
});

describe('a sign-in that finishes', () => {
  it('opens the save window for the page the popup was on', async () => {
    const attempt = await begin(pageNext);
    await attempt.succeeded('Alex');
    expect((await progress.state()).signedInAs).toBeUndefined();
    await attempt.carryOn();
    expect(opened).toEqual([PAGE]);
  });

  it('opens it with what was typed', async () => {
    const attempt = await begin(typedNext);
    await attempt.succeeded('Alex');
    await attempt.carryOn();
    expect(opened[0]).toMatchObject({ typed: { values: { bookmark: { title: 'Mine' } } } });
    expect(await progress.state()).toEqual({});
  });

  it('leaves a form that is still open to go on by itself', async () => {
    open = true;
    for (const next of [pageNext, typedNext]) {
      const attempt = await begin(next);
      await attempt.succeeded('Alex');
      await attempt.carryOn();
    }
    expect(opened).toEqual([]);
    expect(await progress.state()).toEqual({});
  });

  it('says who signed in, until that has been shown, when nothing was being saved', async () => {
    const attempt = await begin();
    await attempt.succeeded('Alex');
    await attempt.carryOn();
    expect(openPopup).toHaveBeenCalledOnce();
    expect(await progress.state()).toEqual({ signedInAs: 'Alex' });
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
    expect(await progress.state()).toEqual({});
  });
});

describe('a sign-in that does not finish', () => {
  it('keeps the address, the reason until it is shown, and what was typed', async () => {
    await (await begin(typedNext)).failed('Closed.');
    expect(await progress.state()).toEqual({
      address: 'pods.example',
      error: 'Closed.',
      held: 'Tides',
    });
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
    expect(await progress.state()).toEqual({ address: 'pods.example', held: 'Tides' });
    const attempt = await begin({ save: 'held' });
    await attempt.succeeded('Alex');
    await attempt.carryOn();
    expect(opened[0]).toMatchObject({ typed: { values: { bookmark: { title: 'Mine' } } } });
    expect(await progress.state()).toEqual({});
  });

  it('says so when the worker stopped before it ended', async () => {
    await begin(typedNext);
    progress = make();
    expect(await progress.state()).toMatchObject({
      error: 'Sign-in didn’t finish. Try again.',
      held: 'Tides',
    });
  });

  it('can be continued or discarded from the next popup', async () => {
    await (await begin(typedNext)).failed('Closed.');
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'open' });
    expect(opened).toHaveLength(1);
    await (await begin(typedNext)).failed('Closed.');
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'discard' });
    expect((await progress.state()).held).toBeUndefined();
  });
});

it('shows and cancels the one under way', async () => {
  const attempt = await begin();
  expect((await progress.state()).underway).toEqual({ with: 'pods.example', window: false });
  expect((await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'show' })).error).toBeTruthy();
  attempt.opened(9);
  expect(changed).toHaveBeenCalled();
  expect((await progress.state()).underway).toEqual({ with: 'pods.example', window: true });
  await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'show' });
  expect(chrome.windows.update).toHaveBeenCalledWith(9, expect.objectContaining({ focused: true }));
  await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'cancel' });
  expect(attempt.signal.aborted).toBe(true);
});

it('keeps nothing typed after a sign-out, even from a sign-in that ends later', async () => {
  const early = await begin(typedNext);
  await early.failed('Closed.');
  await progress.forget();
  expect(JSON.stringify([...session])).not.toMatch(/Mine|pods\.example/);
  const late = await begin(typedNext);
  await progress.forget();
  await late.succeeded('Alex');
  await late.carryOn();
  expect(opened).toEqual([]);
  expect(JSON.stringify([...session])).not.toMatch(/Mine|pods\.example/);
});

it('takes back only a form for a page that can be saved, as text', () => {
  const { draft } = PAGE;
  const values = { bookmark: { title: 'Mine', note: 7 } };
  expect(typedSave({ draft, typed: { kind: 'bookmark', values } })?.typed?.values.bookmark).toEqual(
    {
      title: 'Mine',
    },
  );
  expect(typedSave({ draft, typed: { kind: 'other', values } })).toBeUndefined();
  expect(
    typedSave({ draft: { ...draft, url: 'javascript:1' }, typed: { kind: 'bookmark', values } }),
  ).toBeUndefined();
});

describe('finding the provider’s window', () => {
  const tab = (extra = {}) => ({ windowId: 3, url: 'https://pods.example/login', ...extra });
  it.each([
    ['popup', tab(), true],
    ['normal', tab(), false],
    ['popup', tab({ openerTabId: 1 }), false],
    ['popup', tab({ url: 'chrome-extension://x/save/save.html' }), false],
  ])('%s %o', async (type, created, expected) => {
    let look!: (tab: unknown) => Promise<void>;
    Object.assign(chrome, {
      tabs: { onCreated: { addListener: (listener: typeof look) => (look = listener) } },
    });
    Object.assign(chrome.windows, { get: async () => ({ type }) });
    const found = vi.fn();
    const watch = watchProviderWindow(found);
    await look(created);
    expect(found.mock.calls).toEqual(expected ? [[3]] : []);
    watch.close();
    expect(chrome.windows.remove).toHaveBeenCalledTimes(expected ? 1 : 0);
  });
});
