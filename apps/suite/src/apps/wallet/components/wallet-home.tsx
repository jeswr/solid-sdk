// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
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
import { ChevronRight, Plus, ScanBarcode, Star, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDateFormat } from "@/lib/use-date-format";
import { AppHeading } from "@/shell/app-frame";
import { type CodedItem, showsCode } from "../lib/card-code";
import {
  CARD_TYPES,
  type CardGroup,
  cardType,
  GROUP_LABELS,
  groupCounts,
  issuerText,
  numberTail,
  orderCards,
  searchCards,
} from "../lib/card-types";
import { expiryAlert, expiryText } from "../lib/dates";
import { verdict } from "../lib/verdict";
import { useWallet } from "../state/wallet-context";
import { CardFace, CardIcon, cardColour } from "./card-face";
import { useCodesOffline } from "./code-symbol";
import { ItemDetail } from "./item-detail";
import { ItemForm } from "./item-form";
import { ShowMode } from "./show-mode";
import { cardRef, useOpenCard } from "./use-open-card";
import { usePodAccess } from "./use-pod-access";
import { WalletUnsupported } from "./wallet-unsupported";

/** Until a credential is checked, its dates are only what it says about itself. */
const claimed = (item: WalletRecord) => !!item.credential;
const expiryLine = (item: WalletRecord, now: Date) => {
  const text = expiryText(item, now);
  return text && claimed(item)
    ? text.replace(/^Expire[sd]/, (word) => `Says it ${word.toLowerCase()}`)
    : text;
};
const STARTERS = ["passport", "driving-licence", "insurance", "health", "membership", "loyalty"];

export function WalletHome() {
  const { state, snapshot } = useWallet();
  const { online, offline, reason } = usePodAccess();
  const { formatDateTime } = useDateFormat();
  const noticeId = useId();
  const selection = useOpenCard();
  const query = selection.words;
  const [group, setGroup] = useState<CardGroup | "all">("all");
  const [checks, setChecks] = useState<Record<string, CredentialCheck["state"]>>({});
  const [undo, setUndo] = useState<{ run: () => void; token: number; name: string }>();
  const now = new Date();
  const { items } = snapshot;
  // At a gate or a till there may be no signal, so what draws the codes is fetched ahead.
  useCodesOffline(items.some((item: CodedItem) => !!item.code));
  const groups = groupCounts(items);
  const active = groups.some((entry) => entry.group === group) ? group : "all";
  const matches = orderCards(searchCards(items, query, active));
  const alerts = items
    .filter((item) => expiryAlert(item, now))
    .sort((a, b) => Number(a.expires) - Number(b.expires));
  const detail = items.find((item) => cardRef(item) === selection.ref);
  const { view } = selection;
  // The form keeps the card as it was when opened: a change from elsewhere must meet a conflict on
  // saving, not be overwritten, and a card deleted elsewhere must not take what was typed with it.
  const editing = useRef<WalletRecord>(undefined);
  editing.current = view === "edit" ? (editing.current ?? detail) : undefined;
  const adding = view === "new" ? CARD_TYPES.find((type) => type.id === selection.type) : undefined;
  const focusCard = (item: WalletRecord) => () =>
    [...document.querySelectorAll<HTMLElement>("[data-card]")]
      .find((element) => element.dataset.card === cardRef(item))
      ?.focus();
  function remove(item: WalletRecord) {
    const run = state.remove(item);
    const token = state.getSnapshot().undo?.token ?? 0;
    const restore = () => {
      run();
      setUndo((current) => (current?.token === token ? undefined : current));
    };
    setUndo({ run: restore, token, name: item.name });
    selection.close();
  }
  const undoToken = snapshot.undo?.token;
  // Stays exactly as long as the delete can still be undone, also while it is being pointed at.
  useEffect(() => {
    if (!undo || undo.token !== undoToken) return;
    const shown = toast.success(`Deleted “${undo.name}”`, {
      duration: Number.POSITIVE_INFINITY,
      action: { label: "Undo", onClick: undo.run },
    });
    return () => {
      toast.dismiss(shown);
    };
  }, [undo, undoToken]);
  function added(item: WalletRecord) {
    toast.success(`Added “${item.name}”`, {
      duration: 8000,
      action: { label: "Open", onClick: () => selection.open({ view: "card", card: item }) },
    });
  }
  useEffect(() => {
    if (!undo || undo.token !== snapshot.undo?.token) return;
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
      undo.run();
    };
    // Capture phase runs before the shell's bubble listener, so the wallet's pending delete wins.
    document.addEventListener("keydown", handleUndo, true);
    return () => document.removeEventListener("keydown", handleUndo, true);
  }, [undo, snapshot.undo?.token]);
  const ready = snapshot.phase === "ready" || items.length > 0;
  return (
    <>
      <header className="wallet-header">
        <AppHeading>Wallet</AppHeading>
        <OnlineGate online={online} reason={reason}>
          <Button onClick={() => selection.open({ view: "new" })}>
            <Plus aria-hidden="true" /> Add
          </Button>
        </OnlineGate>
      </header>
      {!online && snapshot.loadedAt && (
        <div role="status" id={noticeId} className="wallet-notice wallet-row">
          <p>
            {offline ? "You're offline." : "Couldn't reach your pod."} These are the cards saved on
            this device on {formatDateTime(snapshot.loadedAt)}. You need a connection to add, change
            or delete one.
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
      {alerts.length > 0 && (
        <section aria-label="Expiring soon" className="wallet-alerts">
          <TriangleAlert size={20} aria-hidden="true" />
          <ul>
            {alerts.map((item) => (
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
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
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
        <fieldset className="wallet-chips">
          <legend className="wallet-sr">Show</legend>
          {[{ group: "all" as const, count: items.length }, ...groups].map((entry) => (
            <button
              key={entry.group}
              type="button"
              className="wallet-chip"
              data-slot="wallet"
              aria-pressed={active === entry.group}
              onClick={() => setGroup(entry.group)}
            >
              {entry.group === "all" ? "All" : GROUP_LABELS[entry.group]} <span>{entry.count}</span>
            </button>
          ))}
        </fieldset>
      )}
      {snapshot.phase === "error" && snapshot.error instanceof WalletUnsupportedError ? (
        <WalletUnsupported />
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
            setGroup("all");
          }}
        />
      ) : (
        <div className="wallet-grid">
          {matches.map((item) => {
            const type = cardType(item);
            const busy = snapshot.busy.includes(item.url);
            const tail = numberTail(item.identifier);
            const issuer = issuerText(item.issuerName);
            const checked = item.credential && checks[item.credential];
            return (
              <article className="wallet-card" key={item.url}>
                <CardFace
                  type={type}
                  size="list"
                  corner={
                    <IconButton
                      label={
                        item.favourite
                          ? `Remove ${item.name} from favourites`
                          : `Add ${item.name} to favourites`
                      }
                      variant="ghost"
                      aria-pressed={!!item.favourite}
                      disabled={busy || !online}
                      aria-describedby={online ? undefined : noticeId}
                      onClick={() => {
                        void state
                          .save({ ...item, favourite: !item.favourite, modified: new Date() }, item)
                          .catch(() => {});
                      }}
                    >
                      <Star
                        size={18}
                        aria-hidden="true"
                        fill={item.favourite ? "currentColor" : "none"}
                      />
                    </IconButton>
                  }
                >
                  <h2>
                    <button
                      type="button"
                      className="wallet-card-open"
                      data-slot="wallet"
                      data-card={cardRef(item)}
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
                    </span>
                    {showsCode(item) && (
                      <button
                        type="button"
                        className="wallet-scan"
                        data-slot="wallet"
                        aria-label={`Show the ${(item as CodedItem).code ? "code" : "barcode"} for ${item.name}`}
                        onClick={() => selection.open({ view: "show", card: item })}
                      >
                        <ScanBarcode size={18} aria-hidden="true" /> Show
                      </button>
                    )}
                  </div>
                </CardFace>
              </article>
            );
          })}
        </div>
      )}
      <div role="status" aria-live="polite" className="wallet-sr">
        {snapshot.busy.length ? "Saving changes to your pod…" : ""}
      </div>
      {view === "new" || editing.current ? (
        <ItemForm
          key={editing.current?.url ?? adding?.id ?? "new"}
          item={editing.current}
          type={adding}
          added={added}
          close={selection.close}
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
            close={selection.close}
            edit={() => selection.open({ view: "edit", card: detail })}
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
