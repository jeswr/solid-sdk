// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { createPodClient } from "@jeswr/storage-client";
import {
  Button,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
} from "@jeswr/suite-ui";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { appFolderFetch } from "@/lib/app-folder";
import { encodeRef } from "@/lib/refs";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import {
  CopyToDocsPrivacyError,
  createNoteDocsConverter,
  createNoteDocsPrivacy,
  type NoteDocsMode,
  sweepAbandonedCopies,
} from "../lib/copy-to-docs";
import type { StoredNote } from "../lib/model/store";
import { useNotesContext } from "../state/notes-context";
import { ConfirmDialog } from "./controls";

/** Accounts and pods whose abandoned Copy to Docs records this tab has already swept. */
const swept = new Set<string>();

export function NoteDocsActions({
  disabled,
  run,
  onCopied,
  recordings = false,
  children,
  open,
  onOpenChange,
  triggerRef,
  onCloseAutoFocus,
}: {
  disabled: boolean;
  run: (work: (saved: StoredNote) => Promise<void>) => unknown;
  onCopied?: () => void;
  /** The note has recordings, which Docs can't play: they stay behind. */
  recordings?: boolean;
  children?: ReactNode;
  /** Let the host own the single "More note actions" menu's open state, trigger and focus return. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  triggerRef?: Ref<HTMLButtonElement>;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { session, store, move } = useNotesContext();
  const converter = useRef(createNoteDocsConverter());
  useEffect(() => {
    // Once per tab and account: remove what copies of a closed or reloaded session left in Docs.
    const key = JSON.stringify([session.webId, session.storageUrl]);
    if (swept.has(key)) return;
    swept.add(key);
    void sweepAbandonedCopies({
      fetchImpl: session.fetch,
      podRoot: session.storageUrl,
      webId: session.webId,
    }).catch(() => {});
  }, [session]);
  useEffect(() => {
    const owned = converter.current;
    // A failed copy that nobody can retry any more must not leave its Docs folders behind.
    return () => void owned.abandon();
  }, []);
  const storage = useRef<ReturnType<typeof openStorage>>(undefined);
  const openStorage = () =>
    sessionCapabilitiesCache(session)
      .then((capabilities) =>
        createPodClient({ fetch: session.fetch, storage: session.storageUrl, capabilities }),
      )
      .then((opened) => opened.storage);
  const privacy = () => {
    // A failed open is not cached: the next attempt retries capability discovery.
    storage.current ??= openStorage().catch((error) => {
      storage.current = undefined;
      throw error;
    });
    const open = () => storage.current as ReturnType<typeof openStorage>;
    return createNoteDocsPrivacy({
      podRoot: session.storageUrl,
      webId: session.webId,
      openStorage: open,
    });
  };
  const [ownOpen, setOwnOpen] = useState(false);
  const menuOpen = open ?? ownOpen;
  const setMenuOpen = (value: boolean) => {
    setOwnOpen(value);
    onOpenChange?.(value);
  };
  const [confirmMove, setConfirmMove] = useState(false);
  const router = useRouter();
  const convert = (mode: NoteDocsMode) =>
    Promise.resolve(
      run(async (saved) => {
        let document: Awaited<ReturnType<typeof converter.current>>;
        try {
          document = await converter.current(saved, mode, {
            fetchImpl: appFolderFetch(session, "docs"),
            podRoot: session.storageUrl,
            webId: session.webId,
            assertMovable: (note) => store.assertMovable(note),
            trash: (note) => move(note, "trash"),
            ...privacy(),
          });
        } catch (error) {
          if (session.active?.() === false) return;
          if (!(error instanceof CopyToDocsPrivacyError)) throw error;
          // Nothing was kept, or a copy that could not be removed: say why (and where), and
          // release the editor lock the caller holds.
          if (error.left)
            toast.error(error.message, {
              action: <Link href={`/docs/d/${encodeRef(error.left)}`}>Open document</Link>,
            });
          else toast.error(error.message);
          onCopied?.();
          return;
        }
        if (session.active?.() === false) return;
        const href = `/docs/d/${encodeRef(document.url)}`;
        if (mode === "copy") {
          toast.success(
            recordings ? "Copied to Docs. Recordings stay in Notes." : "Copied to Docs",
            { action: <Link href={href}>Open document</Link> },
          );
          onCopied?.();
        } else router.push(href);
      }),
    );
  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <IconButton
            ref={triggerRef}
            label="More note actions"
            variant="ghost"
            disabled={disabled}
          >
            <MoreHorizontal size={17} aria-hidden="true" />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          className="notes-popover notes-more-menu"
          aria-label="More note actions"
          {...(onCloseAutoFocus && { onCloseAutoFocus })}
        >
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              setMenuOpen(false);
              void convert("copy");
            }}
          >
            Copy to Docs
          </Button>
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              setMenuOpen(false);
              setConfirmMove(true);
            }}
          >
            Move to Docs
          </Button>
          {children}
        </PopoverContent>
      </Popover>
      {confirmMove && (
        <ConfirmDialog
          title="Move to Docs?"
          description={
            recordings
              ? "Docs gets the names and lengths of recordings. You can restore the note from Trash for 30 days. Unused recordings stay in Notes until you clean them up."
              : "This note moves to Trash in Notes, and you can restore it from there."
          }
          close={() => setConfirmMove(false)}
          confirm={() => convert("move")}
        />
      )}
    </>
  );
}
