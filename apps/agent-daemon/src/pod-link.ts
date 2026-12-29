// AUTHORED-BY Claude Opus 5.6
import type { CredentialStore } from "@jeswr/agent-credentials";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import type { PodAuth } from "@jeswr/pod-auth";
import { type ClientCredentialsOptions, forClientCredentials } from "@jeswr/pod-auth/node";
import { createPodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import { type AgentSettings, AwpError, isLoopback } from "./settings.js";
import { PodWorkspace } from "./workspace.js";

/** A server on this computer may use plain HTTP; every other server must use HTTPS. */
export function isLocalServer(url: string): boolean {
  const { protocol, hostname } = new URL(url);
  return protocol === "http:" && isLoopback(hostname);
}

/** Credential-free, DNS-pinned transport that never follows a redirect. */
export function anonymousFetch(url: string): PodAuth["fetch"] {
  return createNodeGuardedFetch({ allowLoopback: isLocalServer(url), maxRedirects: 0 });
}

export interface PodCredentials {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Credentials go only to the issuer (for tokens) and to addresses inside the storage. */
export function clientCredentials(
  credentials: PodCredentials,
  storageRoot: string,
): ClientCredentialsOptions {
  return {
    issuer: credentials.issuer,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    boundary: [storageRoot],
    ...(isLocalServer(storageRoot) &&
      isLocalServer(credentials.issuer) && { allowInsecureLoopback: true }),
  };
}

/**
 * Where a Community Solid Server takes subscriptions to changes. It sits beside the pods, not
 * inside one, and needs the sign-in; without it every new message waits for a poll. Always on
 * the storage's own origin, and in the server's reserved folder, which no pod can occupy.
 */
export function subscriptionBoundary(issuer: string, storageRoot: string): string {
  const { origin } = new URL(storageRoot);
  const base = new URL(issuer).origin === origin ? issuer : `${origin}/`;
  return new URL(".notifications/", base).href;
}

export function savedPodCredentials(
  store: CredentialStore,
  settings: Pick<AgentSettings, "ownerWebId">,
): PodCredentials {
  const saved = store.podClient();
  if (!saved || saved.webId !== settings.ownerWebId)
    throw new AwpError("The sign-in details for your pod are missing. Run awp setup again.");
  return saved;
}

export interface PodLink {
  readonly auth: PodAuth;
  readonly storage: StorageClient;
  /** Whether the server said that this is the owner. Servers that issue tokens often don't. */
  readonly ownerConfirmed: boolean;
  close(): Promise<void>;
}

/** Only an account with full control can see the access rules, whether or not they exist. */
async function requireControl(storage: StorageClient): Promise<void> {
  const acl = (await storage.head(storage.root)).links.get("acl");
  if (acl?.length !== 1 || !acl[0]) throw new Error("No access rules advertised");
  try {
    await storage.head(acl[0].target);
  } catch (error) {
    if (!(error instanceof StorageError) || error.status !== 404) throw error;
  }
}

/** Sign in as the owner and open the storage, or say in plain words which of the two failed. */
export async function openPod(
  credentials: PodCredentials,
  target: Pick<AgentSettings, "ownerWebId" | "storageRoot">,
): Promise<PodLink> {
  let auth: PodAuth;
  try {
    auth = await forClientCredentials(clientCredentials(credentials, target.storageRoot));
  } catch {
    throw new AwpError(
      "Your pod's server didn't accept the sign-in. Check that the server is running and that the token hasn't been deleted from your account page, then run awp setup to enter a new one.",
    );
  }
  let signedIn: string | null | undefined;
  try {
    signedIn = (await auth.identity())?.webId;
  } catch {
    // Not known. The caller decides what that means.
  }
  try {
    if (signedIn && signedIn !== target.ownerWebId) throw new Error("Another account");
    const { storage } = await createPodClient({ fetch: auth.fetch, storage: target.storageRoot });
    if (storage.root !== target.storageRoot || !isWithinPodScope(target.storageRoot, storage.root))
      throw new Error("Unexpected storage");
    await requireControl(storage);
    return { auth, storage, ownerConfirmed: Boolean(signedIn), close: () => auth.logout() };
  } catch {
    await auth.logout().catch(() => {});
    throw new AwpError(
      "Signing in worked, but this account doesn't have full control of the pod. Check that the token was made for the WebID you entered.",
    );
  }
}

export function openWorkspace(
  link: PodLink,
  settings: Pick<AgentSettings, "ownerWebId" | "privateTypeIndex">,
): PodWorkspace {
  return new PodWorkspace({
    io: link.auth.fetch,
    storage: link.storage,
    root: link.storage.root,
    ownerWebId: settings.ownerWebId,
    privateTypeIndex: settings.privateTypeIndex,
  });
}

/** Read public profiles: the owner's own pod with the sign-in, any other server without it. */
export function profileFetch(io: PodAuth["fetch"], storageRoot: string): PodAuth["fetch"] {
  const anonymous = anonymousFetch(storageRoot);
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return isWithinPodScope(storageRoot, url)
      ? io(input, { ...init, redirect: "manual" })
      : anonymous(input, init);
  };
}
