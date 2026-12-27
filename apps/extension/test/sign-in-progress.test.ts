// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** What the worker keeps of a sign-in, what it opens afterwards, and what sign-out clears. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { watchProviderWindow } from '../src/background/provider-window';
import { type HeldSave, typedSave } from '../src/background/save/worker';
import { SignInProgress } from '../src/background/sign-in-progress';
import type { AfterSignIn } from '../src/shared/sign-in';

const OWNER = 'https://pods.example/alex#me';
const OTHER = 'https://pods.example/other#me';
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
let clearing: Map<string, string>;
const make = () =>
  new SignInProgress({
    clearing,
    owner: async (id) => (id === '1' ? OWNER : id === '2' ? OTHER : undefined),
    page: async () => PAGE,
    typed: typedSave,
    openSave: async (held) => void opened.push(held),
    changed,
  });
const begin = (next?: AfterSignIn, address = next ? OWNER : 'pods.example') =>
  progress.begin({ address, next }, popup);
const held = async () => {
  const { heldId } = await progress.state();
  if (!heldId) throw new Error('Expected a draft');
  return { save: 'held', id: heldId } as const;
};
const act = async (step: 'open' | 'discard') =>
  progress.step({ type: 'SOLID_SIGN_IN_STEP', step, id: (await held()).id });

beforeEach(() => {
  clearing = new Map();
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
    runtime: { getContexts: async () => (open ? [{ documentId: 'popup' }] : []) },
    windows: { update: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
    action: { openPopup },
  });
  progress = make();
});

describe('recovering a closed form', () => {
  const form = { ...typedNext, profileId: '1', webId: OWNER };
  const other = { ...form, profileId: '2', webId: OTHER };

  it('waits for the original document to close, then restores the latest edit only', async () => {
    open = true;
    expect(await progress.remember('popup', form)).toEqual({ ok: true });
    expect(await progress.state(OWNER)).toEqual({});
    const typed = {
      ...form.typed,
      values: { bookmark: { title: 'Edited again' }, event: {}, recipe: {} },
    };
    await Promise.all([
      progress.remember('popup', form),
      progress.remember('popup', { ...form, typed }),
    ]);
    open = false;
    progress = make();
    expect(await progress.state(OTHER)).toMatchObject({ heldFor: OWNER, held: 'a page' });
    expect(await progress.state(OWNER)).toMatchObject({ held: 'Tides' });
    expect(await act('open')).toEqual({ ok: true });
    expect(opened).toEqual([expect.objectContaining({ owner: OWNER, typed })]);
    expect(await progress.state(OWNER)).toEqual({});
  });

  it('clears only the completed form and can repeat that cleanup', async () => {
    await progress.remember('popup', form);
    await progress.remember('panel', other);
    await progress.remember('popup');
    await progress.remember('popup');
    expect(await progress.state(OWNER)).toMatchObject({ heldFor: OTHER });
    await progress.forget(OTHER);
    expect(await progress.state()).toEqual({});
  });

  it('uses the sign-in copy of the current form without replacing a different draft', async () => {
    await progress.remember('popup', form);
    await progress.remember('panel', other);
    await (await begin(typedNext)).failed('Closed.');
    expect(await act('discard')).toEqual({ ok: true });
    expect(await progress.state(OWNER)).toMatchObject({ heldFor: OTHER });
    await act('discard');
    expect((await progress.state()).held).toBeUndefined();
  });

  it.each([
    'failed',
    'succeeded',
  ] as const)('keeps a live recovery copy after a %s sign-in in another window', async (result) => {
    open = true;
    await progress.remember('popup', form);
    const attempt = await begin(typedNext);
    if (result === 'failed') await attempt.failed('Closed.');
    else await attempt.succeeded('Alex', OWNER);
    expect((await progress.state(OWNER)).held).toBeUndefined();
    await progress.remember('popup', form);
    open = false;
    expect(await progress.state(OWNER)).toMatchObject({ held: 'Tides' });
    await act('discard');
    expect((await progress.state(OWNER)).held).toBeUndefined();
  });

  it('keeps the same draft if discarding it fails', async () => {
    await progress.remember('popup', form);
    const previous = await progress.state(OWNER);
    vi.spyOn(chrome.storage.session, 'set').mockRejectedValueOnce(new Error('Unavailable'));
    await expect(act('discard')).rejects.toThrow('Unavailable');
    expect(await progress.state(OWNER)).toEqual(previous);
    expect(await act('discard')).toEqual({ ok: true });
    expect(await progress.state(OWNER)).toEqual({});
  });

  it('leaves a closed form available when Chrome cannot list windows', async () => {
    await progress.remember('popup', form);
    vi.spyOn(chrome.runtime, 'getContexts').mockRejectedValue(new Error('Unavailable'));
    expect(await progress.state(OWNER)).toMatchObject({ held: 'Tides' });
  });

  it('keeps the last good copy through a storage error and refuses an unverified owner', async () => {
    await progress.remember('popup', form);
    vi.spyOn(chrome.storage.session, 'set').mockRejectedValueOnce(new Error('Full'));
    expect((await progress.remember('popup', other)).error).toContain('Keep this form open');
    for (const invalid of [
      { ...form, draft: { ...form.draft, url: 'file:///a' } },
      { ...form, profileId: '3' },
      { ...form, webId: OTHER },
    ])
      expect((await progress.remember('popup', invalid)).error).toBeDefined();
    clearing.set(OTHER, '2');
    expect((await progress.remember('popup', other)).error).toBeDefined();
    clearing.clear();
    expect(await progress.state(OWNER)).toMatchObject({ held: 'Tides' });
    expect(await act('open')).toEqual({ ok: true });
    expect(opened[0].owner).toBe(OWNER);
    Object.assign(chrome.storage, { session: undefined });
    expect((await progress.remember('popup', form)).error).toBeDefined();
  });
});

describe('a sign-in that finishes', () => {
  it('keeps typed fields if Chrome cannot tell whether the popup is still open', async () => {
    vi.spyOn(chrome.runtime, 'getContexts').mockRejectedValue(new Error('Unavailable'));
    const attempt = await begin(typedNext);
    await attempt.succeeded('Alex', OWNER);
    await attempt.carryOn();
    expect(opened).toEqual([]);
    expect(await progress.state()).toMatchObject({ held: 'Tides' });
    await act('open');
    expect(opened[0]).toMatchObject({ owner: OWNER, typed: typedNext.typed });
  });

  it('keeps a draft even without a document id and names an untitled page by its address', async () => {
    const next = { ...typedNext, draft: { ...PAGE.draft, title: '' } };
    const attempt = await progress.begin({ address: OWNER, next }, undefined);
    await attempt.failed('Closed.');
    expect(await progress.state()).toMatchObject({ held: PAGE.draft.url, error: 'Closed.' });
  });

  it('preserves a draft for the original account even if the open form has signed in to a different one', async () => {
    open = true;
    const attempt = await begin(typedNext);
    await attempt.succeeded('Other', OTHER);
    await attempt.carryOn();
    expect(opened).toEqual([]);
    expect(await progress.state(OTHER)).toMatchObject({ heldFor: OWNER });
  });

  it('keeps the sign-in confirmation if neither the old page nor a new popup is available', async () => {
    progress = new SignInProgress({
      page: async () => {
        throw new Error('No tab');
      },
      typed: typedSave,
      openSave: vi.fn(),
      changed,
    });
    openPopup.mockRejectedValueOnce(new Error('No active window'));
    const attempt = await begin(pageNext);
    await attempt.succeeded('Alex', OWNER);
    await attempt.carryOn();
    expect(openPopup).toHaveBeenCalledOnce();
    expect(await progress.state()).toEqual({ signedInAs: 'Alex' });
  });

  it('opens the save window for the page the popup was on', async () => {
    const attempt = await begin(pageNext);
    await attempt.succeeded('Alex', OWNER);
    expect((await progress.state()).signedInAs).toBeUndefined();
    await attempt.carryOn();
    expect(opened).toEqual([{ ...PAGE, owner: OWNER, id: expect.any(String) }]);
  });

  it('clears the captured page when its new account signs out before the save window opens', async () => {
    const attempt = await begin(pageNext, 'https://provider.example/');
    await attempt.succeeded('Alex', OWNER);
    expect(await progress.state(OTHER)).toMatchObject({ heldFor: OWNER, held: 'a page' });
    await progress.forget(OWNER);
    await attempt.carryOn();
    expect(opened).toEqual([]);
    expect(await progress.state()).toEqual({});
  });

  it('opens it with what was typed', async () => {
    const attempt = await begin(typedNext);
    await attempt.succeeded('Alex', OWNER);
    await attempt.carryOn();
    expect(opened[0]).toMatchObject({ typed: { values: { bookmark: { title: 'Mine' } } } });
    expect(await progress.state()).toEqual({});
  });

  it('leaves a form that is still open to go on by itself', async () => {
    open = true;
    for (const next of [pageNext, typedNext]) {
      const attempt = await begin(next);
      await attempt.succeeded('Alex', OWNER);
      await attempt.carryOn();
    }
    expect(opened).toEqual([]);
    expect(await progress.state()).toEqual({});
  });

  it('says who signed in, until that has been shown, when nothing was being saved', async () => {
    const attempt = await begin();
    await attempt.succeeded('Alex', OWNER);
    await attempt.carryOn();
    expect(openPopup).toHaveBeenCalledOnce();
    expect(await progress.state()).toEqual({ signedInAs: 'Alex' });
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
    expect(await progress.state()).toEqual({});
  });
});

describe('a sign-in that does not finish', () => {
  it('leaves a failed sign-in in the open form without disturbing a different draft', async () => {
    await (await begin(typedNext, OTHER)).failed('Closed.');
    const other = await held();
    open = true;
    await (await begin(typedNext)).failed('Closed.');
    await (await begin()).failed('Closed.');
    expect(await held()).toEqual(other);
    expect((await progress.state()).error).toBeUndefined();
  });

  it('refuses malformed changes and requires the complete account address before signing in', async () => {
    await expect(begin(typedNext, '')).rejects.toThrow(/form is still here/);
    await expect(begin(typedNext, `${OWNER}${'a'.repeat(2048)}`)).rejects.toThrow(
      /form is still here/,
    );
    await expect(
      begin({ ...typedNext, draft: { ...PAGE.draft, url: 'about:blank' } }),
    ).rejects.toThrow(/form is still here/);
    expect(session.size).toBe(0);
    expect(opened).toEqual([]);
  });

  it('requires session storage before accepting a typed form', async () => {
    Object.assign(chrome.storage, { session: undefined });
    await expect(begin(typedNext)).rejects.toThrow(/form is still here/);
    const attempt = await begin();
    expect((await progress.state()).underway?.with).toBe('pods.example');
    await attempt.failed('Closed.');
    expect(await progress.state()).toEqual({});
  });

  it('lets address validation report an invalid provider without retaining a draft', async () => {
    for (const [address, name] of [
      ['urn:invalid', 'urn:invalid'],
      [null, ''],
    ] as const) {
      const attempt = await progress.begin({ address: address as string }, popup);
      expect((await progress.state()).underway?.with).toBe(name);
      await attempt.failed('Check the address.');
      expect((await progress.state()).held).toBeUndefined();
    }
  });

  it('keeps the address, the reason until it is shown, and what was typed', async () => {
    await (await begin(typedNext)).failed('Closed.');
    const draft = await held();
    expect(await progress.state()).toEqual({
      address: OWNER,
      error: 'Closed.',
      held: 'Tides',
      heldId: draft.id,
    });
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
    expect(await progress.state()).toEqual({ address: OWNER, held: 'Tides', heldId: draft.id });
    const attempt = await begin(draft);
    await attempt.succeeded('Alex', OWNER);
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
    await act('open');
    expect(opened).toHaveLength(1);
    await (await begin(typedNext)).failed('Closed.');
    await act('discard');
    expect((await progress.state()).held).toBeUndefined();
  });
});

describe('resuming a particular account’s work', () => {
  it('keeps only the other account available while clearing stored forms', async () => {
    await (await begin(typedNext, OTHER)).failed('Closed.');
    const other = await held();
    await (await begin(typedNext)).failed('Closed.');
    const first = await held();
    clearing.set(OWNER, '1');
    expect(await progress.state(OTHER)).toEqual({ heldId: other.id, held: 'Tides' });
    expect(
      await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'open', id: first.id }),
    ).toHaveProperty('error');
    await expect(begin(first, OTHER)).rejects.toThrow('no longer waiting');
    await act('open');
    expect(opened.map(({ owner }) => owner)).toEqual([OTHER]);
    expect(await progress.state()).toEqual({});
    await (await begin(typedNext, OTHER)).failed('Check the address.');
    expect(await progress.state()).toMatchObject({ address: OTHER, error: 'Check the address.' });
  });

  it('offers the active account’s draft first even when another sign-in was more recent', async () => {
    await (await begin(typedNext)).failed('Closed.');
    const first = await held();
    await (await begin(typedNext, OTHER)).failed('Closed.');
    const second = await held();
    expect(await progress.state(OWNER)).toMatchObject({ heldId: first.id, held: 'Tides' });
    expect(await progress.state(OTHER)).toMatchObject({ heldId: second.id, held: 'Tides' });
    expect(await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'open', id: first.id })).toEqual(
      { ok: true },
    );
    expect(opened.map(({ owner }) => owner)).toEqual([OWNER]);
    expect(await held()).toEqual(second);
  });

  it.each([
    false,
    true,
  ])('cancels a provider sign-in on owner sign-out during lookup: %s', async (during) => {
    await (await begin(typedNext)).failed('Closed.');
    const starting = begin(await held(), 'https://provider.example/');
    if (!during) await starting;
    await progress.forget(OWNER);
    const attempt = await starting;
    expect(attempt.signal.aborted).toBe(true);
    await attempt.succeeded('Alex', OWNER);
    await attempt.carryOn();
    expect(await progress.state()).toEqual({});
    expect(opened).toEqual([]);
  });

  it('keeps the draft for its owner through a sign-in to a different account', async () => {
    await (await begin(typedNext)).failed('Closed.');
    const wrong = await begin(await held(), OTHER);
    await wrong.succeeded('Other', OTHER);
    await wrong.carryOn();
    expect(opened).toEqual([]);
    expect(await progress.state(OTHER)).toMatchObject({ heldFor: OWNER });
    expect(JSON.stringify(await progress.state(OTHER))).not.toMatch(/Mine|Tides/);
    await progress.forget(OTHER);
    const right = await begin(await held());
    await right.succeeded('Alex', OWNER);
    await right.carryOn();
    expect(opened).toEqual([expect.objectContaining({ owner: OWNER })]);
    expect((await progress.state()).held).toBeUndefined();
  });

  it('drops a pending window when the owner signs out after signing in', async () => {
    const attempt = await begin(typedNext);
    await attempt.succeeded('Alex', OWNER);
    await progress.forget(OWNER);
    await attempt.carryOn();
    expect(opened).toEqual([]);
    expect(JSON.stringify([...session])).not.toMatch(/Mine|pods\.example/);
  });

  it('keeps the draft when the save window cannot open', async () => {
    const openSave = vi
      .fn()
      .mockRejectedValueOnce(new Error('Window closed'))
      .mockResolvedValue({});
    progress = new SignInProgress({ page: async () => PAGE, typed: typedSave, openSave, changed });
    const attempt = await begin(typedNext);
    await attempt.succeeded('Alex', OWNER);
    await attempt.carryOn();
    expect(await progress.state()).toMatchObject({
      held: 'Tides',
      error: expect.stringContaining('window'),
    });
    await act('open');
    expect(openSave).toHaveBeenCalledTimes(2);
    expect((await progress.state()).held).toBeUndefined();
    expect((await progress.state()).error).toBeUndefined();
  });

  it('keeps separate saves when another popup tries to sign in', async () => {
    const first = await begin(typedNext);
    await expect(begin(typedNext, OTHER)).rejects.toThrow(/progress/);
    await first.failed('Closed.');
    await (await begin(typedNext, OTHER)).failed('Closed.');
    await progress.forget(OTHER);
    await act('open');
    expect(opened.map(({ owner }) => owner)).toEqual([OWNER]);
  });

  it('keeps a newer draft when another popup discards the one it showed', async () => {
    await (await begin(typedNext)).failed('Closed.');
    const old = await held();
    await (await begin(typedNext, OTHER)).failed('Closed.');
    const next = await held();
    expect(next.id).not.toBe(old.id);
    const choice = { type: 'SOLID_SIGN_IN_STEP', step: 'discard', id: old.id } as const;
    expect(await progress.step(choice)).toEqual({ ok: true });
    expect(await progress.step(choice)).toHaveProperty('error');
    expect(await progress.step({ ...choice, step: 'open' })).toHaveProperty('error');
    await expect(begin(old)).rejects.toThrow('no longer waiting');
    expect(await held()).toEqual(next);
    await act('open');
    expect(opened.map(({ owner }) => owner)).toEqual([OTHER]);
  });

  it('stops a pending sign-in only when its own account signs out', async () => {
    const attempt = await begin(typedNext);
    await progress.forget(OTHER);
    expect(attempt.signal.aborted).toBe(false);
    await progress.forget(OWNER);
    expect(attempt.signal.aborted).toBe(true);
    await attempt.failed('Closed.');
    expect(await progress.state()).toEqual({});
    expect(JSON.stringify([...session])).not.toMatch(/Mine|pods\.example/);
  });

  it('ignores a late window notification or acknowledgement from a dismissed attempt', async () => {
    const attempt = await begin(typedNext);
    await progress.forget(OWNER);
    const second = await begin(typedNext, OTHER);
    await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
    attempt.opened(7);
    expect(changed).not.toHaveBeenCalled();
    expect((await progress.state()).underway?.window).toBe(false);
    await second.failed('Closed.');
    expect(await progress.state()).toMatchObject({ address: OTHER, held: 'Tides' });
  });

  it('keeps a new attempt in progress when the previous one ends during sign-out', async () => {
    const attempt = await begin(typedNext);
    const set = chrome.storage.session.set;
    let started!: () => void;
    let done!: () => void;
    const updating = new Promise<void>((resolve) => {
      started = resolve;
    });
    const finish = new Promise<void>((resolve) => {
      done = resolve;
    });
    vi.spyOn(chrome.storage.session, 'set').mockImplementationOnce(async (items) => {
      started();
      await finish;
      return set(items);
    });
    const failure = attempt.failed('Closed.');
    await updating;
    const clearing = progress.forget(OWNER);
    const later = begin(typedNext, OTHER);
    done();
    await Promise.all([clearing, failure, later]);
    expect((await progress.state()).underway).toEqual({ with: 'pods.example', window: false });
    expect(JSON.stringify([...session])).not.toContain(OWNER);
  });

  it('drops a slow page capture if sign-out happens before the page is ready', async () => {
    let resolvePage!: (page: HeldSave) => void;
    const page = new Promise<HeldSave>((resolve) => {
      resolvePage = resolve;
    });
    progress = new SignInProgress({
      page: () => page,
      typed: typedSave,
      openSave: async (held) => void opened.push(held),
      changed,
    });
    const attempt = await begin(pageNext, 'https://provider.example/');
    const signedIn = attempt.succeeded('Alex', OWNER);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await progress.forget(OWNER);
    resolvePage(PAGE);
    await signedIn;
    await attempt.carryOn();
    expect(opened).toEqual([]);
    expect(await progress.state()).toEqual({});
  });

  it('ignores an unrecognized action and a request without the matching draft id', async () => {
    await (await begin(typedNext)).failed('Closed.');
    for (const step of ['open', 'other'] as const) {
      expect(
        await progress.step({ type: 'SOLID_SIGN_IN_STEP', step: step as 'open' }),
      ).toHaveProperty('error');
    }
    expect(opened).toEqual([]);
    expect((await progress.state()).held).toBe('Tides');
  });

  it('leaves the form open if the browser cannot keep it for sign-in', async () => {
    vi.spyOn(chrome.storage.session, 'set').mockRejectedValueOnce(new Error('No room'));
    await expect(begin(typedNext)).rejects.toThrow(/form is still here/);
    expect((await progress.state()).underway).toBeUndefined();
    expect(opened).toEqual([]);
    await begin(typedNext);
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
  await late.succeeded('Alex', OWNER);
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
  const resume = (bookmarkSources: unknown) =>
    typedSave({ draft, typed: { kind: 'bookmark', values, bookmarkSources } })?.typed
      ?.bookmarkSources;
  expect(resume(['note', 'description'])).toEqual(['note', 'description']);
  expect(resume([])).toEqual([]);
  expect(resume(['note', 'private words'])).toBeUndefined();
  expect(resume(['note', 'note', 'note', 'note', 'note'])).toBeUndefined();
  expect(resume('title')).toBeUndefined();
  expect(typedSave({ draft, typed: { kind: 'other', values } })).toBeUndefined();
  expect(
    typedSave({ draft: { ...draft, url: 'javascript:1' }, typed: { kind: 'bookmark', values } }),
  ).toBeUndefined();
});

describe('finding the provider’s window', () => {
  const tab = (extra = {}) => ({ windowId: 3, url: 'https://pods.example/login', ...extra });
  it('recognises a provider redirect before the tab appears, only for this attempt', async () => {
    let look!: (tab: unknown) => Promise<void>;
    Object.assign(chrome, {
      tabs: { onCreated: { addListener: (listener: typeof look) => (look = listener) } },
    });
    Object.assign(chrome.windows, { get: async () => ({ type: 'popup' }) });
    const found = vi.fn();
    const url = 'https://pods.example/.oidc/auth?state=one-time-state';
    const other = watchProviderWindow(vi.fn(), url);
    const otherHash = new URL(other.url).hash;
    other.stop();
    const watch = watchProviderWindow(found, url);
    const { hash } = new URL(watch.url);
    expect(hash).toBeTruthy();
    expect(hash).not.toContain('one-time-state');
    expect(otherHash).not.toBe(hash);
    const redirected = 'https://pods.example/.account/';
    await look(tab({ url: redirected }));
    await look(tab({ url: redirected + otherHash }));
    await look(tab({ url: `https://elsewhere.example/${hash}` }));
    await look(tab({ url: redirected + hash, openerTabId: 2 }));
    expect(found).not.toHaveBeenCalled();
    await look(tab({ url: redirected + hash }));
    expect(found).toHaveBeenCalledWith(3);
    watch.close();
    expect(chrome.windows.remove).toHaveBeenCalledWith(3);
    watch.stop();
  });

  it('finds only a newly opened popup after the provider has replaced its first page', async () => {
    let look!: (tab: unknown) => Promise<void>;
    let updated!: (id: number, change: { status: string }, tab: unknown) => Promise<void>;
    const removeListener = vi.fn();
    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(new Error('Navigating'))
      .mockResolvedValue(false);
    Object.assign(chrome, {
      tabs: {
        onCreated: { addListener: (listener: typeof look) => (look = listener) },
        onUpdated: {
          addListener: (listener: typeof updated) => (updated = listener),
          removeListener,
        },
        sendMessage,
      },
    });
    Object.assign(chrome.windows, {
      get: async (id: number) => ({ type: id === 4 ? 'normal' : 'popup' }),
    });
    const found = vi.fn();
    const watch = watchProviderWindow(found, 'https://pods.example/oauth?state=for-this-attempt');
    const next = tab({ id: 22, status: 'loading' });
    const done = { status: 'complete' };
    await updated(22, done, next);
    await look(tab({ id: 33, windowId: 4 }));
    await look(tab({ id: 44, openerTabId: 2 }));
    await look(tab({ id: 55, url: 'https://other.example/' }));
    expect(sendMessage).not.toHaveBeenCalled();
    await look(next);
    await updated(22, { status: 'loading' }, next);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    await look(tab({ id: 66, windowId: 6, status: 'complete' }));
    expect(found).not.toHaveBeenCalled();
    sendMessage.mockResolvedValue(true);
    await updated(66, done, tab({ id: 66, windowId: 6 }));
    expect(found).not.toHaveBeenCalled();
    await updated(22, done, next);
    expect(sendMessage).toHaveBeenLastCalledWith(
      22,
      {
        type: 'SOLID_PROVIDER_WINDOW',
        origin: 'https://pods.example',
        marker: new URL(watch.url).hash,
      },
      { frameId: 0 },
    );
    expect(found.mock.calls).toEqual([[3]]);
    watch.close();
    expect(chrome.windows.remove).toHaveBeenCalledWith(3);
    watch.stop();
    expect(removeListener).toHaveBeenCalledWith(updated);
  });

  it.each([
    ['popup', tab(), true],
    ['normal', tab(), false],
    ['popup', tab({ openerTabId: 1 }), false],
    ['popup', tab({ url: 'https://elsewhere.example/compose' }), false],
    ['popup', tab({ url: 'https://pods.example/login?state=another-window' }), false],
    ['popup', tab({ url: '', pendingUrl: 'https://pods.example/login' }), true],
    ['popup', tab({ url: 'chrome-extension://x/save/save.html' }), false],
  ])('%s %o', async (type, created, expected) => {
    let look!: (tab: unknown) => Promise<void>;
    Object.assign(chrome, {
      tabs: { onCreated: { addListener: (listener: typeof look) => (look = listener) } },
    });
    Object.assign(chrome.windows, { get: async () => ({ type }) });
    const found = vi.fn();
    const watch = watchProviderWindow(found, 'https://pods.example/login');
    await look(created);
    expect(found.mock.calls).toEqual(expected ? [[3]] : []);
    watch.close();
    expect(chrome.windows.remove).toHaveBeenCalledTimes(expected ? 1 : 0);
  });
});
