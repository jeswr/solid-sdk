// AUTHORED-BY Claude Opus 5.6
// Trips and bookings that their owner lets other people read.
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { describe, expect, it, vi } from "vitest";
import {
  both,
  createTripsStore,
  includes,
  isTrusted,
  NOBODY,
  type Readers,
  type Trip,
  TripsPrivacyError,
  verifiedReaders,
  viewing,
  without,
} from "../src/index.js";

const root = "https://pod.example/";
const OWNER = `${root}profile/card#me`;
const BOB = "https://bob.example/card#me";
const CARA = "https://cara.example/card#me";
const only = (...people: string[]): Readers => ({ people, editors: [], link: false });
const anyone: Readers = { people: [], editors: [], link: true };
const doc = (id: string) => id.split("#")[0] as string;

it("compares who can read two documents", () => {
  expect(includes(only(BOB), NOBODY)).toBe(true);
  expect(includes(only(BOB), only(BOB, CARA))).toBe(false);
  expect(includes(only(BOB), anyone)).toBe(false);
  expect(includes(anyone, only(BOB))).toBe(true);
  expect(without(only(BOB, CARA), only(BOB))).toEqual(only(CARA));
  expect(without({ people: [BOB], editors: [], link: true }, only(BOB))).toEqual(anyone);
  expect(without({ people: [BOB], editors: [], link: true }, anyone)).toEqual(NOBODY);
  expect(both(only(BOB, CARA), only(CARA))).toEqual(only(CARA));
  expect(both(only(BOB), anyone)).toEqual(only(BOB));
  expect(both(anyone, only(BOB))).toEqual(only(BOB));
  expect(both({ people: [BOB], editors: [], link: true }, anyone)).toEqual({
    people: [BOB],
    editors: [],
    link: true,
  });
});

const trip: Trip = {
  id: "pending:one",
  name: "Lisbon",
  startDate: "2027-01-08",
  endDate: "2027-01-11",
  reservations: [],
};
async function setup(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ protocol, root });
  /** What the server's rules say, by document. An error stands for rules that can't be accepted. */
  const access = new Map<string, Readers | Error>();
  const readers = vi.fn(async (url: string) => {
    const now = access.get(url) ?? NOBODY;
    if (now instanceof Error) throw now;
    return now;
  });
  const folders = new Set<string>();
  const protect = vi.fn(async (url: string) => {
    if (folders.has(url)) throw new TripsPrivacyError("shared", "shared");
  });
  const open = async () => {
    const store = createTripsStore({
      storage,
      protect,
      readers,
      index: { register: async () => undefined, findAll: async () => new Map() },
    });
    await store.initialise();
    return store;
  };
  const store = await open();
  const booking = await store.addReservation({
    kind: "LodgingReservation",
    title: "Casa Azul",
    reservationNumber: "ABC123",
  });
  const saved = await store.saveTrip({ ...trip, reservations: [booking.id] });
  return { storage, access, readers, folders, store, open, booking, trip: saved };
}
const reason = (expected: string) => expect.objectContaining({ reason: expected });
const editable = new TripsPrivacyError("others can write", "shared");

describe("a trip that other people can read", () => {
  it("is saved, changed and deleted by its owner once they were shown who can read it", async () => {
    const { access, store, trip, booking } = await setup();
    access.set(doc(trip.id), only(BOB));
    access.set(doc(booking.id), only(BOB));
    const { trips, reservations } = await store.load();
    expect(store.readers(trip.id)).toEqual(only(BOB));
    expect(store.readers(booking.id)).toEqual(only(BOB));
    const renamed = await store.saveTrip({ ...(trips[0] as Trip), name: "Lisboa" });
    const [stay] = reservations as [(typeof reservations)[0]];
    const { id: _id, etag: _etag, origin: _origin, ...input } = stay;
    const changed = await store.updateReservation(stay, { ...input, title: "Casa Verde" });
    await store.removeReservation(changed);
    await store.deleteTrip(renamed);
    expect(await store.load()).toMatchObject({ trips: [], reservations: [] });
  });
  it("is not written to when someone can read it whom its owner was not shown", async () => {
    const { access, store, trip, booking } = await setup();
    access.set(doc(trip.id), only(BOB));
    await expect(store.saveTrip({ ...trip, name: "Lisboa" })).rejects.toEqual(reason("readers"));
    await expect(store.removeReservation(booking)).resolves.toBeUndefined();
    // The refusal is the moment it is shown, so the next try is the owner's answer.
    expect(store.readers(trip.id)).toEqual(only(BOB));
    access.set(doc(trip.id), only(BOB, CARA));
    await expect(store.deleteTrip(trip)).rejects.toEqual(reason("readers"));
    const saved = await store.saveTrip({ ...trip, name: "Lisboa" });
    // Fewer readers need no answer.
    access.set(doc(trip.id), NOBODY);
    await store.deleteTrip(saved);
  });
  it("is refused while someone else can write to it, or its rules can't be read", async () => {
    const { access, store, trip, booking } = await setup();
    for (const failure of [editable, new Error("no answer")]) {
      access.set(doc(trip.id), failure);
      access.set(doc(booking.id), failure);
      await store.load();
      expect(store.readers(trip.id)).toBeUndefined();
      await expect(store.saveTrip(trip)).rejects.toBe(failure);
      await expect(store.saveTrip(trip)).rejects.toBe(failure);
      await expect(store.deleteTrip(trip)).rejects.toBe(failure);
      await expect(store.removeReservation(booking)).rejects.toBe(failure);
    }
  });
  it("does not make up for a folder that is shared", async () => {
    const { access, folders, store, trip, booking } = await setup();
    access.set(doc(trip.id), only(BOB));
    await store.load();
    folders.add(`${root}trips/`);
    folders.add(`${root}trips/reservations/`);
    await expect(store.saveTrip(trip)).rejects.toEqual(reason("shared"));
    await expect(store.addReservation({ kind: "BusReservation" })).rejects.toEqual(
      reason("shared"),
    );
    await expect(store.removeReservation(booking)).rejects.toEqual(reason("shared"));
  });
  it("keeps a booking trusted while others can only read it, and not once they can write", async () => {
    const { access, open, storage, booking } = await setup();
    const loaded = async () => (await (await open()).load()).reservations.map(isTrusted);
    access.set(doc(booking.id), only(BOB));
    expect(await loaded()).toEqual([true]);
    access.set(doc(booking.id), anyone);
    expect(await loaded()).toEqual([true]);
    access.set(doc(booking.id), editable);
    expect(await loaded()).toEqual([false]);
    expect((await storage.head(doc(booking.id))).status).toBe(200);
  });
  it("is never trusted for being readable when its folder is shared", async () => {
    const { access, folders, open, booking } = await setup();
    access.set(doc(booking.id), only(BOB));
    folders.add(`${root}trips/reservations/`);
    const { reservations } = await (await open()).load();
    expect(reservations.map(isTrusted)).toEqual([false]);
  });
  it("looks again on request, and forgets what it can't tell", async () => {
    const { access, store, trip } = await setup();
    access.set(doc(trip.id), only(BOB));
    await store.look([trip.id]);
    expect(store.readers(trip.id)).toEqual(only(BOB));
    access.set(doc(trip.id), editable);
    await store.look([trip.id, "https://elsewhere.example/trips/x"]);
    expect(store.readers(trip.id)).toBeUndefined();
    expect(store.readers("https://elsewhere.example/trips/x")).toBeUndefined();
  });
});

describe("what was deleted and is put back", () => {
  const again = ({ etag: _etag, ...rest }: Trip): Trip => rest;
  it("gets the address it had, and starts owner-only", async () => {
    const { access, store, trip, booking } = await setup();
    access.set(doc(trip.id), only(BOB));
    await store.load();
    await store.deleteTrip(trip);
    await store.removeReservation(booking);
    access.clear();
    const back = await store.addReservation(
      { kind: "LodgingReservation", title: "Casa Azul" },
      booking.id,
    );
    expect(back.id).toBe(booking.id);
    expect((await store.saveTrip(again(trip))).id).toBe(trip.id);
    expect(store.readers(trip.id)).toEqual(NOBODY);
  });
  it("gets another address when its own is taken", async () => {
    const { store, trip, booking } = await setup();
    expect((await store.saveTrip(again(trip))).id).not.toBe(trip.id);
    expect((await store.addReservation({ kind: "BusReservation" }, booking.id)).id).not.toBe(
      booking.id,
    );
  });
  it("gets another address where the server chooses them", async () => {
    const { store, trip } = await setup("lws");
    await store.deleteTrip(trip);
    expect(await store.saveTrip(again(trip))).toMatchObject({ name: "Lisbon" });
  });
  it("is not made twice when nobody can tell whether the first was made", async () => {
    const { storage, store, trip } = await setup();
    await store.deleteTrip(trip);
    const create = vi.spyOn(storage, "create").mockRejectedValue(new Error("connection reset"));
    await expect(store.saveTrip(again(trip))).rejects.toThrow("connection reset");
    expect(create).toHaveBeenCalledOnce();
  });
});

describe("bookings that have left a trip", () => {
  it("lists those that someone can or may open, with the trips that have them", async () => {
    const { access, store, trip, booking } = await setup();
    const taxi = await store.addReservation({ kind: "BusReservation", title: "Taxi" });
    const train = await store.addReservation({ kind: "TrainReservation", title: "Train" });
    await store.addReservation({ kind: "TrainReservation", title: "Private" });
    const other = await store.saveTrip({
      ...trip,
      id: "pending:two",
      etag: undefined,
      reservations: [train.id],
    });
    access.set(doc(booking.id), only(BOB));
    access.set(doc(taxi.id), new Error("no answer"));
    access.set(doc(train.id), anyone);
    const found = await store.sharedElsewhere(trip);
    expect(found).toHaveLength(2);
    expect(found).toEqual(
      expect.arrayContaining([
        { url: doc(taxi.id), trips: [] },
        { url: doc(train.id), trips: [doc(other.id)] },
      ]),
    );
  });
  it("fails rather than leave some out", async () => {
    const { storage, store, trip } = await setup();
    const list = storage.list;
    vi.spyOn(storage, "list").mockImplementation(async (url, options) => {
      if (url.endsWith("reservations/")) throw new Error("no answer");
      return list(url, options);
    });
    await expect(store.sharedElsewhere(trip)).rejects.toThrow("listed");
  });
});

/** Answers with the rules given for one document, below an owner-only storage. */
async function served(rules: string, editable = false) {
  const url = `${root}trips/a.ttl`;
  const document = (body: string) =>
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>. ${body}`;
  const own = (target: string) =>
    `[] a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <${target}>; acl:default <${target}>; acl:mode acl:Read, acl:Write, acl:Control.`;
  const files = new Map([
    [root, ""],
    [`${root}trips/`, ""],
    [url, ""],
    [`${root}.acl`, document(own(root))],
    ...(rules ? [[`${url}.acl`, document(own(url) + rules)] as const] : []),
  ]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    const body = files.get(target);
    if (body === undefined) return new Response(null, { status: 404 });
    const links = target.endsWith(".acl")
      ? []
      : [
          `<${target}.acl>; rel="acl"`,
          ...(target.endsWith("/")
            ? ['<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"']
            : []),
          ...(target === root ? ['<http://www.w3.org/ns/pim/space#Storage>; rel="type"'] : []),
        ];
    return new Response(init?.method === "HEAD" ? null : body, {
      headers: {
        "content-type": "text/turtle",
        etag: '"1"',
        "wac-allow": 'user="read write append control",public=""',
        ...(links.length && { link: links.join(", ") }),
      },
    });
  };
  const storage = createSolidBackend({ fetch, root });
  return verifiedReaders(storage, OWNER, fetch, {
    accessModel: "wac",
    ...(editable && { editable: (at: string) => at === url }),
  })(url);
}
const grant = (who: string, modes = "acl:Read") =>
  `[] a acl:Authorization; ${who}; acl:accessTo <${root}trips/a.ttl>; acl:mode ${modes}.`;
const editor = (...people: string[]): Readers => ({ people, editors: people, link: false });
describe("people who may edit a trip", () => {
  it("are compared by what they can do, not only by whether they can read", () => {
    expect(includes(editor(BOB), only(BOB))).toBe(true);
    expect(includes(only(BOB), editor(BOB))).toBe(false);
    expect(includes(anyone, editor(BOB))).toBe(false);
    expect(without(editor(BOB, CARA), editor(BOB))).toEqual(editor(CARA));
    expect(without(editor(BOB), only(BOB))).toEqual(editor(BOB));
    expect(without(editor(BOB), anyone)).toEqual(editor(BOB));
    expect(both(editor(BOB, CARA), editor(BOB))).toEqual(editor(BOB));
    expect(both(editor(BOB), only(BOB))).toEqual(only(BOB));
    expect(viewing(editor(BOB))).toEqual(only(BOB));
  });
  it("don't stop its owner from saving it, once the owner was shown that they can edit", async () => {
    const { access, store, trip } = await setup();
    access.set(doc(trip.id), only(BOB));
    await store.look([trip.id]);
    access.set(doc(trip.id), editor(BOB));
    await expect(store.saveTrip(trip)).rejects.toEqual(reason("readers"));
    expect(store.readers(trip.id)).toEqual(editor(BOB));
    expect(await store.saveTrip(trip)).toMatchObject({ name: "Lisbon" });
  });
  it("may never write to a booking's own document", async () => {
    const { access, open, store, booking } = await setup();
    access.set(doc(booking.id), editor(BOB));
    await expect(store.removeReservation(booking)).rejects.toEqual(reason("shared"));
    const again = await open();
    expect((await again.load()).reservations.map(isTrusted)).toEqual([false]);
    expect(again.readers(booking.id)).toBeUndefined();
  });
  it("are told from the rules of a document that may have them", async () => {
    const may = (modes: string) => served(grant(`acl:agent <${BOB}>`, modes), true);
    expect(await may("acl:Read, acl:Write")).toEqual(editor(BOB));
    expect(await may("acl:Read, acl:Append, acl:Write")).toEqual(editor(BOB));
    expect(
      await served(
        grant(`acl:agent <${BOB}>`, "acl:Read, acl:Write") + grant(`acl:agent <${CARA}>`),
        true,
      ),
    ).toEqual({ people: [BOB, CARA], editors: [BOB], link: false });
    for (const rules of [
      grant(`acl:agent <${BOB}>`, "acl:Read, acl:Write, acl:Control"),
      grant(`acl:agent <${BOB}>`, "acl:Write"),
      grant("acl:agentClass foaf:Agent", "acl:Read, acl:Write"),
      grant("acl:agentClass acl:AuthenticatedAgent", "acl:Read, acl:Write"),
      grant("acl:agentGroup <https://pod.example/groups/a#it>", "acl:Read, acl:Write"),
      `${grant(`acl:agent <${BOB}>`, "acl:Read, acl:Write")} [] a acl:Authorization; acl:origin <https://app.example>; acl:accessTo <${root}trips/a.ttl>; acl:mode acl:Read, acl:Write.`,
    ])
      await expect(served(rules, true)).rejects.toBeInstanceOf(TripsPrivacyError);
  });
});
describe("who can read a document, by its access rules", () => {
  it.each([
    ["nobody, by inheritance", "", NOBODY],
    ["named people", grant(`acl:agent <${CARA}>, <${BOB}>`), only(BOB, CARA)],
    ["anyone", grant("acl:agentClass foaf:Agent"), anyone],
    [
      "both",
      grant("acl:agentClass foaf:Agent") + grant(`acl:agent <${BOB}>`),
      { people: [BOB], editors: [], link: true },
    ],
  ])("says %s", async (_name, rules, expected) => {
    expect(await served(rules)).toEqual(expected);
  });
  it.each([
    ["a person who can write", grant(`acl:agent <${BOB}>`, "acl:Read, acl:Write")],
    ["a person who can add", grant(`acl:agent <${BOB}>`, "acl:Append")],
    ["a person who can share", grant(`acl:agent <${BOB}>`, "acl:Read, acl:Control")],
    [
      "a writer beside a reader",
      grant(`acl:agent <${BOB}>`) + grant(`acl:agent <${CARA}>`, "acl:Write"),
    ],
    ["a group", grant("acl:agentGroup <https://pod.example/groups/a#it>")],
    ["anyone signed in", grant("acl:agentClass acl:AuthenticatedAgent")],
    ["an unknown rule", grant(`acl:agent <${BOB}>`, "<https://example.org/Mode>")],
  ])("refuses %s", async (_name, rules) => {
    await expect(served(rules)).rejects.toBeInstanceOf(TripsPrivacyError);
  });
});
