// AUTHORED-BY Claude Opus 5.6
import { lastAccessChange, noteAccessChange, OWNER_ONLY_TRUST_MS } from "./access-changes";
import { containerExists } from "./existing-container";
import type { Audience } from "./folder-access";
import type { ContainerOwner } from "./private-container";

/** The documents in `settings/` that list what the owner keeps and where. */
const PRIVATE_DOCUMENTS = new Set(["privateTypeIndex.ttl", "prefs.ttl"]);

/** An answer about access, which stands for a time or until this app changes that access. */
interface Remembered<T> {
  answer: Promise<T>;
  at: number;
  seen: number;
}
interface State {
  /** The folder's audience when this client created it, otherwise "existing". */
  folder?: Remembered<Audience | "existing" | Response> | undefined;
  /** For each private document, whether it may be written. */
  documents: Map<string, Remembered<boolean>>;
  /** One wrapper per transport: callers compare an account's transport to see if it changed. */
  wrapped: WeakMap<typeof globalThis.fetch, typeof globalThis.fetch>;
}
/** Per signed-in session (whatever object stands for it), then per account. */
const sessions = new WeakMap<object, Map<string, State>>();
const access = () => import("./folder-access");

/**
 * An account's transport that keeps its pod's `settings/` folder private. The folder is created
 * owner-only before the first document goes into it, whichever app needs it first. A private Type
 * Index or preferences file that others are shown to be able to read is not written: the request
 * is answered 403, so an app reports its registration as refused, and its data is still saved.
 * As every request passes here, it also notes each change of a folder's access (`access-changes.ts`).
 */
export function privateSettingsFetch(
  account: Pick<ContainerOwner, "webId" | "storageUrl">,
  send: typeof globalThis.fetch,
  session: object,
): typeof globalThis.fetch {
  const settings = new URL("settings/", account.storageUrl).href;
  const key = JSON.stringify([account.webId, account.storageUrl]);
  const owner: ContainerOwner = {
    webId: account.webId,
    storageUrl: account.storageUrl,
    mode: "solid",
    fetch: send,
  };
  let accounts = sessions.get(session);
  if (!accounts) {
    accounts = new Map();
    sessions.set(session, accounts);
  }
  let state = accounts.get(key) as State;
  if (!state) {
    state = { documents: new Map(), wrapped: new WeakMap() };
    accounts.set(key, state);
  }
  const known = state.wrapped.get(send);
  if (known) return known;

  function remember<T>(answer: Promise<T>, url = settings): Remembered<T> {
    return { answer, at: Date.now(), seen: lastAccessChange(url) };
  }
  function current<T>(
    remembered: Remembered<T> | undefined,
    url = settings,
  ): Remembered<T> | undefined {
    return remembered &&
      Date.now() - remembered.at < OWNER_ONLY_TRUST_MS &&
      remembered.seen === lastAccessChange(url)
      ? remembered
      : undefined;
  }

  async function establish(): Promise<Audience | "existing" | Response> {
    const head = await send(settings, { method: "HEAD" });
    if (head.status !== 404 && head.status !== 410) {
      if (!head.ok) return "existing";
      return (await (await access()).resumeSeal(owner, settings)) ?? "existing";
    }
    const response = await send(settings, {
      method: "PUT",
      headers: {
        "if-none-match": "*",
        "content-type": "text/turtle",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
      body: "",
    });
    if (response.ok) return (await access()).sealCreated(owner, settings);
    return containerExists(response) ? "existing" : response;
  }
  function folder() {
    const remembered = current(state.folder);
    if (remembered) return remembered.answer;
    const attempt = remember(establish());
    state.folder = attempt;
    const drop = () => {
      if (state.folder === attempt) state.folder = undefined;
    };
    // Only an established folder is remembered.
    attempt.answer.then((value) => {
      if (value !== "existing" && (value instanceof Response || value.state !== "private")) drop();
    }, drop);
    return attempt.answer;
  }

  /**
   * Whether nobody else is shown to be able to read `url` (or, for a new one, the folder), and
   * whether to ask again next time because the pod could not be asked.
   */
  async function permitted(url: string, isNew: boolean) {
    const { readAudience } = await access();
    let audience = await readAudience(owner, isNew ? settings : url);
    if (audience.state === "unknown" && !isNew) audience = await readAudience(owner, settings);
    return {
      allowed: audience.state !== "wider",
      again: audience.state === "wider" || (audience.state === "unknown" && audience.failed),
    };
  }

  const checked: typeof globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method !== "PUT" && method !== "POST" && method !== "PATCH") return send(input, init);
    const { origin, pathname } = new URL(request?.url ?? String(input));
    const url = origin + pathname;
    if (!url.startsWith(settings) || url === settings || /\.(?:acl|acr)$/.test(pathname)) {
      const response = await send(input, init);
      // An app that creates the folder itself gets it sealed before it goes on.
      if (url === settings && method === "PUT" && response.status === 201)
        await (await access()).sealCreated(owner, settings);
      return response;
    }
    const established = await folder();
    if (PRIVATE_DOCUMENTS.has(url.slice(settings.length))) {
      const refused = () => new Response(null, { status: 403 });
      if (established instanceof Response) return established;
      if (established !== "existing" && established.state === "wider") return refused();
      if (established === "existing") {
        let decided = current(state.documents.get(url), url);
        if (!decided) {
          const headers = new Headers(init?.headers ?? request?.headers);
          const asked = permitted(url, headers.get("if-none-match") === "*");
          const attempt = remember(
            asked.then(({ allowed }) => allowed),
            url,
          );
          decided = attempt;
          state.documents.set(url, attempt);
          const drop = () => {
            if (state.documents.get(url) === attempt) state.documents.delete(url);
          };
          // A refusal is asked again next time, in case the folder was made private.
          void asked.then(({ again }) => {
            if (again) drop();
          }, drop);
        }
        if (!(await decided.answer)) return refused();
      }
    }
    return send(input, init);
  };
  const wrapped: typeof globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    let answered: Response | undefined;
    try {
      answered = await checked(input, init);
      return answered;
    } finally {
      // A request without an answer may have reached the pod.
      if (!answered || answered.ok)
        noteAccessChange(
          (init?.method ?? request?.method ?? "GET").toUpperCase(),
          request?.url ?? String(input),
        );
    }
  };
  state.wrapped.set(send, wrapped);
  return wrapped;
}
