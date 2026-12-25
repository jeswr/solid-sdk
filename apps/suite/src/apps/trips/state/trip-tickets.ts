// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** The tickets of one account while Trips is open: adding, opening and tidying up after them. */
import type { TicketFile, TripSnapshot, TripsStore } from "@jeswr/solid-trips";
import { unreachable } from "../lib/data/saved";
import {
  namedTickets,
  neededTickets,
  pendingTicket,
  type spareTickets,
  type TicketCopies,
  type TicketUploads,
} from "../lib/data/tickets";

export interface TripTickets {
  /** A new file can be kept here until the booking reaches the pod. */
  canWait?: boolean;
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
  uploads?: TicketUploads | undefined;
  offline?: boolean;
  /** Whether new copies are made. */
  keep: boolean;
  /** Absent where no file is deleted, as while saved trips are shown. */
  spare?: ReturnType<typeof spareTickets> | undefined;
  now?: () => Date;
}
export function createTripTickets({
  store,
  copies,
  keep,
  spare,
  uploads,
  offline,
  now = () => new Date(),
}: Parts) {
  let named = new Set<string>();
  let last: Shown | undefined;
  let keeping = Promise.resolve();
  const read = (url: string) => store.readTicket(url);
  const tickets: TripTickets = {
    canWait: !!uploads && keep,
    owns: (ticket) => (!!uploads && pendingTicket(ticket)) || store.ownsTicket(ticket.url),
    async add(file) {
      if (offline && uploads && keep) return uploads.add(file);
      try {
        const ticket = await store.addTicket(file);
        // Until a booking with it is saved, nothing names it.
        spare?.note([ticket.url], now().getTime());
        return ticket;
      } catch (cause) {
        if (uploads && keep && unreachable(cause)) return uploads.add(file);
        throw cause;
      }
    },
    async open(ticket) {
      const { url } = ticket;
      if (uploads && pendingTicket(ticket)) return uploads.open(url);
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
