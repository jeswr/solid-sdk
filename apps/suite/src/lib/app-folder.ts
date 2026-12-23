// AUTHORED-BY Claude Opus 5.6
import { createAccountIdSet } from "./account-id-set";
import { containerExists } from "./existing-container";
import type { Audience, Readers } from "./folder-access";
import type { ContainerOwner } from "./private-container";
import { PrivateContainerError } from "./private-container-error";

/**
 * The folder each of these apps keeps its data in. A `strict` app never saves into a folder that
 * others can read. The rest support sharing, so there the person is told who can read the folder
 * and decides. (Health, Money and other apps with only private data use `ownerOnlyContainers`.)
 */
const FOLDERS: Record<
  "mail" | "contacts" | "notes" | "docs" | "sheets" | "slides" | "whiteboard" | "chat",
  { path: string; name: string; strict?: boolean; exposes?: string }
> = {
  mail: { path: "mail/", name: "Mail", strict: true },
  contacts: { path: "contacts/", name: "Contacts", strict: true },
  notes: { path: "notes/", name: "Notes" },
  docs: { path: "docs/", name: "Docs" },
  sheets: { path: "sheets/", name: "Sheets" },
  slides: { path: "slides/", name: "Slides" },
  whiteboard: { path: "whiteboards/", name: "Whiteboard" },
  // Each room has its own access rules; only the list of rooms relies on the folder's.
  chat: { path: "chat/", name: "Chat", exposes: "including the list of rooms you're in" },
};
export type FolderApp = keyof typeof FOLDERS;
export const hasAppFolder = (app: string): app is FolderApp => Object.hasOwn(FOLDERS, app);

const WHO: Record<Readers, string> = {
  anyone: "Anyone on the web can read",
  "signed-in": "Anyone signed in to a Solid account can read",
  others: "Other people can read",
};

/** How long a refusal stands before the next save asks the pod again. */
const REFUSED_MS = 5_000;

/** `fresh`: this client created the folder and it holds nothing yet. */
type Access = Audience & { fresh?: boolean };
interface State {
  access?: { value: Access; at: number } | undefined;
  /** The check being made, shared by everything that waits for it. */
  checking?: Promise<Access | Response | undefined> | undefined;
  /** The answer to the request that created the folder, for the app's own request to create it. */
  created?: Response | undefined;
  /** The app has looked at the folder while loading, whether or not it was there. */
  inspected?: boolean;
  /** What the person has been told this session, so that saving again doesn't repeat it. */
  told?: string;
  /** The notice on screen, and the one about to replace it. */
  notice?: string;
  raising?: ReturnType<typeof setTimeout> | undefined;
}
/** Per session transport: a new sign-in starts with nothing checked. */
const sessions = new WeakMap<typeof globalThis.fetch, Map<string, State>>();

const access = () => import("./folder-access");
/** Long enough for an app to show its own message about a save that was refused. */
const RAISE_MS = 250;

const notices = () => import("./folder-notices");

/** The answer to a request to create a container that says it cannot be created like that. */
const CREATION_UNSUPPORTED = new Set([400, 405, 415, 501]);

/**
 * One app's folder for one session. The folder is created owner-only before anything is written
 * into it, and one that already exists is checked once per session: reading a shared folder's
 * access never changes it.
 */
export function appFolder(owner: ContainerOwner, app: FolderApp, at?: string) {
  const { path, name, strict = false, exposes = "and what you save there" } = FOLDERS[app];
  const url = at ?? new URL(path, owner.storageUrl).href;
  let states = sessions.get(owner.fetch);
  if (!states) {
    states = new Map();
    sessions.set(owner.fetch, states);
  }
  let state = states.get(url) as State;
  if (!state) {
    state = {};
    states.set(url, state);
  }

  const refuses = (value: Access) =>
    value.state === "wider" ? strict || value.fresh === true : value.fresh === true && strict;

  function known(): Access | undefined {
    if (!state.access) return undefined;
    const { value, at } = state.access;
    const settled = value.state === "private" || !(refuses(value) || value.fresh);
    return settled || Date.now() - at < REFUSED_MS ? value : undefined;
  }

  /** Resolves to who can read the folder, the pod's error answer, or undefined if it is absent. */
  async function establish(
    send: typeof globalThis.fetch,
    create: boolean,
  ): Promise<Access | Response | undefined> {
    const head = await send(url, { method: "HEAD", cache: "no-store" });
    let created = false;
    if (head.status === 404 || head.status === 410) {
      if (!create) return undefined;
      // Nothing is created that could not then be sealed.
      await access();
      const response = await send(url, {
        method: "PUT",
        cache: "no-store",
        headers: {
          "if-none-match": "*",
          "content-type": "text/turtle",
          link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        body: "",
      });
      created = response.ok;
      if (created) state.created = response;
      else if (CREATION_UNSUPPORTED.has(response.status)) return { state: "unknown", fresh: true };
      else if (!containerExists(response)) return response;
    } else if (!head.ok && head.status !== 405 && head.status !== 501) return head;
    const checks = await access().catch(() => undefined);
    if (!checks) return { state: "unknown", fresh: created };
    return created || (await checks.awaitsSeal(owner, url))
      ? { ...(await checks.sealCreated(owner, url)), fresh: true }
      : checks.readAudience(owner, url);
  }

  async function check(send: typeof globalThis.fetch, create: boolean) {
    const value = known();
    if (value) return value;
    if (state.checking) {
      const shared = await state.checking.catch(() => undefined);
      // Nothing to share: a check that failed, or a look that found no folder to write into.
      if (shared || !create) return shared;
      return check(send, create);
    }
    const checking = establish(send, create);
    state.checking = checking;
    try {
      const result = await checking;
      if (result && !(result instanceof Response)) state.access = { value: result, at: Date.now() };
      return result;
    } finally {
      state.checking = undefined;
    }
  }

  const answered = () =>
    createAccountIdSet(
      `suite.app-folder.kept:${JSON.stringify([owner.webId])}`,
      owner.webId,
      64,
      globalThis.localStorage,
    );
  async function notify(value: Exclude<Access, { state: "private" }>): Promise<void> {
    // The answer stands only for the same readers of the same folder.
    const question = `${url} ${value.state === "wider" ? value.readers : "unknown"}`;
    let kept: ReturnType<typeof answered> | undefined;
    try {
      kept = answered();
    } catch {
      // Browser storage is blocked: the question is asked once per session.
    }
    const refused = refuses(value);
    if (!refused && (state.told === question || kept?.load().has(question))) return;
    state.told = question;
    const keep = (label: string) => ({ label, onClick: () => kept?.save(new Set([question])) });
    // A refused save already says what happened.
    if (value.state === "unknown" && refused) return;
    const loaded = await notices().catch(() => undefined);
    if (!loaded) return;
    const { toast } = loaded;
    // A new notice goes in front of the app's own messages; an updated one would stay behind them.
    if (state.notice) toast.dismiss(state.notice);
    const id = `app-folder:${app}:${crypto.randomUUID()}`;
    state.notice = id;
    if (value.state === "unknown") {
      toast.warning(
        `We couldn't check who can read your ${name} folder. What you save is kept there.`,
        { id, duration: Number.POSITIVE_INFINITY, cancel: keep("OK") },
      );
      return;
    }
    toast.warning(
      refused
        ? `${WHO[value.readers]} your ${name} folder, so ${name} won't save anything there until it's private.`
        : `${WHO[value.readers]} your ${name} folder, ${exposes}.`,
      {
        id,
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
        action: { label: "Make private", onClick: () => void makePrivate() },
        ...(refused ? {} : { cancel: keep("Keep sharing") }),
      },
    );
  }

  async function makePrivate(): Promise<void> {
    const value = await access()
      .then((checks) => checks.makePrivate(owner, url))
      .catch((): Audience => ({ state: "unknown" }));
    state.access = { value, at: Date.now() };
    clearTimeout(state.raising);
    const { toast } = await notices();
    if (value.state === "private")
      toast.success(
        `Your ${name} folder is private now. Anything in it that you shared by itself still is.`,
      );
    else toast.error(`Couldn't make your ${name} folder private. Check its sharing in your pod.`);
  }

  return {
    url,
    /** Look at the folder while the app loads, so the person hears before their first save. */
    async inspect(): Promise<void> {
      if (owner.mode === "demo" || state.inspected) return;
      state.inspected = true;
      const value = await check(owner.fetch, false).catch(() => undefined);
      if (value && !(value instanceof Response) && value.state === "wider") await notify(value);
    },
    /**
     * Before a save: create the folder owner-only if it is missing, check it if not. Resolves to
     * the pod's answer when the pod could not be asked. Throws PrivateContainerError when this
     * app must not save there.
     */
    async prepare(send: typeof globalThis.fetch = owner.fetch): Promise<Response | undefined> {
      if (owner.mode === "demo") return undefined;
      const value = await check(send, true);
      if (value instanceof Response) return value;
      if (!value || value.state === "private") return undefined;
      if (!refuses(value)) {
        await notify(value);
        return undefined;
      }
      clearTimeout(state.raising);
      state.raising = setTimeout(() => {
        if (state.access?.value === value) void notify(value);
      }, RAISE_MS);
      throw new PrivateContainerError(
        name,
        value.state === "wider"
          ? `${WHO[value.readers]} your ${name} folder, so nothing was saved. Make it private, then try again.`
          : undefined,
      );
    },
    /** The answer that created the folder, once. */
    takeCreated(): Response | undefined {
      const { created } = state;
      state.created = undefined;
      return created;
    },
    /** The folder was deleted through this session: the next save makes it again. */
    forget(): void {
      state.access = undefined;
      state.created = undefined;
    },
  };
}

/**
 * The session's transport for an app's store: every request that saves something in the app's
 * folder first goes through `appFolder(…).prepare()`. Reads, deletes and requests elsewhere pass
 * straight through. `send` replaces the transport; the checks still run through the session's.
 */
export function appFolderFetch(
  owner: ContainerOwner,
  app: FolderApp,
  send: typeof globalThis.fetch = owner.fetch,
): typeof globalThis.fetch {
  if (owner.mode === "demo") return send;
  const folder = appFolder(owner, app);
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return send(input, init);
    const { origin, pathname } = new URL(request?.url ?? String(input));
    const url = origin + pathname;
    // Access documents hold no content, and are how a folder is made private.
    if (!url.startsWith(folder.url) || /\.(?:acl|acr)$/.test(pathname)) return send(input, init);
    if (method === "DELETE") {
      const response = await send(input, init);
      if (url === folder.url && response.ok) folder.forget();
      return response;
    }
    if (url === folder.url) {
      // The app's own request to create its folder. A refusal waits for the first content.
      const failed = await folder.prepare(send).catch((error: unknown) => {
        if (error instanceof PrivateContainerError) return undefined;
        throw error;
      });
      return failed ?? folder.takeCreated() ?? send(input, init);
    }
    return (await folder.prepare(send)) ?? send(input, init);
  };
}
