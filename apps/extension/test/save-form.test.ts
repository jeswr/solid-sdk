// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
/** The two forms a person sees. Text from a page or a provider is only ever text. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSignInForm } from '../src/popup/sign-in-form';
import { mountSaveForm } from '../src/save/save-form';
import type { SaveCommitResponse, SaveDraftResponse, SaveRequest } from '../src/shared/save';
import { expectAccessible } from './permission-a11y';

const HTML = '<img src=x onerror=alert(1)>';
const account = (id: string, label = 'Alex') => ({ id, label, host: 'pod.example' });
let root: HTMLElement;
let draft: SaveDraftResponse;
let committed: SaveCommitResponse;
let already: object;
let sent: SaveRequest[];

beforeEach(() => {
  document.title = 'Solid';
  document.documentElement.lang = 'en';
  document.body.innerHTML = '<main><div id="root"></div></main>';
  root = document.getElementById('root') as HTMLElement;
  sent = [];
  already = {};
  committed = { ok: true, openUrl: 'https://solid-suite.vercel.app/bookmarks', undoId: 'u' };
  draft = {
    ok: true,
    accounts: [account('1')],
    profileId: '1',
    defaults: { suggest: true, tags: 'later' },
    draft: { url: 'https://a.example/x', title: HTML, description: HTML, note: '' },
  };
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: (message: SaveRequest, reply: (value: unknown) => void) => {
        sent.push(message);
        if (message.type === 'SOLID_SAVE_DRAFT') reply(draft);
        else if (message.type === 'SOLID_SAVE_CHECK') reply({ ok: true, ...already });
        else if (message.type === 'SOLID_SAVE_COMMIT') reply(committed);
        else reply({ ok: true });
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const field = (name: string) => root.querySelector(`#save-${name}`) as HTMLInputElement;
const submit = async () => {
  root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
};
async function show(options = {}) {
  const form = mountSaveForm(root, { onSignedOut: (el) => el.replaceChildren('out'), ...options });
  await form.load({ tabId: 1 });
  await settle();
  return form;
}
const commits = () => sent.filter(({ type }) => type === 'SOLID_SAVE_COMMIT');

describe('the save form', () => {
  it('shows the page’s words as words, and saves only when asked', async () => {
    await show();
    expect(field('title').value).toBe(HTML);
    expect(root.querySelector('img, script')).toBeNull();
    expect(field('tags').value).toBe('later');
    expect(root.textContent).toContain('Saves to Alex (pod.example). Only you can see it.');
    expect(commits()).toEqual([]);
    await expectAccessible(document);
    await submit();
    expect(commits()).toEqual([
      {
        type: 'SOLID_SAVE_COMMIT',
        profileId: '1',
        item: {
          kind: 'bookmark',
          url: 'https://a.example/x',
          title: HTML,
          description: HTML,
          note: '',
          tags: 'later',
        },
      },
    ]);
    expect(root.querySelector('h2')?.textContent).toBe('Saved to your bookmarks');
    expect(document.activeElement).toBe(root.querySelector('h2'));
    expect(root.querySelector('img')).toBeNull();
    await expectAccessible(document);
  });

  it('undoes, and lets the person go back to the form', async () => {
    await show();
    await submit();
    const button = (name: string) =>
      [...root.querySelectorAll('button')].find(({ textContent }) => textContent === name);
    button('Undo')?.click();
    await settle();
    expect(root.querySelector('h2')?.textContent).toBe('Removed from your pod');
    button('Back to the form')?.click();
    expect(field('title').value).toBe(HTML);
  });

  it('offers no undo when the pod gave no version', async () => {
    committed = { ok: true, openUrl: 'https://solid-suite.vercel.app/bookmarks' };
    await show();
    await submit();
    expect(root.textContent).toContain('Saved to your bookmarks');
    expect(root.textContent).not.toContain('Undo');
  });

  it('leads with the recipe, keeps a bookmark one choice away', async () => {
    draft = {
      ...draft,
      draft: {
        ...(draft.draft as NonNullable<typeof draft.draft>),
        recipe: {
          name: 'Beans',
          ingredients: [HTML],
          instructions: ['Heat.'],
          keywords: ['quick'],
        },
      },
    };
    await show();
    expect(root.querySelector('[type=submit]')?.textContent).toBe('Save recipe');
    expect(field('tags').value).toBe('quick, later');
    expect(root.textContent).toContain(`1 ingredient, 1 step`);
    expect(root.querySelector('img')).toBeNull();
    await expectAccessible(document);
    const other = root.querySelector('input[value=bookmark]') as HTMLInputElement;
    other.checked = true;
    other.dispatchEvent(new Event('change'));
    expect(root.querySelector('[type=submit]')?.textContent).toBe('Save bookmark');
  });

  it('says when it is already saved but never stops another save', async () => {
    already = {
      saved: {
        openUrl: 'https://solid-suite.vercel.app/bookmarks',
        savedAt: '2026-01-02T00:00:00Z',
      },
    };
    await show();
    expect(root.querySelector('[role=status]')?.textContent).toContain('You already saved this on');
    expect(root.querySelector('[type=submit]')?.textContent).toBe('Save another copy');
    await submit();
    expect(commits()).toHaveLength(1);
  });

  it('keeps what was typed when a save fails, and sends to the chosen account', async () => {
    committed = { error: 'Your pod is full.' };
    draft = { ...draft, accounts: [account('1'), account('2', 'Work')] };
    await show();
    const select = field('account') as unknown as HTMLSelectElement;
    select.value = '2';
    select.dispatchEvent(new Event('change'));
    field('title').value = 'Mine';
    field('title').dispatchEvent(new Event('input'));
    await submit();
    expect(root.querySelector('[role=alert]')?.textContent).toBe('Your pod is full.');
    expect(field('title').value).toBe('Mine');
    expect(commits()[0]).toMatchObject({ profileId: '2', item: { title: 'Mine' } });
  });

  it('explains a page it cannot save, and hands over when nobody is signed in', async () => {
    draft = { error: 'Only web pages can be saved.' };
    await show();
    expect(root.textContent).toContain('Only web pages can be saved.');
    draft = {
      ok: true,
      accounts: [],
      profileId: null,
      draft: { url: 'https://a.example/', title: '', description: '', note: '' },
    };
    await show();
    expect(root.textContent).toBe('out');
  });
});

describe('the sign-in form', () => {
  const mount = (reply: object) => {
    const signIn = vi.fn(async (_address: string) => reply);
    const done = vi.fn();
    return { signIn, done, form: mountSignInForm(root, done, signIn) };
  };
  it('signs in with a provider in one press', async () => {
    const { signIn, done } = mount({ ok: true });
    root.querySelector<HTMLButtonElement>('[data-provider="https://solidcommunity.net/"]')?.click();
    await settle();
    expect(signIn).toHaveBeenCalledWith('https://solidcommunity.net/');
    expect(done).toHaveBeenCalledOnce();
    await expectAccessible(document);
  });
  it('takes a typed address, asks for one when empty, and shows why it failed', async () => {
    const { signIn, done } = mount({ error: 'No provider there.' });
    const input = root.querySelector('input') as HTMLInputElement;
    await submit();
    expect(signIn).not.toHaveBeenCalled();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Enter your provider');
    expect(document.activeElement).toBe(input);
    input.value = ' pods.example ';
    await submit();
    expect(signIn).toHaveBeenCalledWith('pods.example');
    expect(root.querySelector('[role=alert]')?.textContent).toBe('No provider there.');
    expect(input.value).toBe(' pods.example ');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(done).not.toHaveBeenCalled();
  });
  it('lists accounts used before by name, as text', async () => {
    const { signIn, form } = mount({ ok: true });
    form.setRecent([
      { webId: 'https://b.example/#me', name: HTML, photoUrl: 'https://t.example/p' },
    ]);
    expect(root.querySelector('img')).toBeNull();
    root.querySelector<HTMLButtonElement>('#sign-in-recent button')?.click();
    await settle();
    expect(signIn).toHaveBeenCalledWith('https://b.example/#me');
  });
});
