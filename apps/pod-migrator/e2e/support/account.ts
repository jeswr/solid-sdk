// AUTHORED-BY Codex GPT-6
import { randomUUID } from "node:crypto";
import { createPodHttp, type PodSide } from "../../src/engine/index.js";
import { boundedFetch, createSession, localUrl } from "./auth.js";

export interface CssAccount {
  webId: string;
  podRoot: string;
  fetch: typeof fetch;
  clientId: string;
  login: { email: string; password: string };
  side: PodSide;
}

export function accountRequest(
  base: string,
  endpoint: string,
  cookies: ReadonlyMap<string, string>,
  body?: unknown,
): { url: string; init: RequestInit } {
  const url = localUrl(new URL(endpoint, base).href, new URL(base).origin);
  if (!new URL(url).pathname.startsWith("/.account/"))
    throw new Error("Account controls must stay inside /.account/");
  const headers = new Headers({ accept: "application/json" });
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  if (body !== undefined) headers.set("content-type", "application/json");
  return {
    url,
    init: {
      method: body === undefined ? "GET" : "POST",
      headers,
      redirect: "manual",
      ...(body === undefined ? {} : { body: JSON.stringify(body ?? {}) }),
    },
  };
}

export function rememberCookies(headers: Headers, cookies: Map<string, string>): void {
  for (const cookie of headers.getSetCookie()) {
    const pair = cookie.split(";", 1)[0] ?? "";
    const separator = pair.indexOf("=");
    if (separator < 1) throw new Error("CSS returned a malformed account cookie");
    cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
}

type Json = Record<string, unknown>;

/** Registers an account with an email address and a password, and leaves it signed in. */
export async function openAccount(
  base: string,
  fetcher: typeof fetch = boundedFetch,
  name = `migration-${randomUUID()}`,
) {
  const cookies = new Map<string, string>();
  async function send(endpoint: string, body?: unknown): Promise<Response> {
    const { url, init } = accountRequest(base, endpoint, cookies, body);
    const response = await fetcher(url, init);
    rememberCookies(response.headers, cookies);
    return response;
  }
  async function request(endpoint: string, body?: unknown): Promise<Json> {
    const response = await send(endpoint, body);
    if (!response.ok)
      throw new Error(
        `CSS account API ${body === undefined ? "GET" : "POST"} failed (${response.status})`,
      );
    return (await response.json()) as Json;
  }
  await request("/.account/account/", {});
  const index = await request("/.account/");
  const controls = index.controls as {
    password?: { create?: string };
    account?: { pod?: string; clientCredentials?: string; webId?: string };
  };
  if (!controls?.password?.create || !controls.account?.pod || !controls.account.clientCredentials)
    throw new Error("CSS account API is missing registration, pod or client credential controls");
  const { pod, clientCredentials, webId: webIds } = controls.account;
  const login = { email: `${name}@example.test`, password: randomUUID() };
  await request(controls.password.create, login);
  return {
    name,
    login,
    createPod: (settings: Json) => request(pod, { name, settings }),
    /** Links a WebID kept elsewhere. `publish` shows the server's proof there while `link` runs. */
    async linkWebId(
      webId: string,
      publish: (proof: string, link: () => Promise<void>) => Promise<void>,
    ): Promise<void> {
      if (!webIds) throw new Error("CSS account API is missing its WebID control");
      const refused = (await (await send(webIds, { webId })).json()) as {
        details?: { quad?: string };
      };
      if (!refused.details?.quad) throw new Error("CSS asked for no proof of the WebID");
      await publish(refused.details.quad, async () => {
        await request(webIds, { webId });
      });
    },
    /** A session for `webId` outside the browser, that may only talk to `origins`. */
    async session(webId: string, origins: string[]) {
      const credentials = await request(clientCredentials, {
        name: "pod-migrator-integration",
        webId,
      });
      const { id, secret } = credentials;
      if (typeof id !== "string" || typeof secret !== "string")
        throw new Error("CSS did not return client credentials");
      const discovery = await fetcher(new URL("/.well-known/openid-configuration", base).href, {
        headers: { accept: "application/json" },
        redirect: "manual",
      });
      if (!discovery.ok) throw new Error(`CSS discovery failed (${discovery.status})`);
      const metadata = (await discovery.json()) as { token_endpoint: string };
      const endpoint = localUrl(metadata.token_endpoint, new URL(base).origin);
      return {
        clientId: id,
        fetch: await createSession(endpoint, { id, secret }, origins, fetcher),
      };
    },
  };
}

export async function createAccount(
  base: string,
  origins = [base],
  fetcher: typeof fetch = boundedFetch,
  // As the server's own form does by default: the profile names the pod as its storage.
  linkStorage = true,
): Promise<CssAccount> {
  const account = await openAccount(base, fetcher);
  const pod = await account.createPod({ linkStorage });
  if (typeof pod.pod !== "string" || typeof pod.webId !== "string")
    throw new Error("CSS pod creation did not return its pod and WebID");
  const podRoot = localUrl(pod.pod, new URL(base).origin);
  const webId = localUrl(pod.webId, new URL(base).origin);
  const session = await account.session(webId, origins);
  return {
    webId,
    podRoot,
    clientId: session.clientId,
    login: account.login,
    fetch: session.fetch,
    side: {
      root: podRoot,
      ownerWebId: webId,
      implementation: "css",
      http: createPodHttp({ root: podRoot, fetch: session.fetch, allowInsecureLoopback: true }),
      publicHttp: createPodHttp({ root: podRoot, fetch: fetcher, allowInsecureLoopback: true }),
    },
  };
}
