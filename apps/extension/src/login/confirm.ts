// AUTHORED-BY Claude Opus 5.6
/** Extension-owned window that asks before a site's sign-in request goes any further. */
import { applyResolvedTheme, readStoredTheme, resolveTheme } from '@jeswr/solid-elements';
import type { ActionResult, LoginDecisionMessage, PendingLoginView } from '../shared/messages';

const byId = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

async function main(): Promise<void> {
  applyResolvedTheme(resolveTheme(readStoredTheme() ?? 'system'));
  const loginId = new URLSearchParams(window.location.search).get('loginId');
  const proceed = byId<HTMLButtonElement>('continue');
  let decided = false;
  const showError = (message: string) => {
    proceed.disabled = true;
    byId('error').textContent = message;
    byId('error').hidden = false;
  };
  const decide = (approved: boolean) => {
    if (decided || !loginId) return;
    decided = true;
    proceed.disabled = true;
    const message: LoginDecisionMessage = { type: 'SOLID_LOGIN_DECISION', loginId, approved };
    chrome.runtime.sendMessage(message, (result: ActionResult | undefined) => {
      if (result?.error) showError(result.error);
      else window.close();
    });
  };
  byId('cancel').addEventListener('click', () => {
    if (decided || !loginId) window.close();
    else decide(false);
  });
  proceed.addEventListener('click', () => decide(true));
  // Closing the window is a refusal; it never overrides a decision already sent.
  window.addEventListener('pagehide', () => {
    try {
      decide(false);
    } catch {
      // Best effort while the window is being destroyed.
    }
  });

  const view = loginId
    ? ((await chrome.runtime
        .sendMessage({ type: 'SOLID_GET_PENDING_LOGIN', loginId })
        .catch(() => null)) as PendingLoginView | null)
    : null;
  if (!view?.webId) {
    showError('This sign-in request has expired. Go back to the site and try again.');
    return;
  }
  byId('origin').textContent = view.origin;
  byId('account').textContent = view.webId;
  byId('effect').textContent = {
    first: 'It becomes the default account in this extension.',
    added: "It is added to this extension. Your default account doesn't change.",
    known: "This account is already in this extension. Your default account doesn't change.",
  }[view.effect];
  proceed.disabled = false;
}

void main();
