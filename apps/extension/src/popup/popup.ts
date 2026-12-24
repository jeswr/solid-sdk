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
import { mountSaveForm } from '../save/save-form';
import { mountAccountSurface, resolveAccountSurfaceElements } from './account-surface';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const save = mountSaveForm(el('save'), { onSignedOut: (root) => root.replaceChildren() });
let shownFor: string | null = null;
mountAccountSurface(resolveAccountSurfaceElements(), {
  onAccount: (webId) => {
    // A repaint for the same account must not throw away what the person has typed.
    if (webId === shownFor) return;
    shownFor = webId;
    if (webId) void saveActiveTab();
  },
});

/** The page behind this popup. Opening the popup is the person's request to read it. */
async function saveActiveTab(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) await save.load({ tabId: tab.id });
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
