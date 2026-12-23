// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, expect, it, vi } from 'vitest';
import type { PendingLoginView } from '../src/shared/messages';
import { expectAccessible } from './permission-a11y';

const VIEW: PendingLoginView = {
  origin: 'https://site.example',
  webId: 'https://pod.example/alice#me',
  effect: 'added',
};
let dom: JSDOM;
let send: ReturnType<typeof vi.fn>;

async function mount(view: PendingLoginView | null, query = '?loginId=fixture') {
  dom = new JSDOM(readFileSync(new URL('../src/login/confirm.html', import.meta.url), 'utf8'), {
    url: `https://extension.example/login/confirm.html${query}`,
  });
  send = vi.fn(async (message: { type: string }, callback?: (result: unknown) => void) => {
    if (message.type === 'SOLID_GET_PENDING_LOGIN') return view;
    callback?.({ ok: true });
    return undefined;
  });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('chrome', { runtime: { sendMessage: send } });
  const close = vi.spyOn(dom.window, 'close').mockImplementation(() => {});
  vi.resetModules();
  await import('../src/login/confirm');
  const { document } = dom.window;
  const button = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`)!;
  await vi.waitFor(() =>
    expect(!button('continue').disabled || !document.querySelector('#error[hidden]')).toBe(true),
  );
  return { document, close, proceed: button('continue'), cancel: button('cancel') };
}

const decisions = () =>
  send.mock.calls.map(([message]) => message).filter((m) => m.type === 'SOLID_LOGIN_DECISION');

afterEach(() => {
  dom.window.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('names the site and the full account address, and sends one approval', async () => {
  const { document, proceed, close } = await mount(VIEW);
  expect(document.querySelector('h1')?.textContent).toBe(
    'https://site.example asks you to sign in',
  );
  expect(document.querySelector('#account')?.textContent).toBe(VIEW.webId);
  expect(document.querySelector('#effect')?.textContent).toContain(
    "default account doesn't change",
  );
  await expectAccessible(document);
  proceed.click();
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));
  expect(decisions()).toEqual([
    { type: 'SOLID_LOGIN_DECISION', loginId: 'fixture', approved: true },
  ]);
  expect(close).toHaveBeenCalledOnce();
});

it.each(['cancel', 'close'])('refuses on %s', async (how) => {
  const { cancel } = await mount({ ...VIEW, effect: 'first' });
  if (how === 'cancel') cancel.click();
  else dom.window.dispatchEvent(new dom.window.Event('pagehide'));
  expect(decisions()).toMatchObject([{ approved: false }]);
});

it.each([
  ['expired', '?loginId=fixture'],
  ['missing', ''],
])('explains a request that is %s and cannot continue it', async (_name, query) => {
  const { document, proceed } = await mount(null, query);
  expect(document.querySelector('#error')?.textContent).toContain('expired');
  expect(proceed.disabled).toBe(true);
});
