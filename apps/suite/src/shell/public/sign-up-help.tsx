// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { SignUpLinks, useSignInText } from "@jeswr/suite-ui/sign-in";
import { DemoButton } from "./demo-button";
import { useProviders } from "./providers";

/** /signup where the suite can't create accounts itself: where to get one, and what to do then. */
export function SignUpHelp() {
  const text = useSignInText();
  const providers = useProviders();
  return (
    <>
      <h1>{text("signUpTitle")}</h1>
      {providers.some(({ signInOnly }) => !signInOnly) && (
        <>
          <p>{text("signUpHelp")}</p>
          <div className="su-sign-in-footer">
            <SignUpLinks providers={providers} />
          </div>
        </>
      )}
      <p>{text("signUpDemo")}</p>
      <div className="shell-public-actions">
        <DemoButton />
        <Button asChild variant="outline">
          <a href="/signin">{text("haveAccount")}</a>
        </Button>
      </div>
    </>
  );
}
