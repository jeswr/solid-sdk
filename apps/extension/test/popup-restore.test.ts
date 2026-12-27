// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 4.8
/**
 * The popup shows what the service worker already knows. It asks for the state on open, so a
 * returning person lands signed in without signing in again, with the page they are on ready
 * to save; anyone else sees the sign-in form.
 *
 * popup.ts wires everything at import time, so each test resets the module registry, the DOM
 * and a fresh chrome stub, then imports it once.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let sent: unknown[] = [];

interface PopupChromeOptions {
  /** The SOLID_GET_STATE reply (the SW's restored-session decision). */
  state: Record<string, unknown>;
}

/** Build the popup's markup exactly as popup.html does (the bits popup.ts queries). */
function mountPopupDom(): void {
  document.body.innerHTML = `
    <div id="pin-nudge" hidden></div>
    <button id="pin-nudge-dismiss" type="button"></button>
    <section id="signed-out" hidden>
      <div id="login-form"></div>
    </section>
    <section id="busy" hidden></section>
    <section id="signed-in" hidden>
      <section id="save"></section>
      <section id="waiting" hidden></section>
      <jeswr-account-menu id="account-menu"></jeswr-account-menu>
      <a id="shortcut-profile" href="#"></a>
    </section>
  `;
}

/** Stub chrome.* so popup.ts's SOLID_GET_STATE / storage calls resolve deterministically. */
function installPopupChrome({ state }: PopupChromeOptions): void {
  vi.stubGlobal('chrome', {
    runtime: {
      lastError: undefined as { message?: string } | undefined,
      sendMessage: (message: { type?: string }, callback: (response: unknown) => void) => {
        sent.push(message);
        if (message?.type === 'SOLID_GET_STATE') callback(state);
        else callback({ ok: true });
      },
      onMessage: { addListener: () => {} },
    },
    tabs: { query: () => Promise.resolve([{ id: 7 }]) },
    storage: {
      local: {
        get: () => Promise.resolve({}),
        remove: () => Promise.resolve(),
      },
    },
  });
}

/** Load the side-effecting popup module fresh, then let its async refresh() settle. */
async function loadPopup(): Promise<void> {
  vi.resetModules();
  await import('../src/popup/popup');
  // refresh() is async (awaits SOLID_GET_STATE); flush microtasks + the controller render.
  await new Promise((resolve) => setTimeout(resolve, 50));
}

const visible = (id: string): boolean =>
  !(document.getElementById(id) as HTMLElement | null)?.hidden;

beforeEach(() => {
  sent = [];
  mountPopupDom();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  document.body.innerHTML = '';
});

describe('popup session restore', () => {
  it('a returning user with a live SW session lands SIGNED-IN with no re-auth', async () => {
    installPopupChrome({
      state: {
        webId: 'https://alice.pod.example/profile/card#me',
        isActive: true,
        name: 'Alice',
        photoUrl: null,
        recentAccounts: [],
      },
    });
    await loadPopup();

    // Silent restore succeeded: the signed-in surface is shown, NOT the login prompt.
    expect(visible('signed-in')).toBe(true);
    expect(visible('signed-out')).toBe(false);
    expect(visible('busy')).toBe(false);
    // The account menu reflects the restored identity.
    expect(document.getElementById('account-menu')?.getAttribute('webid')).toBe(
      'https://alice.pod.example/profile/card#me',
    );
    // Opening the popup is the request to read the page behind it, and only that tab.
    expect(sent).toContainEqual({ type: 'SOLID_SAVE_DRAFT', tabId: 7 });
  });

  it('no active SW session → falls back to the SIGNED-OUT login surface', async () => {
    installPopupChrome({
      state: { webId: null, isActive: false, name: null, photoUrl: null, recentAccounts: [] },
    });
    await loadPopup();

    expect(visible('signed-out')).toBe(true);
    expect(document.querySelector('#login-form form')).not.toBeNull();
    // Nothing reads the page until someone is signed in.
    expect(JSON.stringify(sent)).not.toContain('SOLID_SAVE_DRAFT');
    expect(visible('signed-in')).toBe(false);
    expect(visible('busy')).toBe(false);
  });
});
