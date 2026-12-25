// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Bookings inside a trip's own document, where people who may edit the trip add them.
import { parseRdf } from "@jeswr/fetch-rdf";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it } from "vitest";
import {
  changeSharedTrip,
  createTripsStore,
  isTrusted,
  NotATripError,
  newInlineId,
  parseTrip,
  type Reservation,
  readSharedTrip,
  SharedTripChangedError,
  serializeTrip,
  type Trip,
} from "../src/index.js";

const root = "https://alice.example/";
const url = `${root}trips/lisbon.ttl`;
const id = `${url}#it`;
const train: Reservation = {
  id: `${url}#booking-1`,
  kind: "TrainReservation",
  number: "IC 1",
  from: "Porto",
  to: "Lisbon",
  start: "2027-01-08T09:00:00+00:00",
  provider: "CP",
  underName: "Bob",
  trust: "unverified",
};
const base: Trip = {
  id,
  name: "Lisbon",
  startDate: "2027-01-08",
  endDate: "2027-01-11",
  reservations: [train.id],
  inline: [train],
};
const parsed = async (turtle: string) =>
  parseTrip(id, await parseRdf(turtle, "text/turtle", { baseIRI: url }));

it("are kept with the trip, each with parts of its own, and never trusted", async () => {
  const second: Reservation = {
    ...train,
    id: newInlineId(id),
    number: "IC 2",
    trust: "verified",
    origin: "manual",
  };
  expect(second.id.startsWith(`${url}#booking-`)).toBe(true);
  const read = await parsed(
    await serializeTrip({
      ...base,
      reservations: [train.id, second.id],
      inline: [train, second],
    }),
  );
  expect(read?.inline).toHaveLength(2);
  expect(read?.inline).toEqual(
    expect.arrayContaining([
      expect.objectContaining(train),
      expect.objectContaining({ id: second.id, number: "IC 2", trust: "unverified" }),
    ]),
  );
  expect(read?.inline?.some((item) => isTrusted(item) || item.origin)).toBe(false);
});
it("are only those that the trip names, and go when it no longer does", async () => {
  const read = await parsed(await serializeTrip({ ...base, reservations: [] }));
  expect(read).toMatchObject({ reservations: [] });
  expect(read?.inline).toBeUndefined();
  const more = `${await serializeTrip(base)}
<${url}#other> a <http://schema.org/BusReservation>.
<${train.id}> a <http://schema.org/BusReservation>.`;
  expect((await parsed(more))?.inline).toHaveLength(1);
});
it("can be saved again when another app left out the seconds", async () => {
  const turtle = (await serializeTrip(base)).replace("09:00:00+00:00", "09:00+00:00");
  const read = (await parsed(turtle)) as Trip;
  const again = await parsed(await serializeTrip(read));
  expect(again?.inline?.[0]?.start).toBe("2027-01-08T09:00:00+00:00");
});
it("can't be written into another document", () => {
  const other = { ...train, id: `${root}trips/york.ttl#booking-1` };
  expect(() => serializeTrip({ ...base, reservations: [other.id], inline: [other] })).toThrow(
    "another document",
  );
});
it("are read with the owner's trips and stay through the owner's saves", async () => {
  const storage = createMemoryStorage({ protocol: "solid", root });
  const store = createTripsStore({
    storage,
    protect: async () => undefined,
    index: { register: async () => undefined, findAll: async () => new Map() },
  });
  await store.initialise();
  const saved = await store.saveTrip({ ...base, id: "pending:a", reservations: [], inline: [] });
  const inside = { ...train, id: newInlineId(saved.id) };
  await store.saveTrip({ ...saved, reservations: [inside.id], inline: [inside] });
  const first = await store.load();
  expect(first.reservations).toEqual([expect.objectContaining({ id: inside.id, number: "IC 1" })]);
  expect(first.notice).toEqual({ skipped: 0, capped: false });
  await store.saveTrip({ ...(first.trips[0] as Trip), name: "Lisboa" });
  const second = await store.load(first);
  expect(second.trips[0]?.name).toBe("Lisboa");
  expect(second.reservations).toHaveLength(1);
  expect(store.owns(second.reservations[0] as Reservation)).toBe(false);
  // Its address is taken, so the copy gets another, and so does what is inside it.
  const { etag: _etag, ...rest } = second.trips[0] as Trip;
  const copy = await store.saveTrip(rest);
  expect(copy.id).not.toBe(rest.id);
  expect(copy.reservations).toEqual([`${copy.id.split("#")[0]}#${inside.id.split("#")[1]}`]);
  expect(copy.inline).toHaveLength(1);
});

/** A pod that lets this reader change the trip, unless told otherwise. */
async function pod(options: { allow?: string; etag?: string | null; put?: () => number } = {}) {
  const { allow = 'user="read write append"', etag, put = () => 205 } = options;
  let body = await serializeTrip({ ...base, notes: "n".repeat(12_000) });
  let version = 1;
  const puts: string[] = [];
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    if (init?.method === "PUT") {
      const status = put();
      puts.push(new Headers(init.headers).get("if-match") ?? "");
      if (status < 300) body = String(init.body);
      version++;
      return new Response(null, { status });
    }
    return new Response(body, {
      headers: {
        "content-type": "text/turtle",
        ...(allow && { "wac-allow": allow }),
        ...(etag !== null && { etag: etag ?? `"${version}"` }),
      },
    });
  };
  return { fetch, puts, read: () => parsed(body) };
}
it("are shown to whoever the trip is shared with, who learns whether they may change it", async () => {
  const mine = await pod();
  const shared = await readSharedTrip(mine.fetch, url);
  expect(shared).toMatchObject({ elsewhere: 0, unread: [], editable: true });
  expect(shared.bookings).toEqual([expect.objectContaining({ id: train.id, trust: "unverified" })]);
  for (const allow of ['user="read"', ""])
    expect((await readSharedTrip((await pod({ allow })).fetch, url)).editable).toBe(false);
});
it("a change by an editor keeps the whole of what is in the pod", async () => {
  const mine = await pod();
  await changeSharedTrip(mine.fetch, url, (now) => ({ ...now, name: "Lisboa" }));
  const now = await mine.read();
  expect(now).toMatchObject({ name: "Lisboa", reservations: [train.id] });
  expect(now?.notes).toHaveLength(12_000);
  expect(now?.inline).toHaveLength(1);
  expect(mine.puts).toEqual(['"1"']);
  await changeSharedTrip(mine.fetch, url, (now) => now, new AbortController().signal);
  expect(mine.puts).toHaveLength(1);
});
it("a change is made again on the newer trip once, and then given up", async () => {
  const answers = [412, 205];
  const once = await pod({ put: () => answers.shift() as number });
  await changeSharedTrip(
    once.fetch,
    url,
    (now) => ({ ...now, name: "Lisboa" }),
    new AbortController().signal,
  );
  expect(once.puts).toEqual(['"1"', '"2"']);
  const never = await pod({ put: () => 412 });
  const change = (now: Trip) => ({ ...now, name: "Lisboa" });
  await expect(changeSharedTrip(never.fetch, url, change)).rejects.toBeInstanceOf(
    SharedTripChangedError,
  );
  expect(never.puts).toHaveLength(2);
});
it("a change that is refused, or can't be made safely, is an error", async () => {
  const change = (now: Trip) => ({ ...now, name: "Lisboa" });
  const refused = await pod({ put: () => 403 });
  await expect(changeSharedTrip(refused.fetch, url, change)).rejects.toMatchObject({ status: 403 });
  for (const etag of [null, 'W/"1"']) {
    const unsafe = await pod({ etag });
    await expect(changeSharedTrip(unsafe.fetch, url, change)).rejects.toThrow("version");
    expect(unsafe.puts).toEqual([]);
  }
  const other: typeof globalThis.fetch = async () =>
    new Response("<#a> <#b> <#c>.", { headers: { "content-type": "text/turtle", etag: '"1"' } });
  await expect(changeSharedTrip(other, url, change)).rejects.toBeInstanceOf(NotATripError);
});

it("leaves private ticket names and addresses out of bookings inside a trip", async () => {
  const ticket = { name: "Business class", url: `${root}trips/tickets/seat.pdf` };
  const body = await serializeTrip({ ...base, inline: [{ ...train, tickets: [ticket] }] });
  expect(body).not.toContain(ticket.name);
  expect(body).not.toContain(ticket.url);
  expect((await parsed(body))?.inline?.[0]?.tickets).toBeUndefined();
});

it("requires fresh write permission and a strong version on every editor save", async () => {
  for (const allow of ['user="read"', ""]) {
    const mine = await pod({ allow });
    await expect(
      changeSharedTrip(mine.fetch, url, (now) => ({ ...now, notes: "Private draft" })),
    ).rejects.toMatchObject({ status: 403 });
    expect(mine.puts).toHaveLength(0);
  }
  for (const etag of ["*", "not-a-version"]) {
    const mine = await pod({ etag });
    await expect(
      changeSharedTrip(mine.fetch, url, (now) => ({ ...now, name: "New" })),
    ).rejects.toThrow("version");
    expect(mine.puts).toHaveLength(0);
  }
});

it("keeps the last readable trip when an editor's change would exceed the document limit", async () => {
  const mine = await pod();
  await expect(
    changeSharedTrip(mine.fetch, url, (now) => ({ ...now, notes: "旅".repeat(180_000) })),
  ).rejects.toThrow("512 KiB");
  expect(mine.puts).toEqual([]);
  expect((await mine.read())?.notes).toHaveLength(12_000);
});

it("also applies the read limit to the number of statements an editor can save", async () => {
  const mine = await pod();
  const reservations = Array.from({ length: 10_000 }, (_, i) => "https://a.test/" + i);
  await expect(
    changeSharedTrip(mine.fetch, url, (now) => ({ ...now, reservations })),
  ).rejects.toThrow("10,000 statements");
  expect(mine.puts).toEqual([]);
});
