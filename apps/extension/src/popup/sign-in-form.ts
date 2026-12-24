// AUTHORED-BY Claude Opus 5.6
/**
 * Signing in, for the popup, the side panel and the save window: pick a provider, pick an
 * account used before, or type either address. The worker does the signing in and works out
 * which kind of address it was given; this form holds no credential.
 */
import { KNOWN_PROVIDERS } from '@jeswr/pod-auth/directory';
import type { ActionResult, SessionState, SignInRequest } from '../shared/messages';
import { plainText } from '../shared/plain-text';

type RecentAccount = SessionState['recentAccounts'][number];

export interface SignInForm {
  setRecent(accounts: readonly RecentAccount[]): void;
  setError(message: string): void;
}

function host(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

/** One button for each provider the Suite offers, in the Suite's order. */
export function providerButtons(doc: Document, choose: (issuer: string) => void): HTMLUListElement {
  const list = doc.createElement('ul');
  list.className = 'provider-list';
  list.setAttribute('aria-label', 'Providers');
  for (const provider of KNOWN_PROVIDERS) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'choice';
    button.dataset.provider = provider.issuer;
    const text = doc.createElement('span');
    text.className = 'choice-text';
    const name = doc.createElement('strong');
    name.textContent = provider.name;
    text.append(name);
    if (provider.description) {
      const description = doc.createElement('small');
      description.textContent = provider.description;
      text.append(' ', description);
    }
    button.append(text);
    button.addEventListener('click', () => choose(provider.issuer));
    const item = doc.createElement('li');
    item.append(button);
    list.append(item);
  }
  return list;
}

export function sendSignIn(address: string, account = false): Promise<ActionResult> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: 'SOLID_SIGN_IN', address, account } satisfies SignInRequest,
      (reply?: ActionResult) =>
        resolve(
          chrome.runtime.lastError || !reply
            ? { error: 'The extension didn’t answer. Try again.' }
            : reply,
        ),
    );
  });
}

/** Fill `root` with the form. `done` runs after a successful sign-in. */
export function mountSignInForm(
  root: HTMLElement,
  done: () => void,
  signIn: (address: string, account: boolean) => Promise<ActionResult> = sendSignIn,
): SignInForm {
  const doc = root.ownerDocument;
  // Static markup only; everything variable below is set as text.
  root.innerHTML = `
    <h2 id="sign-in-title">Sign in</h2>
    <p class="form-hint">Save pages, recipes and events to your own pod: a place for your things online
      that you control and other apps can use.</p>
    <p id="sign-in-error" class="form-error" role="alert"></p>
    <p id="sign-in-status" class="form-hint" role="status"></p>
    <div id="sign-in-recent" hidden>
      <h3>Used before</h3>
      <ul class="provider-list" aria-label="Accounts used before"></ul>
    </div>
    <h3 id="sign-in-providers-title">Choose your provider</h3>
    <form id="sign-in-other" novalidate>
      <label for="sign-in-address">Another provider, or your account address</label>
      <div class="field-row">
        <input id="sign-in-address" type="text" inputmode="url" autocomplete="url"
          autocapitalize="none" spellcheck="false" maxlength="2048"
          placeholder="solidcommunity.net" aria-describedby="sign-in-error" />
        <button type="submit" class="primary">Sign in</button>
      </div>
    </form>
    <p class="form-hint">New here? <a id="sign-in-new" target="_blank" rel="noopener noreferrer"></a></p>`;
  const get = <T extends HTMLElement>(id: string) => root.querySelector(`#${id}`) as T;
  const input = get<HTMLInputElement>('sign-in-address');
  const error = get('sign-in-error');
  const status = get('sign-in-status');
  let busy = false;

  // The form is taller than the popup, so what happened may be out of sight.
  const reveal = (line: HTMLElement) => {
    if (line.textContent) line.scrollIntoView?.({ block: 'nearest' });
  };
  const setError = (message: string) => {
    error.textContent = message;
    reveal(error);
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  const start = async (address: string, name: string, account = false) => {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    setError('');
    status.textContent = `Signing in with ${name}. Finish in the window that opens.`;
    reveal(status);
    const result = await signIn(address, account);
    busy = false;
    root.removeAttribute('aria-busy');
    status.textContent = '';
    if (result.ok) {
      input.value = '';
      done();
    } else setError(result.error ?? 'We couldn’t sign you in. Try again.');
  };

  get('sign-in-providers-title').after(
    providerButtons(doc, (issuer) => void start(issuer, host(issuer))),
  );
  const signUp = KNOWN_PROVIDERS.find((provider) => provider.signUpUrl);
  const link = get<HTMLAnchorElement>('sign-in-new');
  if (signUp?.signUpUrl) {
    link.href = signUp.signUpUrl;
    link.textContent = `Get a free pod at ${signUp.name}`;
  }
  get('sign-in-other').addEventListener('submit', (event) => {
    event.preventDefault();
    const address = input.value.trim();
    if (!address) {
      setError('Enter your provider or account address.');
      input.focus();
    } else void start(address, host(address));
  });

  return {
    setError,
    setRecent(accounts) {
      const section = get('sign-in-recent');
      section.hidden = accounts.length === 0;
      // The name comes from the account's own profile, so it may copy another account's.
      const shown = accounts.slice(0, 3).map(({ webId, name }) => ({
        webId,
        name: plainText(name ?? '', 60),
      }));
      const sameName = (name: string) =>
        shown.filter((other) => other.name.toLowerCase() === name.toLowerCase()).length > 1;
      section.querySelector('ul')!.replaceChildren(
        ...shown.map((account) => {
          const button = doc.createElement('button');
          button.type = 'button';
          button.className = 'choice';
          const text = doc.createElement('span');
          text.className = 'choice-text';
          const name = doc.createElement('strong');
          const small = doc.createElement('small');
          small.textContent = sameName(account.name) ? account.webId : host(account.webId);
          name.textContent = account.name || small.textContent;
          text.append(name);
          if (account.name) text.append(' ', small);
          button.append(text);
          button.addEventListener(
            'click',
            () => void start(account.webId, account.name || host(account.webId), true),
          );
          const item = doc.createElement('li');
          item.append(button);
          return item;
        }),
      );
    },
  };
}
