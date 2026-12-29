// AUTHORED-BY Claude Opus 5.6
/**
 * Works out what a person typed or chose when signing in: their provider, or their own account
 * address. Also holds the check that makes signing in by provider safe: an account is only
 * accepted when the account's own profile names the provider that signed it in.
 */
import { ProviderNotIdentifiedError } from './core/authorization-response';
import { sameIssuer } from './core/id-token';
import { isLoopbackHost, isValidClientIdUrl } from './core/origin-policy';
import { parseWebIdProfile, type WebIdProfile } from './core/webid';

const TIMEOUT_MS = 10_000;
const MAX_DOCUMENT_BYTES = 1_000_000;

/** A sign-in failure whose message is written for the person. */
export class SignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignInError';
  }
}

/** Read a small public document. No credentials, a time limit, and https even after redirects. */
export async function readPublicDocument(
  url: string,
  accept: string,
): Promise<{ response: Response; text: string }> {
  const response = await fetch(url, {
    headers: { Accept: accept },
    credentials: 'omit',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.url && !isValidClientIdUrl(response.url))
    throw new Error('A redirect left the secure connection.');
  const reader = response.body?.getReader();
  if (!reader) return { response, text: '' };
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return { response, text: text + decoder.decode() };
      bytes += chunk.value.byteLength;
      if (bytes > MAX_DOCUMENT_BYTES) throw new Error('That document is too large.');
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/**
 * The address as a URL. A missing scheme means https, or http for this computer. Anything
 * else insecure is refused, as are addresses carrying a user name or password.
 */
export function signInUrl(input: unknown): URL {
  const invalid = () =>
    new SignInError('Enter your provider, like solidcommunity.net, or your full account address.');
  if (typeof input !== 'string' || input.length > 2_048) throw invalid();
  const typed = input.trim();
  if (!typed || /\s/.test(typed)) throw invalid();
  let text = typed;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(typed)) {
    const host = typed.split(/[/:?#]/)[0].toLowerCase();
    // "mailto:", "javascript:" and the like are not hosts with a port.
    if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(typed)) throw invalid();
    if (!host.includes('.') && host !== 'localhost') throw invalid();
    text = `${isLoopbackHost(host) ? 'http' : 'https'}://${typed}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalid();
  }
  if (url.username || url.password) throw invalid();
  if (!isValidClientIdUrl(url.href))
    throw new SignInError('That address isn’t secure. Use one that starts with https://.');
  return url;
}

/** Whether an address is a site on its own, which is how providers are written. */
export function isBareSite(url: URL): boolean {
  return url.pathname === '/' && !url.search && !url.hash;
}

/**
 * Accept an account named by a provider only if that account's own profile lists the provider.
 * Without this, any site could answer a sign-in with someone else's account address.
 */
export async function verifyClaimedAccount(webId: unknown, issuer: string): Promise<WebIdProfile> {
  const refused = () =>
    new SignInError(
      'Your provider signed you in, but we couldn’t check that the account belongs to it. Nothing was saved.',
    );
  if (typeof webId !== 'string' || !isValidClientIdUrl(webId)) throw refused();
  const url = new URL(webId);
  if (url.username || url.password) throw refused();
  // Only a provider on this computer may name an account on this computer.
  if (isLoopbackHost(url.hostname) && !isLoopbackHost(new URL(issuer).hostname)) throw refused();
  let profile: WebIdProfile;
  try {
    const { response, text } = await readPublicDocument(webId, 'text/turtle');
    if (!response.ok) throw refused();
    profile = parseWebIdProfile(webId, text);
  } catch {
    throw refused();
  }
  if (!profile.issuers.some((listed) => sameIssuer(listed, issuer)))
    throw new SignInError(
      'This provider isn’t listed on that account, so we stopped the sign-in. Nothing was saved.',
    );
  return profile;
}

/** Plain words for a failed sign-in. Provider text never reaches the person as ours. */
export function signInMessage(error: unknown): string {
  if (error instanceof SignInError || error instanceof ProviderNotIdentifiedError)
    return error.message;
  const text = error instanceof Error ? error.message : '';
  if (/cancelled|did not approve|user interaction/i.test(text))
    return 'Sign-in was closed before it finished.';
  if (text === 'At most 8 profiles.')
    return 'You can keep up to 8 accounts here. Remove one, then add this one.';
  if (/^\S+ took too long to answer\. Try again later\.$/.test(text)) return text;
  if (text.startsWith('The provider signed in a different account'))
    return 'Your provider signed you in to a different account from the one you entered. Nothing was saved.';
  return 'We couldn’t sign you in. Check your connection and the address, then try again.';
}
