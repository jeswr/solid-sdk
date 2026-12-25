// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, ErrorState } from "@jeswr/suite-ui";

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
