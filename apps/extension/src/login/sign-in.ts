// AUTHORED-BY Claude Opus 5.6
/** The window a site's request for access opens when nobody is signed in. */
import { applyResolvedTheme, readStoredTheme, resolveTheme } from '@jeswr/solid-elements';
import { mountSignInForm } from '../popup/sign-in-form';
import { readState } from '../save/save-form';
import type { LoginDecisionMessage, PendingLoginView } from '../shared/messages';

const byId = (id: string): HTMLElement => document.getElementById(id)!;

async function main(): Promise<void> {
  applyResolvedTheme(resolveTheme(readStoredTheme() ?? 'system'));
  const loginId = new URLSearchParams(window.location.search).get('loginId') ?? '';
  let decided = false;
  const decide = (approved: boolean): Promise<unknown> => {
    if (decided) return Promise.resolve();
    decided = true;
    const message: LoginDecisionMessage = { type: 'SOLID_LOGIN_DECISION', loginId, approved };
    return chrome.runtime.sendMessage(message).catch(() => {});
  };
  byId('cancel').addEventListener('click', () => void decide(false).finally(() => window.close()));
  // Closing the window is a refusal; it never overrides an answer already sent.
  window.addEventListener('pagehide', () => void decide(false));

  const view = (await chrome.runtime
    .sendMessage({ type: 'SOLID_GET_PENDING_LOGIN', loginId })
    .catch(() => null)) as PendingLoginView | null;
  if (!view) {
    byId('request-error').textContent =
      'This request has expired. Go back to the site and try again.';
    return;
  }
  byId('origin').textContent = view.origin;
  // The request goes on in its own window, which shows what the site asks for.
  const form = mountSignInForm(
    byId('login-form'),
    () => void decide(true).finally(() => window.close()),
  );
  byId('login-form').hidden = false;
  form.setRecent((await readState())?.recentAccounts ?? []);
}

void main();
