// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
/**
 * Self-registration at a real Solid provider (02-suite-shell §8.2), driving
 * `@jeswr/pod-auth/registration` (the CSS v7 account API client: account →
 * password → pod → WebID → profile → sign-in). The suite adds three things:
 *
 * - The provider's OIDC sign-in goes through the shell's own session layer
 *   (`signIn`), so the new account becomes a normal shell account, and the
 *   profile write uses that account's authenticated fetch.
 * - The sign-in window may only open from a click, so the run pauses before
 *   sign-in ("awaiting-sign-in") until the person presses Sign in.
 * - The run lives outside React: signing in remounts the page tree for the new
 *   account, and the run (and its progress) must survive that.
 *
 * Every request goes through the injected transports, so the whole flow is
 * unit-testable against a fake account API.
 */
import type { Identity } from "@jeswr/pod-auth";
import {
  createRegistration,
  type Registration as ProviderClient,
  RegistrationError as ProviderError,
} from "@jeswr/pod-auth/registration";
import {
  accountApiUrl,
  type ProviderPhase,
  type ProviderStep,
  providerFailure,
  providerHost,
} from "../lib/registration-provider";
import type { SignInHint, SignInOptions, SuiteAccount } from "../session/types";
import type { RegistrationText } from "./english";
import type { RegistrationPreview, RegistrationRequest, UsernameAvailability } from "./types";

export interface ProviderRunDeps {
  /** Normalised provider (issuer) URL, from `registrationProviderUrl`. */
  provider: string;
  /** Development builds only: lets a loopback provider use plain HTTP. */
  allowLoopbackHttp: boolean;
  /** Transport for the public account API; defaults to pod-auth's pristine fetch. */
  fetch?: typeof fetch | undefined;
  /** The shell's Solid sign-in (opens the provider's sign-in window). */
  signIn(hint: SignInHint, options?: SignInOptions): Promise<SuiteAccount>;
  /** The signed-in account's authenticated fetch, used only for the profile write. */
  fetchFor(account: SuiteAccount): typeof fetch;
  /** Show this name for the account now: its profile was read before the name was in it. */
  showName?(account: SuiteAccount, name: string): void;
  /** Write the name to the profile, for a sign-in that finished outside the normal run. */
  saveName?(account: SuiteAccount, name: string): Promise<void>;
}

// Re-render a failed step when the language changes without repeating any request.
// Capture only the public progress and error code, never the failed request or its cause.
function runFailure(details: Parameters<typeof providerFailure>[0]) {
  return {
    ...providerFailure(details),
    messageFor: (t: RegistrationText) => providerFailure(details, t).message,
  };
}

export interface ProviderRunState {
  phase: "idle" | ProviderPhase;
  step: ProviderStep;
  username: string;
  /** The provider login ID the person types on the provider's sign-in page. */
  loginId: string | undefined;
  webId: string | undefined;
  failure: ReturnType<typeof runFailure> | null;
}

const IDLE: ProviderRunState = {
  phase: "idle",
  step: "check",
  username: "",
  loginId: undefined,
  webId: undefined,
  failure: null,
};

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** pod-auth only reads the WebID and issuer of the identity its login returns. */
function identityOf(account: SuiteAccount): Identity {
  return {
    webId: account.webId,
    issuer: account.issuer ?? "",
    subject: account.webId,
    clientId: null,
    protocol: "solid-oidc",
    storages: [account.storageUrl],
  };
}

export class ProviderRegistration {
  readonly provider: string;
  readonly host: string;
  readonly methods = ["password"] as const;
  #deps: ProviderRunDeps;
  #client: ProviderClient;
  #state: ProviderRunState = IDLE;
  #listeners = new Set<() => void>();
  #availability: Promise<boolean> | undefined;
  #run: AbortController | undefined;
  #release: (() => void) | undefined;
  #account: SuiteAccount | undefined;
  #signInCode: string | undefined;
  #name = "";

  constructor(deps: ProviderRunDeps) {
    this.#deps = deps;
    this.provider = deps.provider;
    this.host = providerHost(deps.provider);
    this.#client = createRegistration({
      accountApi: accountApiUrl(deps.provider),
      allowInsecureLoopback: deps.allowLoopbackHttp,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      podAuth: {
        login: (_hint, options) => this.#login(options?.signal),
        fetch: (input, init) => {
          const account = this.#account;
          if (!account) return Promise.reject(new Error("Not signed in"));
          return this.#deps.fetchFor(account)(input, init);
        },
      },
    });
  }

  /** Later renders hand in fresh session callbacks; the run always uses the newest. */
  connect(deps: Pick<ProviderRunDeps, "signIn" | "fetchFor" | "showName" | "saveName">): void {
    const { signIn, fetchFor, showName, saveName } = deps;
    this.#deps = {
      ...this.#deps,
      signIn,
      fetchFor,
      ...(showName && { showName }),
      ...(saveName && { saveName }),
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  getSnapshot = (): ProviderRunState => this.#state;

  #set(patch: Partial<ProviderRunState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener();
  }

  /** Whether the provider exposes the account API; asked once per provider. A failure means no. */
  available(): Promise<boolean> {
    this.#availability ??= this.#client.available().catch(() => false);
    return this.#availability;
  }

  previewUrls(username: string): RegistrationPreview {
    try {
      const { pod, webId } = this.#client.previewUrls(username);
      return { pod, accountId: webId };
    } catch {
      return { pod: "", accountId: "" };
    }
  }

  async checkUsername(username: string, signal: AbortSignal): Promise<UsernameAvailability> {
    const result = await this.#client.checkUsername(username, { signal });
    // "unknown": the provider hides missing pods too, so only creating the account can tell.
    return result === "available" || result === "taken" ? result : "unknown";
  }

  /** Start creating the account; progress is published through `subscribe`. */
  start(request: RegistrationRequest): void {
    if (this.#state.phase === "running" || this.#state.phase === "awaiting-sign-in") return;
    this.#run?.abort();
    const run = new AbortController();
    this.#run = run;
    this.#account = undefined;
    this.#signInCode = undefined;
    this.#set({ ...IDLE, phase: "running", username: request.username });
    const { username, displayName, email } = request;
    this.#name = displayName;
    void this.#client
      .register(
        {
          username,
          displayName,
          password: request.password ?? "",
          ...(email !== undefined && { email }),
        },
        {
          signal: run.signal,
          onStep: (step, created) => {
            if (this.#run !== run) return;
            this.#set({ step, loginId: created.loginId, webId: created.webId });
          },
        },
      )
      .then(
        () => {
          if (this.#run !== run) return;
          if (this.#account) this.#deps.showName?.(this.#account, displayName);
          this.#set({ phase: "done" });
        },
        (error: unknown) => {
          if (this.#run !== run || run.signal.aborted) return;
          const created = error instanceof ProviderError ? error.created : {};
          this.#set({
            phase: "failed",
            step: error instanceof ProviderError ? error.step : this.#state.step,
            loginId: created.loginId ?? this.#state.loginId,
            webId: created.webId ?? this.#state.webId,
            failure: runFailure({
              code: error instanceof ProviderError ? error.code : "registration-failed",
              step: error instanceof ProviderError ? error.step : this.#state.step,
              created,
              username,
              host: this.host,
              signInCode: this.#signInCode,
            }),
          });
        },
      );
  }

  /** The person pressed Sign in: open the provider's sign-in window (needs the click). */
  continueSignIn(): void {
    const release = this.#release;
    this.#release = undefined;
    release?.();
  }

  /**
   * Recovery when the pod and account ID exist but signing in failed: sign in
   * again from this click. The run ended before it wrote the person's name, so that is done
   * here; a name that cannot be saved never keeps them out, as the next page asks for it too.
   */
  async retrySignIn(): Promise<void> {
    const webId = this.#state.webId;
    if (this.#state.phase !== "failed" || !webId) return;
    this.#set({ phase: "running", step: "sign-in", failure: null });
    try {
      const account = await this.#deps.signIn({ webId });
      if (account.webId !== webId) throw Object.assign(new Error(), { code: "mismatch" });
      this.#account = account;
      try {
        await this.#deps.saveName?.(account, this.#name);
        this.#deps.showName?.(account, this.#name);
      } catch {
        /* The first-run page offers the name again. */
      }
      this.#set({ phase: "done" });
    } catch (error) {
      const code = errorCode(error);
      this.#set({
        phase: "failed",
        failure: runFailure({
          code: code === "mismatch" ? "identity-mismatch" : "registration-failed",
          step: "sign-in",
          created: { webId, ...(this.#state.loginId ? { loginId: this.#state.loginId } : {}) },
          username: this.#state.username,
          host: this.host,
          signInCode: code,
        }),
      });
    }
  }

  /** Back to the form; abandons a run in progress. */
  reset(): void {
    this.#run?.abort();
    this.#run = undefined;
    this.#release = undefined;
    this.#set(IDLE);
  }

  async #login(signal: AbortSignal | undefined): Promise<Identity> {
    if (this.#account) return identityOf(this.#account);
    const webId = this.#state.webId;
    if (!webId) throw new Error("No account ID to sign in with");
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      this.#release = resolve;
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      this.#set({ phase: "awaiting-sign-in", step: "profile" });
    });
    this.#set({ phase: "running" });
    try {
      // The WebID hint lets the session layer confirm the provider is this WebID's issuer.
      this.#account = await this.#deps.signIn({ webId }, signal ? { signal } : {});
    } catch (error) {
      this.#signInCode = errorCode(error);
      throw error;
    }
    return identityOf(this.#account);
  }
}

const runs = new Map<string, ProviderRegistration>();

/** One registration per provider for the page's lifetime, so a remount resumes the same run. */
export function providerRegistrationFor(deps: ProviderRunDeps): ProviderRegistration {
  let run = runs.get(deps.provider);
  if (!run) {
    run = new ProviderRegistration(deps);
    runs.set(deps.provider, run);
  } else run.connect(deps);
  return run;
}

/** The run that is under way or just finished, if any (it outlives a remount). */
export function activeProviderRun(): ProviderRegistration | undefined {
  for (const run of runs.values()) if (run.getSnapshot().phase !== "idle") return run;
  return undefined;
}

/** Tests only. */
export function forgetProviderRuns(): void {
  for (const run of runs.values()) run.reset();
  runs.clear();
}
