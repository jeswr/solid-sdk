// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8
/**
 * Listener-lifecycle for the shared account surface (account-surface.ts) — the roborev finding
 * that the long-lived side panel must NOT leak / accumulate `chrome.runtime.onMessage` listeners.
 *
 * The popup is ephemeral (torn down with its document) so it may ignore the return value, but
 * the side panel is LONG-LIVED, so mountAccountSurface():
 *   (1) returns a `cleanup()` that removes the onMessage listener it added;
 *   (2) guards against double-mounting the SAME document (a second mount stacks no listeners).
 *
 * These run on the real custom elements (jsdom + @jeswr/solid-elements) so they exercise the
 * real wiring path, not a stub.
 */

import '@jeswr/solid-elements';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type MountedAccountSurface,
  mountAccountSurface,
  resolveAccountSurfaceElements,
} from '../src/popup/account-surface';
import type { Profile } from '../src/shared/messages';

let onMessageListeners: Array<(message: { type?: string }) => void>;

/**
 * Mount the surface AND track the handle so afterEach can tear it down. The mount guard is keyed
 * on the (shared, per-file) jsdom `document`, so a test that left a live mount would otherwise
 * leak the guard entry into the next test — tracking + cleanup keeps the tests independent.
 */
const liveMounts: MountedAccountSurface[] = [];
function mount(): MountedAccountSurface {
  const handle = mountAccountSurface(resolveAccountSurfaceElements());
  liveMounts.push(handle);
  return handle;
}

/** Build the surface markup exactly as popup.html / sidepanel.html do. */
function mountSurfaceDom(): void {
  document.body.innerHTML = `
    <section id="signed-out" hidden>
      <div id="login-form"></div>
    </section>
    <section id="busy" hidden></section>
    <section id="signed-in" hidden>
      <p id="account-notice" role="alert" hidden></p>
      <jeswr-account-menu id="account-menu"></jeswr-account-menu>
      <a id="shortcut-profile" href="#"></a>
    </section>
  `;
}

/** A chrome stub whose onMessage add/removeListener are observable. */
function installChrome(): void {
  onMessageListeners = [];
  vi.stubGlobal('chrome', {
    runtime: {
      lastError: undefined as { message?: string } | undefined,
      sendMessage: (message: { type?: string }, callback: (response: unknown) => void) => {
        if (message?.type === 'SOLID_GET_STATE') {
          callback({
            webId: null,
            isActive: false,
            name: null,
            photoUrl: null,
            recentAccounts: [],
          });
        } else {
          callback({ ok: true });
        }
      },
      onMessage: {
        addListener: (fn: (message: { type?: string }) => void) => {
          onMessageListeners.push(fn);
        },
        removeListener: (fn: (message: { type?: string }) => void) => {
          onMessageListeners = onMessageListeners.filter((l) => l !== fn);
        },
      },
    },
  });
}

beforeEach(() => {
  mountSurfaceDom();
  installChrome();
});

afterEach(() => {
  // Tear down any still-live mount so its guard entry doesn't leak into the next test.
  for (const m of liveMounts) m.cleanup();
  liveMounts.length = 0;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('mountAccountSurface — listener lifecycle (long-lived side panel)', () => {
  it.each([
    'storage',
    'channel',
    'synchronous',
  ])('keeps edits and retries a failed account lookup (%s)', async (stage) => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    const onAccount = vi.fn();
    let failed = true;
    Object.assign(chrome.runtime, {
      sendMessage: (message: { type?: string }, reply: (response: unknown) => void) => {
        if (message.type !== 'SOLID_GET_STATE' || !failed) return send(message, reply);
        if (stage === 'synchronous') throw new Error('Internal error');
        if (stage === 'channel') chrome.runtime.lastError = { message: 'Internal error' };
        reply({ error: 'Internal error' });
        chrome.runtime.lastError = undefined;
      },
    });
    const surface = mountAccountSurface(resolveAccountSurfaceElements(), {
      onAccount,
      saving: () => failed,
    });
    liveMounts.push(surface);
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('We couldn’t check which account is signed in.'),
    );
    expect(document.body.textContent).not.toContain('Internal error');
    expect(document.getElementById('signed-in')!.hidden).toBe(false);
    expect(document.getElementById('signed-in')!.hasAttribute('data-signed-out')).toBe(true);
    expect(document.getElementById('signed-out')!.hidden).toBe(true);
    expect(onAccount).not.toHaveBeenCalled();
    const retry = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Check account again',
    )!;
    failed = false;
    retry.click();
    await vi.waitFor(() => expect(onAccount).toHaveBeenCalledWith(null));
    expect(retry.parentElement?.hidden).toBe(true);
    expect(document.getElementById('signed-out')!.hidden).toBe(false);
  });

  it('offers a retry instead of a second sign-in while the account is unknown', async () => {
    Object.assign(chrome.runtime, {
      sendMessage: (_: unknown, reply: (state?: object) => void) => reply(),
    });
    mount();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('We couldn’t check which account is signed in.'),
    );
    expect(document.getElementById('signed-out')!.hidden).toBe(true);
    expect(document.getElementById('signed-in')!.hidden).toBe(true);
    expect(document.getElementById('busy')!.hidden).toBe(true);
  });

  it('warns when sign-out cannot finish and leaves out storage internals', async () => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.assign(chrome.runtime, {
      sendMessage: (message: { type?: string }, reply: (response: unknown) => void) => {
        if (message.type === 'SOLID_LOGOUT') reply({ error: 'Unexpected storage detail' });
        else send(message, reply);
      },
    });
    mount();
    document.getElementById('account-menu')!.dispatchEvent(new CustomEvent('sign-out'));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Sign-out couldn’t finish'));
    expect(document.body.textContent).not.toContain('Unexpected storage detail');
    expect(document.querySelector('#sign-in-progress [role=alert]')?.hasAttribute('hidden')).toBe(
      false,
    );
  });
  it('does not start a stale refresh when logout completes after remount', async () => {
    let completeLogout!: () => void;
    const read = vi.fn(() => ({ isActive: true, webId: 'https://new.example/me' }));
    Object.assign(chrome.runtime, {
      sendMessage: (message: { type: string }, callback: (response: unknown) => void) => {
        if (message.type === 'SOLID_LOGOUT') {
          completeLogout = () => callback({ ok: true });
        } else {
          callback(message.type === 'SOLID_GET_STATE' ? read() : { profiles: [] });
        }
      },
    });
    const original = mount();
    document.getElementById('account-menu')!.dispatchEvent(new CustomEvent('sign-out'));
    original.cleanup();
    mount();
    expect(read).toHaveBeenCalledTimes(2);
    completeLogout();
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('refreshes both account surfaces and profile lists after a partially committed removal', async () => {
    let profile: Profile = {
      id: '1',
      webId: 'https://fixture.invalid/me',
      issuer: 'https://fixture.invalid/',
      label: 'Personal',
      sessionState: 'active',
      dpopKeyRef: '1',
    };
    vi.stubGlobal('chrome', {
      runtime: {
        ...chrome.runtime,
        sendMessage: (message: { type: string }, callback: (response: unknown) => void) => {
          if (message.type === 'SOLID_PROFILES_LIST') {
            callback({ ok: true, profiles: [profile], defaultProfileId: '1' });
          } else if (message.type === 'SOLID_GET_STATE') {
            const active = profile.sessionState === 'active';
            callback({
              isActive: active,
              webId: active ? profile.webId : null,
              name: active ? profile.label : null,
              photoUrl: null,
              recentAccounts: [],
            });
          } else if (message.type === 'SOLID_PROFILE_REMOVE') {
            profile = { ...profile, sessionState: 'removing' };
            // The worker broadcasts the persisted revocation even when its purge fails.
            for (const listener of onMessageListeners) listener({ type: 'SOLID_STATE_CHANGED' });
            callback({ error: 'Cache unavailable.' });
          } else callback({ ok: true });
        },
      },
    });
    const panel = document.implementation.createHTMLDocument();
    panel.body.innerHTML = document.body.innerHTML;
    mount();
    liveMounts.push(mountAccountSurface(resolveAccountSurfaceElements(panel)));
    await vi.waitFor(() => {
      for (const doc of [document, panel]) {
        expect(doc.getElementById('signed-in')?.hidden).toBe(false);
        expect(doc.getElementById('profile-list')?.textContent).toContain('Signed in');
      }
    });

    document.querySelector<HTMLButtonElement>('[data-focus="remove:1"]')!.click();
    document
      .getElementById('profile-editor')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      for (const doc of [document, panel]) {
        expect(doc.getElementById('signed-in')?.hidden).toBe(true);
        expect(doc.getElementById('signed-out')?.hidden).toBe(false);
        expect(doc.getElementById('profile-list')?.textContent).toContain('Removal pending');
        expect(doc.querySelector<HTMLButtonElement>('[data-focus="default:1"]')?.disabled).toBe(
          true,
        );
        expect(doc.querySelector<HTMLButtonElement>('[data-focus="remove:1"]')?.disabled).toBe(
          false,
        );
      }
      expect(document.getElementById('profile-error')?.textContent).toBe('Cache unavailable.');
    });
  });

  it('registers exactly one onMessage listener on mount', () => {
    mount();
    expect(onMessageListeners).toHaveLength(1);
  });

  it('cleanup() removes the onMessage listener it added', () => {
    const { cleanup } = mount();
    expect(onMessageListeners).toHaveLength(1);
    cleanup();
    expect(onMessageListeners).toHaveLength(0);
  });

  it('cleanup() is idempotent (a second call does not throw / under-remove)', () => {
    const { cleanup } = mount();
    cleanup();
    expect(() => cleanup()).not.toThrow();
    expect(onMessageListeners).toHaveLength(0);
  });

  it('guards a double-mount on the SAME document — no second listener is stacked', () => {
    const first = mount();
    const second = mount();
    // Still exactly one listener; the second call returned the existing handle.
    expect(onMessageListeners).toHaveLength(1);
    expect(second).toBe(first);
  });

  it('after cleanup() a fresh mount works again (re-registers a single listener)', () => {
    const { cleanup } = mount();
    cleanup();
    expect(onMessageListeners).toHaveLength(0);
    mount();
    expect(onMessageListeners).toHaveLength(1);
  });
});

describe('how a sign-in went', () => {
  const states = (state: object) => {
    const steps: unknown[] = [];
    Object.assign(chrome.runtime, {
      sendMessage: (message: { type: string; step?: string }, reply: (value: unknown) => void) => {
        if (message.type === 'SOLID_SIGN_IN_STEP') steps.push(message.step);
        reply(message.type === 'SOLID_GET_STATE' ? { recentAccounts: [], ...state } : {});
      },
    });
    return steps;
  };
  const show = async (options: Parameters<typeof mountAccountSurface>[1]) => {
    liveMounts.push(mountAccountSurface(resolveAccountSurfaceElements(), options));
    await new Promise((resolve) => setTimeout(resolve));
  };
  const visible = (id: string) => !document.getElementById(id)!.closest('[hidden]');

  it.each([
    true,
    false,
  ])('keeps the account visible through a provider outage (popup %s)', async (popup) => {
    const state = { webId: 'https://pod.example/me', isActive: true, providerUnavailable: true };
    const steps = states(state);
    const onAccount = vi.fn();
    await show({ popup, onAccount });
    const notice = document.getElementById('account-notice')!;
    expect(visible('account-notice')).toBe(true);
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toMatch(/couldn’t reach your sign-in provider.*try again/i);
    expect(visible('signed-out')).toBe(false);
    expect(onAccount).toHaveBeenLastCalledWith(state.webId);
    await liveMounts[0].refresh();
    expect(visible('account-notice')).toBe(true);
    expect(steps).toEqual([]);
    state.providerUnavailable = false;
    await liveMounts[0].refresh();
    expect(visible('account-notice')).toBe(false);
    expect(onAccount.mock.calls).toEqual([[state.webId], [state.webId], [state.webId]]);
  });

  it('shows the way to the other window instead of an empty form', async () => {
    const steps = states({ signIn: { underway: { with: 'pods.example', window: true } } });
    await show({ popup: true });
    expect(visible('signed-out')).toBe(false);
    expect(document.getElementById('sign-in-waiting-title')!.textContent).toBe(
      'Finish signing in in the other window',
    );
    for (const step of ['show', 'cancel'])
      document.querySelector<HTMLButtonElement>(`[data-step="${step}"]`)!.click();
    expect(steps).toEqual(['show', 'cancel']);
  });

  it.each([
    [true, ['seen']],
    [false, []],
  ])('says why it failed and keeps the address (popup %s)', async (popup, expected) => {
    const steps = states({ signInError: 'Closed.', signIn: { address: 'pods.example' } });
    await show({ popup });
    expect(document.getElementById('sign-in-error')!.textContent).toBe('Closed.');
    expect((document.getElementById('sign-in-address') as HTMLInputElement).value).toBe(
      'pods.example',
    );
    expect(steps).toEqual(expected);
  });

  it('names the page of a kept form as text, and keeps a waiting save on show', async () => {
    states({ signIn: { held: '<img src=x>' } });
    let saving = true;
    await show({ saving: () => saving });
    expect(visible('signed-in')).toBe(true);
    saving = false;
    await liveMounts[0].refresh();
    expect(visible('signed-out')).toBe(true);
    expect(document.getElementById('sign-in-held-text')!.textContent).toContain('“<img src=x>”');
  });
});
