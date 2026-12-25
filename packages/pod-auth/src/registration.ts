// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { nonReactiveFetch } from "@jeswr/reactive-authentication";
import { LiteralAs, LiteralFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store, Writer } from "n3";
import { boundedDocumentFetch } from "./documents.js";
import { secureUrl } from "./options.js";
import type { Identity, PodAuth } from "./types.js";

/** Map pod → pod, account/password/webid/profile → account-id, sign-in → sign-in in the shell. */
export type RegistrationStep = "account" | "password" | "pod" | "webid" | "profile" | "sign-in";
export type RegistrationErrorCode =
  | "username-taken"
  | "weak-password"
  | "registration-closed"
  | "invalid-username"
  | "invalid-display-name"
  | "invalid-email"
  | "email-taken"
  | "unsafe-control"
  | "invalid-response"
  | "registration-failed"
  | "identity-mismatch"
  | "registration-in-progress";
/**
 * `unknown`: the predicted pod answered 401/403. CSS denies unauthenticated reads of missing
 * children too, so this cannot distinguish a private pod from a free name.
 */
export type UsernameAvailability = "available" | "taken" | "unknown" | "invalid";
export interface RegistrationPreview {
  pod: string;
  webId: string;
}
/** Public, confirmed results only. No passwords, account authorization tokens or response bodies. */
export interface RegistrationCreated {
  account?: true;
  password?: true;
  podUrl?: string;
  webId?: string;
  profile?: true;
  /** What the person signs in with: their email, or `<username>@registration.invalid` without one. */
  loginId?: string;
  signInHint?: Readonly<{ issuer: string }>;
}
export class RegistrationError extends Error {
  readonly code: RegistrationErrorCode;
  readonly step: RegistrationStep | "check";
  readonly created: Readonly<RegistrationCreated>;
  constructor(
    code: RegistrationErrorCode,
    step: RegistrationStep | "check",
    created: RegistrationCreated = {},
  ) {
    // Never retain raw causes: transports, providers and JSON errors may echo credentials.
    super(`Registration failed (${code}) at ${step}`);
    this.name = "RegistrationError";
    this.code = code;
    this.step = step;
    this.created = Object.freeze({ ...created });
  }
}
export interface RegistrationRequest {
  username: string;
  displayName: string;
  password: string;
  /**
   * The address the person signs in with at the provider, and where it can send a password reset.
   * It is sent only to the provider's password control. Without it the login ID is made from the
   * username under a reserved name, which receives no mail.
   */
  email?: string;
}
export interface RegistrationOperationOptions {
  signal?: AbortSignal;
  /** Called before each step, with a frozen snapshot of previously confirmed results. */
  onStep?: (step: RegistrationStep, created: Readonly<RegistrationCreated>) => void;
}
export interface RegistrationOptions {
  accountApi: string | null;
  podHost?: string;
  podAuth: Pick<PodAuth, "login" | "fetch">;
  /** Pristine transport, never podAuth.fetch. Captured at construction. */
  fetch?: typeof fetch;
  /** Explicit local test/development opt-in; production always refuses HTTP. */
  allowInsecureLoopback?: boolean;
}
export interface Registration {
  readonly methods: readonly ["password"];
  available(options?: { signal?: AbortSignal }): Promise<boolean>;
  checkUsername(name: string, options?: { signal?: AbortSignal }): Promise<UsernameAvailability>;
  previewUrls(name: string): RegistrationPreview;
  register(request: RegistrationRequest, options?: RegistrationOperationOptions): Promise<Identity>;
}

const validUsername = (name: string) =>
  typeof name === "string" && name.length >= 3 && name.length <= 30 && !/[^a-z0-9-]/u.test(name);
/** One address as a sign-in form takes it. The provider decides whether it accepts the rest. */
const validEmail = (email: unknown): email is string =>
  typeof email === "string" && email.length <= 254 && /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+$/u.test(email);
type Json = Record<string, unknown>;
/** The server could not answer now, which says nothing about what was asked. */
class UnansweredError extends RegistrationError {}
function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}

/** CSS v7 account flow. Each call owns its account token; no cookies or credentials are cached. */
export function createRegistration(options: RegistrationOptions): Registration {
  const { accountApi, podAuth } = options;
  const insecure =
    options.allowInsecureLoopback === true &&
    (globalThis as { process?: { env: { NODE_ENV?: string } } }).process?.env.NODE_ENV !==
      "production";
  const endpoint = (value: string): URL => {
    const url = secureUrl(value, insecure, "registration endpoint");
    if (url.search || url.hash || /[<>"{}|^`\\\s]/u.test(url.href))
      throw new TypeError("Invalid registration endpoint");
    return url;
  };
  const api = accountApi === null ? null : endpoint(accountApi);
  // CSS may be mounted below a prefix. Its account index is one level below its issuer.
  const directory = api === null ? null : new URL(`${api.href.replace(/\/+$/, "")}/`);
  const issuer = directory === null ? null : new URL("../", directory).href;
  const host = options.podHost === undefined ? issuer : endpoint(options.podHost).href;
  const transport = options.fetch ?? nonReactiveFetch();
  const publicFetch = refuseRedirects(transport);
  const profileFetch = refuseRedirects(podAuth.fetch);
  let running = false;
  const previewUrls = (name: string): RegistrationPreview => {
    if (!validUsername(name)) throw new RegistrationError("invalid-username", "check");
    if (host === null) throw new RegistrationError("registration-closed", "check");
    const pod = new URL(`${name}/`, `${host.replace(/\/+$/, "")}/`).href;
    return { pod, webId: `${pod}profile/card#me` };
  };
  /** The same name as a hostname of its own, as servers with a subdomain per pod give it. */
  const ownHost = (name: string): RegistrationPreview | undefined => {
    const pod = new URL(previewUrls(name).pod);
    pod.pathname = pod.pathname.slice(0, -`${name}/`.length);
    const hostname = `${name}.${pod.hostname}`;
    pod.hostname = hostname;
    // An IP address has no hostnames below it, and the assignment leaves it as it was.
    if (pod.hostname !== hostname) return undefined;
    return { pod: pod.href, webId: `${pod.href}profile/card#me` };
  };
  const control = (document: Json, group: string, key: string): string => {
    const value = object(object(document.controls)[group])[key];
    if (typeof value !== "string" || value.length === 0)
      throw new RegistrationError("registration-closed", "account");
    try {
      const url = endpoint(new URL(value, api!).href);
      if (url.origin !== api!.origin) throw new Error();
      return url.href;
    } catch {
      throw new RegistrationError("unsafe-control", "account");
    }
  };
  const json = async (
    url: string,
    token: string,
    signal: AbortSignal | undefined,
    body?: Json,
    accepted?: () => void,
    duplicateLogin?: "email-taken" | "username-taken",
  ): Promise<Json> => {
    signal?.throwIfAborted();
    const jsonFetch = boundedDocumentFetch(async (input, init) => {
      const response = await publicFetch(input, init);
      if (response.redirected || (response.url !== "" && response.url !== url)) {
        void response.body?.cancel().catch(() => {});
        throw new RegistrationError("unsafe-control", "account");
      }
      if (response.ok) accepted?.();
      return response;
    }, insecure);
    const response = await jsonFetch(url, {
      method: body === undefined ? "GET" : "POST",
      signal,
      headers: {
        accept: "application/json",
        ...(token ? { authorization: `CSS-Account-Token ${token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 429 || response.status >= 500)
      throw new UnansweredError("registration-failed", "account");
    if (!response.ok) {
      // CSS 7 wraps pod-name conflicts as 400. Re-probe instead of parsing server error text.
      // The name was validated locally, so a 400 is a conflict unless the pod is visibly absent.
      if (
        response.status === 400 &&
        typeof body?.name === "string" &&
        ((await probe(previewUrls(body.name).pod, signal)) !== "available" ||
          (await takenAtOwnHost(body.name, signal)))
      )
        throw new RegistrationError("username-taken", "pod");
      // The local password policy already passed, so a 400 from password enrollment means the
      // login ID exists: that email has an account, or (for an ID derived from the username) the
      // name was registered before, even if HEAD said "unknown".
      // CSS 7 needs a login method before pod creation, and removes the login-less account
      // this leaves after 30 minutes, so retries never accumulate password-bearing duplicates.
      const code =
        duplicateLogin && [400, 409].includes(response.status)
          ? duplicateLogin
          : response.status === 409
            ? "username-taken"
            : [403, 404, 405].includes(response.status)
              ? "registration-closed"
              : "registration-failed";
      throw new RegistrationError(code, "account");
    }
    return object(await response.json());
  };
  const probe = async (
    pod: string,
    signal: AbortSignal | undefined,
  ): Promise<UsernameAvailability> => {
    try {
      signal?.throwIfAborted();
      const response = await publicFetch(pod, { method: "HEAD", credentials: "omit", signal });
      signal?.throwIfAborted();
      void response.body?.cancel().catch(() => {});
      if (response.redirected || (response.url !== "" && response.url !== pod)) throw new Error();
      if (response.status === 404) return "available";
      if (response.ok) return "taken";
      if (response.status === 401 || response.status === 403) return "unknown";
      throw new Error();
    } catch {
      throw new RegistrationError("registration-failed", "check");
    }
  };
  /** A pod with a hostname of its own shows only there. A name that does not resolve is free. */
  const takenAtOwnHost = async (name: string, signal: AbortSignal | undefined) => {
    const own = ownHost(name);
    return (
      own !== undefined && (await probe(own.pod, signal).catch(() => "available")) !== "available"
    );
  };
  /**
   * An attempt that enrolled this email and then got no pod (the name was taken, the connection
   * dropped) left an account behind, so the email reads as taken ever after. The provider's own
   * login says whether it is this person's: with the same password, and while the account has no
   * pod, registration goes on from there. Any other answer leaves the email taken; no answer (a
   * dropped connection, a busy server) proves nothing, so that fails as such and can be retried.
   */
  const resume = async (
    login: string,
    credentials: { email: string; password: string },
    signal: AbortSignal | undefined,
  ) => {
    try {
      const token = authorization(await json(login, "", signal, credentials));
      const document = await json(api!.href, token, signal);
      const pod = control(document, "account", "pod");
      const webId = control(document, "account", "webId");
      const { pods } = await json(pod, token, signal);
      const none = typeof pods === "object" && pods !== null && Object.keys(pods).length === 0;
      return none ? { token, pod, webId } : undefined;
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof RegistrationError) || error instanceof UnansweredError) throw error;
      return undefined;
    }
  };
  const checkUsername: Registration["checkUsername"] = async (name, opts) =>
    validUsername(name) ? probe(previewUrls(name).pod, opts?.signal) : "invalid";
  return {
    methods: Object.freeze(["password"]),
    previewUrls,
    checkUsername,
    available: async (opts) => {
      if (api === null) return false;
      const document = await json(api.href, "", opts?.signal).catch(() => {
        throw new RegistrationError("registration-failed", "check");
      });
      try {
        control(document, "account", "create");
        control(document, "password", "login");
        return true;
      } catch {
        return false;
      }
    },
    register: async (request, opts = {}) => {
      if (running) throw new RegistrationError("registration-in-progress", "account");
      running = true;
      let step: RegistrationStep = "account";
      const created: RegistrationCreated = {};
      let token = "";
      let password = "";
      const enter = (next: RegistrationStep) => {
        opts.signal?.throwIfAborted();
        step = next;
        opts.onStep?.(step, Object.freeze({ ...created }));
        opts.signal?.throwIfAborted();
      };
      try {
        // Snapshot caller fields within the sanitizing boundary, before the first await.
        const { username, displayName, email } = request;
        password = request.password;
        opts = { signal: opts.signal, onStep: opts.onStep };
        if (api === null || issuer === null)
          throw new RegistrationError("registration-closed", step);
        let preview = previewUrls(username);
        if (
          !displayName.trim() ||
          // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject controls n3 can emit literally.
          /[\u0000-\u001f\u007f-\u009f]/u.test(displayName.replace(/[\n\r\t]/g, ""))
        )
          throw new RegistrationError("invalid-display-name", step);
        if (email !== undefined && !validEmail(email))
          throw new RegistrationError("invalid-email", step);
        if (password.length < 8 || password.trim() !== password)
          throw new RegistrationError("weak-password", "password");
        if ((await checkUsername(username, opts)) === "taken")
          throw new RegistrationError("username-taken", step);
        let document = await json(api.href, "", opts.signal);
        const create = control(document, "account", "create");
        const login = control(document, "password", "login");
        enter("account");
        const account = await json(create, "", opts.signal, {}, () => {
          created.account = true;
          created.loginId = email ?? `${username}@registration.invalid`;
          created.signInHint = Object.freeze({ issuer });
        });
        token = authorization(account);
        document = await json(api.href, token, opts.signal);
        // Validate every needed scoped control before sending the password or creating a pod.
        const passwordCreate = control(document, "password", "create");
        let podCreate = control(document, "account", "pod");
        let webIdControl = control(document, "account", "webId");
        enter("password");
        try {
          await json(
            passwordCreate,
            token,
            opts.signal,
            { email: created.loginId, password },
            () => {
              created.password = true;
            },
            email === undefined ? "username-taken" : "email-taken",
          );
          token = authorization(
            await json(login, token, opts.signal, { email: created.loginId, password }),
          );
        } catch (error) {
          if (
            email === undefined ||
            !(error instanceof RegistrationError) ||
            error.code !== "email-taken"
          )
            throw error;
          const earlier = await resume(login, { email, password }, opts.signal);
          if (!earlier) throw error;
          ({ token, pod: podCreate, webId: webIdControl } = earlier);
          created.password = true;
        }
        password = "";
        enter("pod");
        const result = await json(podCreate, token, opts.signal, {
          name: username,
          settings: { linkStorage: true },
        });
        // The server decides between a path and a hostname of the pod's own. Only the two addresses
        // this name can have at this host are taken from it.
        const own = ownHost(username);
        if (own && result.pod === own.pod) preview = own;
        if (result.pod !== preview.pod) throw new RegistrationError("invalid-response", step);
        created.podUrl = preview.pod;
        if (result.webId !== preview.webId) throw new RegistrationError("invalid-response", step);
        created.webId = preview.webId;
        enter("webid");
        const links = object((await json(webIdControl, token, opts.signal)).webIdLinks);
        if (!Object.hasOwn(links, preview.webId)) {
          const linked = await json(webIdControl, token, opts.signal, { webId: preview.webId });
          if (linked.webId !== preview.webId || linked.oidcIssuer !== issuer)
            throw new RegistrationError("invalid-response", step);
        }
        // Discard account authorization before interactive OIDC. It never enters the browser jar.
        token = "";
        enter("profile");
        const signedIn = await podAuth.login({ issuer }, { signal: opts.signal });
        if (signedIn.webId !== preview.webId || signedIn.issuer !== issuer)
          throw new RegistrationError("identity-mismatch", step);
        opts.signal?.throwIfAborted();
        const dataset = new Store();
        const person = new TermWrapper(preview.webId, dataset, DataFactory);
        for (const predicate of [
          "http://xmlns.com/foaf/0.1/name",
          "http://www.w3.org/2006/vcard/ns#fn",
        ])
          SetFrom.subjectPredicate(person, predicate, LiteralAs.string, LiteralFrom.string).add(
            displayName,
          );
        // INSERT preserves the server's issuer/storage/ACL assertions. All RDF comes from n3.
        const response = await profileFetch(preview.webId.split("#")[0]!, {
          method: "PATCH",
          signal: opts.signal,
          credentials: "omit",
          headers: { "content-type": "application/sparql-update" },
          body: `INSERT DATA {\n${new Writer({ format: "N-Triples" }).quadsToString([...dataset])}\n}`,
        });
        void response.body?.cancel().catch(() => {});
        if (
          !response.ok ||
          response.redirected ||
          (response.url !== "" && response.url !== preview.webId.split("#")[0])
        )
          throw new RegistrationError("registration-failed", step);
        created.profile = true;
        enter("sign-in");
        const identity = await podAuth.login({ issuer }, { signal: opts.signal });
        opts.signal?.throwIfAborted();
        if (identity.webId !== preview.webId || identity.issuer !== issuer)
          throw new RegistrationError("identity-mismatch", step);
        return identity;
      } catch (error) {
        throw new RegistrationError(
          error instanceof RegistrationError ? error.code : "registration-failed",
          error instanceof RegistrationError && error.code === "weak-password" ? "password" : step,
          created,
        );
      } finally {
        token = "";
        password = "";
        running = false;
      }
    },
  };
}

function authorization(document: Json): string {
  const value = document.authorization;
  if (typeof value !== "string" || value.length === 0 || /[^\w-]/u.test(value))
    throw new RegistrationError("invalid-response", "account");
  return value;
}
