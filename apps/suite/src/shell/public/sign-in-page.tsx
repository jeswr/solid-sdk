// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { en } from "@jeswr/suite-i18n";
import { useT } from "@jeswr/suite-i18n/react";
/**
 * /signin (02-suite-shell §8.1) on the suite-ui SignInCard: Account ID first,
 * then provider buttons (home provider first), another provider, and the
 * accounts used on this device. The backend resolves addresses through pod-auth
 * while preserving whether the person entered a WebID or a provider.
 */
import { Button } from "@jeswr/suite-ui";
import { SignInCard, type SignInRecentAccount, useSignInText } from "@jeswr/suite-ui/sign-in";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { NativeMigrationNotice } from "@/components/native-migration-notice";
import { NativeOfflineNotice } from "@/components/native-offline-notice";
import { useSolidExtension } from "@/lib/session/extension-session";
import { preloadAppFrame } from "@/shell/app-frame-loaders";
import { safeNext } from "@/shell/lib/next";
import { RECENT_PROVIDERS_KEY, recentProviders } from "@/shell/lib/preferences";
import { hintForField, rememberedIssuer } from "@/shell/lib/sign-in-hint";
import { DemoButton } from "@/shell/public/demo-button";
import { PodExplainer } from "@/shell/public/pod-explainer";
import { useProviders } from "@/shell/public/providers";
import { useRegistration } from "@/shell/registration/use-registration";
import { useAccounts } from "@/shell/session/accounts-provider";
import { SignInError, type SignInHint } from "@/shell/session/types";
import { landingFor } from "@/shell/settings/start-page";

/**
 * The address's query is known only in the browser, so the page the server sends holds the card
 * without it: a slow line shows the ways to sign in at once. They wait for the session check,
 * as they always do, and that runs only once the real page is here.
 */
export default function Page() {
  return (
    <Suspense
      fallback={
        // Written on the server, in English whatever the visitor's language.
        <div lang="en" dir="ltr" style={{ display: "contents" }}>
          <SignIn params={NO_PARAMS} />
        </div>
      }
    >
      <SignInHere />
    </Suspense>
  );
}

const NO_PARAMS = new URLSearchParams();

function SignInHere() {
  return <SignIn params={useSearchParams()} />;
}

type Pending = { kind: "webid" | "provider" | "account" | "custom"; key: string } | null;
/** A message key, translated at render so a language change re-renders an open error. */
type Failure =
  | `signin.errors.${keyof typeof en.signin.errors}`
  | "signin.failed"
  | "signin.extensionFailed";

function SignIn({ params }: { params: Pick<URLSearchParams, "get"> }) {
  const t = useT();
  const text = useSignInText();
  const { signIn, signInWith, backendKinds, accounts, active, status, signingOut } = useAccounts();
  const extension = useSolidExtension();
  const router = useRouter();
  const next = params.get("next");
  const adding = params.get("add") === "1" && active;
  const redirecting = useRef(false);
  // Without an explicit `next`, land on the signed-in account's chosen start page (02 §9).
  const finishSignIn = useCallback(
    (accountId: string | undefined) => {
      if (redirecting.current) return;
      redirecting.current = true;
      router.replace(landingFor(accountId, next));
    },
    [next, router],
  );
  useEffect(() => {
    // A reload (including dev Fast Refresh) can restore a committed popup grant after
    // the submit handler has gone away. Session readiness owns the transition.
    if (status === "ready" && active && !adding) finishSignIn(active.id);
  }, [status, active, adding, finishSignIn]);
  const [pending, setPending] = useState<Pending>(null);
  useEffect(() => {
    // Wait until the provider owns the popup before downloading a whole app.
    if (!pending) return;
    router.prefetch(safeNext(next));
    void preloadAppFrame().catch(() => {
      /* Navigation can retry a failed preload. */
    });
  }, [next, router, pending]);
  const registration = useRegistration();
  const noSignUp = registration.ready && !registration.available;
  const [recent, setRecent] = useState<string[]>([]);
  const [error, setError] = useState<Failure | null>(null);
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  useEffect(() => {
    try {
      setRecent(recentProviders(localStorage.getItem(RECENT_PROVIDERS_KEY)));
    } catch {
      /* Known providers remain available. */
    }
  }, []);
  const providers = useProviders();
  const recentAccounts: SignInRecentAccount[] = accounts
    .filter((account) => account.kind === "solid" && account.id !== active?.id)
    .map((account) => ({
      webId: account.webId,
      name: account.name,
      ...(account.photoUrl ? { photoUrl: account.photoUrl } : {}),
    }));
  const remember = (provider: string) => {
    const updated = recentProviders(JSON.stringify([provider, ...recent]));
    setRecent(updated);
    try {
      localStorage.setItem(RECENT_PROVIDERS_KEY, JSON.stringify(updated));
    } catch {
      /* Memory-only. */
    }
  };
  const submit = async (hint: SignInHint, state: NonNullable<Pending>) => {
    if (attempt.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setPending(state);
    setError(null);
    try {
      const account = await signIn(hint, { signal: controller.signal });
      const issuer = rememberedIssuer(hint);
      if (issuer) remember(issuer);
      finishSignIn(account.id);
    } catch (cause) {
      setError(cause instanceof SignInError ? `signin.errors.${cause.code}` : "signin.failed");
    } finally {
      attempt.current = null;
      setPending(null);
    }
  };
  const describe = (failure: Failure) => {
    // These talk about the account ID, which the shared catalog calls a WebID.
    switch (failure) {
      case "signin.errors.issuer-not-authorized":
        return text("issuer-not-authorized");
      case "signin.errors.ambiguous-issuer":
        return text("ambiguous-issuer");
      case "signin.errors.session-elsewhere":
        return text("session-elsewhere");
      case "signin.errors.invalid-identity":
        return text("invalid-identity");
      default:
        return t(failure);
    }
  };
  const useExtension = extension.present && backendKinds.includes("extension");
  return (
    <>
      <h1 className="suite-sr-only">{t("signin.title")}</h1>
      <NativeMigrationNotice />
      <NativeOfflineNotice className="shell-public-note" />
      {adding && (
        <p role="status" className="shell-public-note">
          {t("signin.adding", { name: active.name })}
        </p>
      )}
      <fieldset
        disabled={status === "loading" || signingOut}
        style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
      >
        <legend className="suite-sr-only">{t("signin.methods")}</legend>
        <SignInCard
          title={t("signin.title")}
          subtitle={t("signin.subtitle")}
          providers={providers}
          recentProviders={recent}
          recentAccounts={recentAccounts}
          pending={pending}
          error={error && describe(error)}
          onCancel={() => attempt.current?.abort()}
          onWebId={(input) =>
            void submit(hintForField("webid", input), { kind: "webid", key: input })
          }
          onCustomProvider={(input) =>
            void submit(hintForField("provider", input), { kind: "custom", key: input })
          }
          onProvider={(provider) =>
            void submit({ issuer: provider.issuer }, { kind: "provider", key: provider.id })
          }
          onAccount={(account) =>
            void submit({ webId: account.webId }, { kind: "account", key: account.webId })
          }
          newcomer={
            <>
              <p>{text("demoHint")}</p>
              <DemoButton next={next} variant="default" />
              {/* Here before the answer too: /signup has one for every case, and nothing moves. */}
              {!noSignUp && <a href="/signup">{t("signin.create")}</a>}
            </>
          }
          // /signup says where to get an account: a second list of providers here, above the
          // buttons of the same names, left people unsure which to press.
          // It waits for the answer, which seldom comes after someone has reached for a button.
          signUpLinks={noSignUp}
          footer={
            <div className="shell-public-actions">
              {useExtension && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    try {
                      const account = await signInWith("extension", {
                        webId: extension.webId ?? "",
                      });
                      finishSignIn(account.id);
                    } catch {
                      setError("signin.extensionFailed");
                    }
                  }}
                >
                  {t("signin.extension")}
                </Button>
              )}
              <PodExplainer />
            </div>
          }
        />
      </fieldset>
      {/* Always here, one line high: it is read out when it fills, and moves no button. */}
      <p role="status" className="shell-public-note shell-public-status">
        {signingOut && t("signin.signingOut")}
      </p>
    </>
  );
}
