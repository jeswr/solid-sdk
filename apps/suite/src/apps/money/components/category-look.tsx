// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  ArrowLeftRight,
  Baby,
  Banknote,
  BriefcaseBusiness,
  Car,
  CircleHelp,
  Clapperboard,
  Coffee,
  Dumbbell,
  Gift,
  GraduationCap,
  HandCoins,
  HeartHandshake,
  HeartPulse,
  House,
  Landmark,
  type LucideIcon,
  PawPrint,
  PiggyBank,
  Plane,
  ReceiptText,
  Repeat,
  Scissors,
  ShieldCheck,
  ShoppingBag,
  ShoppingBasket,
  Split,
  Tag,
  TramFront,
  Utensils,
  Wifi,
  Zap,
} from "lucide-react";
import type { CSSProperties } from "react";
import { isSplit } from "../lib/data/splits";
import type { Category, Transaction } from "../lib/model";

/** An icon and one of the suite's hues, chosen from the words in a category's name. */
const LOOKS: readonly (readonly [RegExp, LucideIcon, string])[] = [
  [/coffee|caf[eé]|tea\b/, Coffee, "bookmarks"],
  [/grocer|supermarket|food shop/, ShoppingBasket, "recipes"],
  [/eating|restaurant|dining|takeaway|lunch|food|meal|drink/, Utensils, "mail"],
  [/rent|mortgage|hous(e|ing)|home/, House, "drive"],
  [/council|tax|government/, Landmark, "slides"],
  [/phone|mobile|internet|broadband/, Wifi, "agent"],
  [/utilit|energy|electric|gas|water|power/, Zap, "notes"],
  [/subscription|membership|streaming/, Repeat, "chat"],
  [/insurance/, ShieldCheck, "permissions"],
  [/bill|fee/, ReceiptText, "docs"],
  [/car\b|fuel|petrol|parking/, Car, "calendar"],
  [/transport|train|bus|commut|taxi/, TramFront, "trips"],
  [/travel|holiday|trip|flight|hotel/, Plane, "sheets"],
  [/fun|entertain|leisure|cinema|hobb|going out|book|music/, Clapperboard, "photos"],
  [/gym|sport|fitness/, Dumbbell, "tasks"],
  [/health|medic|doctor|dent|pharm/, HeartPulse, "health"],
  [/gift|present/, Gift, "music"],
  [/charit|donat|giving/, HeartHandshake, "events"],
  [/shop|cloth/, ShoppingBag, "contacts"],
  [/hair|beauty|personal|care/, Scissors, "media"],
  [/child|kid|baby|famil/, Baby, "ask"],
  [/pet|dog|cat\b|vet\b/, PawPrint, "journal"],
  [/school|educat|course|stud/, GraduationCap, "forms"],
  [/saving|invest|pension/, PiggyBank, "whiteboard"],
  [/salary|wage|pay\b/, Banknote, "places"],
  [/freelance|business|work/, BriefcaseBusiness, "wallet"],
  [/income|refund|interest/, HandCoins, "money"],
];
const HUES = ["drive", "sheets", "chat", "calendar", "music", "notes", "trips", "docs"] as const;

export interface CategoryLook {
  readonly Icon: LucideIcon;
  readonly style: CSSProperties;
}
const look = (Icon: LucideIcon, hue: string): CategoryLook => ({
  Icon,
  style: {
    "--mon-hue": `var(--app-${hue})`,
    "--mon-hue-soft": `var(--app-${hue}-soft)`,
  } as CSSProperties,
});
const plain = (Icon: LucideIcon): CategoryLook => ({
  Icon,
  style: {
    "--mon-hue": "var(--foreground-muted)",
    "--mon-hue-soft": "var(--surface-2)",
  } as CSSProperties,
});
const UNCATEGORISED = plain(CircleHelp);
/** A payment for several things. */
export const SPLIT_LOOK = plain(Split);
export const TRANSFER_LOOK = plain(ArrowLeftRight);

/** The look of a category: from its own name, then its parent's, then a steady hue of its own. */
export function categoryLook(
  id: string | null | undefined,
  categories: readonly Category[],
): CategoryLook {
  const category = categories.find((row) => row.id === id);
  if (!category) return UNCATEGORISED;
  const seen = new Set<string>();
  for (
    let current: Category | undefined = category;
    current && !seen.has(current.id);
    current = categories.find((row) => row.id === current?.parent)
  ) {
    seen.add(current.id);
    const label = current.label.toLowerCase();
    const found = LOOKS.find(([words]) => words.test(label));
    if (found) return look(found[1], found[2]);
  }
  const sum = [...category.label].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return look(Tag, HUES[sum % HUES.length] as string);
}

/** The look of what a payment is for. */
export const paymentLook = (row: Transaction | undefined, categories: readonly Category[]) =>
  row && isSplit(row) ? SPLIT_LOOK : categoryLook(row?.category, categories);

export function CategoryIcon({
  look: { Icon, style },
  small = false,
}: {
  look: CategoryLook;
  small?: boolean;
}) {
  return (
    <span className="mon-cat-icon" data-small={small || undefined} style={style} aria-hidden="true">
      <Icon size={small ? 14 : 18} />
    </span>
  );
}
