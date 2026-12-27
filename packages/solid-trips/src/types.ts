// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
export const reservationKinds = [
  "FlightReservation",
  "TrainReservation",
  "BusReservation",
  "LodgingReservation",
  "FoodEstablishmentReservation",
  "EventReservation",
  "RentalCarReservation",
] as const;
export type ReservationKind = (typeof reservationKinds)[number];
export interface Trip {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  destination?: string | undefined;
  notes?: string | undefined;
  /** Things to pack or do, as Markdown task lines: "- [ ] Passport". */
  checklist?: string | undefined;
  cover?: string | undefined;
  reservations: string[];
  /**
   * Bookings kept inside the trip's own document, where people who may edit the trip add them.
   * Only those that `reservations` names. They are never trusted, whatever they state.
   */
  inline?: Reservation[] | undefined;
  created?: string | undefined;
  modified?: string | undefined;
  archived?: boolean | undefined;
  etag?: string | null | undefined;
}
/** A file shown at the gate, such as a boarding pass. */
export interface TicketFile {
  /** What the person calls it. */
  name: string;
  /** The address of the file. */
  url: string;
}
/** A booking has no more tickets than this. */
export const MAX_TICKETS = 10;
export interface ReservationInput {
  kind: ReservationKind;
  reservationNumber?: string | undefined;
  provider?: string | undefined;
  underName?: string | undefined;
  status?: string | undefined;
  title?: string | undefined;
  number?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  fromCode?: string | undefined;
  toCode?: string | undefined;
  location?: string | undefined;
  address?: string | undefined;
  fromAddress?: string | undefined;
  toAddress?: string | undefined;
  start?: string | undefined;
  end?: string | undefined;
  modified?: string | undefined;
  notes?: string | undefined;
  /** What the whole booking costs. Always with a `currency`. */
  price?: number | undefined;
  /** An ISO 4217 code, such as "EUR". */
  currency?: string | undefined;
  /** At most {@link MAX_TICKETS}, in the order they are shown. */
  tickets?: TicketFile[] | undefined;
  source?: string | undefined;
  trust?: "verified" | "unverified" | undefined;
}
export interface Reservation extends ReservationInput {
  id: string;
  etag?: string | null | undefined;
  /**
   * "manual" marks a record read from (or written to) the user's own owner-only
   * manual bookings container. It is never read from RDF, so a connector document
   * cannot claim it; such a record carries no email trust unless one was stated.
   */
  origin?: "manual" | undefined;
}
export type ExtractMarkup = (html: string) => Promise<ReservationInput[]>;
export interface ReadNotice {
  skipped: number;
  capped: boolean;
}
export interface TripSnapshot {
  notice?: ReadNotice | undefined;
  /** Something may be in the pod that the server couldn't say just now. */
  incomplete?: boolean | undefined;
  /** Something here couldn't be read again, so it is shown as it was before. */
  outdated?: boolean | undefined;
  /** The `id`s of those records. */
  stale?: string[] | undefined;
  trips: Trip[];
  reservations: Reservation[];
}
/** Who can read a document besides its owner. */
export interface Readers {
  /** WebIDs, with those of `editors`. */
  people: readonly string[];
  /** WebIDs of those who may change it too, which only a trip's own document allows. */
  editors: readonly string[];
  /** Anyone who has its address. */
  link: boolean;
}
