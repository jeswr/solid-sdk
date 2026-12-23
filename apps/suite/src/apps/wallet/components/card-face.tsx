// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Award,
  BadgeCheck,
  BookUser,
  CarFront,
  Dumbbell,
  FileText,
  HeartPulse,
  House,
  IdCard,
  LibraryBig,
  type LucideIcon,
  ShoppingBasket,
  Syringe,
  Ticket,
  Umbrella,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { CardType } from "../lib/card-types";

const ICONS: Record<string, LucideIcon> = {
  passport: BookUser,
  "driving-licence": CarFront,
  "identity-card": IdCard,
  "residence-permit": House,
  ticket: Ticket,
  insurance: Umbrella,
  health: HeartPulse,
  vaccination: Syringe,
  membership: Dumbbell,
  loyalty: ShoppingBasket,
  library: LibraryBig,
  certificate: Award,
  credential: BadgeCheck,
};
export function CardIcon({ type, size = 20 }: { type: CardType; size?: number }) {
  const Icon = ICONS[type.id] ?? FileText;
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}
/** Colour of a card's face or picker tile. Every shade keeps white text at AA contrast. */
export function cardColour(type: CardType): CSSProperties {
  return {
    "--card-hue": type.hue ?? 240,
    "--card-chroma": type.hue === undefined ? 0.02 : 0.1,
  } as CSSProperties;
}
/** The coloured face of a card, shared by the list and the open card. */
export function CardFace({
  type,
  size,
  corner,
  children,
}: {
  type: CardType;
  size: "list" | "large";
  corner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="wallet-face" data-size={size} style={cardColour(type)}>
      <span className="wallet-face-mark">
        <CardIcon type={type} size={size === "large" ? 190 : 130} />
      </span>
      <div className="wallet-face-top">
        <span className="wallet-face-type">
          <CardIcon type={type} /> {type.label}
        </span>
        {corner}
      </div>
      {children}
    </div>
  );
}
