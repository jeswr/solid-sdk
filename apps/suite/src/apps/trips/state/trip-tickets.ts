// AUTHORED-BY Claude Opus 5.6
/** The tickets of one account while Trips is open: adding, opening and tidying up after them. */
import type { TicketFile, TripSnapshot, TripsStore } from "@jeswr/solid-trips";
import {
  namedTickets,
  neededTickets,
  type spareTickets,
  type TicketCopies,
} from "../lib/data/tickets";

export interface TripTickets {
  add(file: File): Promise<TicketFile>;
  /** The file, from this device if it is here. */
  open(ticket: TicketFile): Promise<Blob>;
  /** Whether this ticket is one that Trips keeps, and so can open. */
  owns(ticket: TicketFile): boolean;
}
type Shown = Pick<TripSnapshot, "trips" | "reservations">;
interface Parts {
  store: Pick<TripsStore, "addTicket" | "readTicket" | "removeUnusedTickets" | "ownsTicket">;
  /** Absent where nothing is kept on this device. */
  copies?: TicketCopies | undefined;
  /** Whether new copies are made. */
  keep: boolean;
  /** Absent where no file is deleted, as while saved trips are shown. */
  spare?: ReturnType<typeof spareTickets> | undefined;
  now?: () => Date;
}
export function createTripTickets({ store, copies, keep, spare, now = () => new Date() }: Parts) {
  let named = new Set<string>();
  let last: Shown | undefined;
  let keeping = Promise.resolve();
  const read = (url: string) => store.readTicket(url);
  const tickets: TripTickets = {
    owns: ({ url }) => store.ownsTicket(url),
    async add(file) {
      const ticket = await store.addTicket(file);
      // Until a booking with it is saved, nothing names it.
      spare?.note([ticket.url], now().getTime());
      return ticket;
    },
    async open({ url }) {
      const copy = await copies?.get(url).catch(() => undefined);
      return copy ?? read(url);
    },
  };
  return {
    tickets,
    /** Takes what is shown now: keeps copies of its tickets, and notes those that have left it. */
    follow({ trips, reservations }: Shown) {
      if (last?.trips === trips && last.reservations === reservations) return;
      last = { trips, reservations };
      const next = namedTickets(last);
      const left = [...named].filter((url) => !next.has(url));
      if (left.length) spare?.note(left, now().getTime());
      named = next;
      if (!copies || !keep) return;
      const needed = neededTickets(last, now()).filter((url) => store.ownsTicket(url));
      keeping = keeping.then(() => copies.keep(needed, read)).catch(() => {});
    },
    /** Deletes the files that have been on no booking for long enough. */
    async tidy() {
      const due = spare?.due(now().getTime()) ?? [];
      if (!due.length) return;
      try {
        spare?.settle(await store.removeUnusedTickets(due));
      } catch {
        // The next time Trips opens, it is tried again.
      }
    },
    /** Settles once the copies asked for so far are here. */
    settled: () => keeping,
  };
}
