// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PUBLIC_SUITE_URL } from "@/lib/urls";
import { useAccounts } from "../session/accounts-provider";
import { SuiteShell } from "../suite-shell";

/**
 * What the phone app shows at Chat's addresses while it is built without Chat. Notifications,
 * links in documents and shared links can still name a conversation, and the web suite opens it.
 */
export function ChatOnTheWeb() {
  return (
    <Suspense>
      <Explanation />
    </Suspense>
  );
}

function Explanation() {
  const { active } = useAccounts();
  // Reading the query keeps this out of the exported page, whose address is only a placeholder.
  const query = useSearchParams().toString();
  const page = `${usePathname()}${query && `?${query}`}`;
  // The demo pod is only on this phone, so its conversations aren't on the web.
  const demo = active?.kind === "demo";
  return (
    <SuiteShell app="home" sidebar={null} pageTitle="Chat">
      <EmptyState
        title="Chat is on the web"
        body={
          demo
            ? "This app doesn't include Chat. You can use it in the web version of Solid Suite with your own account."
            : "This app doesn't include Chat. Your conversations are in your pod, and the web version of Solid Suite opens them."
        }
        {...(demo
          ? {}
          : {
              primaryAction: (
                <Button asChild>
                  <a
                    href={new URL(page, PUBLIC_SUITE_URL).href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open in browser
                  </a>
                </Button>
              ),
            })}
      />
    </SuiteShell>
  );
}
