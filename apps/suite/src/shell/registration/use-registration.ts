// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * `useRegistration()`: the suite-side stand-in for the SDK hook of the same
 * name (02-suite-shell §8.2). It decides availability, picks the backend and
 * runs the three steps, handing the last one to the shell's session layer.
 */
import { KNOWN_PROVIDERS } from "@jeswr/pod-auth/directory";
import { en } from "@jeswr/suite-i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSuiteEnvironment } from "../environment";
import {
  parseRegistrationFixture,
  REGISTRATION_FIXTURE_KEY,
  type RegistrationFixture,
  registrationAvailable,
} from "../lib/registration-fixture";
import {
  chooseRegistrationProvider,
  isLoopbackHost,
  providerHost,
  type SignUpChoice,
  signUpChoices,
} from "../lib/registration-provider";
import { type RegistrationStepId, stepFailureMessage } from "../lib/registration-steps";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { DemoRegistrationBackend } from "./demo-backend";
import { type ProviderRegistration, providerRegistrationFor } from "./provider-run";
import {
  type RegistrationBackend,
  RegistrationError,
  type RegistrationMethod,
  type RegistrationPreview,
  type RegistrationProgressData,
  type RegistrationRequest,
  type UsernameAvailability,
} from "./types";

/** Shown on /signin when /signup is visited without registration (a catalog key). */
export const SIGNUP_UNAVAILABLE_KEY = "signin.unavailable" as const;
/** The English text, for the registration flow's errors, which are not translated yet. */
export const SIGNUP_UNAVAILABLE_NOTE: string = en.signin.unavailable;
export const SIGNUP_UNAVAILABLE_PARAM = "signup";

const NO_FIXTURE: RegistrationFixture = { available: false, failOnce: [] };

function readFixture(): RegistrationFixture {
  // Literal reference: Next inlines it, so production builds never read the override.
  if (process.env.NEXT_PUBLIC_DEV_FIXTURES !== "1") return NO_FIXTURE;
  try {
    return parseRegistrationFixture(localStorage.getItem(REGISTRATION_FIXTURE_KEY));
  } catch {
    return NO_FIXTURE;
  }
}

/** `/signup?provider=<url>` picks a provider other than the deployment default. */
export const SIGNUP_PROVIDER_PARAM = "provider";

interface BrowserInputs {
  fixture: RegistrationFixture;
  requested: string | null;
  /** Plain-HTTP loopback providers: development builds served from a loopback host only. */
  allowLoopbackHttp: boolean;
}

function readBrowserInputs(): BrowserInputs {
  let requested: string | null = null;
  try {
    requested = new URLSearchParams(location.search).get(SIGNUP_PROVIDER_PARAM);
  } catch {
    /* No location: the default provider. */
  }
  return {
    fixture: readFixture(),
    requested,
    allowLoopbackHttp:
      process.env.NODE_ENV !== "production" &&
      typeof location !== "undefined" &&
      isLoopbackHost(location.hostname),
  };
}

/**
 * Signing the new account in makes it the active account, and the shell
 * remounts the page tree for a new account (per-account providers are keyed by
 * account). This module-level flag survives that remount so the fresh /signup
 * instance finishes the hand-off to /onboarding instead of showing an empty form.
 */
let signedInFromRegistration = false;
export function registrationJustFinished(): boolean {
  return signedInFromRegistration;
}
export function clearRegistrationFinished(): void {
  signedInFromRegistration = false;
}

export function selectRegistrationBackend(fixture: RegistrationFixture): RegistrationBackend {
  return new DemoRegistrationBackend({ failOnce: fixture.failOnce });
}

export type RegistrationMode = "demo" | "provider" | "hand-off" | "choose";

export interface Registration {
  /** False until browser-only inputs have been read and the provider has been asked. */
  ready: boolean;
  available: boolean;
  /**
   * "demo": the in-memory preview; "provider": the provider's account API creates
   * the account here; "hand-off": the provider has no such API, so /signup sends
   * the person to the provider's own sign-up page; "choose": this deployment has no
   * provider of its own, so the person picks a known one. Null when unavailable.
   */
  mode: RegistrationMode | null;
  /** The provider's host name ("pods.example"), for provider and hand-off modes. */
  providerHost: string | null;
  /** Providers with a sign-up page of their own (hand-off and choose modes). */
  choices: readonly SignUpChoice[];
  /** Sign in to an account made on the provider's own page; the page then moves to first run. */
  signInAt(issuer: string, signal: AbortSignal): Promise<void>;
  /** The account-API run (provider mode); it outlives the page remount on sign-in. */
  run: ProviderRegistration | null;
  methods: readonly RegistrationMethod[];
  notice: string | undefined;
  previewUrls(username: string): RegistrationPreview;
  checkUsername(username: string, signal: AbortSignal): Promise<UsernameAvailability>;
  /** Run one step; resolves when it finished, rejects with a RegistrationError. */
  runStep(
    step: RegistrationStepId,
    request: RegistrationRequest,
    signal: AbortSignal,
  ): Promise<void>;
}

const unavailable = () => Promise.reject(new RegistrationError("check", SIGNUP_UNAVAILABLE_NOTE));

export function useRegistration(): Registration {
  const env = useSuiteEnvironment();
  const { signInWith, signIn, fetchFor, updateAccountDisplay } = useAccounts();
  const [inputs, setInputs] = useState<BrowserInputs | null>(null);
  useEffect(() => setInputs(readBrowserInputs()), []);
  const fixture = inputs?.fixture ?? NO_FIXTURE;
  const demoAvailable = registrationAvailable({
    selfRegistration: env.SUITE_TEST_CAPS.selfRegistration,
    fixture,
    demo: env.NEXT_PUBLIC_SUITE_DEMO,
  });
  const backend = useMemo(
    () => (demoAvailable ? selectRegistrationBackend(fixture) : null),
    [demoAvailable, fixture],
  );
  // A real provider is asked only outside the demo preview, and never when a test forces it off.
  const offered = env.SUITE_TEST_CAPS.selfRegistration !== false;
  const provider =
    inputs && !demoAvailable && offered
      ? chooseRegistrationProvider({
          requested: inputs.requested,
          configured: env.NEXT_PUBLIC_SUITE_IDP,
          known: env.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS,
          allowLoopbackHttp: inputs.allowLoopbackHttp,
        })
      : null;
  const fetchForAccount = useCallback(
    (account: Parameters<NonNullable<typeof fetchFor>>[0]) => {
      if (!fetchFor) throw new Error("Sign in to continue");
      return fetchFor(account);
    },
    [fetchFor],
  );
  const showName = useCallback(
    (account: SuiteAccount, name: string) => updateAccountDisplay?.(account.id, { name }),
    [updateAccountDisplay],
  );
  const saveName = useCallback(
    async (account: SuiteAccount, name: string) => {
      const { loadProfileEditor } = await import("../onboarding/profile");
      await (await loadProfileEditor(account, fetchForAccount(account))).saveName?.(name);
    },
    [fetchForAccount],
  );
  const run = useMemo(
    () =>
      provider
        ? providerRegistrationFor({
            provider,
            allowLoopbackHttp: inputs?.allowLoopbackHttp ?? false,
            signIn,
            fetchFor: fetchForAccount,
            showName,
            saveName,
          })
        : null,
    [provider, inputs, signIn, fetchForAccount, showName, saveName],
  );
  const [api, setApi] = useState<{ provider: string; available: boolean } | null>(null);
  useEffect(() => {
    if (!run) return;
    let current = true;
    void run.available().then((available) => {
      if (current) setApi({ provider: run.provider, available });
    });
    return () => {
      current = false;
    };
  }, [run]);
  const providerAnswer = run && api?.provider === run.provider ? api.available : undefined;
  const known = env.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS;
  const choices = useMemo(() => {
    if (provider) return providerAnswer === false ? signUpChoices([provider], KNOWN_PROVIDERS) : [];
    return inputs && !demoAvailable && offered ? signUpChoices(known, KNOWN_PROVIDERS) : [];
  }, [provider, providerAnswer, inputs, demoAvailable, offered, known]);
  const mode: RegistrationMode | null = backend
    ? "demo"
    : providerAnswer
      ? "provider"
      : choices.length > 0
        ? provider
          ? "hand-off"
          : "choose"
        : null;
  // The pod step starts a fresh record, so a retry or a second signup never reuses old results.
  const created = useRef<RegistrationProgressData>({});

  const runStep = useCallback<Registration["runStep"]>(
    async (step, request, signal) => {
      if (!backend) return unavailable();
      try {
        if (step === "pod") {
          created.current = { podUrl: (await backend.createPod(request, signal)).podUrl };
        } else if (step === "account-id") {
          const { accountId } = await backend.createAccountId(request, created.current, signal);
          created.current = { ...created.current, accountId };
        } else {
          const target = await backend.signIn(request, created.current, signal);
          signedInFromRegistration = true;
          try {
            await signInWith(target.kind, target.hint);
          } catch (cause) {
            signedInFromRegistration = false;
            throw cause;
          }
        }
      } catch (cause) {
        if (signal.aborted) throw cause;
        throw cause instanceof RegistrationError
          ? cause
          : new RegistrationError(step, stepFailureMessage(step));
      }
    },
    [backend, signInWith],
  );

  const signInAt = useCallback(
    async (issuer: string, signal: AbortSignal) => {
      signedInFromRegistration = true;
      try {
        await signIn({ issuer }, { signal });
      } catch (cause) {
        signedInFromRegistration = false;
        throw cause;
      }
    },
    [signIn],
  );

  const liveRun = mode === "provider" ? run : null;
  return {
    ready: inputs !== null && (provider === null || providerAnswer !== undefined),
    available: mode !== null,
    mode,
    providerHost: provider && mode !== "demo" ? providerHost(provider) : null,
    choices,
    signInAt,
    run: liveRun,
    methods: backend?.methods ?? liveRun?.methods ?? [],
    notice: backend?.notice,
    previewUrls: (username) =>
      backend?.previewUrls(username) ??
      liveRun?.previewUrls(username) ?? { pod: "", accountId: "" },
    checkUsername: (username, signal) =>
      backend
        ? backend.checkUsername(username, signal)
        : liveRun
          ? liveRun.checkUsername(username, signal)
          : unavailable(),
    runStep,
  };
}
