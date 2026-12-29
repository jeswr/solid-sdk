// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { markdownToPlainText } from "@jeswr/solid-journal";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  ErrorState,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { accessDenied, BIN_DAYS, BinMovePendingError, NO_ACCESS } from "@/lib/bin";
import { formatDay } from "@/lib/dates";
import { movedOn } from "@/shell/focus-keeper";
import { entryHeading } from "../lib/entries";
import { type DeletedEntry, deletedWhen, PHOTOS_KEPT } from "../state/bin-store";
import { useDeleted, useJournal } from "../state/journal-context";

const counted = (count: number) => (count === 1 ? "1 entry" : `${count.toLocaleString()} entries`);

/** `?view=deleted`: put an entry back, delete it for good, or empty the bin. */
export function DeletedView({ now, online = true }: { now: Date; online?: boolean }) {
  const { active, bin } = useJournal();
  const { status, items, unreadable, incomplete, expiry } = useDeleted();
  const expiryMessage =
    expiry &&
    [
      expiry.denied && NO_ACCESS,
      expiry.failed && "Some older entries couldn't be deleted for good.",
      expiry.hasPhotos && PHOTOS_KEPT,
    ]
      .filter(Boolean)
      .join(" ");
  /** The entries the dialog asks about; `all` when it empties the bin. */
  const [confirm, setConfirm] = useState<{ all: boolean; items: DeletedEntry[] }>();
  const [busy, setBusy] = useState(false);
  // Counted so that the same words twice are read out twice.
  const [message, setMessage] = useState({ text: "", n: 0 });
  const say = (text: string) => setMessage(({ n }) => ({ text, n: n + 1 }));
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreButtons = useRef(new Map<string, HTMLButtonElement>());
  /** Where the entry that is leaving was, until the focus has moved on. */
  const leaving = useRef<number | undefined>(undefined);
  /** Between a choice in the dialog and the end of its closing, when it still holds the focus. */
  const closing = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  // The dialog keeps its words while it closes.
  const shown = useRef(confirm);
  if (confirm) shown.current = confirm;
  const asked = confirm ?? shown.current;
  const latest = useRef({ busy, items });
  latest.current = { busy, items };
  useEffect(() => {
    void bin.load();
  }, [bin]);
  const moveFocus = () => {
    const at = leaving.current;
    if (at === undefined) return;
    leaving.current = undefined;
    // Someone who has gone elsewhere meanwhile stays there.
    if (document.activeElement !== opener.current && movedOn()) return;
    const { items: left } = latest.current;
    const next = left[Math.min(at, left.length - 1)];
    (next ? restoreButtons.current.get(next.url) : heading.current)?.focus();
  };
  // The row can disappear before the restored journal has finished reloading.
  // Replace lost focus in the same commit, before the shell chooses a fallback.
  useLayoutEffect(() => {
    if (!confirm && !closing.current && (!busy || !opener.current?.isConnected)) moveFocus();
  });
  const work = async (at: number, task: () => Promise<string>) => {
    if (busy || !online) return;
    setBusy(true);
    leaving.current = at;
    try {
      say(await task());
    } catch (error) {
      say(
        accessDenied(error)
          ? NO_ACCESS
          : error instanceof BinMovePendingError
            ? error.message
            : "That didn't work. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  const restore = (item: DeletedEntry, at: number) =>
    work(at, async () => {
      opener.current = restoreButtons.current.get(item.url) ?? null;
      await bin.restore(item);
      return `“${entryHeading(item.data)}” is back in your journal.`;
    });
  const purge = ({ all, items: chosen }: NonNullable<typeof confirm>) => {
    const [first] = chosen;
    const at = all ? 0 : items.findIndex(({ url }) => url === first?.url);
    return work(Math.max(0, at), async () => {
      const result = await bin.purge(chosen);
      const done = !result.deleted
        ? ""
        : all || !first
          ? `${counted(result.deleted)} deleted for good.`
          : `“${entryHeading(first.data)}” deleted for good.`;
      const failed = result.failed
        ? `${counted(result.failed)} couldn't be deleted.${result.denied ? "" : " Check your connection and try again."}`
        : "";
      const moved = result.missing ? "Some items had already left Recently deleted." : "";
      return [done, result.denied && NO_ACCESS, failed, moved, result.hasPhotos && PHOTOS_KEPT]
        .filter(Boolean)
        .join(" ");
    });
  };
  const ask = (next: NonNullable<typeof confirm>, element: HTMLElement) => {
    if (busy || !online) return;
    opener.current = element;
    setConfirm(next);
  };
  // A listing or a restore can finish between sign-out and this page closing.
  if (!active()) return null;
  return (
    <section className="jn-deleted" aria-labelledby="jn-deleted-heading">
      <div className="jn-row">
        <h2 id="jn-deleted-heading" ref={heading} tabIndex={-1}>
          Recently deleted
        </h2>
        {status === "ready" && items.length > 0 && (
          <Button
            variant="outline"
            disabled={!online}
            aria-disabled={busy}
            onClick={(event) => ask({ all: true, items }, event.currentTarget)}
          >
            <Trash2 size={16} aria-hidden="true" />
            Empty bin
          </Button>
        )}
      </div>
      {status === "ready" && (
        <p className="jn-muted">
          You can restore entries for {BIN_DAYS} days. After that, we delete them for good when you
          open this page. {PHOTOS_KEPT}
        </p>
      )}
      {!online && <p className="jn-notice">Reconnect to restore or delete entries.</p>}
      {status === "ready" && expiryMessage && (
        <p className="jn-notice" role="alert">
          {expiryMessage}{" "}
          {expiry?.failed ? (
            <Button variant="outline" disabled={!online} onClick={() => void bin.load()}>
              Try again
            </Button>
          ) : null}
        </p>
      )}
      <p className="jn-deleted-status" role="status">
        <span key={message.n}>{busy ? "Working…" : message.text}</span>
      </p>
      {status === "ready" && unreadable > 0 && (
        <div className="jn-notice" role="alert">
          <p>
            {counted(unreadable)} here couldn't be read. {unreadable === 1 ? "It is" : "They are"}{" "}
            kept.
          </p>
          <Button variant="outline" onClick={() => void bin.load()}>
            Try again
          </Button>
        </div>
      )}
      {status === "ready" && incomplete && (
        <p className="jn-notice" role="alert">
          Some entries may be missing.{" "}
          <Button variant="outline" onClick={() => void bin.load()}>
            Try again
          </Button>
        </p>
      )}
      {status === "unavailable" ? (
        <p>Your pod has no bin. A deletion is permanent once Undo closes. {PHOTOS_KEPT}</p>
      ) : status === "forbidden" ? (
        <p className="jn-notice" role="alert">
          {NO_ACCESS}{" "}
          <Button variant="outline" onClick={() => void bin.load()}>
            Try again
          </Button>
        </p>
      ) : status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: () => void bin.load() }}>
          <p>We couldn't open your recently deleted entries. Check your connection.</p>
        </ErrorState>
      ) : status !== "ready" ? (
        <LoadingSkeleton preset="list" label="Loading recently deleted entries" />
      ) : !items.length &&
        (incomplete || unreadable > 0 || expiry?.failed) ? null : !items.length ? (
        <p>Nothing here. Entries you delete can be brought back from this page.</p>
      ) : (
        <ul className="jn-deleted-list" aria-labelledby="jn-deleted-heading">
          {items.map((item, at) => {
            const title = entryHeading(item.data);
            const words = markdownToPlainText(item.data.text).slice(0, 260);
            return (
              <li key={item.url} className="jn-entry">
                <div className="jn-entry-words">
                  <h3 dir="auto">{title}</h3>
                  {words && (item.data.title || words !== title) && (
                    <p className="jn-excerpt" dir="auto">
                      {words}
                    </p>
                  )}
                  <p className="jn-muted">
                    Written{" "}
                    <time dateTime={item.data.created.toISOString()}>
                      {formatDay(item.data.created)}
                    </time>
                    {". "}
                    {deletedWhen(item, now.getTime())}.
                  </p>
                  <div className="jn-deleted-actions">
                    <Button
                      variant="outline"
                      disabled={!online}
                      aria-disabled={busy}
                      ref={(element: HTMLButtonElement | null) => {
                        if (element) restoreButtons.current.set(item.url, element);
                        else restoreButtons.current.delete(item.url);
                      }}
                      onClick={() => void restore(item, at)}
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      Restore<span className="sr-only"> “{title}”</span>
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={!online}
                      aria-disabled={busy}
                      onClick={(event) => ask({ all: false, items: [item] }, event.currentTarget)}
                    >
                      Delete for good<span className="sr-only"> “{title}”</span>
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <AlertDialog
        open={confirm !== undefined}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            closing.current = false;
            // Already finished: the button that opened this may be gone.
            if (
              leaving.current !== undefined &&
              (!latest.current.busy || !opener.current?.isConnected)
            )
              moveFocus();
            else if (opener.current?.isConnected) opener.current.focus();
            else heading.current?.focus();
          }}
        >
          <AlertDialogTitle>
            {asked?.all ? "Empty the bin?" : "Delete this entry for good?"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {asked?.all
              ? `${counted(asked.items.length)} will be deleted for good.`
              : `“${asked?.items[0] ? entryHeading(asked.items[0].data) : ""}” will be deleted for good.`}{" "}
            {PHOTOS_KEPT} This can't be undone.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!online}
              onClick={() => {
                if (!confirm) return;
                closing.current = true;
                void purge(confirm);
              }}
            >
              {asked?.all ? "Empty bin" : "Delete for good"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
