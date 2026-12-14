// @vitest-environment jsdom
// AUTHORED-BY Claude Fable 5.2
/**
 * Sign-in and Settings on the popup and side panel. Settings only asks Chrome to open the
 * extension's own options page (the sole context that may change a setting); it sends no
 * worker message and carries no setting value.
 */

import '@jeswr/solid-elements';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type MountedAccountSurface,
  mountAccountSurface,
  resolveAccountSurfaceElements,
} from '../src/popup/account-surface';

const surfaces = ['popup/popup.html', 'sidepanel/sidepanel.html'] as const;
let mounted: MountedAccountSurface | undefined;
let sent: Array<{ type?: string }>;
let openOptionsPage: ReturnType<typeof vi.fn>;

// jsdom gives this module an http: URL, so resolve from the package root Vitest runs in.
function load(surface: (typeof surfaces)[number], recent = false): HTMLButtonElement {
  const recentAccounts = recent
    ? [{ webId: 'https://example.test/profile#me', name: 'Alex', photoUrl: null }]
    : [];
  const html = readFileSync(resolve(process.cwd(), 'src', surface), 'utf8');
  const body = /<body>([\s\S]*)<script/.exec(html)![1];
  document.body.innerHTML = body;
  sent = [];
  openOptionsPage = vi.fn(() => Promise.resolve());
  vi.stubGlobal('chrome', {
    runtime: {
      openOptionsPage,
      sendMessage: (message: { type?: string }, callback: (response: unknown) => void) => {
        sent.push(message);
        callback(
          message.type === 'SOLID_GET_STATE'
            ? { webId: null, isActive: false, name: null, photoUrl: null, recentAccounts }
            : { ok: true, profiles: [], defaultProfileId: null },
        );
      },
      onMessage: { addListener: () => {}, removeListener: () => {} },
    },
  });
  mounted = mountAccountSurface(resolveAccountSurfaceElements());
  return document.getElementById('open-settings') as HTMLButtonElement;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe.each(surfaces)('%s account controls', (surface) => {
  it.each([
    false,
    true,
  ])('labels the sign-in input Account ID (recent account %s)', async (recent) => {
    load(surface, recent);
    await vi.waitFor(() => expect(document.getElementById('signed-out')?.hidden).toBe(false));
    const panel = document.querySelector('jeswr-login-panel')!;
    await panel.updateComplete;
    expect(panel.shadowRoot!.querySelector('p')?.textContent).toBe('Your account ID is a URL.');
    if (recent) {
      const alternate = panel.shadowRoot!.querySelector<HTMLButtonElement>(
        'button[part="add-account"]',
      )!;
      expect(alternate.textContent?.trim()).toBe('Use a different account');
      alternate.click();
      await panel.updateComplete;
    }
    const input = panel.shadowRoot!.querySelector('input[type="url"]') as HTMLInputElement;
    expect(input.labels).toHaveLength(1);
    expect(input.labels![0].textContent?.trim()).toBe('Account ID');
    expect(input.labels![0].control).toBe(input);
  });

  it('is a named native button outside the signed-in and signed-out sections', () => {
    const button = load(surface);
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.textContent?.trim()).toBe('Settings');
    expect(button.hasAttribute('aria-label')).toBe(false);
    expect(button.disabled).toBe(false);
    // Reachable in every view: the client mode matters before the first sign-in.
    expect(button.closest('[hidden]')).toBeNull();
    expect(button.closest('#signed-in, #signed-out, #busy')).toBeNull();
    expect(button.closest('footer')).not.toBeNull();
  });

  it('opens the options page once per activation and sends no worker message for it', async () => {
    const button = load(surface);
    await vi.waitFor(() => expect(document.getElementById('signed-out')?.hidden).toBe(false));
    const before = sent.length;
    button.click();
    expect(openOptionsPage).toHaveBeenCalledTimes(1);
    expect(openOptionsPage).toHaveBeenCalledWith();
    button.click();
    expect(openOptionsPage).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(before);
  });

  it('stops opening the page after the surface is cleaned up', () => {
    const button = load(surface);
    mounted!.cleanup();
    button.click();
    expect(openOptionsPage).not.toHaveBeenCalled();
  });
});

describe('a host document without the control', () => {
  it('mounts without it', () => {
    const button = load('popup/popup.html');
    mounted!.cleanup();
    button.remove();
    expect(resolveAccountSurfaceElements().openSettings).toBeNull();
    mounted = mountAccountSurface(resolveAccountSurfaceElements());
    expect(openOptionsPage).not.toHaveBeenCalled();
  });
});
