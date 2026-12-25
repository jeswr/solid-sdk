// AUTHORED-BY Claude Opus 5.6
"use client";
/** A link to a shared list, which someone without an account can open too. */
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { SHARED_PATH, sharedListIn } from "../lib/shared/address";
import { NoSharedList, SharedList } from "./shared-list";

function Entry({ onAccount }: { onAccount: () => void }) {
  const params = useSearchParams();
  const { status } = usePodSessionState();
  // Someone with an account gets the same list inside Media, where they can keep titles from it.
  const known = status === "ready" || status === "error";
  useEffect(() => {
    if (known) onAccount();
  }, [known, onAccount]);
  if (known || status === "loading")
    return <LoadingSkeleton preset="list" label="Opening the shared list" />;
  const folder = sharedListIn(params.get("list"));
  const signIn = (label: string) => (
    <Button asChild variant="outline">
      <Link href={`/signin?next=${encodeURIComponent(`${SHARED_PATH}?${params}`)}`}>{label}</Link>
    </Button>
  );
  const home = (
    <Button asChild variant="outline">
      <Link href="/media">Open Media</Link>
    </Button>
  );
  return (
    <div className="media-public">
      <header>
        <Link href="/media">Media</Link>
        {signIn("Sign in")}
      </header>
      <main id="main-content" tabIndex={-1} className="media-page">
        {folder ? (
          <SharedList key={folder} folder={folder} back={home} signIn={signIn} />
        ) : (
          <IncompleteLink action={home} />
        )}
      </main>
    </div>
  );
}
export const IncompleteLink = ({ action }: { action: React.ReactNode }) => (
  <NoSharedList
    title="This link is incomplete"
    body="Open the whole link that you were sent, or ask for it again."
    action={action}
  />
);
/** `onAccount` hears that the reader has an account that opens. */
export function SharedEntry({ onAccount }: { onAccount: () => void }) {
  return (
    <PodSessionProvider>
      <Entry onAccount={onAccount} />
    </PodSessionProvider>
  );
}
