// AUTHORED-BY Claude Opus 5.6
"use client";
import { hostOf, type SignInProvider } from "@jeswr/suite-ui/sign-in";
import { useMemo } from "react";
import { useSuiteEnvironment } from "../environment";
import { isSignInOnly } from "../lib/registration-provider";

/**
 * Where to make an account, for providers that sign people up on another site than the one they
 * sign in at. Everyone else is linked to at their own website, which leads to their sign-up page.
 */
const signUpPages: Readonly<Record<string, string>> = {
  "https://login.inrupt.com": "https://start.inrupt.com/",
};

/** The providers offered on the sign-in and sign-up pages, the suite's own first. */
export function useProviders(): SignInProvider[] {
  const env = useSuiteEnvironment();
  return useMemo(() => {
    const issuers = [
      ...(env.NEXT_PUBLIC_SUITE_IDP ? [env.NEXT_PUBLIC_SUITE_IDP] : []),
      ...env.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS,
    ];
    return [...new Set(issuers)].map((issuer, index) => {
      const signUpUrl = signUpPages[new URL(issuer).origin];
      const own = index === 0 && Boolean(env.NEXT_PUBLIC_SUITE_IDP);
      return {
        id: issuer,
        issuer,
        name: own ? env.NEXT_PUBLIC_SUITE_IDP_NAME : hostOf(issuer),
        ...(signUpUrl ? { signUpUrl } : {}),
        ...(!own && isSignInOnly(issuer) ? { signInOnly: true } : {}),
      };
    });
  }, [env]);
}
