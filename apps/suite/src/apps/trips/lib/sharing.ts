// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * Sharing a trip with the people travelling. A trip and each of its bookings are documents of
 * their own, so each has access rules of its own. Named people may be let to edit the trip's own
 * document. Everyone else can only ever view it, and nobody but the owner can write to a booking's
 * document: Trips trusts what is in them for that reason.
 *
 * Someone who may edit a trip can change which bookings it names. So once a trip has editors, or
 * when it gets its first, a booking being named by it is no reason to share that booking. Changing
 * who can open the trip then reaches only the bookings that someone who can open the trip can open
 * already, and those that the owner added on this page. Each of the others is named to the owner,
 * who presses to share it.
 */
import {
  both,
  isTripsDocument as childOf,
  includes,
  isInline,
  NOBODY,
  type Readers,
  type Reservation,
  type Trip,
  type TripsStore,
  tripBookings,
  viewing,
  without,
} from "@jeswr/solid-trips";
import { DependentSharingAdapter } from "@/shell/share/dependent-adapter";
import { ShareError, type SharingAdapter, type SharingState } from "@/shell/share/types";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];
const documentOf = (id: string) => id.split("#")[0] as string;
const signal = () => new AbortController().signal;

/** What there is to say about who can open a trip and what is on it. */
export interface TripSharing {
  /** Who else can open the trip. Undefined when that can't be told for certain. */
  readers: Readers | undefined;
  /** The bookings that are shared with the trip: those Trips keeps. */
  own: Reservation[];
  /** Those of `own` that someone who can open the trip can't open. */
  missing: Reservation[];
  /** Those of `own` that someone can open who can open no trip they are on. */
  astray: Reservation[];
  /** Those of `own` of which it isn't known who can open them. */
  unknown: Reservation[];
  /** Bookings on the trip that Mail or another app keeps. Sharing a trip never shares them. */
  elsewhere: Reservation[];
}
export function sharingOf(
  trip: Trip,
  trips: readonly Trip[],
  reservations: readonly Reservation[],
  store: Pick<TripsStore, "owns" | "readers">,
): TripSharing {
  const readers = store.readers(trip.id);
  /** Everyone who can open the trip, for its bookings: an editor of it only views those. */
  const viewers = viewing(readers ?? NOBODY);
  const own = reservations.filter(
    (item) => trip.reservations.includes(item.id) && store.owns(item),
  );
  const known = own.filter((item) => store.readers(item.id));
  const readersOf = (id: string) => store.readers(id) ?? NOBODY;
  return {
    readers,
    own,
    missing: known.filter((item) => !includes(readersOf(item.id), viewers)),
    astray: readers
      ? known.filter((item) => {
          let left = readersOf(item.id);
          for (const other of trips)
            if (other.reservations.includes(item.id)) left = without(left, readersOf(other.id));
          return !includes(NOBODY, left);
        })
      : [],
    unknown: own.filter((item) => !store.readers(item.id)),
    elsewhere: tripBookings(trip, reservations).filter(
      (item) => !item.id.startsWith("pending:") && !store.owns(item) && !isInline(trip.id, item.id),
    ),
  };
}

/**
 * Which bookings a change to who can open the trip shares too, by the rule at the top.
 * `added` are those that the owner put on it on this page.
 */
export function sharedWithTrip(
  { own, readers }: Pick<TripSharing, "own" | "readers">,
  store: Pick<TripsStore, "readers">,
  added: (id: string) => boolean = () => false,
): Reservation[] {
  if (readers && !readers.editors.length) return own;
  return own.filter(
    ({ id }) =>
      added(id) ||
      (!!readers && !includes(NOBODY, both(readers, viewing(store.readers(id) ?? NOBODY)))),
  );
}

/** Changes who can view one document, for changes to a trip that have to change that too. */
export interface TripAccess {
  /** Restore named editors on a trip only. Bookings and public links stay view-only. */
  give(url: string, readers: Readers): Promise<void>;
  /** Return only the booking grants removed here, for undo. */
  take(url: string, readers: Readers): Promise<Readers>;
}
export function tripAccess(session: Session, given?: SharingAdapter): TripAccess {
  let made = given;
  // Made when first needed: most visits change no access.
  const adapter = () => {
    made ??= new VerifiedWacSharingAdapter(session);
    return made;
  };
  return {
    async give(url, readers) {
      const files = adapter();
      const { people, general } = await files.load(url, signal());
      const trip = childOf(new URL("trips/", session.storageUrl).href, url);
      for (const webId of readers.people) {
        const role = trip && readers.editors.includes(webId) ? "editor" : "viewer";
        const before = people.find((person) => person.webId === webId);
        if (!before || (role === "editor" && before.role === "viewer"))
          await files.setPerson(url, webId, role);
      }
      if (readers.link && general.mode === "restricted")
        await files.setGeneral(url, { mode: "link", role: "viewer" });
    },
    async take(url, readers) {
      const files = adapter();
      const { people, general } = await files.load(url, signal());
      const removed: string[] = [];
      for (const { webId, role } of people)
        if (role !== "owner" && readers.people.includes(webId)) {
          await files.setPerson(url, webId, null, { narrowOnly: true });
          removed.push(webId);
        }
      const link = readers.link && general.mode !== "restricted";
      if (link) await files.setGeneral(url, { mode: "restricted" }, { narrowOnly: true });
      return { people: removed, editors: [], link };
    },
  };
}

/** Whether someone besides the owner who can open `target` can open `dependent` too. */
const openToReaderOf = (target: SharingState, dependent: SharingState) => {
  const readers = target.people.filter(({ role }) => role !== "owner");
  return dependent.general.mode === "restricted"
    ? readers.some(({ webId }) => dependent.people.some((person) => person.webId === webId))
    : readers.length > 0 || target.general.mode !== "restricted";
};
/**
 * The Share dialog's view of a trip. Everyone the trip is shared with can view the bookings that
 * the dialog lists, and a person can be let to edit the trip itself, by the rule at the top. Taking someone's access away also covers bookings that have left the trip,
 * unless another trip that this person can open has them.
 */
export class TripSharingAdapter extends DependentSharingAdapter {
  readonly supportsGeneralEditor = false;
  /** Bookings off the trip whose access couldn't be confirmed, by the change that left them. */
  private readonly unsettled = new Map<string, number>();
  constructor(
    session: Session & { storageUrl: string },
    private readonly trip: Pick<Trip, "id">,
    bookings: readonly Reservation[],
    private readonly store: Pick<TripsStore, "sharedElsewhere" | "prepareBookingShare">,
    private readonly files: SharingAdapter = new VerifiedWacSharingAdapter(session),
    /** Whether the owner put this booking on the trip on this page. */
    added: (id: string, tripId: string) => boolean = () => false,
    /** The list the owner saw when the dialog opened. Other bookings are for removal only. */
    listed: readonly Reservation[] = bookings,
  ) {
    const shown = new Set(listed.map((item) => documentOf(item.id)));
    const records = new Map(bookings.map((item) => [documentOf(item.id), item]));
    const addedHere = new Set(
      bookings.flatMap(({ id }) => (added(id, trip.id) ? [documentOf(id)] : [])),
    );
    const folder = new URL("trips/", session.storageUrl).href;
    const kept = new URL("reservations/", folder).href;
    super(
      {
        target: documentOf(trip.id),
        dependents: bookings.map(({ id }) => documentOf(id)),
        storage: session.storageUrl,
        targetAllowed: (url) => childOf(folder, url),
        dependentAllowed: (url) => childOf(kept, url),
        noun: "Booking",
        mayWiden: async (url, { target, next, dependent }) => {
          if (!shown.has(url)) return false;
          const item = records.get(url) as Reservation;
          if (
            [...target.people, ...next.people].some(({ role }) => role === "editor") &&
            !(addedHere.has(url) && added(item.id, trip.id)) &&
            !openToReaderOf(target, dependent)
          )
            return false;
          await store.prepareBookingShare(item);
          return true;
        },
      },
      files,
    );
  }
  override async load(url: string, signal: AbortSignal): Promise<SharingState> {
    const state = await super.load(url, signal);
    if (!this.unsettled.size) return state;
    const warning =
      "Couldn't confirm that access to bookings that have left this trip was removed. Look at trips/reservations in Drive.";
    return {
      ...state,
      updateWarning: [state.updateWarning, warning].filter(Boolean).join(" "),
    };
  }
  override async setPerson(...change: Parameters<DependentSharingAdapter["setPerson"]>) {
    const [, webId, role] = change;
    if (role !== null && role !== "viewer" && role !== "editor")
      throw new ShareError("unsupported");
    await super.setPerson(...change);
    if (role === null)
      await this.withdraw(
        webId,
        (state) => state.people.some((person) => person.webId === webId),
        (url) => this.files.setPerson(url, webId, null, { narrowOnly: true }),
      );
  }
  override async setGeneral(...change: Parameters<DependentSharingAdapter["setGeneral"]>) {
    const [, general] = change;
    if (general.role !== undefined && general.role !== "viewer")
      throw new ShareError("unsupported");
    await super.setGeneral(...change);
    if (general.mode === "restricted")
      await this.withdraw(
        "general",
        (state) => state.general.mode !== "restricted",
        (url) => this.files.setGeneral(url, { mode: "restricted" }, { narrowOnly: true }),
      );
  }
  private async withdraw(
    key: string,
    held: (state: SharingState) => boolean,
    remove: (url: string) => Promise<void>,
  ) {
    const holds = async (url: string) => held(await this.files.load(url, signal()));
    let left = 0;
    try {
      for (const { url, trips } of await this.store.sharedElsewhere(this.trip)) {
        try {
          if (!(await holds(url))) continue;
          // A trip that can't be read is no reason to leave access in place.
          const others = trips.map((other) => holds(other).catch(() => false));
          if ((await Promise.all(others)).includes(true)) continue;
          await remove(url);
          if (await holds(url)) left++;
        } catch {
          left++;
        }
      }
    } catch {
      // Not even which bookings to look at.
      left++;
    }
    if (left) this.unsettled.set(key, left);
    else this.unsettled.delete(key);
  }
}
