// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { MailCheck, MailOpen, Paperclip, RefreshCw, Star } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { fileChunks, leavesFolder, mailErrorMessage, type ThreadRow } from "../lib/client";
import type { Place } from "../lib/model";
import { useFolders, useMail, useMailActions } from "../state/mail-context";
import { MailEmptyState } from "./async";
import { ConfirmDelete, ConfirmDeleteForever, FilingButtons, LabelMenu } from "./filing";

function dateLabel(date: Date) {
  const now = new Date();
  const locale = typeof document === "undefined" ? "en" : document.documentElement.lang || "en";
  if (date.toDateString() === now.toDateString())
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  if (date.getFullYear() === now.getFullYear())
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}
export function NoMail({ title, inbox = false }: { title: string; inbox?: boolean }) {
  const { client, account, setAccount, invalidate } = useMail();
  const router = useRouter();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const alive = useRef(false);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  // An account or route change can reuse this empty-state component.
  // biome-ignore lint/correctness/useExhaustiveDependencies: account and pathname fence the import's owning view.
  useEffect(() => {
    alive.current = true;
    setBusy(false);
    return () => {
      alive.current = false;
      generation.current++;
      controller.current?.abort();
      controller.current = null;
    };
  }, [client, account, pathname]);
  const sample = async () => {
    if (controller.current) return;
    const run = ++generation.current;
    const current = () => alive.current && generation.current === run;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    try {
      const response = await fetch("/samples/sample-mailbox.mbox", { signal: abort.signal });
      if (!response.ok) throw new Error("Sample unavailable");
      const blob = await response.blob();
      if (!current()) return;
      const result = await client.importMailbox("sample", fileChunks(blob), {
        signal: abort.signal,
      });
      if (!current()) return;
      if (result.failed) toast.error(`${result.failed} sample messages couldn't be imported`);
      setAccount("sample");
      invalidate();
      router.push("/mail/inbox");
    } catch (error) {
      if (current()) toast.error(mailErrorMessage(error));
    } finally {
      if (current()) {
        setBusy(false);
        controller.current = null;
      }
    }
  };
  return (
    <>
      <MailEmptyState
        title={inbox ? "No mail yet" : `Nothing in ${title}`}
        body={
          inbox
            ? "Bring a mailbox export into your pod to start reading."
            : "Messages in this folder will appear here."
        }
        primaryAction={
          inbox && (
            <Button asChild>
              <Link href="/mail/import">Import a mailbox</Link>
            </Button>
          )
        }
        secondaryAction={
          inbox && (
            <Button variant="outline" disabled={busy} onClick={() => void sample()}>
              {busy ? "Importing sample…" : "Try a sample mailbox"}
            </Button>
          )
        }
      />
      {busy && (
        <p role="status" aria-live="polite">
          Importing the sample mailbox…
        </p>
      )}
    </>
  );
}
export function ThreadList({
  rows,
  title,
  folder = "",
  next,
  loadMore,
  refresh,
}: {
  rows: ThreadRow[];
  title: string;
  /** The open folder's key; search has none. */
  folder?: string;
  next?: number | null;
  loadMore?: () => void;
  refresh: () => void;
}) {
  const actions = useMailActions();
  const { account } = useMail();
  const folders = useFolders();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [deleting, setDeleting] = useState<ThreadRow[] | "all">();
  const [emptying, setEmptying] = useState(false);
  const away = folder === "trash" || folder === "spam" ? folder : undefined;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focused, setFocused] = useState<string>();
  const refs = useRef(new Map<string, HTMLTableRowElement>());
  const selectedRows = rows.filter((row) => selected.has(row.iri));
  const toggle = (iri: string) =>
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(iri)) next.delete(iri);
      else next.add(iri);
      return next;
    });
  const list = useRef<HTMLDivElement>(null);
  /** Where the focus goes once a confirmation has closed. */
  const afterDialog = useRef<() => void>(undefined);
  /**
   * What to focus when these rows go: the row that takes their place, or the page's heading when
   * none is left. Without it the focus falls to the page and the keys stop working.
   */
  const focusWithout = (going: readonly ThreadRow[]) => {
    const gone = new Set(going.map((row) => row.iri));
    const current = document.activeElement?.closest("tr")?.dataset.thread;
    const start = Math.max(
      0,
      rows.findIndex((row) => (current ? row.iri === current : gone.has(row.iri))),
    );
    const next =
      rows.slice(start).find((row) => !gone.has(row.iri)) ??
      rows.slice(0, start).findLast((row) => !gone.has(row.iri));
    const heading = list.current
      ?.closest(".mail-page")
      ?.querySelector<HTMLElement>(".mail-page-title");
    return () => (next ? refs.current.get(next.iri) : heading)?.focus();
  };
  const move = (moving: ThreadRow[], place: Place) => {
    const inRow = document.activeElement?.closest("tr");
    // In a label's list, archived mail keeps its row; only the toolbar's buttons go.
    if (leavesFolder(place, folder || undefined)) focusWithout(moving)();
    else if (!inRow) refs.current.get(moving[0]?.iri as string)?.focus();
    setSelected(new Set());
    void actions.move(moving, place, folder);
  };
  const askDelete = (what: ThreadRow[] | "all") => {
    const opener = document.activeElement as HTMLElement | null;
    afterDialog.current = () => opener?.focus();
    setDeleting(what);
  };
  const href = (row: ThreadRow) =>
    `/mail/t/${encodeRef(row.iri)}?back=${encodeURIComponent(pathname + (params.toString() ? `?${params}` : ""))}`;
  const open = (row: ThreadRow, event?: MouseEvent) => {
    if (
      event &&
      (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
    )
      return;
    if (window.matchMedia("(min-width: 1024px)").matches) {
      event?.preventDefault();
      const query = new URLSearchParams(params);
      query.set("t", encodeRef(row.iri));
      router.push(`${pathname}?${query}`, { scroll: false });
    } else if (!event) router.push(href(row));
  };
  const keyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: ThreadRow, index: number) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // Preserve native activation of checkboxes, buttons and links with Enter/Space.
    if (event.target !== event.currentTarget && ["Enter", " "].includes(event.key)) return;
    const key = event.key;
    if (
      [
        "ArrowDown",
        "ArrowUp",
        "j",
        "k",
        "Enter",
        "o",
        "x",
        "s",
        "e",
        "#",
        "Delete",
        "!",
        "I",
        "U",
      ].includes(key)
    )
      event.preventDefault();
    if (["ArrowDown", "ArrowUp", "j", "k"].includes(key)) {
      const target =
        rows[
          Math.max(
            0,
            Math.min(rows.length - 1, index + (["ArrowDown", "j"].includes(key) ? 1 : -1)),
          )
        ];
      if (target) {
        setFocused(target.iri);
        refs.current.get(target.iri)?.focus();
      }
    }
    if (key === "Enter" || key === "o") open(row);
    if (key === "x") toggle(row.iri);
    if (key === "s") void actions.forRows([row], "star", !row.starred);
    const targets = selectedRows.length ? selectedRows : [row];
    if (key === "e" && !away) move(targets, "archive");
    if (key === "!" && !away) move(targets, "spam");
    if (key === "#" || key === "Delete") {
      if (away) askDelete(targets);
      else move(targets, "trash");
    }
    if (event.shiftKey && (key === "I" || key === "U"))
      void actions.forRows(targets, "read", key === "I");
  };
  const active = rows.some((row) => row.iri === focused) ? focused : rows[0]?.iri;
  return (
    <div className="mail-list" ref={list}>
      <div className="mail-toolbar" role="toolbar" aria-label="Mail actions">
        <input
          type="checkbox"
          aria-label="Select all conversations"
          checked={rows.length > 0 && selectedRows.length === rows.length}
          onChange={(event) =>
            setSelected(new Set(event.target.checked ? rows.map((row) => row.iri) : []))
          }
        />
        {selectedRows.length > 0 ? (
          <>
            <FilingButtons
              from={folder}
              onMove={(place) => move(selectedRows, place)}
              onDeleteForever={() => askDelete(selectedRows)}
            />
            <IconButton
              label="Mark read"
              variant="ghost"
              onClick={() => void actions.forRows(selectedRows, "read", true)}
            >
              <MailCheck size={18} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Mark unread"
              variant="ghost"
              onClick={() => void actions.forRows(selectedRows, "read", false)}
            >
              <MailOpen size={18} aria-hidden="true" />
            </IconButton>
            {!away && (
              <LabelMenu
                folders={folders.data ?? []}
                onLabel={(iri) => void actions.label(selectedRows, iri, true)}
              />
            )}
            <span className="mail-muted">{selectedRows.length} selected</span>
          </>
        ) : (
          <>
            <IconButton label="Refresh" variant="ghost" onClick={refresh}>
              <RefreshCw size={18} aria-hidden="true" />
            </IconButton>
            <span className="mail-muted">
              {rows.length === 1 ? "1 conversation" : `${rows.length} conversations`}
            </span>
            {away && (
              <Button
                variant="ghost"
                size="sm"
                disabled={emptying}
                onClick={() => askDelete("all")}
              >
                {emptying ? "Emptying…" : `Empty ${title}`}
              </Button>
            )}
          </>
        )}
      </div>
      <table
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: A grid uses row keyboard navigation on the native table.
        role="grid"
        aria-label={`${title} conversations`}
        aria-multiselectable="true"
        className="mail-grid"
      >
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={row.iri}
              data-thread={row.iri}
              data-unread={row.unread}
              aria-label={row.subject}
              aria-selected={selected.has(row.iri)}
              tabIndex={row.iri === active ? 0 : -1}
              className="mail-row"
              ref={(node) => {
                if (node) refs.current.set(row.iri, node);
                else refs.current.delete(row.iri);
              }}
              onFocus={() => setFocused(row.iri)}
              onKeyDown={(event) => keyDown(event, row, index)}
            >
              <td className="mail-row-check">
                <input
                  type="checkbox"
                  tabIndex={row.iri === active ? 0 : -1}
                  aria-label={`Select ${row.subject}`}
                  checked={selected.has(row.iri)}
                  onChange={() => toggle(row.iri)}
                />
              </td>
              <td className="mail-row-star">
                <IconButton
                  tabIndex={row.iri === active ? 0 : -1}
                  label={row.starred ? "Unstar" : "Star"}
                  aria-pressed={row.starred}
                  variant="ghost"
                  onClick={() => void actions.forRows([row], "star", !row.starred)}
                >
                  <Star size={18} fill={row.starred ? "currentColor" : "none"} aria-hidden="true" />
                </IconButton>
              </td>
              <td className="mail-row-content">
                <div className="mail-row-people">
                  {row.recipients
                    ? `To: ${row.recipients.join(", ") || "nobody yet"}`
                    : row.participants.join(", ") || "Unknown sender"}
                  {row.count > 1 && <span className="mail-muted"> ({row.count})</span>}
                </div>
                <Link
                  className="mail-row-copy"
                  tabIndex={row.iri === active ? 0 : -1}
                  href={href(row)}
                  onClick={(event) => open(row, event)}
                >
                  <span className="mail-row-subject">{row.subject}</span>
                  {" — "}
                  <span className="mail-row-snippet">{row.snippet}</span>
                </Link>
              </td>
              <td className="mail-row-meta">
                <time dateTime={row.latest.toISOString()} title={row.latest.toLocaleString()}>
                  {dateLabel(row.latest)}
                </time>
                {row.hasAttachment && <Paperclip size={16} aria-label="Has attachment" />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {away && deleting === "all" ? (
        <ConfirmDelete
          title={`Empty ${title}?`}
          body={`Everything in ${title} is removed from your pod. This can't be undone.`}
          action={`Empty ${title}`}
          onClose={() => setDeleting(undefined)}
          onClosed={() => afterDialog.current?.()}
          onConfirm={() => {
            afterDialog.current = focusWithout(rows);
            setEmptying(true);
            void actions.empty(account, away).finally(() => setEmptying(false));
          }}
        />
      ) : (
        away &&
        deleting &&
        deleting !== "all" && (
          <ConfirmDeleteForever
            count={deleting.length}
            from={away}
            onClose={() => setDeleting(undefined)}
            onClosed={() => afterDialog.current?.()}
            onConfirm={() => {
              afterDialog.current = focusWithout(deleting);
              setSelected(new Set());
              void actions.deleteForever(deleting, away);
            }}
          />
        )
      )}
      {next != null && (
        <Button variant="outline" className="mail-load-more" onClick={loadMore}>
          Load more
        </Button>
      )}
    </div>
  );
}
