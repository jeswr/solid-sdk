// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BIN_DAYS } from "@/lib/bin";
import { AppHeading } from "@/shell/app-frame";
import { deletedWhen } from "../lib/deleted";
import { bookmarkTitle } from "../lib/library";
import { siteName } from "../lib/links";
import { type BinSnapshot, createBinStore, type DeletedBookmark } from "../state/bin-store";
import { useBookmarkBin } from "../state/bookmarks-context";

const NONE: DeletedBookmark[] = [];
const OPENING: BinSnapshot = { status: "loading", items: NONE, unreadable: 0 };
const noSubscribe = () => () => {};
const plural = (count: number) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? "bookmark" : "bookmarks"}`;
const title = (item: DeletedBookmark) => bookmarkTitle(item.data);

/** Bookmarks deleted in the last 30 days, to restore or delete for good. */
export function DeletedBookmarks({
  editable,
  saving,
  onRestored,
  onLeave,
}: {
  editable: boolean;
  /** Whether the library is saving: a deletion that has just ended belongs in this list. */
  saving: boolean;
  onRestored: () => void;
  /** Back to all bookmarks. */
  onLeave: () => void;
}) {
  const bin = useBookmarkBin();
  const store = useMemo(() => (bin ? createBinStore(bin) : undefined), [bin]);
  const { status, items, unreadable } = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    store?.getSnapshot ?? (() => OPENING),
    () => OPENING,
  );
  useEffect(() => {
    if (!saving) void store?.load();
  }, [store, saving]);
  const [confirm, setConfirm] = useState<DeletedBookmark[]>();
  /** The dialog keeps its words while it closes. */
  const [asked, setAsked] = useState<{ all: boolean; items: DeletedBookmark[] }>();
  // Numbered, so the same words twice are a new node and are read again.
  const [said, setSaid] = useState({ text: "", n: 0 });
  const announce = (text: string) => setSaid(({ n }) => ({ text, n: n + 1 }));
  /** True until the dialog has closed: it holds the focus, and what is said behind it is lost. */
  const covered = useRef(false);
  const held = useRef("");
  const say = (text: string) => {
    if (covered.current) held.current = text;
    else announce(text);
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** Where the item that has just left the list was. */
  const left = useRef<number | undefined>(undefined);
  const focusNext = () => {
    const index = left.current;
    if (index === undefined) return;
    left.current = undefined;
    const rows = list.current?.querySelectorAll<HTMLElement>("[data-restore]") ?? [];
    (rows[Math.min(index, rows.length - 1)] ?? heading.current)?.focus();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the focus moves once the list has changed.
  useEffect(() => {
    if (!covered.current) focusNext();
  }, [items]);
  const ask = (all: boolean, chosen: DeletedBookmark[], button: HTMLElement) => {
    opener.current = button;
    covered.current = true;
    held.current = "";
    setAsked({ all, items: chosen });
    setConfirm(chosen);
  };
  const restore = async (item: DeletedBookmark) => {
    left.current = items.indexOf(item);
    try {
      await store?.restore(item);
      say(`Restored '${title(item)}'.`);
      onRestored();
    } catch {
      toast.error(`Couldn't restore '${title(item)}'. Try again.`);
    }
  };
  const purge = async (chosen: DeletedBookmark[]) => {
    // The list may have been read again since the dialog opened.
    left.current = Math.max(
      0,
      items.findIndex(({ url }) => url === chosen[0]?.url),
    );
    const failed = (await store?.purge(chosen)) ?? 0;
    const [only] = chosen;
    if (failed)
      toast.error(
        chosen.length === 1
          ? "Couldn't delete the bookmark for good. Try again."
          : `${plural(failed)} couldn't be deleted for good. Try again.`,
      );
    else
      say(
        `Deleted ${chosen.length === 1 && only ? `'${title(only)}'` : plural(chosen.length)} for good.`,
      );
  };
  const single = asked && !asked.all ? asked.items[0] : undefined;
  return (
    <section className="bkm-page" aria-labelledby="bkm-deleted-heading">
      <header className="bkm-heading">
        <AppHeading id="bkm-deleted-heading" ref={heading} tabIndex={-1}>
          Recently deleted
        </AppHeading>
        {status === "ready" && items.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={!editable}
            onClick={(event) => ask(true, items, event.currentTarget)}
          >
            <Trash2 size={16} aria-hidden="true" />
            Empty bin
          </Button>
        )}
      </header>
      <Button variant="ghost" size="sm" className="bkm-back" onClick={onLeave}>
        <ArrowLeft size={16} aria-hidden="true" />
        All bookmarks
      </Button>
      <p className="bkm-muted">
        Deleted bookmarks stay here for {BIN_DAYS} days, then they are deleted for good.
      </p>
      <p className="sr-only bkm-deleted-status" role="status">
        <span key={said.n}>{said.text}</span>
      </p>
      {status === "ready" && unreadable > 0 && (
        <p className="bkm-notice">
          {unreadable === 1
            ? "1 deleted item couldn't be read. It is kept."
            : `${unreadable} deleted items couldn't be read. They are kept.`}
        </p>
      )}
      {status === "loading" ? (
        <LoadingSkeleton preset="list" label="Loading recently deleted bookmarks" />
      ) : status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: () => void store?.load() }}>
          <p>Couldn't load your deleted bookmarks. Check your connection and try again.</p>
        </ErrorState>
      ) : items.length ? (
        <ul ref={list} className="bkm-collection bkm-list" aria-label="Deleted bookmarks">
          {items.map((item) => (
            <li key={item.url} className="bkm-item bkm-deleted">
              <div className="bkm-content">
                <h2>{title(item)}</h2>
                <p className="bkm-meta">{siteName(item.data.url)}</p>
                <p className="bkm-meta">{deletedWhen(item)}</p>
              </div>
              <div className="bkm-deleted-actions">
                <Button
                  variant="outline"
                  size="sm"
                  data-restore=""
                  disabled={!editable}
                  aria-label={`Restore ${title(item)}`}
                  onClick={() => void restore(item)}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  Restore
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!editable}
                  aria-label={`Delete for good: ${title(item)}`}
                  onClick={(event) => ask(false, [item], event.currentTarget)}
                >
                  Delete for good
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          headingLevel={2}
          title="Nothing deleted recently"
          body="A bookmark you delete can be restored from here."
          icon={<Trash2 size={24} aria-hidden="true" />}
        />
      )}
      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(undefined)}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // The button that opened it may have left with its item.
            event.preventDefault();
            covered.current = false;
            if (left.current === undefined) opener.current?.focus();
            else focusNext();
            if (held.current) announce(held.current);
          }}
        >
          <AlertDialogTitle>
            {single ? `Delete '${title(single)}' for good?` : "Empty the bin?"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {single
              ? "You won't be able to restore it."
              : `This deletes ${plural(asked?.items.length ?? 0)} for good. You won't be able to restore ${asked?.items.length === 1 ? "it" : "them"}.`}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => asked && void purge(asked.items)}
            >
              {single ? "Delete for good" : "Empty bin"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
