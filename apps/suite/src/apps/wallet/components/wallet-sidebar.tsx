// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { OnlineGate } from "@jeswr/suite-ui/sync";
import { Plus, WalletCards } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { CARD_TYPES, type CardGroup, type CardType, GROUP_LABELS } from "../lib/card-types";
import { CardIcon } from "./card-face";
import { groupHref, NEW_CARD_HREF, useOpenCard } from "./use-open-card";

/** What the sidebar shows of the cards. The page tells it, because only the page has them. */
export interface SidebarCards {
  total: number;
  groups: { group: CardGroup; count: number }[];
  online: boolean;
  reason: string;
}
const iconOf = (group: CardGroup) => (
  <CardIcon type={CARD_TYPES.find((type) => type.group === group) as CardType} size={18} />
);
/** A plain press changes the address in place; a press for a new tab or window is the browser's. */
const inPlace = (run: () => void) => (event: MouseEvent) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  run();
};

/** The way in to a new card, and the kinds of card there are. */
export function WalletSidebar({ cards }: { cards: SidebarCards | undefined }) {
  const { group, showGroup, open } = useOpenCard();
  const active = cards?.groups.some((entry) => entry.group === group) ? group : "all";
  const link = (key: CardGroup | "all", icon: ReactNode, label: string, count: number) => (
    <li key={key}>
      <a
        href={groupHref(key)}
        aria-current={active === key ? "page" : undefined}
        onClick={inPlace(() => showGroup(key))}
      >
        {icon} <span>{label}</span> <small>{count}</small>
      </a>
    </li>
  );
  return (
    <div className="wallet-sidebar">
      {cards?.online ? (
        <Button asChild>
          <a href={NEW_CARD_HREF} onClick={inPlace(() => open({ view: "new" }))}>
            <Plus aria-hidden="true" /> New card
          </a>
        </Button>
      ) : (
        <OnlineGate online={!cards} reason={cards?.reason ?? ""}>
          <Button disabled>
            <Plus aria-hidden="true" /> New card
          </Button>
        </OnlineGate>
      )}
      {!!cards?.total && (
        <nav aria-label="Kinds of card">
          <ul>
            {link("all", <WalletCards size={18} aria-hidden="true" />, "All cards", cards.total)}
            {cards.groups.map((entry) =>
              link(entry.group, iconOf(entry.group), GROUP_LABELS[entry.group], entry.count),
            )}
          </ul>
        </nav>
      )}
    </div>
  );
}
