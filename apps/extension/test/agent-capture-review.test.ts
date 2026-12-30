// AUTHORED-BY Claude Opus 5.6
// What a review stands for: one sign-in on one page, for a limited time, sent at most once.
import { afterEach, expect, it, vi } from 'vitest';
import {
  captureHarness,
  confirming,
  cookie,
  deferred,
  type Harness,
  phase,
  reviewing,
  site,
} from './agent-capture-fixture';

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});
const captures = (h: Harness) => h.native.mock.calls.filter(([r]) => r.type === 'capture').length;

it.each([
  ['another value', { value: 'fixture-other-secret' }, 'failed'],
  ['another path', { path: '/account' }, 'failed'],
  ['only a later end', { session: false, expirationDate: 4102444800 }, 'shared'],
] as const)('shares only the reviewed cookies: %s', async (_name, change, outcome) => {
  const h = captureHarness();
  const a = await confirming(h);
  h.browser.cookies.getAll.mockResolvedValue([{ ...cookie(), ...change }]);
  a.confirm();
  await phase(a, outcome);
  if (outcome === 'failed') expect(a.view.message).toMatch(/sign-in changed/);
  expect(captures(h)).toBe(outcome === 'shared' ? 1 : 0);
});

it.each(['reload', 'another page'])('needs a new review after a %s', async (change) => {
  const h = captureHarness();
  const a = await confirming(h);
  if (change === 'reload') h.browser.tabs.onUpdated.emit(7, { status: 'loading' } as never);
  else
    h.browser.tabs.query.mockResolvedValue([
      { id: 7, url: `${site}/account?user=2`, incognito: false },
    ]);
  a.confirm();
  await phase(a, 'failed');
  expect(captures(h)).toBe(0);
});

it('takes the page as it is when the review starts', async () => {
  const h = captureHarness();
  const a = h.popup();
  a.load();
  await phase(a, 'ready');
  h.browser.tabs.query.mockResolvedValue([{ id: 7, url: `${site}/home`, incognito: false }]);
  await reviewing(h, a);
  await a.allow();
  await phase(a, 'confirming');
  a.confirm();
  await phase(a, 'shared');
});

it('waits for a page that is still loading', async () => {
  const h = captureHarness();
  h.browser.tabs.query.mockResolvedValue([
    { id: 7, url: `${site}/home`, incognito: false, status: 'loading' } as never,
  ]);
  const a = h.popup();
  a.load();
  await phase(a, 'ready');
  a.start();
  await phase(a, 'failed');
  expect(h.browser.permissions.request).not.toHaveBeenCalled();
});

it.each([
  ['refuses', /unavailable/],
  ['never answers', /may have been shared/],
  ['goes away', /may have been shared/],
] as const)('says what is known when the vault %s', async (what, message) => {
  vi.useFakeTimers();
  const h = captureHarness();
  const a = await confirming(h);
  const reply = deferred<Awaited<ReturnType<typeof h.native>>>();
  h.native.mockImplementationOnce(() => reply.promise);
  a.confirm();
  await vi.waitFor(() => expect(a.view.sent).toBe(true));
  a.cancel();
  h.browser.tabs.onUpdated.emit(7, { url: `${site}/next` });
  expect(a.view.phase).toBe('sending');
  if (what === 'refuses') reply.reject(new Error('fixture'));
  if (what === 'never answers') await vi.advanceTimersByTimeAsync(10_000);
  if (what === 'goes away') h.nativePort.onDisconnect.emit(undefined);
  await phase(a, 'failed');
  expect(a.view.message).toMatch(message);
  expect(h.state.cookies).toBe(false);
});

it('keeps another popup waiting for a prompt that a former worker allowed', async () => {
  vi.useFakeTimers();
  const h = captureHarness();
  const a = await reviewing(h);
  const prompt = deferred<boolean>();
  h.browser.permissions.request.mockImplementationOnce(() => prompt.promise);
  void a.allow();
  await phase(a, 'prompt');
  h.restart();
  const b = h.popup();
  b.load();
  await phase(b, 'busy');
  b.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(b.view.phase).toBe('busy');
  h.state.cookies = true;
  h.browser.permissions.onAdded.emit({ permissions: ['cookies'] });
  await vi.waitFor(() => expect(h.state.cookies).toBe(false));
  await vi.advanceTimersByTimeAsync(60_000);
  await phase(b, 'ready');
  // The next worker has nothing to wait for.
  h.restart();
  const c = h.popup();
  c.load();
  await phase(c, 'ready');
});

it('asks for nothing when an open prompt could not be remembered', async () => {
  const h = captureHarness();
  h.browser.storage.session.set.mockRejectedValue(new Error('fixture-secret'));
  const a = h.popup();
  a.load();
  await phase(a, 'ready');
  a.start();
  await phase(a, 'failed');
  expect(a.states.some((view) => view.armedLease !== undefined)).toBe(false);
});

it('sends nothing after its time, also when the timer is late', async () => {
  const h = captureHarness();
  const a = await confirming(h);
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
  a.confirm();
  await phase(a, 'failed');
  now.mockRestore();
  expect(captures(h)).toBe(0);
});

it('removes cookie access when Chrome does not say whether it is there', async () => {
  vi.useFakeTimers();
  const h = captureHarness(false, { cookies: true, contains: new Promise(() => {}) });
  await vi.advanceTimersByTimeAsync(3_000);
  expect(h.browser.permissions.remove).toHaveBeenCalled();
  expect(h.state.cookies).toBe(false);
});

it('keeps the cleanup warning on the badge over the profile', async () => {
  const { setCleanupBadge, setProfileBadge } = await import('../src/background/badge');
  const setBadgeText = vi.fn(async (_input: { text: string }) => {});
  const browser = { action: { setBadgeText } } as unknown as typeof chrome;
  const shown = () => setBadgeText.mock.lastCall?.[0].text;
  await setCleanupBadge(true, browser);
  await setProfileBadge(' ', browser);
  expect(shown()).toBe('!');
  await setCleanupBadge(false, browser);
  expect(shown()).toBe(' ');
});
