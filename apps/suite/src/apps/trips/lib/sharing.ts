// AUTHORED-BY Claude Opus 5.6
/**
 * Sharing a trip with the people travelling. A trip and each of its bookings are documents of
 * their own, so each has access rules of its own. Other people can only ever view them: Trips
 * trusts what is in them because nobody but their owner can write there.
 */
import {
  includes,
  NOBODY,
  type Readers,
  type Reservation,
  type Trip,
  type TripsStore,
  tripBookings,
  without,
} from "@jeswr/solid-trips";
import { DependentSharingAdapter } from "@/shell/share/dependent-adapter";
import { ShareError, type SharingAdapter, type SharingState } from "@/shell/share/types";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];
const documentOf = (id: string) => id.split("#")[0] as string;
const childOf = (folder: string, url: string) =>
  url !== folder && !url.endsWith("/") && new URL(".", url).href === folder;
const signal = () => new AbortController().signal;

/** What there is to say about who can open a trip and what is on it. */
export interface TripSharing {
  /** Who else can open the trip. Undefined when that isn't known, or when they may change it. */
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
  const own = reservations.filter(
    (item) => trip.reservations.includes(item.id) && store.owns(item),
  );
  const known = own.filter((item) => store.readers(item.id));
  const readersOf = (id: string) => store.readers(id) ?? NOBODY;
  return {
    readers,
    own,
    missing: known.filter((item) => !includes(readersOf(item.id), readers ?? NOBODY)),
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
      (item) => !item.id.startsWith("pending:") && !store.owns(item),
    ),
  };
}

/** Changes who can view one document, for changes to a trip that have to change that too. */
export interface TripAccess {
  /** Let these people view it, besides those who can already. */
  give(url: string, readers: Readers): Promise<void>;
  /** Take away what these people have, and nobody else's. */
  take(url: string, readers: Readers): Promise<void>;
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
      for (const webId of readers.people)
        if (!people.some((person) => person.webId === webId))
          await files.setPerson(url, webId, "viewer");
      if (readers.link && general.mode === "restricted")
        await files.setGeneral(url, { mode: "link", role: "viewer" });
    },
    async take(url, readers) {
      const files = adapter();
      const { people, general } = await files.load(url, signal());
      for (const { webId, role } of people)
        if (role !== "owner" && readers.people.includes(webId))
          await files.setPerson(url, webId, null, { narrowOnly: true });
      if (readers.link && general.mode !== "restricted")
        await files.setGeneral(url, { mode: "restricted" }, { narrowOnly: true });
    },
  };
}

/**
 * The Share dialog's view of a trip. Everyone the trip is shared with can view the bookings that
 * the dialog lists. Taking someone's access away also covers bookings that have left the trip,
 * unless another trip that this person can open has them.
 */
export class TripSharingAdapter extends DependentSharingAdapter {
  /** Bookings off the trip whose access couldn't be confirmed, by the change that left them. */
  private readonly unsettled = new Map<string, number>();
  constructor(
    session: Session & { storageUrl: string },
    private readonly trip: Pick<Trip, "id">,
    bookings: readonly Reservation[],
    private readonly store: Pick<TripsStore, "sharedElsewhere">,
    private readonly files: SharingAdapter = new VerifiedWacSharingAdapter(session),
  ) {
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
    if (role !== null && role !== "viewer") throw new ShareError("unsupported");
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
