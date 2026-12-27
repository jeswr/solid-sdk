// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { WalletPrivacyError } from "@jeswr/solid-wallet";
import { Button, ErrorState } from "@jeswr/suite-ui";
import { readFailure } from "@/shell/lib/read-failure";

/** Some pods refuse a write even though the same account can read the cards. */
export function writeAccessProblem(error: unknown): string | undefined {
  if (readFailure(error) === "forbidden")
    return "You don't have access to make this change. Check your account and Wallet permissions.";
  if (error instanceof WalletPrivacyError)
    return "Wallet couldn't confirm private access. Check Wallet permissions and try again.";
  return undefined;
}

export function AccessDenied({ retry, file }: { retry: () => void; file?: boolean }) {
  return (
    <ErrorState error="forbidden">
      <p>
        {file
          ? "Check that this account can read the attached file."
          : "Wallet needs private storage. Check the account and Wallet permissions, then try again."}
      </p>
      <Button variant="outline" onClick={retry}>
        Try again
      </Button>
    </ErrorState>
  );
}
