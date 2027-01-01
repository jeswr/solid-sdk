// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import {
  Archive,
  Inbox,
  MailCheck,
  MailOpen,
  Paperclip,
  RefreshCw,
  Star,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { changeQuery } from "@/lib/change-query";
import { dateLocale, formatDateTime } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import { sessionToast } from "@/lib/session/session-toast";
import { fileChunks, leavesFolder, mailErrorMessage, type ThreadRow } from "../lib/client";
import type { Place } from "../lib/model";
import { snoozed } from "../lib/model/snooze";
import { useFolders, useMail, useMailActions } from "../state/mail-context";
import { MailEmptyState } from "./async";
import { ConfirmDelete, ConfirmDeleteForever, FilingButtons, LabelMenu } from "./filing";
import {
  leaveList,
  listAddress,
  placeToRestore,
  plainClick,
  readerKey,
  restored,
  setComing,
  showRows,
} from "./list-place";
import { SnoozeButton, SnoozeDialog } from "./snooze";
import { type RowSwipes, type SwipeWay, watchRowSwipes } from "./swipe-row";
import { MailKey } from "./thread-shortcuts";

function dateLabel(date: Date) {
  const now = new Date();
  const locale = dateLocale();
  if (date.toDateString() === now.toDateString())
    return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date);
  if (date.getFullYear() === now.getFullYear())
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}
export function NoMail({ title, inbox = false }: { title: string; inbox?: boolean }) {
  const { client, account, setAccount, invalidate, session } = useMail();
  const notify = sessionToast(session);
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
      if (result.failed) notify.error(`${result.failed} sample messages couldn't be imported`);
      setAccount("sample");
      invalidate();
      router.push("/mail/inbox");
    } catch (error) {
      if (current()) notify.error(mailErrorMessage(error));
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
        title={
          inbox ? "No mail yet" : title === "Inbox" ? "Your Inbox is empty" : `Nothing in ${title}`
        }
        body={
          inbox
            ? "Bring a mailbox export into your pod to start reading."
            : title === "Inbox"
              ? "You can find filed mail in Archive and your labels. Snoozed mail will return here."
              : title === "Snoozed"
                ? "Snooze a conversation in your Inbox to bring it back later."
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
/** What a row is called: all that the eye sees in it, but for the snippet. */
function rowName(row: ThreadRow): string {
  return [
    row.unread && "Unread",
    who(row),
    row.subject,
    row.count > 1 && `${row.count} messages`,
    row.undated ? "No date" : dateLabel(row.latest),
    row.snoozedUntil && `Snoozed until ${formatDateTime(row.snoozedUntil)}`,
    row.hasAttachment && "has attachment",
  ]
    .filter(Boolean)
    .join(", ");
}
const who = (row: ThreadRow) =>
  row.recipients
    ? `To: ${row.recipients.join(", ") || "nobody yet"}`
    : row.participants.join(", ") || "Unknown sender";
const LIST_KEYS = ["j", "k", "o", "x", "s", "b", "e", "!", "#", "Delete", "I", "U"];
/** Keys for the list while no conversation is open. */
function ListKeys({
  away,
  drafts,
  press,
}: {
  away: boolean;
  drafts: boolean;
  press: (key: string) => void;
}) {
  const keys: [key: string, keys: string, label: string][] = [
    ["j", "j", "Next conversation"],
    ["k", "k", "Previous conversation"],
    ["o", "o", "Open the conversation"],
  ];
  if (!drafts) {
    keys.push(["x", "x", "Tick or untick"], ["s", "s", "Star or unstar"]);
    if (!away)
      keys.push(["b", "b", "Snooze"], ["e", "e", "Archive"], ["!", "shift+!", "Report spam"]);
    keys.push(
      ["#", "#", away ? "Delete for good" : "Delete"],
      ["I", "shift+i", "Mark read"],
      ["U", "shift+u", "Mark unread"],
    );
  }
  return keys.map(([key, keys, label]) => (
    <MailKey key={key} keys={keys} label={label} run={() => press(key)} />
  ));
}
/** What lies behind a row that is pulled aside. */
function SwipeHint({ way, place, label }: { way: SwipeWay; place: Place; label: string }) {
  const Icon = place === "trash" ? Trash2 : place === "inbox" ? Inbox : Archive;
  return (
    <span className="mail-row-swipe" data-way={way} data-place={place} aria-hidden="true">
      <Icon size={20} />
      <span>{label}</span>
    </span>
  );
}
export function ThreadList({
  rows,
  title,
  folder = "",
  next,
  total = rows.length,
  loadMore,
  loadAll,
  refresh,
}: {
  rows: ThreadRow[];
  title: string;
  /** The open folder's key; search has none. */
  folder?: string;
  next?: number | null;
  /** How many conversations the folder has, with those not loaded yet. */
  total?: number;
  loadMore?: () => void;
  /** Reads every conversation of the folder. Without it (search) the rows are all there is. */
  loadAll?: () => Promise<ThreadRow[]>;
  refresh: () => void;
}) {
  const actions = useMailActions();
  const { account, session } = useMail();
  const notify = sessionToast(session);
  const folders = useFolders();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [deleting, setDeleting] = useState<ThreadRow[] | "all">();
  const [emptying, setEmptying] = useState(false);
  const away = folder === "trash" || folder === "spam" ? folder : undefined;
  // Filing a conversation only affects sent and received mail. Drafts are discarded in Compose.
  const drafts = folder === "drafts";
  const [choosing, setChoosing] = useState<ThreadRow[]>();
  const eligible = (row: ThreadRow) =>
    !drafts &&
    !away &&
    (folder === "inbox" ||
      folder === "snoozed" ||
      row.folders?.some((key) => key === "inbox" || key === "snoozed"));
  const scheduled = (targets: ThreadRow[]) =>
    targets.every((row) => snoozed(row.snoozedUntil)) ? targets[0]?.snoozedUntil : undefined;
  const offer = (targets: ThreadRow[]) => {
    if (targets.length && targets.every(eligible)) {
      afterDialog.current = () => {
        const first = targets[0];
        if (first) settleOn(first);
      };
      setChoosing(targets);
    } else setNote("Choose conversations in the Inbox or Snoozed.");
  };
  const pressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const finger = useRef<{ x: number; y: number }>(undefined);
  const pressed = useRef(false);
  const cancelPress = () => {
    finger.current = undefined;
    clearTimeout(pressTimer.current);
  };
  useEffect(() => () => clearTimeout(pressTimer.current), []);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focused, setFocused] = useState<string>();
  const refs = useRef(new Map<string, HTMLTableRowElement>());
  /** Every conversation of the folder, once the person has asked to select them all. */
  const [whole, setWhole] = useState<ThreadRow[]>();
  const [gathering, setGathering] = useState(false);
  const selectedRows = (whole ?? rows).filter((row) => selected.has(row.iri));
  const allShown = rows.length > 0 && rows.every((row) => selected.has(row.iri));
  /** Said aloud after a change that only shows in the rows. */
  const [note, setNote] = useState("");
  const select = (iris: string[] = [], from?: ThreadRow[]) => {
    setNote("");
    setWhole(from);
    setSelected(new Set(iris));
  };
  /** Filing one row from its own buttons leaves the other ticks alone. */
  const keepOthers = (going: readonly ThreadRow[]) => {
    const gone = new Set(going.map((row) => row.iri));
    const left = [...selected].filter((iri) => !gone.has(iri));
    select(left, left.length ? whole : undefined);
  };
  const selectWhole = async () => {
    if (!loadAll || gathering) return;
    setGathering(true);
    try {
      const all = await loadAll();
      select(
        all.map((row) => row.iri),
        all,
      );
      // The button that was pressed is gone; the next steps are in the toolbar.
      list.current?.querySelector<HTMLElement>(".mail-toolbar input")?.focus();
    } catch (error) {
      notify.error(mailErrorMessage(error));
    } finally {
      setGathering(false);
    }
  };
  const unread =
    folder && !drafts && !away && folders.data?.find(({ key }) => key === folder)?.unread;
  const markAll = () => {
    // Its button goes with the last unread conversation.
    if (active) refs.current.get(active)?.focus();
    void actions.markAllRead(loadAll ?? (() => Promise.resolve(rows)));
  };
  /** The row ticked last, where a Shift-click starts from. */
  const anchor = useRef<string>(undefined);
  const toggle = (iri: string, range = false) => {
    const on = !selected.has(iri);
    const from = range ? rows.findIndex((row) => row.iri === anchor.current) : -1;
    const to = rows.findIndex((row) => row.iri === iri);
    const changed =
      from < 0 ? [iri] : rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.iri);
    anchor.current = iri;
    setNote("");
    setSelected((old) => {
      const next = new Set(old);
      for (const each of changed) {
        if (on) next.add(each);
        else next.delete(each);
      }
      return next;
    });
  };
  const tick = (event: ChangeEvent<HTMLInputElement>, iri: string) =>
    toggle(iri, (event.nativeEvent as globalThis.MouseEvent).shiftKey === true);
  const list = useRef<HTMLDivElement>(null);
  const reading = params.get("t");
  const openRow = reading ? rows.find((row) => encodeRef(row.iri) === reading) : undefined;
  const listHref = listAddress(pathname, params);
  useEffect(
    () =>
      showRows(
        listHref,
        rows.map((row) => row.iri),
      ),
    [listHref, rows],
  );
  const wasReading = useRef(reading);
  // The focus follows the open conversation, and stays on its row once it is closed. Someone who
  // is typing elsewhere keeps their place.
  useEffect(() => {
    const before = wasReading.current;
    if (before === reading) return;
    wasReading.current = reading;
    setComing(undefined);
    const focus = document.activeElement;
    if (focus && focus !== document.body && !list.current?.contains(focus)) return;
    const wanted = reading ?? before;
    const row = rows.find(({ iri }) => encodeRef(iri) === wanted);
    if (row) refs.current.get(row.iri)?.focus();
    else if (!reading)
      list.current?.closest(".mail-page")?.querySelector<HTMLElement>(".mail-page-title")?.focus();
  }, [reading, rows]);
  // Back from a conversation on its own page: the same place in the list, which may be one that
  // had to be loaded.
  const asked = useRef(0);
  useEffect(() => {
    const wanted = placeToRestore(listHref);
    if (wanted === undefined || reading) return;
    const row = refs.current.get(wanted);
    if (row || next == null || !loadMore) restored(row);
    else if (asked.current < rows.length) {
      asked.current = rows.length;
      loadMore();
    }
  }, [listHref, reading, rows, next, loadMore]);
  /** Where the focus goes once a confirmation has closed. */
  const afterDialog = useRef<() => void>(undefined);
  /**
   * What to focus when these rows go: the row that takes their place, or the page's heading when
   * none is left. Without it the focus falls to the page and the keys stop working.
   */
  const focusWithout = (going: readonly ThreadRow[], openNext = true) => {
    const gone = new Set(going.map((row) => row.iri));
    const advance = openRow && gone.has(openRow.iri);
    const current = advance ? openRow.iri : document.activeElement?.closest("tr")?.dataset.thread;
    const start = Math.max(
      0,
      rows.findIndex((row) => (current ? row.iri === current : gone.has(row.iri))),
    );
    const next =
      rows.slice(start).find((row) => !gone.has(row.iri)) ??
      rows.slice(0, start).findLast((row) => !gone.has(row.iri));
    if (advance) {
      // Stop keys reaching the old reader even before Next shows the new address.
      const reader = openNext ? next?.iri : undefined;
      setComing(reader ?? "");
      const href = listAddress(pathname, params, reader);
      if (!changeQuery(href, "replace")) router.replace(href, { scroll: false });
    }
    const heading = list.current
      ?.closest(".mail-page")
      ?.querySelector<HTMLElement>(".mail-page-title");
    return () => (next ? refs.current.get(next.iri) : heading)?.focus();
  };
  const mark = (marking: ThreadRow[], read: boolean) => {
    const what = marking.length === 1 ? "Marked" : `${marking.length} conversations marked`;
    setNote(`${what} as ${read ? "read" : "unread"}`);
    void actions.forRows(marking, "read", read);
  };
  const move = (moving: ThreadRow[], place: Place) => {
    const inRow = document.activeElement?.closest("tr");
    // In a label's list, archived mail keeps its row; only the toolbar's buttons go.
    if (leavesFolder(place, folder || undefined)) focusWithout(moving)();
    else if (!inRow) refs.current.get(moving[0]?.iri as string)?.focus();
    keepOthers(moving);
    void actions.move(moving, place, folder);
  };
  const askDelete = (what: ThreadRow[] | "all") => {
    const opener = document.activeElement as HTMLElement | null;
    afterDialog.current = () => opener?.focus();
    setDeleting(what);
  };
  /** Where a row's own Archive goes: mail that is archived or thrown away goes back instead. */
  const forward: Place = away || folder === "archive" ? "inbox" : "archive";
  const forwardLabel =
    forward === "archive" ? "Archive" : folder === "spam" ? "Not spam" : "Move to Inbox";
  /**
   * Brings the focus to a row acted on by hand, which not every browser does. Otherwise the list
   * would go on from the row that had it, and could scroll far away.
   */
  const settleOn = (row: ThreadRow) => {
    const node = refs.current.get(row.iri);
    if (!node?.contains(document.activeElement)) node?.focus({ preventScroll: true });
  };
  const ForwardIcon = forward === "archive" ? Archive : Inbox;
  /** The conversation being pulled aside, and which way. */
  const [pulled, setPulled] = useState<{ iri: string; way: SwipeWay }>();
  const swipes = useRef<RowSwipes>(undefined);
  useEffect(() => {
    swipes.current = {
      allowed: (way) => !pressed.current && (way === "forward" || !away),
      show: (node, way) => setPulled(way && { iri: node.dataset.thread as string, way }),
      act: (node, way) => {
        const row = rows.find(({ iri }) => iri === node.dataset.thread);
        if (!row) return;
        settleOn(row);
        move([row], way === "forward" ? forward : "trash");
      },
    };
  });
  useEffect(() => {
    if (drafts) return;
    return watchRowSwipes(list.current as HTMLElement, {
      allowed: (way) => !!swipes.current?.allowed(way),
      show: (row, way) => swipes.current?.show(row, way),
      act: (row, way) => swipes.current?.act(row, way),
    });
  }, [drafts]);
  const href = (row: ThreadRow) =>
    `/mail/t/${encodeRef(row.iri)}?back=${encodeURIComponent(listHref)}`;
  const open = (row: ThreadRow, event?: MouseEvent) => {
    if (event && !plainClick(event)) return;
    if (window.matchMedia("(min-width: 1024px)").matches) {
      event?.preventDefault();
      const reading = listAddress(pathname, params, row.iri);
      if (!changeQuery(reading, "push")) router.push(reading, { scroll: false });
    } else {
      leaveList(row.iri);
      if (!event) router.push(href(row));
    }
  };
  /** When `g` was pressed: it starts one of the suite's own shortcuts, such as `g s`. */
  const prefix = useRef(Number.NEGATIVE_INFINITY);
  const keyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: ThreadRow, index: number) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // Preserve native activation of checkboxes, buttons and links with Enter/Space.
    if (event.target !== event.currentTarget && ["Enter", " "].includes(event.key)) return;
    const key = event.key;
    const second = event.timeStamp - prefix.current < 1000;
    prefix.current = key === "g" && !second ? event.timeStamp : Number.NEGATIVE_INFINITY;
    if (second) return;
    if (drafts && !["ArrowDown", "ArrowUp", "j", "k", "Enter", "o"].includes(key)) return;
    // With a conversation open the keys are for that one; the arrows still look through the list.
    if (reading && !["ArrowDown", "ArrowUp", "Enter", "o", "x", "I"].includes(key)) {
      if (readerKey(key)) event.preventDefault();
      return;
    }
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
        "b",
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
    if (key === "x") toggle((openRow ?? row).iri);
    if (key === "s") void actions.forRows([row], "star", !row.starred);
    const targets = openRow ? [openRow] : selectedRows.length ? selectedRows : [row];
    if (key === "b" && !away) offer(targets);
    if (key === "e" && !away) move(targets, "archive");
    if (key === "!" && !away) move(targets, "spam");
    if (key === "#" || key === "Delete") {
      if (away) askDelete(targets);
      else move(targets, "trash");
    }
    if (event.shiftKey && (key === "I" || key === "U")) mark(targets, key === "I");
  };
  const active = rows.some((row) => row.iri === focused) ? focused : rows[0]?.iri;
  /** Mail in Trash and Spam is neither archived nor reported. */
  const allowed = (key: string) => !away || !["e", "!", "b"].includes(key);
  /** A key pressed outside the rows: for the ticked ones, else it brings the focus to the list. */
  const press = (key: string) => {
    if (key === "b")
      offer(selectedRows.length ? selectedRows : rows.filter((row) => row.iri === active));
    else if (selectedRows.length && key === "e") move(selectedRows, "archive");
    else if (selectedRows.length && key === "!") move(selectedRows, "spam");
    else if (selectedRows.length && (key === "#" || key === "Delete"))
      away ? askDelete(selectedRows) : move(selectedRows, "trash");
    else if (selectedRows.length && (key === "I" || key === "U")) mark(selectedRows, key === "I");
    else if (active) refs.current.get(active)?.focus();
  };
  return (
    <div className="mail-list" ref={list}>
      {choosing && (
        <SnoozeDialog
          until={scheduled(choosing)}
          count={choosing.length}
          close={() => setChoosing(undefined)}
          onClosed={() => afterDialog.current?.()}
          choose={(date) => {
            setChoosing(undefined);
            if ((folder === "inbox" && date) || (folder === "snoozed" && !date))
              afterDialog.current = focusWithout(choosing, false);
            keepOthers(choosing);
            void actions.snooze(choosing, date);
          }}
        />
      )}
      {!reading && <ListKeys away={!!away} drafts={drafts} press={press} />}
      <div className="mail-toolbar" role="toolbar" aria-label="Mail actions">
        {!drafts && (
          <input
            type="checkbox"
            aria-label="Select all conversations"
            checked={allShown}
            ref={(node) => {
              if (node) node.indeterminate = selectedRows.length > 0 && !allShown;
            }}
            onChange={(event) => select(event.target.checked ? rows.map((row) => row.iri) : [])}
            // The suite's shortcuts leave every input alone, and a checkbox takes only Space.
            onKeyDown={(event) => {
              if (event.ctrlKey || event.metaKey || event.altKey) return;
              const { key } = event;
              if (reading ? readerKey(key) : LIST_KEYS.includes(key) && allowed(key)) {
                event.preventDefault();
                if (!reading) press(key);
              }
            }}
          />
        )}
        <span className="sr-only" role="status">
          {note || (selectedRows.length > 0 ? `${selectedRows.length} selected` : "")}
        </span>
        {!drafts && selectedRows.length > 0 ? (
          <>
            <FilingButtons
              from={folder}
              onMove={(place) => move(selectedRows, place)}
              onDeleteForever={() => askDelete(selectedRows)}
            />
            {selectedRows.every(eligible) && (
              <SnoozeButton onClick={() => offer(selectedRows)} until={scheduled(selectedRows)} />
            )}
            <IconButton label="Mark read" variant="ghost" onClick={() => mark(selectedRows, true)}>
              <MailCheck size={18} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Mark unread"
              variant="ghost"
              onClick={() => mark(selectedRows, false)}
            >
              <MailOpen size={18} aria-hidden="true" />
            </IconButton>
            {!away && (
              <LabelMenu
                folders={folders.data ?? []}
                onLabel={(iri, name) => void actions.label(selectedRows, iri, true, name)}
              />
            )}
            <span className="mail-muted">{selectedRows.length} selected</span>
          </>
        ) : (
          <>
            <IconButton label="Refresh" variant="ghost" onClick={refresh}>
              <RefreshCw size={18} aria-hidden="true" />
            </IconButton>
            <span className="mail-muted mail-count">
              {rows.length < total ? (
                <>
                  {`${rows.length} of ${total}`}
                  <span className="sr-only"> conversations</span>
                </>
              ) : total === 1 ? (
                "1 conversation"
              ) : (
                `${total} conversations`
              )}
            </span>
            {!!unread && (
              <Button variant="ghost" size="sm" onClick={markAll}>
                <MailCheck size={18} aria-hidden="true" />
                Mark all as read
              </Button>
            )}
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
      {!drafts && allShown && total > rows.length && (
        <p className="mail-select-all" role="status">
          {selectedRows.length > rows.length
            ? `${selectedRows.length} conversations in ${title} are selected.`
            : `The ${rows.length} conversations shown here are selected.`}{" "}
          {whole ? (
            <Button variant="link" size="sm" onClick={() => select()}>
              Clear selection
            </Button>
          ) : (
            loadAll && (
              <Button
                variant="link"
                size="sm"
                aria-disabled={gathering}
                onClick={() => void selectWhole()}
              >
                {gathering ? "Selecting…" : `Select all ${total} in ${title}`}
              </Button>
            )
          )}
        </p>
      )}
      <table
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: A grid uses row keyboard navigation on the native table.
        role="grid"
        aria-label={`${title} conversations`}
        aria-multiselectable={!drafts}
        className="mail-grid"
        data-drafts={drafts || undefined}
        data-swiping={!!pulled || undefined}
      >
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={row.iri}
              data-thread={row.iri}
              data-unread={row.unread}
              aria-label={rowName(row)}
              aria-selected={drafts ? undefined : selected.has(row.iri)}
              aria-current={row === openRow || undefined}
              tabIndex={row.iri === active ? 0 : -1}
              className="mail-row"
              ref={(node) => {
                if (node) refs.current.set(row.iri, node);
                else refs.current.delete(row.iri);
              }}
              onContextMenu={(event) => {
                if (!eligible(row) || (event.target as Element).closest("input,button")) return;
                event.preventDefault();
                if (finger.current) pressed.current = true;
                cancelPress();
                offer(selected.has(row.iri) ? selectedRows : [row]);
              }}
              onPointerDown={(event) => {
                cancelPress();
                pressed.current = false;
                if (
                  event.pointerType !== "touch" ||
                  !event.isPrimary ||
                  !eligible(row) ||
                  (event.target as Element).closest("input,button")
                )
                  return;
                finger.current = { x: event.clientX, y: event.clientY };
                pressTimer.current = setTimeout(() => {
                  pressed.current = true;
                  offer(selected.has(row.iri) ? selectedRows : [row]);
                }, 550);
              }}
              onPointerMove={(event) => {
                const start = finger.current;
                if (start && Math.hypot(start.x - event.clientX, start.y - event.clientY) > 8)
                  cancelPress();
              }}
              onPointerUp={cancelPress}
              onPointerCancel={cancelPress}
              onTouchEnd={(event) => {
                // The picker now sits under the finger. Stop the browser generating a
                // click there on release, before it can choose a preset on its own.
                if (pressed.current) event.preventDefault();
              }}
              onClickCapture={(event) => {
                // The click on lifting a finger belongs to the long press.
                if (pressed.current && event.detail) {
                  event.preventDefault();
                  event.stopPropagation();
                }
                pressed.current = false;
              }}
              onFocus={() => setFocused(row.iri)}
              onKeyDown={(event) => keyDown(event, row, index)}
            >
              {!drafts && (
                <>
                  <td className="mail-row-check">
                    <input
                      type="checkbox"
                      tabIndex={row.iri === active ? 0 : -1}
                      aria-label={`Select ${row.subject}`}
                      checked={selected.has(row.iri)}
                      // Shift-click would also mark the text between the rows.
                      onMouseDown={(event) => event.shiftKey && event.preventDefault()}
                      onChange={(event) => tick(event, row.iri)}
                    />
                  </td>
                  <td className="mail-row-star">
                    <IconButton
                      tabIndex={row.iri === active ? 0 : -1}
                      label={`${row.starred ? "Unstar" : "Star"} ${row.subject}`}
                      aria-pressed={row.starred}
                      variant="ghost"
                      onClick={() => void actions.forRows([row], "star", !row.starred)}
                    >
                      <Star
                        size={18}
                        fill={row.starred ? "currentColor" : "none"}
                        aria-hidden="true"
                      />
                    </IconButton>
                  </td>
                </>
              )}
              <td className="mail-row-content">
                <div className="mail-row-people">
                  {who(row)}
                  {row.count > 1 && <span className="mail-muted"> ({row.count})</span>}
                </div>
                <Link
                  className="mail-row-copy"
                  tabIndex={row.iri === active ? 0 : -1}
                  href={href(row)}
                  onClick={(event) => open(row, event)}
                >
                  <span dir="auto" className="mail-row-subject">
                    {row.subject}
                  </span>
                  <span className="mail-row-dash">{" — "}</span>
                  <span dir="auto" className="mail-row-snippet">
                    {row.snippet}
                  </span>
                </Link>
                {row.snoozedUntil && (
                  <time
                    className="mail-return mail-muted"
                    dateTime={row.snoozedUntil.toISOString()}
                  >
                    Snoozed until {formatDateTime(row.snoozedUntil)}
                  </time>
                )}
              </td>
              <td className="mail-row-meta">
                {row.undated ? (
                  <span>No date</span>
                ) : (
                  <time dateTime={row.latest.toISOString()} title={formatDateTime(row.latest)}>
                    {dateLabel(row.latest)}
                  </time>
                )}
                {row.hasAttachment && <Paperclip size={16} aria-label="Has attachment" />}
                {!drafts && (
                  <div className="mail-row-quick">
                    {eligible(row) && (
                      <SnoozeButton
                        tabIndex={row.iri === active ? 0 : -1}
                        subject={row.subject}
                        until={row.snoozedUntil}
                        onClick={() => offer([row])}
                      />
                    )}
                    <IconButton
                      tabIndex={row.iri === active ? 0 : -1}
                      label={`${forwardLabel}: ${row.subject}`}
                      variant="ghost"
                      onClick={() => {
                        settleOn(row);
                        move([row], forward);
                      }}
                    >
                      <ForwardIcon size={18} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      tabIndex={row.iri === active ? 0 : -1}
                      label={`${away ? "Delete for good" : "Delete"}: ${row.subject}`}
                      variant="ghost"
                      onClick={() => {
                        settleOn(row);
                        if (away) askDelete([row]);
                        else move([row], "trash");
                      }}
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      tabIndex={row.iri === active ? 0 : -1}
                      label={`${row.unread ? "Mark read" : "Mark unread"}: ${row.subject}`}
                      variant="ghost"
                      onClick={() => mark([row], row.unread)}
                    >
                      {row.unread ? (
                        <MailCheck size={18} aria-hidden="true" />
                      ) : (
                        <MailOpen size={18} aria-hidden="true" />
                      )}
                    </IconButton>
                  </div>
                )}
                {pulled?.iri === row.iri && (
                  <SwipeHint
                    way={pulled.way}
                    place={pulled.way === "forward" ? forward : "trash"}
                    label={pulled.way === "forward" ? forwardLabel : "Delete"}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {away && deleting === "all" ? (
        <ConfirmDelete
          title={`Empty ${title}?`}
          body={`${total === 1 ? "The 1 conversation" : `All ${total} conversations`} in ${title} will be deleted from your pod for good, with ${total === 1 ? "its" : "their"} files. This can't be undone.`}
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
              keepOthers(deleting);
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
