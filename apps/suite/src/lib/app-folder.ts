// AUTHORED-BY Claude Opus 5.6
import { lastAccessChange, OWNER_ONLY_TRUST_MS } from "./access-changes";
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
  { path: string; name: string; strict?: boolean; exposes?: string; exposesInside?: string }
> = {
  mail: { path: "mail/", name: "Mail", strict: true },
  contacts: { path: "contacts/", name: "Contacts", strict: true },
  notes: { path: "notes/", name: "Notes" },
  docs: { path: "docs/", name: "Docs" },
  sheets: { path: "sheets/", name: "Sheets" },
  slides: { path: "slides/", name: "Slides" },
  whiteboard: { path: "whiteboards/", name: "Whiteboard" },
  // Each room has its own access rules. Under WAC they replace the folder's, so only the list of
  // rooms relies on those; under ACP the folder's reach every room as well.
  chat: {
    path: "chat/",
    name: "Chat",
    exposes: "including the list of rooms you're in",
    exposesInside: "including the conversations in it",
  },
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
/** The longest a save waits to learn who can read its folder. */
const ESTABLISH_MS = 45_000;

/** `work`, or a rejection once it takes too long, so that no save waits for ever. */
async function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_resolve, reject) => {
    // What fetch throws when a pod cannot be reached, which is how the apps handle it.
    timer = setTimeout(() => reject(new TypeError("Your pod didn't answer in time")), ESTABLISH_MS);
  });
  return await Promise.race([work, bound]).finally(() => clearTimeout(timer));
}
/** `work`, unless the request it is for is cancelled first. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** `fresh`: this client created the folder and it holds nothing yet. */
type Access = Audience & { fresh?: boolean };
interface State {
  access?: { value: Access; at: number; seen: number } | undefined;
  /** The check being made, shared by everything that waits for it. */
  checking?:
    | { answer: Promise<Access | Response | undefined>; seen: number; create: boolean }
    | undefined;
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
 * into it, and one that already exists is checked before the first save: reading a shared folder's
 * access never changes it. The answer stands for `OWNER_ONLY_TRUST_MS`, or until this app changes
 * who can read the folder or deletes it. A check that failed is made again before the next save.
 */
export function appFolder(owner: ContainerOwner, app: FolderApp, at?: string) {
  const {
    path,
    name,
    strict = false,
    exposes = "and what you save there",
    exposesInside = exposes,
  } = FOLDERS[app];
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
    value.state === "wider" || (value.state === "unknown" && value.failed)
      ? strict || value.fresh === true
      : value.fresh === true && strict;

  function known(): Access | undefined {
    if (!state.access) return undefined;
    const { value, at, seen } = state.access;
    if (seen !== lastAccessChange(url)) return undefined;
    const settled = value.state === "private" || !(refuses(value) || value.fresh);
    return Date.now() - at < (settled ? OWNER_ONLY_TRUST_MS : REFUSED_MS) ? value : undefined;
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
    if (!checks) return { state: "unknown", failed: true, fresh: created };
    const sealed = created
      ? await checks.sealCreated(owner, url)
      : await checks.resumeSeal(owner, url);
    return sealed ? { ...sealed, fresh: true } : checks.readAudience(owner, url);
  }

  async function check(send: typeof globalThis.fetch, create: boolean) {
    const value = known();
    if (value) return value;
    if (state.checking) {
      const { answer, seen, create: saving } = state.checking;
      // Saves that wait together fail together, not one time limit after another.
      const shared = await (create && saving ? answer : answer.catch(() => undefined));
      // Nothing to share: a look that failed, a look that found no folder to write into, or an
      // answer from before the access was changed.
      if ((shared && seen === lastAccessChange(url)) || !create) return shared;
      return check(send, create);
    }
    const at = Date.now();
    const before = lastAccessChange(url);
    const checking = { answer: bounded(establish(send, create)), seen: before, create };
    state.checking = checking;
    try {
      const result = await checking.answer;
      if (result && !(result instanceof Response)) {
        // Sealing a folder changes its access, and reads it back afterwards.
        if (result.fresh) checking.seen = lastAccessChange(url);
        if (result.state === "private") delete state.told;
        state.access =
          result.state === "unknown" && result.failed
            ? undefined
            : { value: result, at, seen: checking.seen };
      }
      return result;
    } finally {
      if (state.checking === checking) state.checking = undefined;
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
    const shown = value.state === "wider" && value.inside ? exposesInside : exposes;
    // The answer stands only for the same readers of the same things in the same folder.
    const question = `${url} ${value.state === "wider" ? value.readers : "unknown"}${shown === exposes ? "" : " inside"}`;
    let kept: ReturnType<typeof answered> | undefined;
    try {
      kept = answered();
    } catch {
      // Browser storage is blocked: the question is asked once per session.
    }
    const refused = refuses(value);
    const failed = value.state === "unknown" && value.failed;
    if (!refused && (state.told === question || (!failed && kept?.load().has(question)))) return;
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
        {
          id,
          duration: Number.POSITIVE_INFINITY,
          // The next check may tell, so there is no answer to remember.
          cancel: failed ? { label: "OK", onClick: () => {} } : keep("OK"),
        },
      );
      return;
    }
    toast.warning(
      refused
        ? `${WHO[value.readers]} your ${name} folder, so ${name} won't save anything there until it's private.`
        : `${WHO[value.readers]} your ${name} folder, ${shown}.`,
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
    const at = Date.now();
    const value = await access()
      .then((checks) => checks.makePrivate(owner, url))
      .catch((): Audience => ({ state: "unknown", failed: true }));
    state.access =
      value.state === "unknown" && value.failed
        ? undefined
        : { value, at, seen: lastAccessChange(url) };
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
          : value.failed
            ? `Couldn't check who can read your ${name} folder, so nothing was saved. Try again.`
            : undefined,
      );
    },
    /**
     * Give the owner alone access to these of the app's folders, after the app has asked about
     * them itself. Who can open them afterwards is for the app to look at again.
     */
    async seal(folders: readonly string[]): Promise<void> {
      const checks = await access();
      for (const folder of folders) await checks.makePrivate(owner, folder);
      state.access = undefined;
      clearTimeout(state.raising);
      if (state.notice) (await notices()).toast.dismiss(state.notice);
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
    const signal = init?.signal ?? request?.signal;
    // Access documents hold no content, and are how a folder is made private.
    if (!url.startsWith(folder.url) || /\.(?:acl|acr)$/.test(pathname)) return send(input, init);
    if (method === "DELETE") {
      const response = await send(input, init);
      if (url === folder.url && response.ok) folder.forget();
      return response;
    }
    if (url === folder.url) {
      // The app's own request to create its folder. A refusal waits for the first content.
      const failed = await unlessAborted(folder.prepare(send), signal).catch((error: unknown) => {
        if (error instanceof PrivateContainerError) return undefined;
        throw error;
      });
      return failed ?? folder.takeCreated() ?? send(input, init);
    }
    return (await unlessAborted(folder.prepare(send), signal)) ?? send(input, init);
  };
}
