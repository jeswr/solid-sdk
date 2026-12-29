// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { Button } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useSuiteEnvironment } from "../environment";
import { useAccounts } from "../session/accounts-context";
import { landingFor } from "../settings/start-page";
import { useDemoStart } from "./use-demo-start";
/** `waiting`: the page is still loading, so the button can't do anything yet. */
export function DemoButton({
  next,
  variant = "secondary",
  waiting = false,
}: {
  next?: string | null;
  variant?: "default" | "secondary";
  waiting?: boolean;
}) {
  const t = useT();
  const { busy, error, start } = useDemoStart();
  const router = useRouter();
  const { getActiveAccount } = useAccounts();
  const env = useSuiteEnvironment();
  if (!env.NEXT_PUBLIC_SUITE_DEMO) return null;
  return (
    <>
      <Button
        variant={variant}
        disabled={busy || waiting}
        onClick={async () => {
          if (await start()) router.replace(landingFor(getActiveAccount?.()?.id, next));
        }}
      >
        {t("signin.demo")}
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
