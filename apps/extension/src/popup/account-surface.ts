// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
/**
 * The account surface shared by the toolbar popup (popup.ts) and the side panel
 * (sidepanel/sidepanel.ts): the sign-in form when signed out; saving, the account and its
 * shortcuts when signed in. The service worker is the sole token holder. This surface only
 * reflects its state and sends it messages.
 *
 * A generation token guards refresh(), so a slow answer can't paint over a newer one.
 */
import type { SessionState } from '../shared/messages';
import { type AfterSignIn, PROVIDER_UNAVAILABLE } from '../shared/sign-in';
import { OPEN_POD_URL } from '../shared/suite';
import { mountProfileSwitcher } from './profile-switcher';
import { mountSignInForm } from './sign-in-form';
import { mountSignInView } from './sign-in-view';

/** The DOM handles a hosting page (popup.html / sidepanel.html) provides to this surface. */
export interface AccountSurfaceElements {
  readonly signedOut: HTMLElement;
  readonly loginForm: HTMLElement;
  readonly busy: HTMLElement;
  readonly signedIn: HTMLElement;
  readonly accountMenu: HTMLElement;
  readonly shortcutProfile: HTMLAnchorElement;
  /** Opens the extension's settings page. Present in both shipped surfaces. */
  readonly openSettings?: HTMLButtonElement | null;
  /** Says why the last sign-in failed while another account is signed in. */
  readonly notice?: HTMLElement | null;
}

export interface AccountSurfaceOptions {
  /** Runs each time the surface shows a signed-in account, and with null when it shows none. */
  readonly onAccount?: (webId: string | null) => void;
  /** Whether a save here has changes to keep on show through a session ending. */
  readonly saving?: () => boolean;
  /**
   * This is the popup, where how a sign-in went is said once. A side panel may be open but out
   * of sight, so it leaves the message for the popup too.
   */
  readonly popup?: boolean;
  /** Runs when the person signs out here. */
  readonly onSignOut?: () => void;
  /** The page a sign-in here can go on to save, named for the person. */
  readonly page?: () => Promise<{ readonly next: AfterSignIn; readonly label: string } | null>;
}

type View = 'signed-out' | 'busy' | 'signed-in' | 'waiting';

/**
 * `cleanup` detaches every listener this mount added. The popup can ignore it; the long-lived
 * side panel MUST call it on teardown, or a remount would stack `onMessage` listeners.
 */
export interface MountedAccountSurface {
  readonly cleanup: () => void;
  readonly refresh: () => Promise<void>;
}

/** Mounting the same document twice returns the first mount instead of a second listener set. */
const MOUNTED = new WeakMap<Document, MountedAccountSurface>();

/** Resolve the standard surface elements from a root document by their shared ids. */
export function resolveAccountSurfaceElements(doc: Document = document): AccountSurfaceElements {
  const byId = <T extends HTMLElement>(id: string): T => doc.getElementById(id) as T;
  return {
    signedOut: byId('signed-out'),
    loginForm: byId('login-form'),
    busy: byId('busy'),
    signedIn: byId('signed-in'),
    accountMenu: byId('account-menu'),
    shortcutProfile: byId<HTMLAnchorElement>('shortcut-profile'),
    openSettings: doc.getElementById('open-settings') as HTMLButtonElement | null,
    notice: doc.getElementById('account-notice'),
  };
}

function send<T>(message: unknown): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve) =>
    chrome.runtime.sendMessage(message, (reply) =>
      resolve(chrome.runtime.lastError ? undefined : reply),
    ),
  ).catch(() => undefined);
}

/** Wire the surface and paint it: "Restoring…", then signed in or signed out. */
export function mountAccountSurface(
  els: AccountSurfaceElements,
  options: AccountSurfaceOptions = {},
): MountedAccountSurface {
  const { signedOut, loginForm, busy, signedIn, accountMenu, shortcutProfile, notice } = els;
  const hostDoc = signedOut.ownerDocument;
  const existing = MOUNTED.get(hostDoc);
  if (existing) return existing;

  shortcutProfile.href = OPEN_POD_URL;
  const form = mountSignInForm(loginForm, () => void refresh());
  const progress = mountSignInView(hostDoc, (step, id) =>
    send<{ error?: string }>({ type: 'SOLID_SIGN_IN_STEP', step, ...(id ? { id } : {}) }),
  );
  const signOutError = hostDoc.createElement('p');
  signOutError.setAttribute('role', 'alert');
  signOutError.className = 'form-error';
  signOutError.hidden = true;
  const unavailable = hostDoc.createElement('div');
  unavailable.className = 'card';
  unavailable.hidden = true;
  const problem = hostDoc.createElement('p');
  problem.className = 'form-error';
  problem.setAttribute('role', 'alert');
  const retry = hostDoc.createElement('button');
  retry.type = 'button';
  retry.className = 'secondary';
  retry.textContent = 'Check account again';
  retry.addEventListener('click', async () => {
    if (retry.getAttribute('aria-disabled') === 'true') return;
    retry.setAttribute('aria-disabled', 'true');
    await refresh();
    retry.removeAttribute('aria-disabled');
    if (cleaned || !unavailable.hidden || hostDoc.activeElement !== hostDoc.body) return;
    const next = signedOut.hidden ? signedIn : signedOut;
    next.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')?.focus();
  });
  unavailable.append(problem, retry);
  progress.root.append(signOutError, unavailable);
  signedOut.before(progress.root);

  function show(view: View): void {
    signedOut.hidden = view !== 'signed-out';
    busy.hidden = view !== 'busy';
    signedIn.hidden = view !== 'signed-in';
  }

  let refreshGeneration = 0;
  let cleaned = false;

  function renderSignedIn(state: SessionState): void {
    accountMenu.setAttribute('webid', state.webId ?? '');
    accountMenu.setAttribute('name', state.name ?? '');
    const name = hostDoc.getElementById('account-name');
    const host = hostDoc.getElementById('account-host');
    if (name) name.textContent = state.name || 'Your account';
    if (host) {
      try {
        host.textContent = new URL(state.webId ?? '').host;
      } catch {
        host.textContent = '';
      }
    }
    if (state.photoUrl) accountMenu.setAttribute('avatar-url', state.photoUrl);
    else accountMenu.removeAttribute('avatar-url');
    if (notice) {
      const message = state.signInError ?? (state.providerUnavailable ? PROVIDER_UNAVAILABLE : '');
      notice.textContent = message;
      notice.hidden = !message;
    }
    show('signed-in');
    // Said once, here; the next surface to open has nothing left to say.
    if (options.popup && (state.signInError || state.signIn?.signedInAs))
      void send({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
    options.onAccount?.(state.webId);
  }

  async function refresh(): Promise<void> {
    if (cleaned) return;
    const generation = ++refreshGeneration;
    const state = await send<SessionState & { error?: string }>({ type: 'SOLID_GET_STATE' });
    if (generation !== refreshGeneration) return; // a newer refresh superseded this one
    if (!state || state.error) {
      // A failed read is not a sign-out. Keep edits and hide stale account controls.
      signedIn.setAttribute('data-signed-out', '');
      if (notice) notice.hidden = true;
      progress.show({}, false);
      progress.forget();
      show(options.saving?.() ? 'signed-in' : 'waiting');
      unavailable.hidden = false;
      problem.textContent = 'We couldn’t check which account is signed in.';
      return;
    }
    unavailable.hidden = true;
    problem.textContent = '';
    const signIn = state?.signIn ?? {};
    const active = !!state?.isActive && !!state.webId;
    progress.show(signIn, active);
    signedIn.toggleAttribute('data-signed-out', !active);
    if (active) renderSignedIn(state);
    // The form that asked for the sign-in comes back as it was if the sign-in is cancelled.
    else if (signIn.underway) show('waiting');
    else if (options.saving?.()) {
      if (notice) {
        notice.hidden = false;
        notice.textContent = 'You’re signed out. Your changes are still here.';
      }
      show('signed-in');
    } else {
      progress.forget();
      form.setRecent(state?.recentAccounts ?? []);
      form.setAddress(signIn.address ?? '');
      const page = signIn.held ? null : await options.page?.().catch(() => null);
      if (generation !== refreshGeneration) return;
      if (signIn.heldId) form.setNext({ save: 'held', id: signIn.heldId });
      else form.setNext(page?.next ?? null, page?.label);
      show('signed-out');
      if (state?.signInError) {
        form.setError(state.signInError);
        if (options.popup) void send({ type: 'SOLID_SIGN_IN_STEP', step: 'seen' });
      }
      options.onAccount?.(null);
    }
  }

  const profiles = mountProfileSwitcher(signedIn.parentElement!);
  const detachers: Array<() => void> = [profiles.cleanup, () => progress.root.remove()];

  // The account-menu emits `sign-out` → tear down in the worker, then re-render.
  const onSignOut = (): void => {
    options.onSignOut?.();
    progress.forget();
    signOutError.hidden = true;
    void send<{ ok?: boolean }>({ type: 'SOLID_LOGOUT' }).then(async (result) => {
      await refresh();
      if (cleaned || result?.ok) return;
      signOutError.hidden = false;
      signOutError.textContent =
        'Sign-out couldn’t finish. Check your account and any saves still waiting on this browser.';
      signOutError.scrollIntoView?.({ block: 'nearest' });
    });
  };
  accountMenu.addEventListener('sign-out', onSignOut);
  detachers.push(() => accountMenu.removeEventListener('sign-out', onSignOut));

  // Settings live on the extension's own options page, the only context allowed to change
  // them. This control only asks Chrome to open that page; it carries no setting itself.
  const { openSettings } = els;
  if (openSettings) {
    const onOpenSettings = (): void => {
      void chrome.runtime.openOptionsPage();
    };
    openSettings.addEventListener('click', onOpenSettings);
    detachers.push(() => openSettings.removeEventListener('click', onOpenSettings));
  }

  // Another context signed in or out, or the session ended: read the state again.
  const onRuntimeMessage = (message: { type?: string }): void => {
    if (message?.type === 'SOLID_STATE_CHANGED') {
      void refresh();
      void profiles.controller.refresh();
    }
  };
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  detachers.push(() => chrome.runtime?.onMessage?.removeListener?.(onRuntimeMessage));

  show('busy');
  void refresh();

  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    refreshGeneration++; // any in-flight refresh resolving after teardown is a no-op
    for (const detach of detachers) detach();
    MOUNTED.delete(hostDoc);
  };
  const mounted: MountedAccountSurface = { cleanup, refresh };
  MOUNTED.set(hostDoc, mounted);
  return mounted;
}
