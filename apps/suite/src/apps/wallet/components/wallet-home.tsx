// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  type CredentialCheck,
  type WalletRecord,
  WalletUnsupportedError,
} from "@jeswr/solid-wallet";
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { OnlineGate } from "@jeswr/suite-ui/sync";
import { ArrowUpDown, ChevronRight, Plus, ScanBarcode, Star, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useDateFormat } from "@/lib/use-date-format";
import { AppHeading } from "@/shell/app-frame";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useShortcut } from "@/shell/shortcuts/provider";
import { arrangeCards } from "../lib/arrange";
import { type CodedItem, showsCode } from "../lib/card-code";
import {
  CARD_TYPES,
  cardType,
  GROUP_LABELS,
  groupCounts,
  issuerText,
  numberTail,
  orderCards,
  searchCards,
} from "../lib/card-types";
import { expiryAlert, expiryText } from "../lib/dates";
import { readTicket } from "../lib/ticket";
import { verdict } from "../lib/verdict";
import { archiveId, readArchive, setArchived } from "../state/archive";
import { walletArchiveKey } from "../state/offline-cache-key";
import { useWallet } from "../state/wallet-context";
import type { UndoableDelete } from "../state/wallet-state";
import { AccessDenied } from "./access-denied";
import { ArrangeCards } from "./arrange-cards";
import { CardFace, CardIcon, cardColour } from "./card-face";
import { useCodesOffline } from "./code-symbol";
import { ItemDetail } from "./item-detail";
import { ItemForm } from "./item-form";
import { PassButton } from "./pass-list";
import { ShowMode } from "./show-mode";
import { cardRef, useOpenCard } from "./use-open-card";
import { usePassDrop } from "./use-pass-drop";
import { usePodAccess } from "./use-pod-access";
import type { SidebarCards } from "./wallet-sidebar";
import { WalletUnsupported } from "./wallet-unsupported";

/** Until a credential is checked, its dates are only what it says about itself. */
const claimed = (item: WalletRecord) => !!item.credential;
const expiryLine = (item: WalletRecord, now: Date) => {
  const text = expiryText(item, now);
  return text && claimed(item)
    ? text.replace(/^Expire[sd]/, (word) => `Says it ${word.toLowerCase()}`)
    : text;
};
const STARTERS = [
  "loyalty",
  "membership",
  "ticket",
  "passport",
  "driving-licence",
  "insurance",
  "health",
];

/** Cards that need attention shown before the rest fold away: a till is no place to scroll. */
const ALERTS_SHOWN = 3;

/** Stays exactly as long as the delete can still be undone, also while it is being pointed at. */
function DeletedMessage({ name, undo }: { name: string; undo: () => void }) {
  const run = useRef(undo);
  run.current = undo;
  useEffect(() => {
    const shown = toast.success(`Deleted “${name}”`, {
      duration: Number.POSITIVE_INFINITY,
      action: { label: "Undo", onClick: () => run.current() },
    });
    return () => {
      toast.dismiss(shown);
    };
  }, [name]);
  return null;
}

export function WalletHome({ tellSidebar }: { tellSidebar?: (cards: SidebarCards) => void }) {
  const { state, snapshot, session, savedListAt } = useWallet();
  const { online, offline, reason } = usePodAccess();
  const { formatDateTime } = useDateFormat();
  const noticeId = useId();
  const selection = useOpenCard();
  const query = selection.words;
  const { group, showGroup } = selection;
  const [allAlerts, setAllAlerts] = useState(false);
  const [checks, setChecks] = useState<Record<string, CredentialCheck["state"]>>({});
  const { undoable = [] } = snapshot;
  /** A pass file on its way from the page to the form. */
  const handed = useRef<File>(undefined);
  const now = new Date();
  const { items } = snapshot;
  const archiveKey = walletArchiveKey(session.webId, session.storageUrl);
  const [archive, setArchive] = useState(() => readArchive(archiveKey));
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === archiveKey || event.key === null) setArchive(readArchive(archiveKey));
    };
    setArchive(readArchive(archiveKey));
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [archiveKey]);
  const archived = useMemo(
    () =>
      new Set(archive.size ? items.filter((item) => archive.has(archiveId(archiveKey, item))) : []),
    [items, archive, archiveKey],
  );
  const current = (item: WalletRecord) => !archived.has(item);
  // At a gate or a till there may be no signal, so what draws the codes is fetched ahead.
  useCodesOffline(items.some((item: CodedItem) => !!item.code));
  const everyGroup = groupCounts(items);
  // The page has the cards and the sidebar stands outside it, where the frame puts it.
  const told = JSON.stringify([items.length, everyGroup, online, reason]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `told` holds everything that is sent
  useEffect(() => {
    tellSidebar?.({ total: items.length, groups: everyGroup, online, reason });
  }, [told, tellSidebar]);
  const found = searchCards(items, query, "all");
  const groups = groupCounts(found);
  const active = groups.some((entry) => entry.group === group) ? group : "all";
  const matches = searchCards(found, "", active);
  const { cards, past } = arrangeCards(matches.filter(current), now);
  const inArchive = orderCards(matches.filter((item) => archived.has(item)));
  const names = items.map(({ name }) => name);
  /** Two cards with one name are told apart by the end of their number, as they are on sight. */
  const spoken = (item: WalletRecord) => {
    const tail = numberTail(item.identifier);
    const twice = names.indexOf(item.name) !== names.lastIndexOf(item.name);
    return twice && tail ? `${item.name}, ends ${tail}` : item.name;
  };
  const alerts = items
    .filter((item) => current(item) && expiryAlert(item, now))
    .sort((a, b) => Number(a.expires) - Number(b.expires));
  const detail = items.find((item) => cardRef(item) === selection.ref);
  const { view } = selection;
  // The form keeps the card as it was when opened: a change from elsewhere must meet a conflict on
  // saving, not be overwritten, and a card deleted elsewhere must not take what was typed with it.
  const editing = useRef<WalletRecord>(undefined);
  const changing = view === "edit" || view === "renew";
  editing.current = changing ? (editing.current ?? detail) : undefined;
  const adding = view === "new" ? CARD_TYPES.find((type) => type.id === selection.type) : undefined;
  const last = useRef(view);
  useEffect(() => {
    last.current = view;
  }, [view]);
  /** Where the keyboard goes when a card has left the list: to the one beside it. */
  const beside = useRef<string>(undefined);
  const focusButton = () =>
    [...document.querySelectorAll<HTMLElement>("[data-new-card]")]
      .find((element) => element.checkVisibility?.() ?? true)
      ?.focus();
  const focusCard = (item: WalletRecord) => () => {
    const all = [...document.querySelectorAll<HTMLElement>("[data-card]")];
    const place = [cardRef(item), beside.current]
      .map((ref) => all.find((element) => element.dataset.card === ref))
      .find(Boolean);
    const fold = place?.closest("details");
    if (fold?.matches(".wallet-archive:not([open])")) {
      fold.querySelector("summary")?.focus();
      return;
    }
    fold?.setAttribute("open", "");
    if (place) place.focus();
    else focusButton();
  };
  /** A card that was just added, where the form leaves the keyboard. */
  const arrived = useRef<WalletRecord>(undefined);
  const formClosed = () => {
    const item = arrived.current;
    arrived.current = undefined;
    // Back on the open card, which has taken the keyboard already.
    if (document.querySelector(".wallet-dialog, .wallet-show")) return;
    if (item) focusCard(item)();
    else if (detail) focusCard(detail)();
    else focusButton();
  };
  function remove(item: WalletRecord) {
    const listed = [...cards, ...past, ...inArchive];
    const at = listed.indexOf(item);
    const next = listed[at + 1] ?? listed[at - 1];
    beside.current = next && cardRef(next);
    state.remove(item);
    selection.close();
  }
  const takeBack = ({ item, undo }: UndoableDelete) => {
    undo();
    requestAnimationFrame(focusCard(item));
  };
  const addedNotice = useRef<ReturnType<typeof toast.success>>(undefined);
  const dismissAdded = useCallback(() => {
    if (addedNotice.current === undefined) return;
    toast.dismiss(addedNotice.current);
    addedNotice.current = undefined;
  }, []);
  useEffect(() => {
    if (selection.ref) dismissAdded();
  }, [selection.ref, dismissAdded]);
  useEffect(() => dismissAdded, [dismissAdded]);
  function added(all: WalletRecord[], open = true) {
    const item = all[0] as WalletRecord;
    if (open) arrived.current = item;
    dismissAdded();
    addedNotice.current =
      all.length > 1
        ? toast.success(`Added ${all.length} cards`)
        : toast.success(`Added “${item.name}”`, {
            duration: 8000,
            action: { label: "Open", onClick: () => selection.open({ view: "card", card: item }) },
          });
  }
  useEffect(() => {
    const latest = undoable.at(-1);
    if (!latest) return;
    const handleUndo = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented) return;
      if (
        event.key.toLowerCase() !== "z" ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (
        target instanceof HTMLElement &&
        (target.closest("input, textarea, select") || target.isContentEditable)
      )
        return;
      // Marking the event handled makes the shell's own Ctrl/Cmd+Z skip it: one press, one undo.
      event.preventDefault();
      takeBack(latest);
    };
    // Capture phase runs before the shell's bubble listener, so the wallet's pending delete wins.
    document.addEventListener("keydown", handleUndo, true);
    return () => document.removeEventListener("keydown", handleUndo, true);
  });
  const arrangeButton = useRef<HTMLButtonElement>(null);
  const newCard = () => selection.open({ view: "new" });
  const openPass = (file: File) => {
    handed.current = file;
    newCard();
  };
  const dropping = usePassDrop(online && !view, openPass);
  useShortcut({
    id: "wallet.new",
    keys: "n",
    label: "New card",
    group: "Wallet",
    run: newCard,
    when: () => online && !isShortcutLayerTarget(document.activeElement),
  });
  const ready = snapshot.phase === "ready" || items.length > 0;
  const face = (item: WalletRecord) => {
    const type = cardType(item);
    const busy = snapshot.busy.includes(item.url);
    const tail = numberTail(item.identifier);
    const issuer = issuerText(item.issuerName);
    const time = type.dated && readTicket(item.notes).time;
    const checked = item.credential && checks[item.credential];
    return (
      <article className="wallet-card" key={item.url}>
        <CardFace
          type={type}
          size="list"
          corner={
            <IconButton
              label={`Favourite ${spoken(item)}`}
              variant="ghost"
              aria-pressed={!!item.favourite}
              disabled={busy || !online}
              aria-describedby={online ? undefined : noticeId}
              onClick={() => {
                void state
                  .save(
                    {
                      ...item,
                      favourite: !item.favourite,
                      position: undefined,
                      modified: new Date(),
                    },
                    item,
                  )
                  .catch(() => {});
              }}
            >
              <Star size={18} aria-hidden="true" fill={item.favourite ? "currentColor" : "none"} />
            </IconButton>
          }
        >
          <h2>
            <button
              type="button"
              className="wallet-card-open"
              data-slot="wallet"
              data-card={cardRef(item)}
              aria-label={spoken(item) === item.name ? undefined : spoken(item)}
              disabled={item.url.startsWith("pending:")}
              onClick={() => selection.open({ view: "card", card: item })}
            >
              {item.name}
            </button>
          </h2>
          <p>
            {issuer !== item.name && issuer}
            {tail && (
              <span className="wallet-tail">
                {issuer && issuer !== item.name ? " · ends " : "Ends "}
                {tail}
              </span>
            )}
          </p>
          <div className="wallet-face-bottom">
            <span data-alert={expiryAlert(item, now)}>
              {busy
                ? "Saving…"
                : claimed(item)
                  ? checked
                    ? verdict(checked).brief
                    : "Open to check"
                  : expiryText(item, now)}
              {!busy && !claimed(item) && time && (
                <>
                  {item.expires && " · "}
                  <strong>{time}</strong>
                </>
              )}
            </span>
            {showsCode(item) && (
              <button
                type="button"
                className="wallet-scan"
                data-slot="wallet"
                aria-label={`Show the ${(item as CodedItem).code ? "code" : "barcode"} for ${spoken(item)}`}
                onClick={() => selection.open({ view: "show", card: item })}
              >
                <ScanBarcode size={18} aria-hidden="true" /> Show
              </button>
            )}
          </div>
        </CardFace>
      </article>
    );
  };
  return (
    <>
      <header className="wallet-header">
        <AppHeading>Wallet</AppHeading>
        {cards.length > 1 && active === "all" && !query && (
          <OnlineGate online={online} reason={reason}>
            <Button
              ref={arrangeButton}
              variant="ghost"
              onClick={() => selection.open({ view: "arrange" })}
            >
              <ArrowUpDown aria-hidden="true" /> Arrange
            </Button>
          </OnlineGate>
        )}
        <OnlineGate online={online} reason={reason}>
          <Button data-new-card className="wallet-new suite-in-sidebar" onClick={newCard}>
            <Plus aria-hidden="true" /> New card
          </Button>
        </OnlineGate>
      </header>
      {!online && snapshot.loadedAt && (
        <div role="status" id={noticeId} className="wallet-notice wallet-row">
          <p>
            {offline ? "You're offline." : "Couldn't reach your pod."}{" "}
            {savedListAt()?.getTime() === snapshot.loadedAt.getTime()
              ? `These are the cards saved on this device on ${formatDateTime(snapshot.loadedAt)}.`
              : "Keep Wallet open to see these cards. This list isn't saved here."}{" "}
            You need a connection to add, change or delete one.
          </p>
          {!offline && (
            <Button variant="outline" size="sm" onClick={() => void state.refresh()}>
              Try again
            </Button>
          )}
        </div>
      )}
      {snapshot.unsaved && (
        <p role="status" className="wallet-notice">
          Your cards couldn't be saved on this device, so they won't open without a connection. The
          browser's storage may be full.
        </p>
      )}
      {snapshot.fileUnsaved && (
        <p role="status" className="wallet-notice">
          Your card is in your pod. Couldn't confirm an offline copy of the attached file. Open the
          card with a connection to try again.
        </p>
      )}
      {!!snapshot.skippedRecords && (
        <p role="status" className="wallet-notice">
          {snapshot.skippedRecords === 1
            ? "1 card couldn't be read and isn't shown."
            : `${snapshot.skippedRecords} cards couldn't be read and aren't shown.`}
        </p>
      )}
      {selection.ref && !detail && snapshot.phase === "ready" && snapshot.busy.length === 0 && (
        <p role="status" className="wallet-notice">
          That card is no longer in your wallet.
        </p>
      )}
      {alerts.length > 0 && !query && (
        <section aria-label="Expiring soon" className="wallet-alerts">
          <TriangleAlert size={20} aria-hidden="true" />
          <ul>
            {(allAlerts ? alerts : alerts.slice(0, ALERTS_SHOWN)).map((item) => (
              <li key={item.url}>
                <button
                  type="button"
                  data-slot="wallet"
                  onClick={() => selection.open({ view: "card", card: item })}
                >
                  <span>
                    <b>{item.name}</b>{" "}
                    {expiryLine(item, now)?.replace(/^\p{Lu}/u, (letter) => letter.toLowerCase())}
                  </span>
                  <ChevronRight className="suite-rtl-mirror" size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
            {!allAlerts && alerts.length > ALERTS_SHOWN && (
              <li>
                <button type="button" data-slot="wallet" onClick={() => setAllAlerts(true)}>
                  Show {alerts.length - ALERTS_SHOWN} more
                </button>
              </li>
            )}
          </ul>
        </section>
      )}
      {query && matches.length > 0 && (
        <p className="wallet-results">
          Results for “{query}”
          <Button variant="ghost" size="sm" onClick={selection.clearSearch}>
            Clear search
          </Button>
        </p>
      )}
      {groups.length > 1 && (
        <fieldset className="wallet-chips suite-in-sidebar">
          <legend className="wallet-sr">Show</legend>
          {[{ group: "all" as const, count: found.length }, ...groups].map((entry) => (
            <button
              key={entry.group}
              type="button"
              className="wallet-chip"
              data-slot="wallet"
              aria-pressed={active === entry.group}
              onClick={() => showGroup(entry.group, query)}
            >
              {entry.group === "all" ? "All" : GROUP_LABELS[entry.group]} <span>{entry.count}</span>
            </button>
          ))}
        </fieldset>
      )}
      {snapshot.phase === "error" && snapshot.error instanceof WalletUnsupportedError ? (
        <WalletUnsupported />
      ) : snapshot.phase === "error" && snapshot.denied ? (
        <AccessDenied retry={() => void state.refresh()} />
      ) : snapshot.phase === "error" ? (
        <ErrorState
          error="unreachable"
          actions={{
            retry: () => {
              void state.refresh();
            },
          }}
        >
          <p>
            Couldn't read all your cards or confirm private access. Check Wallet permissions and try
            again.
          </p>
        </ErrorState>
      ) : !ready ? (
        <LoadingSkeleton preset="grid" label="Opening your cards" />
      ) : items.length === 0 ? (
        <section className="wallet-empty" aria-label="Get started">
          <h2>Keep the cards you'd hate to be without</h2>
          <p>
            Add a card once and its number, dates and a photo are here when a desk, a door or a form
            asks for them. Only you can see them.
          </p>
          <PassButton
            choose={openPass}
            disabled={!online}
            describedBy={online ? undefined : noticeId}
          />
          <ul className="wallet-picker">
            {CARD_TYPES.filter((type) => STARTERS.includes(type.id)).map((type) => (
              <li key={type.id}>
                <button
                  type="button"
                  data-slot="wallet"
                  style={cardColour(type)}
                  disabled={!online}
                  aria-describedby={online ? undefined : noticeId}
                  onClick={() => selection.open({ view: "new", type: type.id })}
                >
                  <span className="wallet-picker-icon">
                    <CardIcon type={type} size={22} />
                  </span>
                  <span>
                    <b>{type.label}</b>
                    <small>{type.hint}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : matches.length === 0 ? (
        <EmptyState
          variant="filtered-empty"
          headingLevel={2}
          title="No cards match"
          body="Try a name, a number or who issued it."
          onClearFilters={() => {
            selection.clearSearch();
          }}
        />
      ) : (
        <>
          {cards.length > 0 && <div className="wallet-grid">{cards.map(face)}</div>}
          {past.length > 0 && (
            <details className="wallet-past" open={!!query || cards.length === 0 || undefined}>
              <summary>Past tickets ({past.length})</summary>
              <div className="wallet-grid">{past.map(face)}</div>
            </details>
          )}
          {inArchive.length > 0 && (
            <details className="wallet-past wallet-archive" open={!!query || undefined}>
              <summary>Archive ({inArchive.length})</summary>
              <div className="wallet-grid">{inArchive.map(face)}</div>
            </details>
          )}
        </>
      )}
      <span className="wallet-new-gate">
        <OnlineGate online={online} reason={reason}>
          <button
            type="button"
            data-new-card
            className="wallet-fab"
            aria-label="New card"
            onClick={newCard}
          >
            <Plus size={24} aria-hidden="true" />
          </button>
        </OnlineGate>
      </span>
      {dropping && (
        <div className="wallet-drop" aria-hidden="true">
          <p>Drop a pass file to add it</p>
        </div>
      )}
      {undoable.map((deleted) => (
        <DeletedMessage
          key={deleted.item.url}
          name={deleted.item.name}
          undo={() => takeBack(deleted)}
        />
      ))}
      <div role="status" aria-live="polite" className="wallet-sr">
        {snapshot.busy.length ? "Saving changes to your pod…" : ""}
      </div>
      {view === "new" || editing.current ? (
        <ItemForm
          key={editing.current?.url ?? adding?.id ?? "new"}
          item={editing.current}
          renew={view === "renew"}
          type={adding}
          takePass={() => {
            const file = handed.current;
            handed.current = undefined;
            return file;
          }}
          added={added}
          close={selection.close}
          closed={formClosed}
        />
      ) : view === "arrange" && ready ? (
        <ArrangeCards
          items={orderCards(arrangeCards(items.filter(current), now).cards)}
          save={(places) => void state.arrange(places)}
          close={selection.close}
          closed={() => arrangeButton.current?.focus()}
        />
      ) : view === "show" && detail ? (
        <ShowMode
          key={detail.url}
          item={detail}
          close={selection.close}
          focusCard={focusCard(detail)}
        />
      ) : (
        detail && (
          <ItemDetail
            key={detail.url}
            item={detail}
            archive={{
              archived: archived.has(detail),
              change: (next) => {
                const updated = setArchived(archiveKey, archiveId(archiveKey, detail), next);
                if (!updated) return false;
                setArchive(updated);
                return true;
              },
            }}
            close={selection.close}
            edit={() => selection.open({ view: "edit", card: detail })}
            renew={() => selection.open({ view: "renew", card: detail })}
            cameFrom={last.current}
            show={() => selection.open({ view: "show", card: detail })}
            onChecked={(result) =>
              setChecks((known) => ({ ...known, [detail.credential as string]: result }))
            }
            focusCard={focusCard(detail)}
            remove={() => {
              if (online) remove(detail);
            }}
          />
        )
      )}
    </>
  );
}
