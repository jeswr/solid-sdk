// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** The save form on a page that is already in the pod. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSaveForm } from '../src/save/save-form';
import type { SaveCheckResponse, SavedBookmark, SaveRequest } from '../src/shared/save';
import type { LocalDraftRequest } from '../src/shared/sign-in';
import { expectAccessible } from './permission-a11y';

const HTML = '<img src=x onerror=alert(1)>';
const OPEN = 'https://solid-suite.vercel.app/bookmarks';
const account = (id: string) => ({
  id,
  label: 'Alex',
  webId: `https://pod.example/${id}#me`,
  host: 'pod.example',
});
let root: HTMLElement;
let mounted: ReturnType<typeof mountSaveForm> | undefined;
let sent: (SaveRequest | LocalDraftRequest)[];
let draft: Record<string, unknown>;
let accounts: ReturnType<typeof account>[];
let bookmark: SavedBookmark;
/** What each kind of message is answered with. */
let answers: Record<string, unknown>;

const found = (extra: Partial<SavedBookmark> = {}): SaveCheckResponse => ({
  ok: true,
  saved: {
    openUrl: OPEN,
    savedAt: '2026-01-02T00:00:00Z',
    bookmark: { ...bookmark, ...extra },
  },
  tags: ['reading', 'art'],
});

beforeEach(() => {
  document.title = 'Solid';
  document.documentElement.lang = 'en';
  document.body.innerHTML = '<main><div id="root"></div></main>';
  root = document.getElementById('root') as HTMLElement;
  sent = [];
  accounts = [account('1')];
  draft = { url: 'https://a.example/x', title: 'Page', description: 'By the page', note: '' };
  bookmark = {
    url: 'https://pod.example/bookmarks/1.ttl',
    etag: '"1"',
    title: HTML,
    description: 'Stored',
    note: 'My note',
    tags: ['art', 'later'],
  };
  answers = {
    SOLID_SAVE_CHECK: found(),
    SOLID_SAVE_CALENDARS: { ok: true, calendars: [] },
    SOLID_SIGN_IN: { ok: true, webId: account('1').webId },
  };
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: (message: SaveRequest | LocalDraftRequest, reply: (value: unknown) => void) => {
        sent.push(message);
        if (message.type === 'SOLID_SAVE_DRAFT')
          reply({
            ok: true,
            draft,
            accounts,
            profileId: '1',
            defaults: { suggest: true, tags: 'inbox' },
            typed: answers.typed,
          });
        else {
          const answer = answers[message.type];
          reply(typeof answer === 'function' ? answer(message) : (answer ?? { ok: true }));
        }
      },
    },
  });
});
afterEach(() => {
  mounted?.dispose();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const field = (name: string) => root.querySelector(`#save-${name}`) as HTMLInputElement;
const type = (name: string, value: string) => {
  field(name).value = value;
  field(name).dispatchEvent(new Event(field(name).matches('select') ? 'change' : 'input'));
};
const button = (name: string) =>
  [...root.querySelectorAll('button')].find(({ textContent }) => textContent === name);
const press = async (name: string) => {
  expect(button(name), name).toBeDefined();
  button(name)?.click();
  await settle();
};
const heading = () => root.querySelector('h2')?.textContent;
const alertText = () => root.querySelector('[role=alert]')?.textContent;
const last = (kind: string) => sent.filter((message) => message.type === kind).at(-1);
const count = (kind: string) => sent.filter((message) => message.type === kind).length;
async function show(wait = true) {
  mounted = mountSaveForm(root, { onSignedOut: () => {} });
  await mounted.load({ tabId: 1 });
  if (wait) await settle();
}
const values = () => ['title', 'description', 'note', 'tags'].map((name) => field(name).value);

describe('a page that is already a bookmark', () => {
  it('opens as an edit of it, filled in as text, and offers no second copy', async () => {
    await show();
    expect(heading()).toBe('Edit bookmark');
    expect(values()).toEqual([HTML, 'Stored', 'My note', 'art, later']);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('[role=status]')?.textContent).toContain('You already saved this on');
    expect([...root.querySelectorAll('.save-actions > *')].map((el) => el.textContent)).toEqual([
      'Save changes',
      'Open bookmarks',
      'Remove bookmark',
    ]);
    expect(button('Load the saved one')).toBeUndefined();
    await expectAccessible(document);
  });

  it('sends only what changed, with the version it showed', async () => {
    await show();
    type('title', 'Better');
    await press('Save changes');
    expect(last('SOLID_SAVE_UPDATE')).toEqual({
      type: 'SOLID_SAVE_UPDATE',
      profileId: '1',
      bookmark: { url: bookmark.url, etag: '"1"' },
      changes: { title: 'Better' },
    });
    expect(count('SOLID_SAVE_COMMIT')).toBe(0);
    expect(heading()).toBe('Changes saved');
    expect(document.activeElement).toBe(root.querySelector('h2'));
    await expectAccessible(document);
  });

  it('writes nothing when nothing changed', async () => {
    await show();
    // Another order, or a comma at the end, is the same tags.
    type('tags', 'later, art, ');
    await press('Save changes');
    expect(heading()).toBe('No changes to save');
    expect(count('SOLID_SAVE_UPDATE')).toBe(0);
  });

  it('never overwrites what was typed before it was found, and offers the saved one', async () => {
    await show(false);
    type('title', 'Typed first');
    await settle();
    expect(values()).toEqual(['Typed first', 'Stored', 'My note', 'art, later']);
    await expectAccessible(document);
    await press('Load the saved one');
    expect(values()).toEqual([HTML, 'Stored', 'My note', 'art, later']);
    expect(button('Load the saved one')).toBeUndefined();
  });

  it('adds text selected on the page to the note that is there', async () => {
    draft.note = '“Quote”';
    await show();
    expect(field('note').value).toBe('My note\n\n“Quote”');
    await press('Save changes');
    expect(last('SOLID_SAVE_UPDATE')).toMatchObject({ changes: { note: 'My note\n\n“Quote”' } });
  });

  it('uses the selection as the first note on a bookmark', async () => {
    draft.note = '“Quote”';
    answers.SOLID_SAVE_CHECK = found({ note: '' });
    await show();
    expect(field('note').value).toBe('“Quote”');
    await press('Save changes');
    expect(last('SOLID_SAVE_UPDATE')).toMatchObject({ changes: { note: '“Quote”' } });
  });

  it.each([
    [{ description: 'Newer' }, 'The newest version is loaded, with your changes kept.'],
    [{ note: 'New note', title: 'New title' }, 'your own title and note would replace'],
  ] as const)('explains which edits overlap a newer bookmark version: %s', async (newer, words) => {
    await show();
    type('title', 'My title');
    type('note', 'My changes');
    answers.SOLID_SAVE_UPDATE = { changed: true };
    answers.SOLID_SAVE_CHECK = found({ etag: '"2"', ...newer });
    await press('Save changes');
    expect(alertText()).toContain(words);
    expect(field('title').value).toBe('My title');
    expect(field('note').value).toBe('My changes');
  });

  it('loads the newest version when it changed elsewhere, and keeps what was typed', async () => {
    await show();
    type('title', 'Better');
    answers.SOLID_SAVE_UPDATE = { error: 'x', changed: true };
    answers.SOLID_SAVE_CHECK = found({ etag: '"2"', title: 'Theirs', note: 'Newer' });
    await press('Save changes');
    expect(alertText()).toContain('changed somewhere else, so your changes aren’t saved yet');
    expect(alertText()).toContain('your own title would replace what it says now');
    expect(values()).toEqual(['Better', 'Stored', 'Newer', 'art, later']);
    expect(document.activeElement).toBe(button('Save changes'));
    await expectAccessible(document);
    answers.SOLID_SAVE_UPDATE = { ok: true };
    await press('Save changes');
    expect(last('SOLID_SAVE_UPDATE')).toMatchObject({
      bookmark: { etag: '"2"' },
      changes: { title: 'Better' },
    });
    expect(heading()).toBe('Changes saved');
  });

  it('can be saved again when it was deleted elsewhere', async () => {
    await show();
    type('title', 'Better');
    answers.SOLID_SAVE_UPDATE = { error: 'x', changed: true };
    answers.SOLID_SAVE_CHECK = { ok: true, checked: true };
    await press('Save changes');
    expect(heading()).toBe('Save this page');
    expect(alertText()).toContain('no longer in your pod');
    expect(values()).toEqual(['Better', 'By the page', '', 'inbox']);
    await press('Save bookmark');
    expect(last('SOLID_SAVE_COMMIT')).toMatchObject({ item: { title: 'Better' } });
  });

  it.each([
    ['arrived', { title: 'Better', etag: '"2"' }, 'Changes saved'],
    ['did not', {}, 'Edit bookmark'],
  ])('looks when the answer is lost: the change %s', async (_name, now, text) => {
    await show();
    type('title', 'Better');
    answers.SOLID_SAVE_UPDATE = { error: 'x', unconfirmed: true };
    answers.SOLID_SAVE_CHECK = found(now);
    await press('Save changes');
    expect(heading()).toBe(text);
    if (text === 'Edit bookmark') {
      expect(alertText()).toContain('couldn’t confirm');
      expect(field('title').value).toBe('Better');
    }
  });

  it('signs in again and carries on with the same change', async () => {
    await show();
    type('title', 'Better');
    answers.SOLID_SAVE_UPDATE = { error: 'That account is signed out.', signedOut: true };
    await press('Save changes');
    expect(document.activeElement).toBe(button('Sign in and save'));
    answers.SOLID_SAVE_UPDATE = { ok: true };
    await press('Sign in and save');
    expect(heading()).toBe('Changes saved');
    expect(count('SOLID_SAVE_UPDATE')).toBe(2);
    expect(last('SOLID_SIGN_IN')).toMatchObject({
      next: { typed: { bookmark, values: { bookmark: { title: 'Better' } } } },
    });
  });

  it.each([
    undefined,
    account('2').webId,
  ])('waits for the original account before sending any edits after sign-in as %s', async (webId) => {
    await show();
    type('note', 'My changes');
    answers.SOLID_SAVE_UPDATE = { error: 'That account is signed out.', signedOut: true };
    await press('Save changes');
    answers.SOLID_SIGN_IN = { ok: true, webId };
    await press('Sign in and save');
    expect(count('SOLID_SAVE_UPDATE')).toBe(1);
    expect(count('SOLID_SAVE_COMMIT')).toBe(0);
    expect(alertText()).toContain('account you started saving with');
    expect(field('note').value).toBe('My changes');
    expect(document.activeElement).toBe(button('Sign in and save'));
  });

  it('resumes an interrupted edit against its original version while checking the pod', async () => {
    answers.typed = {
      kind: 'bookmark',
      bookmark,
      values: { bookmark: { title: 'Better', description: 'Stored', note: 'My note' } },
    };
    answers.SOLID_SAVE_CHECK = { error: 'Can’t check right now.' };
    await show();
    expect(heading()).toBe('Edit bookmark');
    await press('Save changes');
    expect(last('SOLID_SAVE_UPDATE')).toEqual({
      type: 'SOLID_SAVE_UPDATE',
      profileId: '1',
      bookmark: { url: bookmark.url, etag: '"1"' },
      changes: { title: 'Better' },
    });
    expect(count('SOLID_SAVE_COMMIT')).toBe(0);
  });

  it('brings in newer fields after sign-in and asks before replacing a conflicting one', async () => {
    answers.typed = {
      kind: 'bookmark',
      bookmark,
      values: { bookmark: { title: 'Better', description: 'Stored', note: 'My note' } },
    };
    answers.SOLID_SAVE_CHECK = found({ etag: '"2"', title: 'Other', note: 'New note' });
    await show();
    expect(values()).toEqual(['Better', 'Stored', 'New note', 'art, later']);
    expect(alertText()).toContain('your own title');
    expect(count('SOLID_SAVE_UPDATE')).toBe(0);
    await press('Save changes');
    expect(last('SOLID_SAVE_UPDATE')).toMatchObject({
      bookmark: { etag: '"2"' },
      changes: { title: 'Better' },
    });
  });

  it('keeps the version and all edits for recovery, with an honest warning if it cannot', async () => {
    Object.assign(chrome.runtime, { getContexts: vi.fn() });
    await show();
    expect(count('SOLID_SAVE_LOCAL_DRAFT')).toBe(0);
    answers.SOLID_SAVE_LOCAL_DRAFT = { error: 'Storage full' };
    type('note', 'Unfinished note');
    await settle();
    expect(field('note').value).toBe('Unfinished note');
    expect(root.textContent).toContain('Keep this form open');
    expect(last('SOLID_SAVE_LOCAL_DRAFT')).toMatchObject({
      form: {
        profileId: '1',
        webId: account('1').webId,
        draft,
        typed: { kind: 'bookmark', bookmark, values: { bookmark: { note: 'Unfinished note' } } },
      },
    });
    answers.SOLID_SAVE_LOCAL_DRAFT = { ok: true };
    type('title', 'Final title');
    await settle();
    expect(root.textContent).not.toContain('Keep this form open');
    expect(last('SOLID_SAVE_LOCAL_DRAFT')).toMatchObject({
      form: { typed: { values: { bookmark: { note: 'Unfinished note', title: 'Final title' } } } },
    });
    expect(count('SOLID_SAVE_UPDATE')).toBe(0);
    expect(count('SOLID_SAVE_COMMIT')).toBe(0);
  });

  it('ends an open form only when its own account explicitly leaves', async () => {
    const addListener = vi.fn();
    const removeListener = vi.fn();
    Object.assign(chrome.runtime, { onMessage: { addListener, removeListener } });
    accounts = [account('1'), account('2')];
    const form = mountSaveForm(root, { onSignedOut: vi.fn() });
    await form.load({ tabId: 1 });
    await settle();
    type('note', 'Private draft');
    const notify = addListener.mock.calls[0][0];
    notify({ type: 'SOLID_STATE_CHANGED', webId: null });
    notify({ type: 'SOLID_SAVE_CLEARED', profileId: '2' });
    expect(field('note').value).toBe('Private draft');
    expect(root.querySelector('#save-account option[value="2"]')).toBeNull();
    notify({ type: 'SOLID_SAVE_CLEARED', profileId: '1' });
    expect(heading()).toBe('Signed out');
    expect(field('note')).toBeNull();
    form.dispose();
    expect(removeListener).toHaveBeenCalledWith(notify);
  });

  it('removes it, and puts it back', async () => {
    await show();
    answers.SOLID_SAVE_REMOVE = { ok: true, undoId: 'u' };
    await press('Remove bookmark');
    expect(last('SOLID_SAVE_REMOVE')).toMatchObject({ bookmark: { etag: '"1"' } });
    expect(heading()).toBe('Bookmark removed');
    expect(document.activeElement).toBe(root.querySelector('h2'));
    await expectAccessible(document);
    answers.SOLID_SAVE_UNDO = { error: 'Your pod is busy.' };
    await press('Undo');
    expect(alertText()).toBe('Your pod is busy.');
    answers.SOLID_SAVE_UNDO = { ok: true };
    await press('Undo');
    expect(last('SOLID_SAVE_UNDO')).toEqual({ type: 'SOLID_SAVE_UNDO', undoId: 'u' });
    expect(heading()).toBe('Bookmark is back');
    await press('Back to the form');
    expect(heading()).toBe('Edit bookmark');
  });

  it('does not remove a version the person has not seen', async () => {
    await show();
    answers.SOLID_SAVE_REMOVE = { error: 'x', changed: true };
    answers.SOLID_SAVE_CHECK = found({ etag: '"2"', title: 'Theirs' });
    await press('Remove bookmark');
    expect(alertText()).toContain('changed somewhere else, so it wasn’t removed');
    expect(field('title').value).toBe('Theirs');
  });

  it.each([
    'changed',
    'unconfirmed',
  ])('never takes a missing page match as proof that a %s deletion succeeded', async (reason) => {
    await show();
    type('note', 'My edits');
    answers.SOLID_SAVE_REMOVE = { error: 'x', [reason]: true, undoId: 'copy' };
    // A concurrent edit of the page URL also removes it from these results.
    answers.SOLID_SAVE_CHECK = { ok: true, checked: true };
    await press('Remove bookmark');
    expect(heading()).not.toBe('Bookmark removed');
    expect(field('note').value).toBe('My edits');
    expect(alertText()).toContain(reason === 'changed' ? 'changed' : 'couldn’t confirm');
    if (reason === 'unconfirmed') expect(document.activeElement).toBe(button('Undo'));
  });

  it('keeps Undo and unsaved edits when neither removal nor its check got an answer', async () => {
    await show();
    type('note', 'This is still mine');
    answers.SOLID_SAVE_REMOVE = { error: 'No reply', unconfirmed: true, undoId: 'copy' };
    answers.SOLID_SAVE_CHECK = { ok: true, unreachable: true };
    await press('Remove bookmark');
    expect(alertText()).toContain('couldn’t confirm the removal');
    expect(document.activeElement).toBe(button('Undo'));
    expect(field('note').value).toBe('This is still mine');
    answers.SOLID_SAVE_UNDO = { error: 'The pod didn’t answer.' };
    await press('Undo');
    expect(alertText()).toBe('The pod didn’t answer.');
    expect(document.activeElement).toBe(button('Undo'));
    answers.SOLID_SAVE_UNDO = { ok: true };
    await press('Undo');
    expect(last('SOLID_SAVE_UNDO')).toEqual({ type: 'SOLID_SAVE_UNDO', undoId: 'copy' });
    expect(heading()).toBe('Bookmark is back');
    answers.SOLID_SAVE_CHECK = found({ etag: '"2"' });
    await press('Back to the form');
    expect(field('note').value).toBe('This is still mine');
    expect(button('Undo')).toBeUndefined();
  });

  it('takes nothing of one account’s bookmark to another account', async () => {
    accounts = [account('1'), account('2')];
    answers.SOLID_SAVE_CHECK = (message: { profileId: string }) =>
      message.profileId === '1' ? found() : { ok: true, checked: true };
    await show();
    type('title', 'Typed');
    type('account', '2');
    expect(heading()).toBe('Save this page');
    expect(values()).toEqual(['Typed', 'By the page', '', 'inbox']);
    await settle();
    expect(root.querySelector('.save-tags')?.textContent).toBe('');
  });

  it('keeps text entered from scratch on a new bookmark when the account changes', async () => {
    accounts = [account('1'), account('2')];
    answers.SOLID_SAVE_CHECK = { checked: true };
    await show();
    type('note', 'New thoughts');
    type('account', '2');
    expect(field('account').value).toBe('2');
    expect(field('note').value).toBe('New thoughts');
    expect(root.querySelector('dialog')).toBeNull();
  });

  it('can move an edit when its only prefilled text came from the page', async () => {
    accounts = [account('1'), account('2')];
    answers.SOLID_SAVE_CHECK = found({ description: 'By the page', note: '' });
    await show();
    type('note', 'New thoughts');
    type('description', 'By the page and me');
    type('account', '2');
    expect(field('account').value).toBe('2');
    expect(field('note').value).toBe('New thoughts');
    expect(field('description').value).toBe('By the page and me');
    expect(root.querySelector('dialog')).toBeNull();
  });

  describe('changing the destination of a bookmark edit', () => {
    beforeEach(() => {
      // jsdom has no native modal. Chromium also checks Escape and focus return.
      HTMLDialogElement.prototype.showModal = function () {
        this.open = true;
      };
      HTMLDialogElement.prototype.close = function (value = '') {
        this.returnValue = value;
        this.open = false;
        this.dispatchEvent(new Event('close'));
      };
      accounts = [account('1'), account('2')];
      answers.SOLID_SAVE_CHECK = (message: { profileId: string }) =>
        message.profileId === '1' ? found() : { ok: true, checked: true };
    });

    it.each([
      ['note', 'My note with an extra line'],
      ['tags', 'art, later, new'],
      ['description', 'Stored details'],
      ['title', `${HTML} with more`],
      ['title', HTML.slice(1)],
      ['title', HTML.replace('src=x', 'src=y')],
    ])('asks before taking the edited %s to another pod', async (name, value) => {
      await show();
      type(name, value);
      const original = values();
      type('account', '2');
      expect(root.querySelector('dialog')?.open).toBe(true);
      expect(document.activeElement).toBe(button('Keep editing here'));
      expect(field('account').value).toBe('1');
      expect(count('SOLID_SAVE_CHECK')).toBe(1);
      await press('Keep editing here');
      expect(document.activeElement).toBe(field('account'));
      expect(heading()).toBe('Edit bookmark');
      expect(values()).toEqual(original);
      type('account', '2');
      await press('Take my edits');
      expect(field('account').value).toBe('2');
      expect(document.activeElement).toBe(field('account'));
      expect(heading()).toBe('Save this page');
      expect(field(name).value).toBe(value);
      expect(count('SOLID_SAVE_COMMIT')).toBe(0);
      expect(count('SOLID_SAVE_UPDATE')).toBe(0);
    });

    it('keeps the original edit when the proposed destination signs out', async () => {
      const addListener = vi.fn();
      Object.assign(chrome.runtime, { onMessage: { addListener, removeListener: vi.fn() } });
      await show();
      type('note', 'My note with an extra line');
      type('account', '2');
      addListener.mock.calls[0][0]({ type: 'SOLID_SAVE_CLEARED', profileId: '2' });
      expect(root.querySelector('dialog')).toBeNull();
      expect(field('account').value).toBe('1');
      expect(field('note').value).toBe('My note with an extra line');
      expect(count('SOLID_SAVE_CHECK')).toBe(1);
    });

    const editTitle = (value: string, inputType: string, data: string | null = null) => {
      const title = field('title');
      title.value = value;
      title.dispatchEvent(new InputEvent('input', { inputType, data }));
    };

    const reopen = async () => {
      const saved = last('SOLID_SAVE_LOCAL_DRAFT');
      if (saved?.type !== 'SOLID_SAVE_LOCAL_DRAFT' || !saved.form)
        throw new Error('Missing recovery copy');
      answers.typed = structuredClone(saved.form.typed);
      mounted?.dispose();
      await show();
    };

    it.each([
      'deleted',
      'cleared',
    ])('asks before moving a recovered edit after its source was %s', async (how) => {
      Object.assign(chrome.runtime, { getContexts: vi.fn() });
      await show();
      type('note', 'My note with an edit');
      answers.SOLID_SAVE_UPDATE = { changed: true };
      answers.SOLID_SAVE_CHECK =
        how === 'deleted' ? { checked: true } : found({ note: '', etag: '"2"' });
      await press('Save changes');
      type('note', 'My note with an edit and another line');
      await reopen();
      expect(field('note').value).toBe('My note with an edit and another line');
      type('account', '2');
      expect(root.querySelector('dialog')?.open).toBe(true);
      expect(field('account').value).toBe('1');
      await press('Keep editing here');
      expect(field('note').value).toBe('My note with an edit and another line');
      expect(count('SOLID_SAVE_COMMIT')).toBe(0);
    });

    it('does not warn about a recovered title typed from scratch', async () => {
      Object.assign(chrome.runtime, { getContexts: vi.fn() });
      await show();
      editTitle('Replacement', 'insertText', 'Replacement');
      await reopen();
      type('account', '2');
      expect(root.querySelector('dialog')).toBeNull();
      expect(field('account').value).toBe('2');
      expect(field('title').value).toBe('Replacement');
    });

    it.each([
      '',
      'Replacement',
    ])('checks the account again after undoing a title replacement with "%s"', async (replacement) => {
      await show();
      editTitle(replacement, replacement ? 'insertText' : 'deleteContentBackward', replacement);
      editTitle(HTML, 'historyUndo');
      editTitle(HTML.slice(0, -1), 'deleteContentBackward');
      type('account', '2');
      expect(root.querySelector('dialog')?.open).toBe(true);
      expect(field('account').value).toBe('1');
      expect(count('SOLID_SAVE_CHECK')).toBe(1);
      await press('Keep editing here');
      expect(field('title').value).toBe(HTML.slice(0, -1));
    });

    it('recognises a new title typed over a selection even if the first letter was in the old title', async () => {
      await show();
      editTitle('a', 'insertText', 'a');
      editTitle('ab', 'insertText', 'b');
      type('account', '2');
      expect(root.querySelector('dialog')).toBeNull();
      expect(field('account').value).toBe('2');
      expect(field('title').value).toBe('ab');
    });

    it.each([
      'deleted',
      'cleared',
    ])('keeps the origin of an edited private note when the stored one is %s', async (how) => {
      await show();
      type('note', 'My note with my edit');
      answers.SOLID_SAVE_UPDATE = { changed: true };
      answers.SOLID_SAVE_CHECK =
        how === 'deleted' ? { checked: true } : found({ note: '', etag: '"2"' });
      await press('Save changes');
      expect(field('note').value).toBe('My note with my edit');
      type('account', '2');
      expect(root.querySelector('dialog')?.open).toBe(true);
      expect(field('account').value).toBe('1');
      await press('Keep editing here');
      expect(field('note').value).toBe('My note with my edit');
    });
  });

  it('takes the note it added selected text to back out for another account too', async () => {
    accounts = [account('1'), account('2')];
    draft.note = '“Quote”';
    answers.SOLID_SAVE_CHECK = (message: { profileId: string }) =>
      message.profileId === '1' ? found() : { ok: true, checked: true };
    await show();
    type('account', '2');
    expect(field('note').value).toBe('“Quote”');
  });

  it('goes back to the saved bookmark after a change, with nothing left to choose', async () => {
    await show();
    type('title', 'Better');
    await press('Save changes');
    answers.SOLID_SAVE_CHECK = found({ etag: '"2"', title: 'Better' });
    await press('Back to the form');
    expect(heading()).toBe('Edit bookmark');
    expect(button('Load the saved one')).toBeUndefined();
    await press('Save changes');
    expect(heading()).toBe('No changes to save');
  });

  it('keeps the focus on the button the person was on when it is found', async () => {
    await show(false);
    button('Save bookmark')?.focus();
    await settle();
    expect(document.activeElement).toBe(button('Save changes'));
  });
});

it.each([
  ['recipe', { recipe: { name: 'Beans', ingredients: [], instructions: [] } }],
  ['event', { event: { name: 'Orchestra', allDay: true, start: '2027-03-04' } }],
])('opens a saved %s itself, and a second copy takes its own press', async (kind, extra) => {
  Object.assign(draft, extra);
  const openUrl = `https://solid-suite.vercel.app/x?${kind}=1`;
  answers.SOLID_SAVE_CHECK = { ok: true, saved: { openUrl } };
  answers.SOLID_SAVE_COMMIT = { ok: true, openUrl };
  await show();
  const [open, copy] = root.querySelectorAll<HTMLElement>('.save-bar .save-actions > *');
  expect(open.matches('a.primary')).toBe(true);
  expect(open.textContent).toBe(`Open ${kind}`);
  expect(open.getAttribute('href')).toBe(openUrl);
  expect(copy.className).toBe('secondary');
  // Enter in a field submits only through a submit button.
  expect(root.querySelector('form [type=submit]')).toBeNull();
  await expectAccessible(document);
  await press('Save another copy');
  expect(count('SOLID_SAVE_COMMIT')).toBe(1);
});

describe('tags the person uses', () => {
  const offered = () =>
    [...root.querySelectorAll('.save-tags button')].map(({ textContent }) => textContent);
  beforeEach(() => {
    answers.SOLID_SAVE_CHECK = { ok: true, checked: true, tags: ['reading', 'later', HTML] };
  });

  it('offers them while typing, and goes on after one is chosen', async () => {
    await show();
    expect(offered()).toEqual(['reading', 'later', HTML]);
    expect(root.querySelector('img')).toBeNull();
    await expectAccessible(document);
    type('tags', 'inbox, lat');
    expect(offered()).toEqual(['later']);
    await press('later');
    expect(field('tags').value).toBe('inbox, later, ');
    expect(document.activeElement).toBe(field('tags'));
    expect(offered()).toEqual(['reading', HTML]);
    await press('Save bookmark');
    expect(last('SOLID_SAVE_COMMIT')).toMatchObject({ item: { tags: 'inbox, later, ' } });
  });

  it('joins the tags that were filled in', async () => {
    await show();
    await press('reading');
    expect(field('tags').value).toBe('inbox, reading, ');
  });
});
