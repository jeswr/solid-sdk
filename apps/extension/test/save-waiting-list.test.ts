// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
/** The list of saves that wait for a connection. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountWaitingList } from '../src/save/waiting-list';
import type { SaveRequest, SaveWaiting, SaveWaitingResponse } from '../src/shared/save';
import { expectAccessible } from './permission-a11y';

const HTML = '<img src=x onerror=alert(1)>';
const page = (id: string, extra: Partial<SaveWaiting> = {}): SaveWaiting => ({
  id,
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
