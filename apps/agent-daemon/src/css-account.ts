// AUTHORED-BY Claude Opus 5.6
import { z } from "zod";
import { anonymousFetch } from "./pod-link.js";
import { AwpError } from "./settings.js";

const MAX_BYTES = 256 * 1024;
const controls = z.object({
  controls: z.object({
    password: z.object({ login: z.string() }).partial().optional(),
    account: z.object({ clientCredentials: z.string(), logout: z.string() }).partial().optional(),
  }),
});
const loggedIn = z.object({ authorization: z.string().regex(/^[\x21-\x7e]{8,4096}$/) });
const issued = z.object({
  id: z.string().regex(/^[\x21-\x7e]{1,2048}$/),
  secret: z.string().regex(/^[\x21-\x7e]{8,8192}$/),
  /** Where the token can be deleted again. */
  resource: z.string().max(4096).optional(),
});
const listed = z.object({ clientCredentials: z.record(z.string(), z.string()) });
type Token = z.infer<typeof issued>;

/** The account page of a Community Solid Server, where a person can make a token by hand. */
export const accountPage = (issuer: string) => new URL(".account/", issuer).href;

/**
 * The Community Solid Server account API. Every address must be on the issuer's own origin and
 * redirects are refused, so a password can only reach the server the profile names.
 */
function accountApi(issuer: string) {
  const origin = new URL(issuer).origin;
  const io = anonymousFetch(issuer);
  return async (url: string, options: { body?: unknown; token?: string; remove?: true } = {}) => {
    const target = new URL(url, issuer);
    if (target.origin !== origin || target.username || target.password)
      throw new Error("Account address on another server");
    const response = await io(target.href, {
      method: options.remove ? "DELETE" : options.body === undefined ? "GET" : "POST",
      headers: {
        accept: "application/json",
        ...(options.body !== undefined && { "content-type": "application/json" }),
        ...(options.token && { authorization: `CSS-Account-Token ${options.token}` }),
      },
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error("Account answer too large");
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { ok: response.ok, status: response.status, json };
  };
}

/** Whether the server offers the account API this can use; false on any doubt. */
export async function offersAccountLogin(issuer: string): Promise<boolean> {
  try {
    const { ok, json } = await accountApi(issuer)(accountPage(issuer));
    return ok && controls.parse(json).controls.password?.login !== undefined;
  } catch {
    return false;
  }
}

/**
 * Make a sign-in token for the WebID with the owner's email and password. The password is sent
 * once, to the issuer only, and is never stored; the account session is closed afterwards.
 *
 * A token gives full access, so none is left behind: when `use` rejects, the new one is deleted
 * again, and when it succeeds, `replaces` (the identifier of the token used before) is.
 */
export async function createAccountToken(
  issuer: string,
  webId: string,
  login: { readonly email: string; readonly password: string },
  use: (token: Token) => Promise<void> = async () => {},
  replaces?: string,
): Promise<Token & { readonly replaced: boolean }> {
  const call = accountApi(issuer);
  const page = accountPage(issuer);
  let session: string;
  try {
    const start = controls.parse((await call(page)).json).controls.password?.login;
    if (!start) throw new Error("No password login");
    const answer = await call(start, { body: login });
    if (!answer.ok && answer.status >= 400 && answer.status < 500)
      throw new AwpError("That email and password didn't match an account on this server.");
    session = loggedIn.parse(answer.json).authorization;
  } catch (error) {
    if (error instanceof AwpError) throw error;
    throw new AwpError(
      `Your server's account service couldn't be used. You can make a token yourself at ${page}`,
    );
  }
  let logout: string | undefined;
  const remove = async (url: string | undefined) => {
    try {
      return url !== undefined && (await call(url, { remove: true, token: session })).ok;
    } catch {
      return false;
    }
  };
  const signOut = async () => {
    if (logout) await call(logout, { body: {}, token: session }).catch(() => undefined);
  };
  let token: Token;
  let tokens: string;
  try {
    const { account } = controls.parse((await call(page, { token: session })).json).controls;
    logout = account?.logout;
    if (!account?.clientCredentials) throw new Error("No token service");
    tokens = account.clientCredentials;
    const answer = await call(tokens, {
      body: { name: "Personal agent", webId },
      token: session,
    });
    if (!answer.ok && answer.status >= 400 && answer.status < 500)
      throw new AwpError(
        "Your server refused to make a token for this WebID. Check that the WebID belongs to the account you signed in with.",
      );
    token = issued.parse(answer.json);
  } catch (error) {
    await signOut();
    if (error instanceof AwpError) throw error;
    throw new AwpError(`Your server didn't make a token. You can make one yourself at ${page}`);
  }
  try {
    const find = async (id: string) =>
      listed.parse((await call(tokens, { token: session })).json).clientCredentials[id];
    try {
      await use(token);
    } catch (error) {
      const gone = await remove(token.resource ?? (await find(token.id).catch(() => undefined)));
      if (gone) throw error;
      throw new AwpError(
        `${error instanceof AwpError ? error.message : "Setting up the sign-in failed."} The new token ${token.id} couldn't be deleted again, so delete it yourself at ${page}`,
      );
    }
    const old = replaces && (await find(replaces).catch(() => undefined));
    return { ...token, replaced: old ? await remove(old) : false };
  } finally {
    await signOut();
  }
}
