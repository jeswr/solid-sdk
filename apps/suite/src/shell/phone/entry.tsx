// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAccounts } from "@/shell/session/accounts-provider";
import { startPageFor } from "@/shell/settings/start-page";
import { nativeShareIntake } from "@/shell/share/intake";

/** The app's icon opens here: on to the account's start page, or to sign-in without one. */
export function PhoneEntry() {
  const { status, active } = useAccounts();
  const router = useRouter();
  useEffect(() => {
    if (status === "loading") return;
    // Something shared into the app opens first, whichever of the two is ready sooner.
    const start = nativeShareIntake.getSnapshot().batches.length
      ? "/share"
      : startPageFor(active?.id);
    router.replace(status === "signed-out" ? "/signin" : start);
  }, [status, active, router]);
  // As blank as the splash screen it follows, for the moment it takes to know.
  return <main id="main-content" aria-busy="true" />;
}
