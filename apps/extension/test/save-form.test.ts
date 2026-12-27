// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** The two forms a person sees. Text from a page or a provider is only ever text. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSignInForm } from '../src/popup/sign-in-form';
import { mountSaveForm } from '../src/save/save-form';
import type { SignInRequest } from '../src/shared/messages';
import type {
  SaveCalendarsResponse,
  SaveCheckResponse,
  SaveCommitResponse,
  SaveDraftResponse,
  SaveRequest,
} from '../src/shared/save';
import { expectAccessible } from './permission-a11y';

const HTML = '<img src=x onerror=alert(1)>';
const account = (id: string, label = 'Alex') => ({
  id,
  label,
  webId: `https://pod.example/${id}#me`,
  host: 'pod.example',
});
let root: HTMLElement;
let draft: SaveDraftResponse;
let committed: SaveCommitResponse;
let already: SaveCheckResponse;
let calendars: SaveCalendarsResponse;
let sent: (SaveRequest | SignInRequest)[];

beforeEach(() => {
  document.title = 'Solid';
  document.documentElement.lang = 'en';
  document.body.innerHTML = '<main><div id="root"></div></main>';
  root = document.getElementById('root') as HTMLElement;
  sent = [];
  already = {};
  calendars = { ok: true, calendars: [] };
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
      sendMessage: (message: SaveRequest | SignInRequest, reply: (value: unknown) => void) => {
        sent.push(message);
        if (message.type === 'SOLID_SAVE_DRAFT') reply(draft);
        else if (message.type === 'SOLID_SAVE_CHECK') reply({ ok: true, ...already });
        else if (message.type === 'SOLID_SAVE_CALENDARS') reply(calendars);
        else if (message.type === 'SOLID_SAVE_COMMIT') reply(committed);
        else if (message.type === 'SOLID_SIGN_IN') reply({ ok: true, webId: account('1').webId });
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
const type = (name: string, value: string) => {
  field(name).value = value;
  field(name).dispatchEvent(new Event(field(name).matches('select') ? 'change' : 'input'));
};
const press = async (name: string) => {
  [...root.querySelectorAll('button')].find(({ textContent }) => textContent === name)?.click();
  await settle();
};
const alertText = () =>
  [...root.querySelectorAll('[role=alert]')].map(({ textContent }) => textContent).join('');
const calendar = (title: string, audience: 'private' | 'unknown' | 'shared' | 'public') => ({
  url: `https://pod.example/calendar/${title}.ttl`,
  title,
  audience,
});
const eventDraft = () => {
  draft = {
    ...draft,
    draft: {
      ...(draft.draft as NonNullable<typeof draft.draft>),
      event: { name: 'Orchestra', allDay: true, start: '2027-03-04' },
    },
  };
};
const commits = () => sent.filter((message) => message.type === 'SOLID_SAVE_COMMIT');

describe('the save form', () => {
  it('keeps a changed form through account updates until the result or sign-out', async () => {
    const form = await show();
    expect(form.inProgress()).toBe(false);
    type('title', 'What I typed');
    expect(form.inProgress()).toBe(true);
    committed = { error: 'We couldn’t save this.' };
    await submit();
    expect(form.inProgress()).toBe(true);
    committed = { ok: true, openUrl: 'https://suite.example/bookmarks' };
    await submit();
    expect(form.inProgress()).toBe(false);
    await form.load({ tabId: 1 });
    type('note', 'Another change');
    expect(form.inProgress()).toBe(true);
    form.clear();
    expect(form.inProgress()).toBe(false);
  });
  it.each([
    ['offline', 'You’re offline. We’ll save this when you’re back.'],
    ['provider', 'Your save was added to the waiting list.'],
    ['reconnecting', 'You’re back online. We’ll try to save this now.'],
    ['unreachable', 'Your pod didn’t answer. We’ll save this when it does.'],
  ] as const)('says that a save waits when %s', async (waiting, words) => {
    committed = { ok: true, waiting };
    await show();
    await submit();
    const heading = root.querySelector('h2');
    expect(heading?.textContent).toBe(words);
    expect(document.activeElement).toBe(heading);
    expect(root.querySelector('img')).toBeNull();
    await expectAccessible(document);
  });
  it.each([
    'bookmark',
    'event',
  ])('resumes the blocked %s checks without replacing typed text or submitting', async (kind) => {
    const listener = vi.fn();
    Object.assign(chrome.runtime, { onMessage: { addListener: listener } });
    const paused = {
      error: 'We couldn’t reach your sign-in provider. We’ll try again automatically.',
      providerUnavailable: true,
    };
    already = paused;
    if (kind === 'event') {
      eventDraft();
      calendars = paused;
    }
    await show();
    const title = field('title');
    type('title', 'Keep these words');
    title.focus();
    expect(root.textContent).toContain('sign-in provider');
    const submit = () => root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(submit().disabled).toBe(kind === 'event');
    already = { checked: true };
    calendars = { calendars: [calendar('Mine', 'private')] };
    const changed = () =>
      listener.mock.calls[0][0]({ type: 'SOLID_STATE_CHANGED', webId: account('1').webId });
    changed();
    await settle();
    expect(root.textContent).not.toContain('sign-in provider');
    expect(submit().disabled).toBe(false);
    expect(document.activeElement).toBe(title);
    expect(title.value).toBe('Keep these words');
    changed();
    await settle();
    expect(sent.filter(({ type }) => type === 'SOLID_SAVE_CHECK')).toHaveLength(2);
    expect(sent.filter(({ type }) => type === 'SOLID_SAVE_CALENDARS')).toHaveLength(
      kind === 'event' ? 2 : 0,
    );
    expect(commits()).toHaveLength(0);
  });
  it('shows the page’s words as words, and saves only when asked', async () => {
    await show();
    expect(field('title').value).toBe(HTML);
    expect(root.querySelector('img, script')).toBeNull();
    expect(field('tags').value).toBe('later');
    expect(root.textContent).toContain(
      'Saves to the pod of Alex (pod.example). Only you can see it.',
    );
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

  // The save window had no way to sign in again, so everything typed was lost.
  it('signs in again from the form and carries on with the same save', async () => {
    committed = { error: 'That account is signed out.', signedOut: true };
    await show();
    type('title', 'Mine');
    await submit();
    const signIn = [...root.querySelectorAll('button')].find(
      ({ textContent }) => textContent === 'Sign in and save',
    );
    expect(document.activeElement).toBe(signIn);
    await expectAccessible(document);
    committed = { ok: true, openUrl: 'https://solid-suite.vercel.app/bookmarks' };
    await press('Sign in and save');
    expect(sent).toContainEqual({
      type: 'SOLID_SIGN_IN',
      address: 'https://pod.example/1#me',
      account: true,
      // The provider's window can close this one, so what was typed goes along.
      next: {
        save: 'typed',
        draft: draft.draft,
        typed: {
          kind: 'bookmark',
          values: expect.objectContaining({ bookmark: expect.objectContaining({ title: 'Mine' }) }),
        },
      },
    });
    expect(commits()).toHaveLength(2);
    expect(commits()[1]).toMatchObject({ profileId: '1', item: { title: 'Mine' } });
    expect(root.textContent).toContain('Saved to your bookmarks');
  });

  it('keeps the form usable when the worker stops answering during a save', async () => {
    await show();
    type('title', 'My changes');
    const { sendMessage } = chrome.runtime;
    chrome.runtime.sendMessage = () => {
      throw new Error('Extension context invalidated');
    };
    await submit();
    expect(alertText()).toContain('can’t confirm the save');
    expect(field('title').value).toBe('My changes');
    expect(field('title').disabled).toBe(false);
    chrome.runtime.sendMessage = sendMessage;
    await submit();
    expect(commits()[0]).toMatchObject({ item: { title: 'My changes' } });
  });

  it('stays on the form if the sign-in request could not leave it', async () => {
    committed = { error: 'That account is signed out.', signedOut: true };
    await show();
    type('title', 'My changes');
    await submit();
    chrome.runtime.sendMessage = () => {
      throw new Error('Extension context invalidated');
    };
    await press('Sign in and save');
    expect(alertText()).toContain('extension didn’t answer');
    expect(document.activeElement?.textContent).toBe('Sign in and save');
    expect(field('title').disabled).toBe(false);
    expect(field('title').value).toBe('My changes');
    expect(commits()).toHaveLength(1);
  });

  it('starts in the title, unless the person is already somewhere else', async () => {
    await show();
    expect(document.activeElement).toBe(field('title'));
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    await show();
    expect(document.activeElement).toBe(elsewhere);
  });

  // Back to the form used to start again: the first account, and the page's own words.
  it('goes back to the same account and edits after an undo', async () => {
    draft = { ...draft, accounts: [account('1'), account('2', 'Work')] };
    await show();
    type('account', '2');
    type('title', 'Mine');
    await submit();
    await press('Undo');
    await press('Back to the form');
    expect(field('account').value).toBe('2');
    expect(field('title').value).toBe('Mine');
    expect(field('title').disabled).toBe(false);
    await submit();
    expect(commits()[1]).toMatchObject({ profileId: '2', item: { title: 'Mine' } });
  });

  it('makes the person choose when only a website has vouched for an account', async () => {
    const evil = { ...account('9'), host: 'evil.example', addedByPage: true };
    draft = { ...draft, accounts: [evil], profileId: null };
    await show();
    await expectAccessible(document);
    expect(field('account').textContent).toContain('Alex (evil.example), added by a website');
    await submit();
    expect(commits()).toEqual([]);
    expect(alertText()).toBe('Choose an account.');
    expect(document.activeElement).toBe(field('account'));
    expect(root.textContent).toContain('Alex (evil.example)');
    type('account', '9');
    expect(alertText()).toBe('');
    expect(root.textContent).toContain('Saves to the pod of Alex (evil.example).');
    expect(root.textContent).toContain('A website added this account.');
    await submit();
    expect(commits()).toHaveLength(1);
  });

  it('says who can see it with several accounts too', async () => {
    draft = { ...draft, accounts: [account('1'), account('2', 'Work')] };
    await show();
    expect(root.textContent).toContain(
      'Saves to the pod of Alex (pod.example). Only you can see it.',
    );
    await submit();
    expect(root.textContent).toContain('Alex (pod.example)');
  });

  // A lost answer used to say "try again", which makes a second copy.
  it.each([
    [
      'finds it',
      { ok: true, saved: { openUrl: 'https://solid-suite.vercel.app/bookmarks' }, matches: true },
      'This save reached your pod.',
      'Save another copy',
    ],
    [
      'finds a different copy of the page',
      { ok: true, saved: { openUrl: 'https://solid-suite.vercel.app/bookmarks' } },
      'can’t confirm the save',
      'Save another copy',
    ],
    ['finds nothing', { ok: true, checked: true }, 'isn’t in your pod', 'Save bookmark'],
    ['can’t tell', { ok: true }, 'can’t confirm the save', 'Save bookmark'],
  ])('looks in the pod after an unconfirmed save, and %s', async (_name, found, text, button) => {
    already = { ok: true, checked: true };
    await show();
    // The extension's worker stopped, so nobody answers.
    const { sendMessage } = chrome.runtime;
    chrome.runtime.sendMessage = ((message: SaveRequest, reply: (value?: unknown) => void) => {
      if (message.type !== 'SOLID_SAVE_COMMIT') return sendMessage(message, reply as never);
      sent.push(message);
      already = found;
      reply();
    }) as never;
    await submit();
    expect(root.textContent).toContain(text);
    const save = root.querySelector('[type=submit]') as HTMLButtonElement;
    expect(save.textContent).toBe(button);
    expect(save.disabled).toBe(false);
    expect(sent.slice(-2).map((message) => message.type)).toEqual([
      'SOLID_SAVE_COMMIT',
      'SOLID_SAVE_CHECK',
    ]);
    expect(sent.at(-1)).toMatchObject({ verify: commits()[0].item });
    await expectAccessible(document);
  });

  it('keeps a typed note when the only bookmark found after a lost reply has other content', async () => {
    already = { ok: true, checked: true };
    await show();
    type('note', 'My note');
    already = {
      ok: true,
      saved: {
        openUrl: 'https://solid-suite.vercel.app/bookmarks',
        bookmark: {
          url: 'https://pod.example/bookmarks/other',
          etag: '"1"',
          title: 'From another tab',
          description: '',
          note: 'Other note',
          tags: [],
        },
      },
    };
    committed = { error: 'We can’t confirm the save.', unconfirmed: true };
    await submit();
    expect(root.textContent).not.toContain('reached your pod');
    expect(alertText()).toBe('We can’t confirm the save.');
    expect(field('note').value).toBe('My note');
    expect(sent.at(-1)).toMatchObject({ verify: { note: 'My note' } });
    await press('Load the saved one');
    expect(field('note').value).toBe('Other note');
  });

  it('does not credit an unconfirmed save with a copy that was there before', async () => {
    already = { ok: true, saved: { openUrl: 'https://solid-suite.vercel.app/bookmarks' } };
    committed = { error: 'We can’t confirm the save.', unconfirmed: true };
    await show();
    await submit();
    expect(root.textContent).not.toContain('reached your pod');
    expect(alertText()).toBe('We can’t confirm the save.');
  });

  it('keeps asking about a large library until it has an answer', async () => {
    const { sendMessage } = chrome.runtime;
    let asked = 0;
    chrome.runtime.sendMessage = ((message: SaveRequest, reply: (value: unknown) => void) => {
      if (message.type === 'SOLID_SAVE_CHECK')
        already =
          ++asked < 3
            ? { more: true }
            : { saved: { openUrl: 'https://solid-suite.vercel.app/bookmarks' } };
      return sendMessage(message, reply as never);
    }) as never;
    await show();
    expect(asked).toBe(3);
    expect(root.textContent).toContain('You already saved this');
  });

  it('lists what else a recipe save stores, as text', async () => {
    draft = {
      ...draft,
      draft: {
        ...(draft.draft as NonNullable<typeof draft.draft>),
        recipe: { name: 'Beans', ingredients: [], instructions: [] },
        recipeFacts: [
          ['By', HTML],
          ['Picture address', 'https://img.example/b.jpg'],
        ],
      },
    };
    await show();
    expect([...root.querySelectorAll('dd')].map(({ textContent }) => textContent)).toEqual([
      HTML,
      'https://img.example/b.jpg',
    ]);
    expect(root.querySelector('img')).toBeNull();
    await expectAccessible(document);
  });

  describe('choosing a calendar', () => {
    beforeEach(eventDraft);
    const item = () => (commits().at(-1) as { item: object } | undefined)?.item;

    it('signs back in to see calendars and waits for a choice before saving', async () => {
      calendars = { signedOut: true, error: 'That account is signed out.' };
      const form = await show();
      type('title', 'My concert');
      expect(form.inProgress()).toBe(true);
      expect(alertText()).toMatch(/Sign in again/);
      const band = calendar('Band', 'shared');
      calendars = { ok: true, calendars: [band] };
      await press('Sign in to see calendars');
      expect(commits()).toEqual([]);
      expect(field('title').value).toBe('My concert');
      expect(document.activeElement).toBe(field('calendar'));
      type('calendar', band.url);
      await submit();
      expect(item()).toMatchObject({
        title: 'My concert',
        calendarUrl: band.url,
        audience: 'shared',
      });
    });

    it('keeps the audience the person saw while signing in to finish an event', async () => {
      const home = calendar('Home', 'private');
      calendars = { ok: true, calendars: [home] };
      committed = { error: 'That account is signed out.', signedOut: true };
      await show();
      calendars = { signedOut: true };
      await submit();
      expect(commits()).toHaveLength(1);
      committed = { ok: true, openUrl: 'https://suite.example/calendar' };
      await press('Sign in and save');
      expect(commits()).toHaveLength(2);
      expect(item()).toMatchObject({ calendarUrl: home.url, audience: 'private' });
    });

    it('makes the first one only when there is none', async () => {
      await show();
      expect(root.textContent).toContain('makes one called “My calendar”. Only you can see it.');
      await submit();
      expect(item()).toMatchObject({ calendarUrl: '' });
    });

    // A failed read used to be shown as having no calendar.
    it.each([
      [{ error: 'Your pod didn’t answer.' }, 'Your pod didn’t answer.'],
      [{ ok: true, calendars: [], incomplete: true }, 'Your calendars couldn’t be loaded.'],
    ])('does not say there is none when they failed to load: %#', async (reply, text) => {
      calendars = reply;
      await show();
      expect(root.textContent).toContain(text);
      expect(root.textContent).not.toContain('My calendar');
      await submit();
      expect(commits()).toEqual([]);
      calendars = { ok: true, calendars: [calendar('Home', 'private')] };
      await press('Try again');
      expect(root.textContent).toContain('Goes in your “Home” calendar. Only you can see it.');
      await submit();
      expect(item()).toMatchObject({ calendarUrl: calendar('Home', 'private').url });
    });

    it.each([
      ['shared', 'Other people can see'],
      ['public', 'Anyone can see this calendar.'],
      ['unknown', 'couldn’t check who can see'],
    ] as const)('makes the person choose a %s calendar, and says so', async (audience, text) => {
      calendars = { ok: true, calendars: [calendar('Family', audience)] };
      await show();
      await submit();
      expect(commits()).toEqual([]);
      expect(alertText()).toBe('Choose a calendar.');
      expect(document.activeElement).toBe(field('calendar'));
      type('calendar', calendar('Family', audience).url);
      expect(alertText()).toBe('');
      expect(root.querySelector('#save-calendar-hint')?.textContent).toContain(text);
      await expectAccessible(document);
      await submit();
      expect(item()).toMatchObject({ audience });
    });

    it('prefers one only the person can see, and warns again if that changed', async () => {
      const [family, home] = [calendar('Family', 'public'), calendar('Home', 'private')];
      calendars = { ok: true, calendars: [family, home] };
      committed = { error: 'More people may be able to see this calendar than before.' };
      await show();
      expect(field('calendar').value).toBe(home.url);
      calendars = { ok: true, calendars: [family, { ...home, audience: 'shared' }] };
      await submit();
      expect(alertText()).toContain('More people');
      expect(field('calendar').value).toBe(home.url);
      expect(root.querySelector('#save-calendar-hint')?.textContent).toContain('Other people');
      await submit();
      expect(commits()).toHaveLength(1);
      await press('Use this shared calendar');
      expect(document.activeElement?.textContent).toBe('Save event');
      expect(commits()).toHaveLength(1);
      calendars = { ok: true, calendars: [family, { ...home, audience: 'public' }] };
      await submit();
      expect(item()).toMatchObject({ calendarUrl: home.url, audience: 'shared' });
      await submit();
      expect(commits()).toHaveLength(2);
      await press('Use this public calendar');
      await submit();
      expect(item()).toMatchObject({ calendarUrl: home.url, audience: 'public' });
    });

    it.each([
      true,
      false,
    ])('waits for a new choice after a calendar disappears, with another present: %s', async (another) => {
      const home = calendar('Home', 'private');
      const work = calendar('Work', 'private');
      calendars = { ok: true, calendars: [home] };
      committed = { error: 'Choose a calendar.' };
      await show();
      type('title', 'Orchestra at home');
      calendars = { ok: true, calendars: another ? [work] : [] };
      await submit();
      expect(root.textContent).toContain('Your previous calendar isn’t available.');
      await submit();
      expect(commits()).toHaveLength(1);
      if (another) {
        expect(field('calendar').value).toBe('');
        type('calendar', work.url);
      } else await press('Use a new private calendar');
      await submit();
      expect(item()).toMatchObject({
        title: 'Orchestra at home',
        calendarUrl: another ? work.url : '',
      });
    });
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
    expect(signIn).toHaveBeenCalledWith('https://solidcommunity.net/', false, undefined);
    expect(done).toHaveBeenCalledOnce();
    await expectAccessible(document);
  });
  it('takes a typed address, asks for one when empty, and shows why it failed', async () => {
    const { signIn, done } = mount({ error: 'No provider there.' });
    const input = root.querySelector('#sign-in-address') as HTMLInputElement;
    await submit();
    expect(signIn).not.toHaveBeenCalled();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Enter your provider');
    expect(document.activeElement).toBe(input);
    input.value = ' pods.example ';
    await submit();
    expect(signIn).toHaveBeenCalledWith('pods.example', false, undefined);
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
    expect(signIn).toHaveBeenCalledWith('https://b.example/#me', true, undefined);
  });
  // A profile chooses its own name, so two accounts can look the same.
  it('shows the full address where two accounts used before have the same name', () => {
    const { form } = mount({ ok: true });
    form.setRecent([
      { webId: 'https://a.example/me#me', name: 'Alex Reed', photoUrl: null },
      { webId: 'https://b.example/me#me', name: 'alex\u202e \n reed', photoUrl: null },
      { webId: 'https://c.example/me#me', name: 'Sam', photoUrl: null },
    ]);
    expect(
      [...root.querySelectorAll('#sign-in-recent button')].map((button) => button.textContent),
    ).toEqual([
      'Alex Reed https://a.example/me#me',
      'alex reed https://b.example/me#me',
      'Sam c.example',
    ]);
  });
});
