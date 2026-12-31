// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
/** What a list's own page says about its sharing, and what can be done about it there. */
import type { MediaList } from "@jeswr/solid-media-log";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { Share2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useSharedAddition } from "@/components/shared-addition";
import { sharedHref } from "../lib/shared/address";
import { useMediaApp } from "../state/media-context";
import type { SharedListState } from "../state/sharing-store";

/** What it means for the others when an ending could not be completed. */
export const endingProblem = (name: string, closed: boolean | undefined) =>
  closed
    ? `Nobody else can open '${name}' any more, but the copy for them couldn't be deleted yet.`
    : `'${name}' may still be open to the people you shared it with. Check your connection and try again.`;

/** Asks before something that can't be taken back, and stays open while it is being done. */
export function Confirm({
  title,
  body,
  action,
  busy: busyLabel,
  run,
  onClose,
}: {
  title: string;
  body: string;
  action: string;
  /** Said on the button meanwhile: "Deleting…". */
  busy: string;
  run: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void run().finally(onClose);
            }}
          >
            {busy ? busyLabel : action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
/** Others can open it, or that isn't certain, so changes to it concern them. */
export const isOpenToOthers = (shared: SharedListState | undefined) =>
  !!shared && (shared.audience !== null || shared.state === "stuck");

/** Check the list's folder even if the background sharing check hasn't run yet. */
export function useListAddition() {
  const { additionAudience } = useMediaApp();
  const review = useSharedAddition();
  const approved = useRef<string | undefined>(undefined);
  const choose = (list: MediaList, add: () => void) =>
    review.choose({
      kind: "list",
      name: list.data.title,
      prepare: async () => {
        const readers = await additionAudience(list);
        return {
          approval: readers?.approval,
          warning: readers
            ? `${readers.audience}. Everyone who can open this list will see the titles you add and any notes you put on the list. Your ratings, reviews and private notes stay private.`
            : undefined,
          add: () => {
            approved.current = readers?.approval;
            add();
          },
        };
      },
    });
  // Saving to the shelf can take some time. A new reader might have joined meanwhile.
  const recheck = async (list: MediaList) => {
    try {
      const now = await additionAudience(list);
      if (now?.approval !== approved.current) return "Sharing changed while you were saving.";
    } catch {
      return "Couldn't check who can open the list.";
    }
    return undefined;
  };
  return { ...review, choose, recheck };
}

export function SharingPanel({ list }: { list: MediaList }) {
  const { shared, share, stopSharing, offline } = useMediaApp();
  const [asking, setAsking] = useState(false);
  const state = shared[list.url];
  if (!state || !isOpenToOthers(state)) return null;
  const { title } = list.data;
  if (state.state === "ending")
    return (
      <p className="media-notice" role="status">
        Closing this list to everyone else…
      </p>
    );
  if (state.state === "stuck")
    return (
      <div className="media-notice" role="alert">
        <p>{endingProblem(title, state.closed)}</p>
        <Button
          size="sm"
          variant="outline"
          disabled={offline}
          onClick={() => void stopSharing(list)}
        >
          Try again
        </Button>
      </div>
    );
  return (
    <section className="media-notice media-sharing" aria-label="Sharing">
      <Share2 size={16} aria-hidden="true" />
      <p>
        {state.audience ?? "Shared. Who can open it couldn't be checked just now."}
        {state.behind && " Your last changes haven't reached them yet."}{" "}
        <Link href={sharedHref(state.folder)}>See what they see</Link>
      </p>
      <span className="media-actions">
        <Button size="sm" variant="ghost" disabled={offline} onClick={() => void share(list)}>
          Manage access
        </Button>
        <Button size="sm" variant="ghost" disabled={offline} onClick={() => setAsking(true)}>
          Stop sharing
        </Button>
      </span>
      {asking && (
        <Confirm
          title={`Stop sharing '${title}'?`}
          body="The people you shared it with can't open it any more, and the link stops working. Your own list stays as it is."
          action="Stop sharing"
          busy="Closing it…"
          run={() => stopSharing(list)}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  );
}
