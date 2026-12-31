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
  ['another value', { value: 'fixture-other-secret' }],
  ['another path', { path: '/account' }],
  ['an end that it did not have', { session: false, expirationDate: 4102444800 }],
] as const)('shares only the reviewed cookies: %s', async (_name, change) => {
  const h = captureHarness();
  const a = await confirming(h);
  h.browser.cookies.getAll.mockResolvedValue([{ ...cookie(), ...change }]);
  a.confirm();
  await phase(a, 'failed');
  expect(a.view.message).toMatch(/sign-in changed/);
  expect(captures(h)).toBe(0);
});

it('accepts a cookie that only ends later', async () => {
  const h = captureHarness();
  const lasting = { ...cookie(), session: false, expirationDate: 4102444800 };
  h.browser.cookies.getAll.mockResolvedValue([lasting]);
  const a = await confirming(h);
  h.browser.cookies.getAll.mockResolvedValue([{ ...lasting, expirationDate: 4102444900 }]);
  a.confirm();
  await phase(a, 'shared');
});

it.each([
  { status: 'loading' },
  { pendingUrl: `${site}/next` },
])('refuses the reviewed page while another one is on its way: %j', async (state) => {
  const h = captureHarness();
  const a = await confirming(h);
  h.browser.tabs.query.mockResolvedValue([
    { id: 7, url: `${site}/account`, incognito: false, ...state } as never,
  ]);
  a.confirm();
  await phase(a, 'failed');
  expect(captures(h)).toBe(0);
});

it('can review again after a sharing that failed', async () => {
  const h = captureHarness();
  const a = await confirming(h);
  h.browser.cookies.getAll.mockResolvedValue([{ ...cookie(), value: 'fixture-other-secret' }]);
  a.confirm();
  await phase(a, 'failed');
  expect(a.view.retry).toBe(true);
  a.start();
  await phase(a, 'permission');
  expect(a.view.retry).toBeUndefined();
  await a.allow();
  await phase(a, 'confirming');
  a.confirm();
  await phase(a, 'shared');
  expect(a.view.retry).toBeUndefined();
});

it.each(['reload', 'another page'])('needs a new review after a %s', async (change) => {
  const h = captureHarness();
  const a = await confirming(h);
  if (change === 'reload') {
    h.browser.scripting.executeScript.mockResolvedValue([{ frameId: 0, documentId: 'page-2' }]);
    h.browser.tabs.onUpdated.emit(7, { status: 'loading' });
    await phase(a, 'failed');
  } else
    h.browser.tabs.query.mockResolvedValue([
      { id: 7, url: `${site}/account?user=2`, incognito: false },
    ]);
  a.confirm();
  await phase(a, 'failed');
  expect(captures(h)).toBe(0);
});

it('waits for a frame of the reviewed page', async () => {
  const h = captureHarness();
  const a = await confirming(h);
  h.browser.tabs.onUpdated.emit(7, { status: 'loading', url: `${site}/account` });
  const tab = { id: 7, url: `${site}/account`, incognito: false };
  h.browser.tabs.query.mockResolvedValueOnce([{ ...tab, status: 'loading' } as never]);
  h.browser.tabs.query.mockResolvedValueOnce([{ ...tab, status: 'loading' } as never]);
  a.confirm();
  await phase(a, 'shared');
  expect(captures(h)).toBe(1);
});

it.each([
  ['a reload that nobody announced', async () => [{ frameId: 0, documentId: 'page-2' }]],
  ['a page that cannot be told', async () => [{ frameId: 0 } as never]],
  ['a page that refuses', () => Promise.reject(new Error('fixture'))],
])('needs a new review after %s', async (_name, answer) => {
  const h = captureHarness();
  const a = await confirming(h);
  h.browser.scripting.executeScript.mockImplementation(answer);
  a.confirm();
  await phase(a, 'failed');
  expect(captures(h)).toBe(0);
});

it('removes access although the saved mark cannot be read', async () => {
  vi.useFakeTimers();
  const h = captureHarness();
  const a = h.popup();
  a.load();
  await phase(a, 'ready');
  h.state.cookies = true;
  h.browser.storage.local.get.mockImplementation(() => new Promise(() => {}));
  a.load();
  await vi.advanceTimersByTimeAsync(100);
  expect(h.state.cookies).toBe(false);
  await phase(a, 'ready');
});

it('counts a removal that cannot be checked in time as failed', async () => {
  vi.useFakeTimers();
  const h = captureHarness();
  const a = h.popup();
  a.load();
  await phase(a, 'ready');
  h.state.cookies = true;
  const contains = h.browser.permissions.contains.getMockImplementation()!;
  h.browser.permissions.remove.mockImplementationOnce(async () => {
    h.browser.permissions.contains.mockImplementation((input) =>
      input.permissions ? new Promise(() => {}) : contains(input),
    );
    return true;
  });
  a.load();
  await vi.advanceTimersByTimeAsync(2500);
  expect(a.view.cleanupFailed).toBe(true);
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

it('refuses a page that is still loading', async () => {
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

it('waits for a prompt once, however often the worker restarts', async () => {
  vi.useFakeTimers();
  const h = captureHarness();
  const a = await reviewing(h);
  h.browser.permissions.request.mockImplementationOnce(() => new Promise(() => {}));
  void a.allow();
  await phase(a, 'prompt');
  for (const wait of [25_000, 25_000, 9_000]) {
    h.restart();
    const b = h.popup();
    b.load();
    await phase(b, 'busy');
    await vi.advanceTimersByTimeAsync(wait);
    expect(b.view.phase).toBe('busy');
  }
  await vi.advanceTimersByTimeAsync(2_000);
  h.restart();
  const c = h.popup();
  c.load();
  await phase(c, 'ready');
});

it('does not wait longer than a minute when the clock was set back', async () => {
  vi.useFakeTimers();
  const h = captureHarness();
  await reviewing(h);
  vi.setSystemTime(Date.now() - 86_400_000);
  h.restart();
  await vi.advanceTimersByTimeAsync(61_000);
  const b = h.popup();
  b.load();
  await phase(b, 'ready');
});

it("remembers another popup's prompt over a restart", async () => {
  vi.useFakeTimers();
  const h = captureHarness();
  const a = h.popup();
  a.load();
  await phase(a, 'ready');
  a.send({ type: 'requesting', lease: 999 });
  await vi.advanceTimersByTimeAsync(0);
  h.restart();
  const b = h.popup();
  b.load();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(b.view.phase).toBe('busy');
  await vi.advanceTimersByTimeAsync(31_000);
  await phase(b, 'ready');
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
  const { holdBadge, setCleanupBadge, setProfileBadge } = await import('../src/background/badge');
  const setBadgeText = vi.fn(async (_input: { text: string }) => {});
  const browser = { action: { setBadgeText } } as unknown as typeof chrome;
  const shown = () => setBadgeText.mock.lastCall?.[0].text;
  // Nobody knows yet whether the former worker's warning still holds.
  holdBadge();
  await setProfileBadge(' ', browser);
  expect(setBadgeText).not.toHaveBeenCalled();
  await setCleanupBadge(true, browser);
  await setProfileBadge(' ', browser);
  expect(shown()).toBe('!');
  await setCleanupBadge(false, browser);
  expect(shown()).toBe(' ');
});
