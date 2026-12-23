// AUTHORED-BY Claude Opus 5.6
import { containerExists } from "./existing-container";
import type { Audience } from "./folder-access";
import type { ContainerOwner } from "./private-container";

/** The documents in `settings/` that list what the owner keeps and where. */
const PRIVATE_DOCUMENTS = new Set(["privateTypeIndex.ttl", "prefs.ttl"]);

interface State {
  /** The folder's audience when this client created it, otherwise "existing". */
  folder?: Promise<Audience | "existing" | Response> | undefined;
  /** For each private document, whether it may be written. */
  documents: Map<string, Promise<boolean>>;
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

  async function establish(): Promise<Audience | "existing" | Response> {
    const head = await send(settings, { method: "HEAD" });
    if (head.status !== 404 && head.status !== 410) {
      if (!head.ok) return "existing";
      const checks = await access();
      return (await checks.awaitsSeal(owner, settings))
        ? checks.sealCreated(owner, settings)
        : "existing";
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
    if (!state.folder) {
      const attempt = establish();
      state.folder = attempt;
      const drop = () => {
        if (state.folder === attempt) state.folder = undefined;
      };
      // Only an established folder is remembered.
      attempt.then((value) => {
        if (value !== "existing" && (value instanceof Response || value.state !== "private"))
          drop();
      }, drop);
    }
    return state.folder;
  }

  /** Whether nobody else is shown to be able to read `url` (or, for a new one, the folder). */
  async function permitted(url: string, isNew: boolean): Promise<boolean> {
    const { readAudience } = await access();
    let audience = await readAudience(owner, isNew ? settings : url);
    if (audience.state === "unknown" && !isNew) audience = await readAudience(owner, settings);
    return audience.state !== "wider";
  }

  const wrapped: typeof globalThis.fetch = async (input, init) => {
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
        let allowed = state.documents.get(url);
        if (!allowed) {
          const headers = new Headers(init?.headers ?? request?.headers);
          const attempt = permitted(url, headers.get("if-none-match") === "*");
          allowed = attempt;
          state.documents.set(url, attempt);
          // A refusal is asked again next time, in case the folder was made private.
          void attempt.then((value) => {
            if (!value) state.documents.delete(url);
          });
        }
        if (!(await allowed)) return refused();
      }
    }
    return send(input, init);
  };
  state.wrapped.set(send, wrapped);
  return wrapped;
}
