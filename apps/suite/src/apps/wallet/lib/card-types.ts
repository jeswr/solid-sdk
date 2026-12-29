// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ItemKind, WalletItemData } from "@jeswr/solid-wallet";
import type { CodedItem } from "./card-code";

export type CardGroup =
  | "id"
  | "travel"
  | "insurance"
  | "health"
  | "memberships"
  | "proof"
  | "other";
export const GROUP_LABELS: Record<CardGroup, string> = {
  id: "ID",
  travel: "Travel",
  insurance: "Insurance",
  health: "Health",
  memberships: "Memberships",
  proof: "Certificates",
  other: "Other",
};

/** What a person calls a card. */
export interface CardType {
  id: string;
  kind: ItemKind;
  /** How this type was stored before it had a kind of its own: a wider kind and a marker tag. */
  formerly?: { kind: ItemKind; tag: string };
  group: CardGroup;
  label: string;
  /** What an unnamed card is called, when the label is longer than a name should be. */
  short?: string;
  /** One line for the picker. */
  hint: string;
  numberLabel: string;
  issuerLabel: string;
  issuerExample: string;
  /** The app whose colour the card takes; grey when absent. */
  colour?: string;
  /** Hidden on the open card until asked for. */
  secret?: boolean;
  /** Handed over a counter to be scanned. Its form offers to add the code printed on it. */
  scannable?: boolean;
  /** Its number is not what its code holds, so no barcode is made from the number. */
  ownCode?: boolean;
  /** The date is when it is used, not when it runs out. */
  dated?: boolean;
  /** Fields only worth asking for on this type. */
  holder?: boolean;
  from?: boolean;
  /** Years a new one usually lasts. */
  years?: readonly number[];
  /** Days before expiry when it starts to need attention. */
  warnDays: number;
}

const OTHER: CardType = {
  id: "other",
  kind: "other",
  group: "other",
  label: "Something else",
  hint: "A key fob, a permit, a warranty",
  numberLabel: "Number",
  issuerLabel: "From",
  issuerExample: "Who gave it to you",
  secret: true,
  holder: true,
  from: true,
  years: [1],
  warnDays: 30,
};

/** In the order cards and the picker show them. */
export const CARD_TYPES: readonly CardType[] = [
  {
    id: "passport",
    kind: "passport",
    group: "id",
    label: "Passport",
    hint: "Number, country and expiry",
    numberLabel: "Passport number",
    issuerLabel: "Issuing country",
    issuerExample: "Republic of Meadowland",
    colour: "mail",
    secret: true,
    holder: true,
    from: true,
    years: [5, 10],
    warnDays: 180,
  },
  {
    id: "driving-licence",
    kind: "driving-licence",
    group: "id",
    label: "Driving licence",
    hint: "Licence number and expiry",
    numberLabel: "Licence number",
    issuerLabel: "Issued by",
    issuerExample: "Meadowland Roads Office",
    colour: "music",
    secret: true,
    holder: true,
    from: true,
    years: [5, 10],
    warnDays: 60,
  },
  {
    id: "identity-card",
    kind: "identity-card",
    group: "id",
    label: "Identity card",
    hint: "National or staff ID",
    numberLabel: "Card number",
    issuerLabel: "Issued by",
    issuerExample: "Town of Merewick",
    colour: "trips",
    secret: true,
    holder: true,
    from: true,
    years: [5, 10],
    warnDays: 60,
  },
  {
    id: "residence-permit",
    kind: "residence-permit",
    group: "id",
    label: "Residence permit",
    hint: "Permit number and dates",
    numberLabel: "Permit number",
    issuerLabel: "Issued by",
    issuerExample: "Meadowland Home Office",
    colour: "home",
    secret: true,
    holder: true,
    from: true,
    years: [1, 5],
    warnDays: 90,
  },
  {
    id: "ticket",
    kind: "ticket",
    group: "travel",
    label: "Ticket or booking",
    short: "Ticket",
    hint: "Reference and date",
    numberLabel: "Booking reference",
    issuerLabel: "With",
    issuerExample: "Example Air",
    colour: "drive",
    scannable: true,
    ownCode: true,
    dated: true,
    holder: true,
    warnDays: 0,
  },
  {
    id: "insurance",
    kind: "insurance",
    group: "insurance",
    label: "Insurance",
    hint: "Policy number and helpline",
    numberLabel: "Policy number",
    issuerLabel: "Insurer",
    issuerExample: "Fern & Finch Assurance",
    colour: "whiteboard",
    holder: true,
    from: true,
    years: [1],
    warnDays: 30,
  },
  {
    id: "health",
    kind: "health-card",
    formerly: { kind: "other", tag: "health card" },
    group: "health",
    label: "Health card",
    hint: "Your health service number",
    numberLabel: "Health number",
    issuerLabel: "Health service",
    issuerExample: "Meadowland Health Service",
    colour: "publish",
    secret: true,
    holder: true,
    years: [5],
    warnDays: 60,
  },
  {
    id: "vaccination",
    kind: "vaccination",
    group: "health",
    label: "Vaccination record",
    hint: "What, when and where",
    numberLabel: "Batch or record number",
    issuerLabel: "Given by",
    issuerExample: "Merewick Surgery",
    colour: "insights",
    secret: true,
    holder: true,
    from: true,
    years: [1, 10],
    warnDays: 30,
  },
  {
    id: "membership",
    kind: "membership",
    group: "memberships",
    label: "Membership",
    hint: "Gym, club or museum",
    numberLabel: "Member number",
    issuerLabel: "Club or organisation",
    issuerExample: "Willow Leisure Club",
    colour: "docs",
    scannable: true,
    years: [1],
    warnDays: 14,
  },
  {
    id: "loyalty",
    kind: "loyalty-card",
    formerly: { kind: "membership", tag: "loyalty card" },
    group: "memberships",
    label: "Loyalty card",
    hint: "Points at a shop or café",
    numberLabel: "Card number",
    issuerLabel: "Shop",
    issuerExample: "Meadow Market",
    colour: "calendar",
    scannable: true,
    warnDays: 14,
  },
  {
    id: "library",
    kind: "library-card",
    formerly: { kind: "membership", tag: "library card" },
    group: "memberships",
    label: "Library card",
    hint: "Borrower number",
    numberLabel: "Borrower number",
    issuerLabel: "Library",
    issuerExample: "Merewick library",
    colour: "money",
    scannable: true,
    years: [1, 5],
    warnDays: 14,
  },
  {
    id: "certificate",
    kind: "certificate",
    group: "proof",
    label: "Certificate",
    hint: "A course, birth or marriage",
    numberLabel: "Certificate number",
    issuerLabel: "Awarded by",
    issuerExample: "Merewick College",
    colour: "recipes",
    holder: true,
    from: true,
    years: [1, 3],
    warnDays: 60,
  },
  {
    id: "credential",
    kind: "verifiable-credential",
    group: "proof",
    label: "Digital credential",
    hint: "A signed file Wallet can check",
    numberLabel: "Number",
    issuerLabel: "Issuer",
    issuerExample: "",
    colour: "wallet",
    warnDays: 30,
  },
  OTHER,
];

const tagOf = (tag: string) => tag.trim().toLowerCase();
type StoredCard = Pick<WalletItemData, "kind" | "tags" | "credential">;
const isFormer = (type: CardType, item: StoredCard): boolean =>
  !item.credential &&
  item.kind === type.formerly?.kind &&
  !!item.tags?.some((tag) => tagOf(tag) === type.formerly?.tag);
/** The type of a stored card: by its kind, or by the marker tag of a card saved before its type had one. */
export function cardType(item: StoredCard): CardType {
  const kind = item.credential ? "verifiable-credential" : item.kind;
  return (
    CARD_TYPES.find((type) => isFormer(type, item)) ??
    CARD_TYPES.find((type) => type.kind === kind) ??
    OTHER
  );
}
/** The tags a person wrote, without the marker an older card still carries for its type. */
export function ownTags(item: StoredCard): string[] {
  const type = cardType(item);
  const tags = item.tags ?? [];
  return isFormer(type, item) ? tags.filter((tag) => tagOf(tag) !== type.formerly?.tag) : [...tags];
}
/** The tags to store, from what was typed between commas. */
export const storedTags = (typed: string): string[] =>
  typed
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
/** What to call a card its owner left unnamed: "Willow Leisure Club membership". */
export function defaultName(type: CardType, issuer: string): string {
  const from = issuer.trim();
  if (type === OTHER) return from || "Card";
  const label = type.short ?? type.label;
  if (!from) return label;
  // Say a shared word once: "Merewick library" and "library card" make "Merewick library card".
  const words = label.toLowerCase().split(" ");
  const lower = ` ${from.toLowerCase()}`;
  if (lower.endsWith(` ${words.at(-1)}`)) return from;
  const shared = words.findLastIndex((_, index) =>
    lower.endsWith(` ${words.slice(0, index + 1).join(" ")}`),
  );
  return [from, ...words.slice(shared + 1)].join(" ");
}

/**
 * Favourites first, then the cards given a place, then by type in the order above; tickets soonest
 * first, the rest by name. Two of one name keep the order they were added in, however they come.
 */
export function orderCards<T extends WalletItemData & { url?: string }>(items: readonly T[]): T[] {
  const place = (item: T) => CARD_TYPES.indexOf(cardType(item));
  const given = (item: T) => item.position ?? Infinity;
  const day = (item: T) => (cardType(item).dated && item.expires?.getTime()) || Infinity;
  return [...items].sort(
    (a, b) =>
      Number(!!b.favourite) - Number(!!a.favourite) ||
      // Two without a place or a day come to NaN, which moves on to what comes after.
      given(a) - given(b) ||
      place(a) - place(b) ||
      day(a) - day(b) ||
      a.name.localeCompare(b.name) ||
      a.created.getTime() - b.created.getTime() ||
      (a.url ?? "").localeCompare(b.url ?? ""),
  );
}
/** The groups in use, with how many cards each holds. */
export function groupCounts(
  items: readonly WalletItemData[],
): { group: CardGroup; count: number }[] {
  const counts = new Map<CardGroup, number>();
  for (const item of items) {
    const { group } = cardType(item);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return (Object.keys(GROUP_LABELS) as CardGroup[]).flatMap((group) => {
    const count = counts.get(group);
    return count ? [{ group, count }] : [];
  });
}
/** Grouping on a printed card can vary. Leave both the stored number and scan payload intact. */
const numberKey = (value = "") =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Pd}]/gu, "");

export function duplicateCard(
  items: readonly CodedItem[],
  type: CardType,
  identifier: string,
  code: string,
) {
  const number = numberKey(identifier);
  for (const card of items) {
    if (code && card.code === code) return { card, by: "code" };
    if (number && cardType(card).id === type.id && numberKey(card.identifier) === number)
      return { card, by: "number" };
  }
  return undefined;
}

/** These extra names apply only in Wallet's own search. */
function otherNames(type: CardType, text: string) {
  if (type.id === "driving-licence") return "driver driver's drivers license";
  if (
    type.id === "ticket" &&
    /\b(flights?|boarding pass|airlines?|airways|airport|airplane|plane)\b/.test(text)
  )
    return "flight boarding pass plane airplane aeroplane airline";
  return "";
}

/** Cards matching every word typed, in their details, their type or their group. */
export function searchCards<T extends WalletItemData>(
  items: readonly T[],
  query: string,
  group: CardGroup | "all",
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const type = cardType(item);
    if (group !== "all" && type.group !== group) return false;
    if (!words.length) return true;
    const text = [
      item.name,
      item.identifier,
      item.issuerName,
      item.holderName,
      item.notes,
      type.label,
      GROUP_LABELS[type.group],
      ...(item.tags ?? []),
    ]
      .join("\n")
      .toLowerCase();
    const terms = [text, otherNames(type, text), numberKey(item.identifier)].join("\n");
    return words.every((word) => terms.includes(word));
  });
}
/** The visible end of a number, so a card can be told apart without giving the number away. */
export function numberTail(identifier: string | undefined): string | undefined {
  const plain = (identifier ?? "").replace(/[^\p{L}\p{N}]/gu, "");
  if (plain.length < 6) return undefined;
  const last = (identifier as string)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .at(-1) as string;
  return last.length >= 3 ? last.slice(-4) : plain.slice(-4);
}
/** An issuer named only by a web address reads as its site. */
export function issuerText(issuer: string | undefined): string | undefined {
  if (!issuer || !URL.canParse(issuer)) return issuer;
  return new URL(issuer).hostname || issuer;
}
