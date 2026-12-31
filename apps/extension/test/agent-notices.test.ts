// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from 'node:fs';
import type { NativeResult, SignInNotice } from '@jeswr/agent-vault/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { mountAgentNotices } from '../src/popup/agent-notices-view';
import { AGENT_NOTICES_PORT } from '../src/shared/agent-notices';
import { captureHarness, confirming, deferred, phase, site } from './agent-capture-fixture';

afterEach(() => {
  document.body.innerHTML = '';
});
const notice = (n: number, changes: Partial<SignInNotice> = {}): SignInNotice => ({
  entry: `00000000-0000-4000-8000-00000000000${n}`,
  site,
  persona: 'alex',
  label: 'Alex Example',
  capturedAt: 1700000000000 + n,
  current: false,
  ...changes,
});
type Listener = (input: unknown) => void;
const channel = () => {
  const listeners: Listener[] = [];
  return {
    addListener: (listener: Listener) => listeners.push(listener),
    emit: (input?: unknown) => {
      for (const listener of listeners) listener(input);
    },
  };
};
/** The vault's list lives in `held`; `answers` can replace what it says to a decision. */
function fixture(held: SignInNotice[] = [], sender?: object, legacy = false) {
  const h = captureHarness();
  const usual = h.native.getMockImplementation()!;
  const answers = {
    decide: async (ended: boolean): Promise<NativeResult> => ({ type: 'decide', ended }),
  };
  h.native.mockImplementation(async (request) => {
    if (request.type === 'list' && !request.site) {
      if (legacy) throw new Error('unsupported');
      return { type: 'list', profiles: [], personas: [], cookieDomains: [], supportsNotices: true };
    }
    if (request.type === 'notices') return { type: 'notices', notices: [...held] };
    if (request.type !== 'decide') return usual(request);
    const index = held.findIndex((n) => n.entry === request.entry);
    const [found] = held.splice(index, 1);
    return answers.decide(!request.approve && found.current);
  });
  const page = readFileSync(`${import.meta.dirname}/../src/popup/agent-notices.html`, 'utf8');
  document.body.innerHTML = page;
  const root = document.getElementById('agent-notices')!;
  const [toWorker, toPopup, gone, left] = [channel(), channel(), channel(), channel()];
  const { runtime } = h.browser;
  const disconnect = vi.fn();
  const worker = {
    name: AGENT_NOTICES_PORT,
    sender: sender ?? { id: runtime.id, url: runtime.getURL('popup/popup.html') },
    onMessage: toWorker,
    onDisconnect: gone,
    postMessage: (view: unknown) => toPopup.emit(structuredClone(view)),
    disconnect,
  };
  const connect = () => {
    runtime.onConnect.emit(worker as unknown as chrome.runtime.Port);
    return { onMessage: toPopup, onDisconnect: left, postMessage: toWorker.emit };
  };
  mountAgentNotices(root, { ...h.browser, runtime: { ...runtime, connect } } as never);
  const buttons = () => [...root.querySelectorAll('button')];
  const press = (text: string, n = 0) =>
    buttons()
      .filter((b) => b.textContent === text)
      [n].click();
  const status = () => root.querySelector('#agent-notices-status')!.textContent;
  const items = () => [...root.querySelectorAll('li p')].map((p) => p.textContent);
  const decisions = () =>
    h.native.mock.calls.flatMap(([r]) => (r.type === 'decide' ? [[r.entry, r.approve]] : []));
  return {
    h,
    root,
    answers,
    toWorker,
    gone,
    left,
    disconnect,
    buttons,
    press,
    status,
    items,
    decisions,
  };
}

it('checks support once per native connection before requesting notices', async () => {
  const f = fixture([notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(1));
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() =>
    expect(f.h.native.mock.calls.map(([r]) => r.type)).toEqual(['list', 'notices', 'notices']),
  );
  f.h.nativePort.onDisconnect.emit(undefined);
  f.h.nativePort.onMessage.clear();
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() =>
    expect(f.h.native.mock.calls.map(([r]) => r.type)).toEqual([
      'list',
      'notices',
      'notices',
      'list',
      'notices',
    ]),
  );
});

it('keeps sharing available with a host that only supports the original requests', async () => {
  const f = fixture([], undefined, true);
  const sharing = await confirming(f.h);
  sharing.confirm();
  await phase(sharing, 'shared');
  await vi.waitFor(() => expect(f.status()).toContain('Update'));
  expect(f.h.native.mock.calls.map(([r]) => r.type)).toEqual([
    'list',
    'list',
    'beginLogin',
    'capture',
  ]);
  expect(f.h.nativePort.disconnect).not.toHaveBeenCalled();
  expect(f.h.browser.runtime.connectNative).toHaveBeenCalledTimes(1);
});

it('stays hidden while there is nothing new', async () => {
  const f = fixture();
  await vi.waitFor(() => expect(f.h.native).toHaveBeenCalledTimes(2));
  await Promise.resolve();
  expect(f.root.hidden).toBe(true);
});

it('shows each notice with its site, persona and current status', async () => {
  const f = fixture([notice(2, { current: true }), notice(1, { site: 'https://other.test' })]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  expect(f.root.hidden).toBe(false);
  expect(f.items()[0]).toMatch(/^https:\/\/shop\.test with Alex Example, .*current saved sign-in/);
  expect(f.items()[1]).toMatch(/^https:\/\/other\.test .*no longer current for this persona\.$/);
  expect(f.buttons()[1].getAttribute('aria-label')).toContain('Refuse: the sign-in to');
});

it('marks partial lists, including an empty page after a decision, until a complete refresh', async () => {
  const f = fixture([notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(1));
  const usual = f.h.native.getMockImplementation()!;
  f.h.native.mockImplementation(async (request) => {
    const result = await usual(request);
    return result.type === 'notices' ? { ...result, incomplete: true } : result;
  });
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() => expect(f.status()).toContain('Some accounts could not be read.'));
  expect(f.items()).toHaveLength(1);
  f.press('This was me');
  await vi.waitFor(() =>
    expect(f.status()).toContain('Approved. Some accounts could not be read.'),
  );
  expect(f.root.hidden).toBe(false);
  expect(f.items()).toEqual([]);
  f.h.native.mockImplementation(usual);
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() => expect(f.status()).toBe('Approved.'));
});

it('shows more sign-ins and offers decisions only on the displayed page', async () => {
  const last = notice(2);
  const earlier = notice(1, { label: 'Previous' });
  const held = [last, earlier];
  const f = fixture(held);
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  const usual = f.h.native.getMockImplementation()!;
  f.h.native.mockImplementation(async (request) => {
    if (request.type !== 'notices') return usual(request);
    if (request.after) return { type: 'notices', notices: held.slice(1) };
    if (held.length > 1) return { type: 'notices', notices: [last], more: true };
    return usual(request);
  });
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() => expect(f.status()).toContain('More sign-ins are available.'));
  f.press('Older sign-ins');
  await vi.waitFor(() => expect(f.items()[0]).toContain('Previous'));
  expect(f.h.native).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: 'notices',
      after: { capturedAt: last.capturedAt, entry: last.entry },
    }),
  );
  expect(f.status()).not.toContain('More sign-ins are available.');
  expect(f.buttons().map((b) => b.textContent)).not.toContain('Older sign-ins');
  f.toWorker.emit({ type: 'decide', entry: last.entry, approve: true });
  expect(f.decisions()).toEqual([]);
  f.press('This was me');
  await vi.waitFor(() => expect(f.status()).toBe('Approved. Page 2.'));
  expect(f.decisions()).toEqual([[earlier.entry, true]]);
  expect(f.items()).toEqual([]);
  f.press('Newer sign-ins');
  await vi.waitFor(() => expect(f.items()[0]).toContain('Alex Example'));
  expect(f.status()).toBe('Approved.');
  expect(f.buttons().map((b) => b.textContent)).not.toContain('Newer sign-ins');
});

it('approves one and keeps the others', async () => {
  const f = fixture([notice(2), notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  f.buttons()[0].focus();
  f.press('This was me');
  await vi.waitFor(() => expect(f.status()).toBe('Approved.'));
  expect(f.items()).toHaveLength(1);
  expect(f.decisions()).toEqual([[notice(2).entry, true]]);
  expect(document.activeElement?.id).toBe('agent-notices-status');
});

it('scopes refusal feedback to the named persona and distinguishes notice removal', async () => {
  const other = notice(3, { persona: 'work', current: true });
  const f = fixture([notice(2, { current: true }), notice(1), other]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(3));
  f.press('Refuse');
  await vi.waitFor(() => expect(f.status()).toContain('Alex Example (alex) was removed.'));
  expect(f.status()).toContain('Another persona may still have this sign-in.');
  expect(f.status()).toContain('stops tasks using this sign-in at the next check');
  expect(f.status()).toContain('Requests already sent may finish.');
  expect(f.status()).toContain('Sign out on the site too');
  f.press('Refuse');
  await vi.waitFor(() => expect(f.status()).toBe('Refused. The notice was removed.'));
  expect(f.items()[0]).toContain('current saved sign-in');
  expect(f.decisions().map(([, approve]) => approve)).toEqual([false, false]);
});

it('keeps two alike rows apart, also for the keyboard', async () => {
  const f = fixture([notice(2, { persona: 'work' }), notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  expect(f.items()[0]).toContain('Alex Example (work)');
  expect(f.items()[1]).toContain('Alex Example (alex)');
  f.buttons()[3].focus();
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() => expect(f.h.native).toHaveBeenCalledTimes(3));
  await vi.waitFor(() => expect(f.buttons()).toContain(document.activeElement));
  expect(document.activeElement).toBe(f.buttons()[3]);
});

it('names every action distinctly for sign-ins displayed in the same second', async () => {
  const capturedAt = notice(1).capturedAt;
  const f = fixture([
    notice(3, { capturedAt, current: true }),
    notice(2, { capturedAt }),
    notice(1),
  ]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(3));
  const labels = f.buttons().map((button) => button.getAttribute('aria-label'));
  expect(new Set(labels).size).toBe(6);
  expect(labels[0]).toContain('current saved sign-in');
  expect(labels[3]).toContain('no longer current');
  expect(new Set(f.items()).size).toBe(3);
  f.press('Refuse', 2);
  await vi.waitFor(() => expect(f.decisions()).toEqual([[notice(1).entry, false]]));
});

it('takes one decision at a time', async () => {
  const f = fixture([notice(2), notice(1)]);
  const answer = deferred<NativeResult>();
  f.answers.decide = () => answer.promise;
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  f.press('Refuse');
  expect(f.buttons().every((b) => b.disabled)).toBe(true);
  f.toWorker.emit({ type: 'decide', entry: notice(1).entry, approve: true });
  answer.resolve({ type: 'decide', ended: false });
  await vi.waitFor(() => expect(f.status()).toContain('Refused.'));
  expect(f.decisions()).toHaveLength(1);
});

it('does not call a refusal done when the vault says no, or nothing', async () => {
  const f = fixture([notice(2), notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  f.answers.decide = () => Promise.reject(new Error('fixture-secret'));
  f.press('Refuse');
  await vi.waitFor(() => expect(f.status()).toContain('did not accept'));
  f.answers.decide = async () => ({ type: 'capture' });
  f.press('Refuse');
  await vi.waitFor(() => expect(f.status()).toContain('did not confirm'));
});

it('says so when the vault can not be asked, and offers no old list', async () => {
  const f = fixture([notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(1));
  f.h.native.mockRejectedValue(new Error('fixture-secret'));
  f.toWorker.emit({ type: 'load' });
  await vi.waitFor(() => expect(f.status()).toContain('could not be asked'));
  expect(f.items()).toEqual([]);
});

it('refreshes on review and keeps the refusal message after cancel', async () => {
  const old = notice(1, { current: true });
  const held = [notice(2, { persona: 'work', current: true }), old];
  const f = fixture(held);
  await vi.waitFor(() => expect(f.items()).toHaveLength(2));
  const usual = f.h.native.getMockImplementation()!;
  const decisionList = deferred<NativeResult>();
  let holdDecisionList = true;
  f.h.native.mockImplementation(async (request) => {
    if (request.type === 'notices' && holdDecisionList) {
      holdDecisionList = false;
      return decisionList.promise;
    }
    if (request.type === 'beginLogin') held[0] = { ...old, current: false };
    return usual(request);
  });
  f.press('Refuse');
  await vi.waitFor(() => expect(f.h.native).toHaveBeenCalledTimes(4));
  const sharing = await confirming(f.h);
  sharing.cancel();
  await phase(sharing, 'cancelled');
  decisionList.resolve({ type: 'notices', notices: [old] });
  await vi.waitFor(() => expect(f.items()[0]).toContain('no longer current for this persona'));
  expect(f.status()).toContain('Sign out on the site too');
});

it('shows a sign-in as soon as it was shared', async () => {
  const held: SignInNotice[] = [];
  const f = fixture(held);
  const sharing = await confirming(f.h);
  held.push(notice(1, { current: true }));
  sharing.confirm();
  await phase(sharing, 'shared');
  await vi.waitFor(() => expect(f.items()).toHaveLength(1));
});

it('passes on only entries of the list, in the exact form', async () => {
  const f = fixture([notice(1)]);
  await vi.waitFor(() => expect(f.items()).toHaveLength(1));
  for (const input of [
    { type: 'decide', entry: notice(2).entry, approve: true },
    { type: 'decide', entry: notice(1).entry, approve: true, site: 'https://other.test' },
    { type: 'decide', entry: notice(1).entry, approve: 'yes' },
    { type: 'decide', entry: notice(1).entry },
    { type: 'capture' },
  ])
    f.toWorker.emit(input);
  f.gone.emit();
  f.toWorker.emit({ type: 'decide', entry: notice(1).entry, approve: true });
  expect(f.decisions()).toEqual([]);
});

it('refuses every place but the popup', () => {
  const popup = (h = captureHarness()) => ({
    id: h.browser.runtime.id,
    url: h.browser.runtime.getURL('popup/popup.html'),
  });
  for (const sender of [
    {},
    { ...popup(), tab: { id: 1 } },
    { ...popup(), id: 'foreign' },
    { ...popup(), url: `${site}/` },
  ]) {
    const f = fixture([notice(1)], sender);
    expect(f.disconnect).toHaveBeenCalled();
    expect(f.h.native).not.toHaveBeenCalled();
  }
});
