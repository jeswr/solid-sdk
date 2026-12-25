// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
/** The save form on a page that is already in the pod. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSaveForm } from '../src/save/save-form';
import type { SaveCheckResponse, SavedBookmark, SaveRequest } from '../src/shared/save';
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
let sent: SaveRequest[];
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
  answers = { SOLID_SAVE_CHECK: found(), SOLID_SAVE_CALENDARS: { ok: true, calendars: [] } };
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: (message: SaveRequest, reply: (value: unknown) => void) => {
        sent.push(message);
        if (message.type === 'SOLID_SAVE_DRAFT')
          reply({
            ok: true,
            draft,
            accounts,
            profileId: '1',
            defaults: { suggest: true, tags: 'inbox' },
          });
        else {
          const answer = answers[message.type];
          reply(typeof answer === 'function' ? answer(message) : (answer ?? { ok: true }));
        }
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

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
  await mountSaveForm(root, { onSignedOut: () => {} }).load({ tabId: 1 });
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
