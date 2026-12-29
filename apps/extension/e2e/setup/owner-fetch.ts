// AUTHORED-BY Claude Opus 5.6
/**
 * A seeded account's own authenticated fetch, outside the browser and the extension. Tests
 * read saved data back with it, so the check doesn't depend on the code that did the saving.
 */
import { createDpopProof, generateDpopKeyPair } from '../../src/background/core/dpop';

const SERVER = 'http://localhost:3000';

export async function ownerFetch(webId: string, email: string): Promise<typeof fetch> {
  const json = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, {
      ...init,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) throw new Error(`${response.status} from ${url}`);
    return response.json();
  };
  const { controls } = await json(`${SERVER}/.account/`);
  const { authorization } = await json(controls.password.login, {
    method: 'POST',
    body: JSON.stringify({ email, password: 'test-password-123' }),
  });
  const headers = { authorization: `CSS-Account-Token ${authorization}` };
  const account = await json(`${SERVER}/.account/`, { headers });
  const client = await json(account.controls.account.clientCredentials, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'read-back', webId }),
  });
  const keyPair = await generateDpopKeyPair();
  const tokenEndpoint = `${SERVER}/.oidc/token`;
  const { access_token: accessToken } = await json(tokenEndpoint, {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`)}`,
      'content-type': 'application/x-www-form-urlencoded',
      dpop: await createDpopProof({ keyPair, htm: 'POST', htu: tokenEndpoint }),
    },
    body: 'grant_type=client_credentials&scope=webid',
  });
  return async (input, init) => {
    const request = new Request(input, init);
    const url = request.url.split('#')[0];
    request.headers.set('authorization', `DPoP ${accessToken}`);
    request.headers.set(
      'dpop',
      await createDpopProof({ keyPair, htm: request.method, htu: url, accessToken }),
    );
    return fetch(request);
  };
}
