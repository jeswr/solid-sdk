// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAccounts } from "@/shell/session/accounts-provider";
import { startPageFor } from "@/shell/settings/start-page";
export default function Page() {
  const { status, active } = useAccounts();
  const accountId = active?.id;
  const router = useRouter();
  useEffect(() => {
    if (status !== "loading")
      router.replace(status === "signed-out" ? "/welcome" : startPageFor(accountId));
  }, [status, accountId, router]);
  return (
    <main id="main-content" className="shell-loading">
      <LoadingSkeleton label="Loading Solid Suite" />
    </main>
  );
}
