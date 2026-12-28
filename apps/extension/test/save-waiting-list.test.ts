// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** The list of saves that wait for a connection. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountWaitingList } from '../src/save/waiting-list';
import type { SaveRequest, SaveWaiting, SaveWaitingResponse } from '../src/shared/save';
import { expectAccessible } from './permission-a11y';

const HTML = '<img src=x onerror=alert(1)>';
const page = (id: string, extra: Partial<SaveWaiting> = {}): SaveWaiting => ({
  id,
  profileId: '1',
  title: `Page ${id}`,
  account: 'Alex',
  webId: 'https://pod.example/#me',
  ...extra,
});
let root: HTMLElement;
let waiting: SaveWaiting[];
let error: string | undefined;
let sent: (SaveRequest | { type: string; address?: string })[];
let changed: (changes: object, area: string) => void;
let cleanup: () => void;

beforeEach(() => {
  document.title = 'Solid';
  document.documentElement.lang = 'en';
  document.body.innerHTML =
    '<main><h1>Solid</h1><section id="waiting" aria-label="Waiting to be saved" hidden></section></main>';
  root = document.getElementById('waiting') as HTMLElement;
  waiting = [page('1', { title: HTML }), page('2')];
  error = undefined;
  sent = [];
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: (message: (typeof sent)[number], reply: (value: unknown) => void) => {
        sent.push(message);
        if ('action' in message && message.action === 'remove')
          waiting = waiting.filter(({ id }) => id !== message.id);
        if (message.type === 'SOLID_SIGN_IN') reply({ ok: true });
        else reply({ waiting, ...(error ? { error } : {}) } satisfies SaveWaitingResponse);
      },
    },
    storage: {
      onChanged: {
        addListener: (listener: typeof changed) => (changed = listener),
        removeListener: vi.fn(),
      },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
async function show() {
  cleanup = mountWaitingList(root);
  await settle();
}
const button = (name: string) =>
  [...root.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === name);

it('stays out of the way while nothing waits, and asks for what can be sent', async () => {
  waiting = [];
  await show();
  expect(root.hidden).toBe(true);
  expect(sent).toEqual([{ type: 'SOLID_SAVE_WAITING', action: 'open' }]);
});
it('counts the pages, shows titles as text, and folds the list away', async () => {
  await show();
  expect(root.hidden).toBe(false);
  expect(root.querySelector('summary')?.textContent).toBe('2 pages waiting to be saved');
  expect(root.querySelector('details')?.open).toBe(false);
  expect(root.querySelector('img')).toBeNull();
  expect(root.textContent).toContain(HTML);
  expect(root.textContent).toContain('For Alex (pod.example)');
  waiting = [page('2')];
  changed({ 'solid:save-waiting': {} }, 'local');
  await settle();
  expect(root.querySelector('summary')?.textContent).toBe('1 page waiting to be saved');
  await expectAccessible(document);
});
it('sends or removes one, and keeps the focus nearby', async () => {
  await show();
  (root.querySelector('details') as HTMLDetailsElement).open = true;
  error = 'You’re still offline.';
  button('Save now: Page 2')?.focus();
  button('Save now: Page 2')?.click();
  await settle();
  expect(sent.at(-1)).toMatchObject({ action: 'send', id: '2' });
  expect(root.querySelector('[role=alert]')?.textContent).toBe(error);
  expect(document.activeElement).toBe(button('Save now: Page 2'));
  error = undefined;
  button('Remove: Page 2')?.focus();
  button('Remove: Page 2')?.click();
  await settle();
  expect(document.activeElement).toBe(root.querySelector('summary'));
  button(`Remove: ${HTML}`)?.focus();
  button(`Remove: ${HTML}`)?.click();
  await settle();
  expect(root.querySelector('[role=status]')?.textContent).toBe('Nothing is waiting to be saved.');
  expect(document.activeElement).toBe(root.querySelector('[role=status]'));
});
it('opens by itself to say why something was not sent', async () => {
  waiting = [page('1', { reason: 'Your pod is full.' }), page('2', { sending: true })];
  await show();
  expect(root.querySelector('details')?.open).toBe(true);
  expect(root.textContent).toContain('Your pod is full.');
  expect(root.textContent).toContain('Saving…');
  expect(button('Remove: Page 2')).toBeUndefined();
});
it('asks for a sign-in when the session has ended', async () => {
  waiting = [page('1', { signedOut: true })];
  await show();
  expect(root.textContent).toContain('Sign in to save these.');
  expect(button('Save now: Page 1')).toBeUndefined();
  await expectAccessible(document);
  button('Sign in: Alex')?.click();
  await settle();
  expect(sent).toContainEqual(
    expect.objectContaining({ type: 'SOLID_SIGN_IN', address: 'https://pod.example/#me' }),
  );
  expect(sent.at(-1)).toMatchObject({ action: 'open' });
});

it('changes from saving to signing in when only the account changes', async () => {
  const addListener = vi.fn();
  const removeListener = vi.fn();
  Object.assign(chrome.runtime, { onMessage: { addListener, removeListener } });
  await show();
  const refresh = addListener.mock.calls[0][0];
  refresh({ type: 'SOLID_SAVE_CLEARED' });
  expect(root.querySelector('details')?.hidden).toBe(true);
  expect(root.textContent).not.toContain('Page 2');
  changed({ 'solid:save-waiting': {} }, 'session');
  changed({ 'solid:another-key': {} }, 'local');
  expect(sent).toHaveLength(1);
  waiting = [page('2', { signedOut: true })];
  refresh({ type: 'SOLID_STATE_CHANGED' });
  await settle();
  expect(button('Sign in: Alex')).toBeDefined();
  expect(button('Save now: Page 2')).toBeUndefined();
  cleanup();
  expect(removeListener).toHaveBeenCalledWith(refresh);
});

it('does not reveal the first list if the account signs out while it loads', async () => {
  const addListener = vi.fn();
  let answer!: (reply: SaveWaitingResponse) => void;
  Object.assign(chrome.runtime, {
    onMessage: { addListener, removeListener: vi.fn() },
    sendMessage: (_: unknown, reply: typeof answer) => {
      answer = reply;
    },
  });
  await show();
  addListener.mock.calls[0][0]({ type: 'SOLID_SAVE_CLEARED', profileId: '1' });
  answer({ waiting });
  await settle();
  expect(root.hidden).toBe(true);
  expect(root.textContent).not.toContain('Alex');
});

it('removes only the signed-out account immediately through a delayed list and a failed read', async () => {
  const addListener = vi.fn();
  Object.assign(chrome.runtime, { onMessage: { addListener, removeListener: vi.fn() } });
  waiting = [
    page('1'),
    page('2', { profileId: '2', account: 'Mika', webId: 'https://other.example/#me' }),
  ];
  await show();
  const notify = addListener.mock.calls[0][0];
  const callbacks: ((reply: SaveWaitingResponse) => void)[] = [];
  Object.assign(chrome.runtime, {
    sendMessage: (_: unknown, reply: (value: SaveWaitingResponse) => void) => callbacks.push(reply),
  });
  root.querySelector('summary')?.click();
  button('Save now: Page 1')?.focus();
  notify({ type: 'SOLID_STATE_CHANGED' });
  notify({ type: 'SOLID_SAVE_CLEARED', profileId: '1' });
  expect(document.activeElement).toBe(root.querySelector('summary'));
  expect(root.textContent).not.toContain('Page 1');
  expect(root.textContent).toContain('Page 2');
  callbacks[0]({ waiting });
  await settle();
  expect(root.textContent).not.toContain('Page 1');
  notify({ type: 'SOLID_STATE_CHANGED' });
  callbacks[1]({ error: 'Storage is unavailable.' });
  await settle();
  expect(root.textContent).toContain('Storage is unavailable.');
  expect(root.textContent).not.toContain('Alex');
  expect(button('Save now: Page 2')).toBeDefined();
});

it('keeps a folded list folded on reconnect, and leaves unchanged controls in place', async () => {
  waiting = [page('1', { reason: 'Check your pod.' })];
  await show();
  const original = button('Remove: Page 1');
  root.querySelector('summary')?.click();
  window.dispatchEvent(new Event('online'));
  await settle();
  expect(sent.at(-1)).toMatchObject({ action: 'open' });
  expect(button('Remove: Page 1')).toBe(original);
  waiting.push(page('2'));
  changed({ 'solid:save-waiting': {} }, 'local');
  await settle();
  expect(root.querySelector('details')?.open).toBe(false);
  expect(root.querySelector('summary')?.textContent).toContain('2 pages');
});

it('keeps a failed removal in view and makes it possible to try again once', async () => {
  await show();
  const { sendMessage } = chrome.runtime;
  const failed = vi.fn((_message, reply) => reply({ error: 'Couldn’t remove this page.' }));
  Object.assign(chrome.runtime, { sendMessage: failed });
  const remove = button('Remove: Page 2')!;
  remove.focus();
  remove.click();
  remove.click();
  await settle();
  expect(failed).toHaveBeenCalledOnce();
  expect(root.querySelector('[role=alert]')?.textContent).toBe('Couldn’t remove this page.');
  expect(remove.hasAttribute('aria-disabled')).toBe(false);
  expect(document.activeElement).toBe(remove);
  chrome.runtime.sendMessage = sendMessage;
  remove.click();
  await settle();
  expect(root.querySelector('[role=alert]')?.textContent).toBe('');
  expect(button('Remove: Page 2')).toBeUndefined();
});

it('shows a read error without an empty summary and clears it on reconnect', async () => {
  const { sendMessage } = chrome.runtime;
  Object.assign(chrome.runtime, { sendMessage: (_: unknown, reply: () => void) => reply() });
  await show();
  expect(root.hidden).toBe(false);
  expect(root.querySelector('details')?.hidden).toBe(true);
  expect(root.querySelector('[role=alert]')?.textContent).toContain('didn’t answer');
  chrome.runtime.sendMessage = sendMessage;
  window.dispatchEvent(new Event('online'));
  await settle();
  expect(root.querySelector('[role=alert]')?.textContent).toBe('');
  expect(root.querySelector('details')?.hidden).toBe(false);
});

it.each([
  ['A different account signed in.', 'A different account signed in.'],
  [undefined, 'We couldn’t sign you in. Try again.'],
])('keeps the page and reports a sign-in failure with %s', async (error, message) => {
  waiting = [page('1', { signedOut: true })];
  await show();
  const { sendMessage } = chrome.runtime;
  Object.assign(chrome.runtime, {
    sendMessage: (_: unknown, reply: (value: unknown) => void) => {
      chrome.runtime.sendMessage = sendMessage;
      reply({ error });
    },
  });
  button('Sign in: Alex')?.click();
  await settle();
  expect(root.querySelector('[role=alert]')?.textContent).toBe(message);
  expect(root.textContent).toContain('Page 1');
  expect(button('Sign in: Alex')?.hasAttribute('aria-disabled')).toBe(false);
});

it('distinguishes accounts with the same name on one site', async () => {
  const second = 'https://pod.example/work#me';
  waiting = [page('1', { signedOut: true }), page('2', { signedOut: true, webId: second })];
  await show();
  expect(root.querySelectorAll('[role=group]')).toHaveLength(2);
  expect(root.textContent).toContain('For Alex (https://pod.example/#me)');
  expect(root.textContent).toContain(`For Alex (${second})`);
  await expectAccessible(document);
  button(`Sign in: Alex (${second})`)?.click();
  await settle();
  expect(sent.at(-2)).toMatchObject({ type: 'SOLID_SIGN_IN', address: second });
});

it.each([
  'read',
  'sign-in',
])('ignores a late %s error after the surface closes', async (operation) => {
  waiting = [page('1', { signedOut: true })];
  await show();
  let answer!: (reply: SaveWaitingResponse) => void;
  Object.assign(chrome.runtime, {
    sendMessage: (_: unknown, reply: typeof answer) => {
      answer = reply;
    },
  });
  if (operation === 'read') window.dispatchEvent(new Event('online'));
  else button('Sign in: Alex')?.click();
  cleanup();
  answer({ error: 'Late error' });
  await settle();
  expect(root.textContent).not.toContain('Late error');
});
