// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { useSuiteEnvironment } from "@/shell/environment";
import { useDemoStart } from "@/shell/public/use-demo-start";
import { useAccounts } from "@/shell/session/accounts-context";

/** Links into the apps from the welcome pages: signed out, they open the demo pod first. */
export function useDemoLinks() {
  const { active, status } = useAccounts();
  const env = useSuiteEnvironment();
  const demo = useDemoStart();
  const router = useRouter();
  const waiting = demo.busy || status === "loading";
  return {
    error: demo.error,
    /** Signed out, following one of these links starts the demo. */
    startsDemo: !active && Boolean(env.NEXT_PUBLIC_SUITE_DEMO),
    link: (destination: string, needsSession = true) => {
      const signedOut = needsSession && !active;
      return {
        href:
          signedOut && !env.NEXT_PUBLIC_SUITE_DEMO
            ? `/signin?next=${encodeURIComponent(destination)}`
            : destination,
        "aria-disabled": waiting || undefined,
        onClick: async (event: MouseEvent) => {
          if (waiting) {
            event.preventDefault();
            return;
          }
          if (!signedOut || !env.NEXT_PUBLIC_SUITE_DEMO) return;
          // Establish the demo account before the destination's session guard runs.
          event.preventDefault();
          if (await demo.start()) router.push(destination);
        },
      };
    },
  };
}
