// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";

/** A Node driver for CSS's normal account/password → WebID → consent UI, without mocking OIDC. */
export function cssAuthorizationUi(
  base: string,
  email: string,
  password: string,
  webId: string,
  callback: string,
  {
    remember = false,
    transport: http = fetch,
  }: { remember?: boolean; transport?: typeof fetch } = {},
) {
  const cookies = new Map<string, string>();
  const transport = async (target: string | URL, signal: AbortSignal, body?: object) => {
    const url = new URL(target, base);
    assert.equal(url.origin, new URL(base).origin, "Foreign CSS UI control");
    const response = await http(url, {
      method: body === undefined ? "GET" : "POST",
      redirect: "manual",
      signal,
      headers: {
        accept: "application/json",
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";", 1)[0] as string;
      const split = pair.indexOf("=");
      cookies.set(pair.slice(0, split), pair.slice(split + 1));
    }
    return response;
  };
  const json = async (target: string, signal: AbortSignal, body?: object) => {
    const response = await transport(target, signal, body);
    assert(response.ok, "CSS UI operation failed");
    // Deliberately discard parse causes; they can contain passwords/account tokens.
    try {
      return await response.json();
    } catch {
      throw new Error("Invalid CSS UI response");
    }
  };
  const navigate = async (
    target: string | URL,
    signal: AbortSignal,
  ): Promise<string | undefined> => {
    let url = new URL(target, base);
    for (let hop = 0; hop < 20; hop++) {
      if (url.origin === new URL(callback).origin && url.pathname === new URL(callback).pathname)
        return url.href;
      const response = await transport(url, signal);
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400 && location) {
        url = new URL(location, url);
        continue;
      }
      assert(response.ok, "CSS authorization navigation failed");
      return undefined;
    }
    throw new Error("CSS authorization redirect limit exceeded");
  };
  return {
    getCode: async (authorizationUrl: URL, signal: AbortSignal) => {
      // Account login does not itself select an OIDC WebID or grant consent.
      let completed = await navigate(authorizationUrl, signal);
      if (completed) return completed;
      let index = await json(new URL(".account/", base).href, signal);
      const loggedIn = await json(index.controls.password.login, signal, { email, password });
      assert.equal(typeof loggedIn.location, "string", "CSS login must resume the interaction");
      completed = await navigate(loggedIn.location, signal);
      assert.equal(completed, undefined, "Fresh authorization must require WebID selection");
      index = await json(new URL(".account/", base).href, signal);
      const picked = await json(index.controls.oidc.webId, signal, { webId });
      await navigate(picked.location, signal);
      index = await json(new URL(".account/", base).href, signal);
      const consented = await json(index.controls.oidc.consent, signal, { remember });
      completed = await navigate(consented.location, signal);
      assert(completed, "CSS consent must produce the real OIDC callback");
      return completed;
    },
    clear: () => {
      cookies.clear();
      email = "";
      password = "";
    },
  };
}
