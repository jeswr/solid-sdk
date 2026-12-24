// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
} from "@jeswr/suite-ui";
import { ArrowDown, ArrowUp, ArrowUpToLine, GripVertical } from "lucide-react";
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { moveCard } from "@/apps/notes/lib/ui/card-order";
import { newPositions, usualOrder } from "../lib/arrange";
import { cardType, issuerText, numberTail } from "../lib/card-types";
import { CardIcon, cardColour } from "./card-face";

/** How near the edge of the list a dragged card makes it scroll. */
const EDGE = 48;

/** One list the cards can be moved in: by dragging, or with buttons that say where a card is now. */
function Section({
  cards,
  label,
  change,
}: {
  cards: WalletRecord[];
  label: string;
  change: (cards: WalletRecord[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [said, setSaid] = useState("");
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);
  /** The button that was pressed goes with its card, and so does the keyboard. */
  const pressed = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    pressed.current?.focus();
    pressed.current?.scrollIntoView({ block: "nearest" });
    pressed.current = undefined;
  });
  const move = (from: number, to: number, button?: HTMLElement) => {
    if (to < 0 || to >= cards.length || to === from) return;
    pressed.current = button;
    change(moveCard(cards, from, to));
    setSaid(`${cards[from]?.name}, ${to + 1} of ${cards.length}`);
  };
  /** While a card is dragged the rows only change places on the screen, so none lets go of it. */
  const start = (from: number) => (down: PointerEvent) => {
    if (down.button !== 0) return;
    down.preventDefault();
    let to = from;
    setDrag({ from, to });
    const follow = (event: globalThis.PointerEvent) => {
      const rows = [...(list.current as HTMLElement).children].map((row) =>
        row.getBoundingClientRect(),
      );
      const before = rows.filter(
        (row, index) => index !== from && event.clientY > row.top + row.height / 2,
      );
      to = before.length;
      setDrag({ from, to });
      const box = list.current?.closest<HTMLElement>('[data-slot="dialog-content"]');
      const edges = box?.getBoundingClientRect();
      if (box && edges && event.clientY < edges.top + EDGE) box.scrollTop -= 12;
      else if (box && edges && event.clientY > edges.bottom - EDGE) box.scrollTop += 12;
    };
    const end = (event: Event) => {
      stop.current?.();
      if (event.type === "pointerup") move(from, to);
    };
    stop.current = () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      stop.current = undefined;
      setDrag(undefined);
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const shown = drag && moveCard(cards, drag.from, drag.to);
  return (
    <>
      <ol ref={list} aria-label={label} className="wallet-arrange">
        {cards.map((item, index) => {
          const type = cardType(item);
          const tail = numberTail(item.identifier);
          const under = [
            issuerText(item.issuerName) !== item.name && issuerText(item.issuerName),
            tail && `ends ${tail}`,
          ].filter(Boolean);
          return (
            <li
              key={item.url}
              style={shown && { order: shown.indexOf(item) }}
              data-dragged={drag?.from === index || undefined}
            >
              <span className="wallet-grip" aria-hidden="true" onPointerDown={start(index)}>
                <GripVertical size={18} />
              </span>
              <span className="wallet-picker-icon" style={cardColour(type)}>
                <CardIcon type={type} size={18} />
              </span>
              <span className="wallet-arrange-name">
                <b>{item.name}</b>
                {under.length > 0 && <small>{under.join(" · ")}</small>}
              </span>
              {(
                [
                  ["to the top", 0, index === 0, ArrowUpToLine],
                  ["up", index - 1, index === 0, ArrowUp],
                  ["down", index + 1, index === cards.length - 1, ArrowDown],
                ] as const
              ).map(([where, to, off, Icon]) => (
                <IconButton
                  key={where}
                  variant="ghost"
                  label={`Move ${item.name} ${where}`}
                  aria-disabled={off}
                  onClick={(event) => move(index, to, event.currentTarget)}
                >
                  <Icon size={18} aria-hidden="true" />
                </IconButton>
              ))}
            </li>
          );
        })}
      </ol>
      <p role="status" className="wallet-sr">
        {said}
      </p>
    </>
  );
}

/** Puts the cards in the order their owner wants, for every device. */
export function ArrangeCards({
  items,
  save,
  close,
  closed,
}: {
  /** The cards as they are in the list. */
  items: WalletRecord[];
  save: (changes: ReturnType<typeof newPositions<WalletRecord>>) => void;
  close: () => void;
  closed: () => void;
}) {
  // A change from elsewhere must not move the rows under someone's finger.
  const [cards, setCards] = useState(items);
  const favourites = cards.filter((item) => item.favourite);
  const others = cards.filter((item) => !item.favourite);
  const usual = [...usualOrder(favourites), ...usualOrder(others)];
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="wallet-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          closed();
        }}
      >
        <DialogTitle>Arrange cards</DialogTitle>
        <DialogDescription className="wallet-muted">
          Drag a card by its handle, or use its arrows.{" "}
          {favourites.length > 0 && "Favourites always come first. "}A ticket for today goes above
          them all.
        </DialogDescription>
        {favourites.length > 0 && (
          <>
            <h3 className="wallet-arrange-title">Favourites</h3>
            <Section
              cards={favourites}
              label="Favourites"
              change={(next) => setCards([...next, ...others])}
            />
            {others.length > 0 && <h3 className="wallet-arrange-title">Other cards</h3>}
          </>
        )}
        {others.length > 0 && (
          <Section
            cards={others}
            label={favourites.length > 0 ? "Other cards" : "Cards"}
            change={(next) => setCards([...favourites, ...next])}
          />
        )}
        <div className="wallet-row wallet-arrange-foot">
          <Button
            onClick={() => {
              // Of a card that changed or went meanwhile, only what is still true is saved.
              save(newPositions(cards));
              close();
            }}
          >
            Save order
          </Button>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          {usual.some((item, index) => item !== cards[index]) && (
            <Button variant="ghost" onClick={() => setCards(usual)}>
              Back to the usual order
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
