// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Claude Opus 5.6
/**
 * The toolbar popup: sign in, save the page you are on, open your pod, manage accounts. It runs
 * no sign-in and holds no token; it asks the service worker and shows its state. The account
 * surface is shared with the side panel (account-surface.ts), the save form with the side panel
 * and the save window (save/save-form.ts).
 */

// Side-effect import: registers <jeswr-account-menu>, <jeswr-theme-toggle>, etc.
import '@jeswr/solid-elements';
import { savableAddress } from '../background/save/address';
import { mountSaveForm } from '../save/save-form';
<<<<<<< HEAD
import { mountWaitingList } from '../save/waiting-list';
=======
import { plainText } from '../shared/plain-text';
>>>>>>> ext/signin
import type { GrantsResponse } from '../sidepanel/grants-controller';
import { mountAccountSurface, resolveAccountSurfaceElements } from './account-surface';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

<<<<<<< HEAD
const save = mountSaveForm(el('save'), { onSignedOut: (root) => root.replaceChildren() });
mountWaitingList(el('waiting'));
=======
const save = mountSaveForm(el('save'), {
  onSignedOut: (root) => root.replaceChildren(),
  onInterrupted: () => void surface.refresh(),
});
>>>>>>> ext/signin
let shownFor: string | null = null;
const surface = mountAccountSurface(resolveAccountSurfaceElements(), {
  popup: true,
  saving: () => save.interrupted(),
  onSignOut: () => save.clear(),
  page: async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined || !savableAddress(tab.url)) return null;
    return {
      next: { save: 'page', tabId: tab.id, address: tab.url, title: tab.title },
      label: `Then save “${plainText(tab.title || new URL(tab.url!).host, 60)}”`,
    };
  },
  onAccount: (webId) => {
    // A repaint for the same account must not throw away what the person has typed.
    if (webId === shownFor) return;
    shownFor = webId;
    // Signed in again to finish a save: the form goes on by itself.
    if (save.interrupted()) return;
    if (webId) void saveActiveTab();
  },
});

/** The page behind this popup. Opening the popup is the person's request to read it. */
async function saveActiveTab(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  void showSites(tab);
  if (tab.id !== undefined) await save.load({ tabId: tab.id });
}

/** Leads to the side panel's list, and says when the page behind this popup is on it. */
async function showSites(tab: chrome.tabs.Tab): Promise<void> {
  if (!chrome.sidePanel?.open) return;
  // Chrome opens the panel only straight from the click, so the window is known beforehand.
  el('open-sites').hidden = false;
  const open = () =>
    void chrome.sidePanel.open({ windowId: tab.windowId }).then(
      () => window.close(),
      () => {},
    );
  el('open-sites').onclick = open;
  el('manage-site').onclick = open;
  if (!URL.canParse(tab.url ?? '')) return;
  const { origin, host } = new URL(tab.url!);
  const reply = (await chrome.runtime
    .sendMessage({ type: 'SOLID_ORIGIN_GRANTS_LIST' })
    .catch(() => undefined)) as GrantsResponse | undefined;
  const now = Date.now();
  const grant = reply?.grants?.find((held) => held.origin === origin);
  const live = !!grant && (grant.expiresAt === undefined || grant.expiresAt > now);
  el('site-access-text').textContent = live ? `${host} has access to data in your pod.` : '';
  el('site-access').hidden = !live;
}

// First-run pin nudge (extensions can't self-pin) — popup-only onboarding.
const pinNudge = el('pin-nudge');
void (async () => {
  if (!(await chrome.storage.local.get('solid:show-pin-nudge'))['solid:show-pin-nudge']) return;
  // Somebody who has pinned it already needs no reminder. Not every browser can say.
  const settings = await chrome.action?.getUserSettings?.().catch(() => undefined);
  if (!settings?.isOnToolbar) pinNudge.hidden = false;
})();
el<HTMLButtonElement>('pin-nudge-dismiss').addEventListener('click', () => {
  pinNudge.hidden = true;
  void chrome.storage.local.remove('solid:show-pin-nudge');
});
