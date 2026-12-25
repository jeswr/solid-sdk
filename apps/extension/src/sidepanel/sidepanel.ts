// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Claude Opus 5.6
/**
 * The side panel: the popup's account surface, kept open while the person browses, plus the
 * list of sites with access. It reads the current page only when asked to save it.
 */

// Side-effect import: registers <jeswr-account-menu>, <jeswr-theme-toggle>, etc.
import '@jeswr/solid-elements';
import { mountAccountSurface, resolveAccountSurfaceElements } from '../popup/account-surface';
import { mountSaveForm } from '../save/save-form';
import { mountWaitingList } from '../save/waiting-list';
import { GrantsController } from './grants-controller';
import { mountGrantsView } from './grants-view';

// Wire the shared account surface (busy → signed-in / signed-out, all the auth invariants).
// The side panel is LONG-LIVED (persists across navigation), so — unlike the ephemeral popup —
// we keep the cleanup handle and detach the listeners on teardown. Without this, the long-lived
// `chrome.runtime.onMessage` listener (and its refresh() calls) would leak / accumulate across
// any remount. (mountAccountSurface also guards against double-mounting the same document.)
const launch = document.getElementById('save-page') as HTMLButtonElement;
const saveRoot = document.getElementById('save') as HTMLElement;
const closeSave = (): void => {
  const focused = saveRoot.contains(document.activeElement);
  saveRoot.hidden = true;
  launch.hidden = false;
  if (focused) launch.focus();
};
const save = mountSaveForm(saveRoot, {
  onSignedOut: closeSave,
  onInterrupted: () => {
    saveRoot.hidden = false;
    launch.hidden = true;
    void surface.refresh();
  },
  finish: { label: 'Done', run: closeSave },
});
launch.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return;
  launch.hidden = true;
  saveRoot.hidden = false;
  await save.load({ tabId: tab.id });
  (saveRoot.querySelector('#save-heading') as HTMLElement | null)?.focus();
});
<<<<<<< HEAD
const cleanupWaiting = mountWaitingList(document.getElementById('waiting') as HTMLElement);
const { cleanup } = mountAccountSurface(resolveAccountSurfaceElements(), {
=======
const surface = mountAccountSurface(resolveAccountSurfaceElements(), {
  saving: () => save.interrupted(),
  onSignOut: () => save.clear(),
>>>>>>> ext/signin
  onAccount: (webId) => {
    if (!webId) closeSave();
  },
});
const grants = new GrantsController({
  send: (message) => chrome.runtime.sendMessage(message),
  subscribe: (listener) => {
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  },
});
const cleanupGrants = mountGrantsView(document.getElementById('grants')!, grants);

// `pagehide` fires when the panel document is torn down (closed / navigated away); detach there.
globalThis.addEventListener?.(
  'pagehide',
  () => {
    cleanupGrants();
    grants.dispose();
    save.dispose();
<<<<<<< HEAD
    cleanupWaiting();
    cleanup();
=======
    surface.cleanup();
>>>>>>> ext/signin
  },
  { once: true },
);
