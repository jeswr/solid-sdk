// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  createTripsStore,
  MAX_TICKET_BYTES,
  type ReservationInput,
  sameDetails,
  serializeReservation,
  TripsPrivacyError,
  ticketBlob,
  ticketName,
} from "../src/index.js";

const root = "https://pod.example/";
const folder = `${root}trips/tickets/`;
const PDF = "%PDF-1.7 boarding pass";
const file = (body: Body = PDF, name = "Boarding pass.pdf", type = "text/html") =>
  new File([body], name, { type });
type Body = string | Uint8Array<ArrayBuffer>;
const flight: ReservationInput = { kind: "FlightReservation", title: "To Lisbon" };
async function fixture() {
  const original = createMemoryStorage({ protocol: "solid", root });
  const storage = { ...original };
  const protect = vi.fn(async (_url: string, _folder: boolean, _created: boolean) => {});
  const index = { register: vi.fn(async () => undefined), findAll: vi.fn(async () => new Map()) };
  const store = createTripsStore({ storage, protect, index });
  await store.initialise();
  return { store, storage, original, protect };
}
const gone = () => new StorageError("not-found", { status: 404, method: "HEAD", url: root });

describe("a ticket's file", () => {
  it("is what its first bytes say, whatever type and name it came with", async () => {
    for (const [body, type] of [
      [PDF, "application/pdf"],
      [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), "image/png"],
      [Uint8Array.of(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"],
      ["RIFF1234WEBPVP8", "image/webp"],
    ] as const)
      expect((await ticketBlob(file(body))).type).toBe(type);
    for (const body of ["<html>", "RIFF1234WAVE", "GIF89a"])
      await expect(ticketBlob(file(body))).rejects.toMatchObject({ reason: "type" });
  });
  it("is neither empty nor over the limit", async () => {
    await expect(ticketBlob(file(""))).rejects.toMatchObject({ reason: "size" });
    const large = new Uint8Array(MAX_TICKET_BYTES + 1);
    await expect(ticketBlob(file(large))).rejects.toMatchObject({ reason: "size" });
  });
  it("is called what its file is called, without the ending", () => {
    expect(ticketName("Boarding\n pass.pdf")).toBe("Boarding pass");
    expect(ticketName(".pdf")).toBe("Ticket");
    expect(ticketName("x".repeat(300))).toHaveLength(200);
  });
});
describe("a booking's tickets", () => {
  it("are read back in their order, and changed with the booking", async () => {
    const { store } = await fixture();
    const tickets = Array.from({ length: 10 }, (_, at) => ({
      name: `Seat ${at}`,
      url: `${folder}${9 - at}.pdf`,
    }));
    const added = await store.addReservation({ ...flight, tickets });
    expect(added.tickets).toEqual(tickets);
    const [loaded] = (await store.load()).reservations;
    if (!loaded) throw new Error("no booking");
    expect(loaded.tickets).toEqual(tickets);
    expect((await store.updateReservation(loaded, flight)).tickets).toBeUndefined();
  });
  it("can be shared and edited immediately after an upload with the address written first", async () => {
    const { store } = await fixture();
    const tickets = [
      { url: `${folder}seat.pdf`, name: "Seat" },
      { url: `${folder}bags.pdf`, name: "Bags" },
    ];
    const added = await store.addReservation({ ...flight, tickets });
    await store.prepareBookingShare(added);
    expect(sameDetails(added, { ...added, tickets: [...tickets].reverse() })).toBe(false);
    for (const patch of [{ name: "Other" }, { url: `${folder}other.pdf` }])
      expect(
        sameDetails(added, { ...added, tickets: tickets.map((file) => ({ ...file, ...patch })) }),
      ).toBe(false);
    const cleared = await store.updateReservation(added, { ...flight, tickets: [] });
    expect(sameDetails(cleared, { ...cleared, tickets: [] })).toBe(true);
    expect(cleared.tickets).toBeUndefined();
  });
  it("are at most ten, each with a name", async () => {
    const url = `${root}booking`;
    const ticket = { name: "One", url: `${folder}one.pdf` };
    await expect(async () =>
      serializeReservation(url, { ...flight, tickets: Array(11).fill(ticket) }),
    ).rejects.toThrow(TypeError);
    for (const name of ["", " One", "x".repeat(201)])
      await expect(async () =>
        serializeReservation(url, { ...flight, tickets: [{ ...ticket, name }] }),
      ).rejects.toThrow(TypeError);
  });
  it("without a name are called a ticket, and without a file are left out", async () => {
    const { store, original } = await fixture();
    await original.create(
      `${root}trips/reservations/`,
      `@prefix s: <http://schema.org/>.
       <#it> a s:FlightReservation; s:reservedTicket <#a>, <#b>.
       <#a> a s:Ticket; s:ticketToken <../tickets/a.pdf>. <#b> a s:Ticket; s:name "B".`,
      { name: "other", contentType: "text/turtle" },
    );
    expect((await store.load()).reservations[0]?.tickets).toEqual([
      { name: "Ticket", url: `${folder}a.pdf` },
    ]);
  });
});
describe("keeping a ticket", () => {
  it("makes a folder of its own once, and the file owner-only before anything is in it", async () => {
    const { store, storage, original, protect } = await fixture();
    protect.mockClear();
    const write = vi.spyOn(storage, "write");
    const one = await store.addTicket(file());
    expect(one.name).toBe("Boarding pass");
    expect(store.ownsTicket(one.url)).toBe(true);
    expect(protect.mock.calls).toEqual([
      [`${root}trips/`, true, false],
      [folder, true, true],
      [one.url, false, true],
    ]);
    expect(write.mock.invocationCallOrder[0]).toBeGreaterThan(
      protect.mock.invocationCallOrder[2] as number,
    );
    expect((await original.read(one.url)).contentType).toBe("application/pdf");
    const kept = await store.readTicket(one.url);
    expect([kept.type, await kept.text()]).toEqual(["application/pdf", PDF]);
    protect.mockClear();
    const two = await store.addTicket(new Blob([PDF]));
    expect(two.name).toBe("Ticket");
    expect(two.url).not.toBe(one.url);
    expect(protect.mock.calls[1]).toEqual([folder, true, false]);
  });
  it("refuses a folder that is shared, and leaves nothing of a file it can't keep private", async () => {
    const { store, storage, original, protect } = await fixture();
    await store.addTicket(file());
    const create = vi.spyOn(storage, "create");
    protect.mockImplementation(async (url) => {
      if (url === folder) throw new TripsPrivacyError("shared", "shared");
    });
    await expect(store.addTicket(file())).rejects.toThrow(TripsPrivacyError);
    expect(create).not.toHaveBeenCalled();
    protect.mockImplementation(async (_url, isFolder) => {
      if (!isFolder) throw new TripsPrivacyError("no", "unestablished");
    });
    await expect(store.addTicket(file())).rejects.toThrow(TripsPrivacyError);
    expect((await original.list(folder)).items).toHaveLength(1);
  });
  it("gives up when the server puts it elsewhere, fills it first or gives no version", async () => {
    const { store, storage, original } = await fixture();
    await store.addTicket(file());
    storage.create = async (_container, _body, options) =>
      original.create(`${folder}`, "%PDF-other", { ...options, name: "taken.pdf" });
    await expect(store.addTicket(file())).rejects.toThrow("no longer empty");
    storage.create = async (container, body, options) => ({
      ...(await original.create(container, body, options)),
      url: `${folder}deep/one.pdf`,
      etagSource: "none" as never,
    });
    await expect(store.addTicket(file())).rejects.toThrow("another place for this");
    storage.create = original.create;
    storage.read = async (url, options) =>
      Object.assign(await original.read(url, options), { etag: null });
    await expect(store.addTicket(file())).rejects.toThrow("version");
  });
  it("gives up when the folder is put elsewhere", async () => {
    const { store, storage, original } = await fixture();
    storage.create = (container, body, options) =>
      original.create(container, body, { ...options, name: "tickets-2" });
    await expect(store.addTicket(file())).rejects.toThrow("another place for tickets");
  });
  it("asks for no address outside the folder", async () => {
    const { store, storage } = await fixture();
    const read = vi.spyOn(storage, "read");
    const remove = vi.spyOn(storage, "delete");
    const others = [folder, `${folder}a/b.pdf`, `${root}trips/one`, "https://other.example/a.pdf"];
    for (const url of others) await expect(store.readTicket(url)).rejects.toThrow(TypeError);
    expect(await store.removeUnusedTickets(others)).toEqual(others);
    expect(read).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
describe("removing tickets", () => {
  it("deletes only the files that no booking names", async () => {
    const { store, original } = await fixture();
    const used = await store.addTicket(file());
    const spare = await store.addTicket(file());
    await store.addReservation({ ...flight, tickets: [used] });
    const never = `${folder}never.pdf`;
    expect(await store.removeUnusedTickets([used.url, spare.url, never])).toEqual([
      used.url,
      spare.url,
      never,
    ]);
    expect((await original.list(folder)).items.map(({ url }) => url)).toEqual([used.url]);
  });
  it("deletes none while a booking can't be read, and minds none that has gone", async () => {
    const { store, storage, original } = await fixture();
    const spare = await store.addTicket(file());
    const booking = await store.addReservation(flight);
    const fail = (error: Error) => {
      storage.read = async (url, options) => {
        if (booking.id.startsWith(url)) throw error;
        return original.read(url, options);
      };
    };
    fail(new Error("no connection"));
    expect(await store.removeUnusedTickets([spare.url])).toEqual([]);
    expect((await original.list(folder)).items).toHaveLength(1);
    fail(gone());
    expect(await store.removeUnusedTickets([spare.url])).toEqual([spare.url]);
  });
  it("leaves one for later that has no version or can't be deleted", async () => {
    const { store, storage, original } = await fixture();
    const spare = await store.addTicket(file());
    storage.head = async (url, options) =>
      Object.assign(await original.head(url, options), { etag: null });
    expect(await store.removeUnusedTickets([spare.url])).toEqual([]);
    storage.head = original.head;
    storage.delete = async () => {
      throw new Error("no connection");
    };
    expect(await store.removeUnusedTickets([spare.url])).toEqual([]);
  });
});

describe("private ticket lists", () => {
  const lists = `${root}trips/ticket-lists/`;
  it("keeps names and addresses out of every shareable booking, even after an edit", async () => {
    const { store, original } = await fixture();
    const first = await store.addTicket(file());
    const second = await store.addTicket(file(PDF, "Quiet coach.pdf"));
    const added = await store.addReservation({ ...flight, tickets: [first] });
    const url = added.id.split("#")[0] as string;
    const check = async (wanted: (typeof first)[]) => {
      const body = await (await original.read(url)).text();
      expect(body).not.toContain("reservedTicket");
      expect(body).not.toContain("ticketToken");
      for (const ticket of [first, second]) {
        expect(body).not.toContain(ticket.name);
        expect(body).not.toContain(ticket.url);
      }
      expect((await store.load()).reservations[0]?.tickets).toEqual(wanted);
      expect((await original.list(lists)).items).toHaveLength(1);
    };
    await check([first]);
    const changed = await store.updateReservation(added, { ...flight, tickets: [second] });
    await check([second]);
    await store.removeReservation(changed);
    expect((await original.list(lists)).items).toHaveLength(0);
  });
  it("keeps the previous version if the booking cannot be changed", async () => {
    const { store, storage, original } = await fixture();
    const first = await store.addTicket(file());
    const added = await store.addReservation({ ...flight, tickets: [first] });
    const url = added.id.split("#")[0] as string;
    storage.write = async (at, body, options) => {
      if (url === at) throw new StorageError("forbidden", { status: 403, method: "PUT", url });
      return original.write(at, body, options);
    };
    await expect(
      store.updateReservation(added, { ...flight, tickets: [{ ...first, name: "Elsewhere" }] }),
    ).rejects.toMatchObject({ status: 403 });
    expect((await store.load()).reservations[0]?.tickets).toEqual([first]);
    expect((await original.list(lists)).items).toHaveLength(1);
  });
  it("verifies a private destination before writing any names and stops if a list cannot be checked", async () => {
    const { store, protect, original } = await fixture();
    const ticket = await store.addTicket(file());
    protect.mockImplementation(async (url) => {
      if (url.startsWith(lists) && url !== lists) throw new TripsPrivacyError("no", "shared");
    });
    await expect(store.addReservation({ ...flight, tickets: [ticket] })).rejects.toThrow(
      TripsPrivacyError,
    );
    expect((await original.list(lists)).items).toHaveLength(0);
    protect.mockResolvedValue();
    const added = await store.addReservation({ ...flight, tickets: [ticket] });
    const before = await store.load();
    protect.mockImplementation(async (url) => {
      if (url === lists) throw new TripsPrivacyError("no", "shared");
    });
    await expect(store.updateReservation(added, flight)).rejects.toThrow(TripsPrivacyError);
    expect(await store.load(before)).toMatchObject({
      outdated: true,
      reservations: [{ tickets: [ticket] }],
    });
    expect(await store.removeUnusedTickets([ticket.url])).toEqual([]);
    expect(await (await store.readTicket(ticket.url)).text()).toBe(PDF);
  });
});

it("refuses to use a ticket list that belongs to a different booking or is no longer readable", async () => {
  const { store, original, storage } = await fixture();
  const ticket = await store.addTicket(file());
  const booking = await store.addReservation({ ...flight, tickets: [ticket] });
  const parent = `${root}trips/ticket-lists/`;
  const [list] = (await original.list(parent)).items;
  if (!list) throw new Error("Missing private list");
  storage.read = async (url, options) => {
    if (url === list.url) throw new Error("connection lost");
    return original.read(url, options);
  };
  await expect(store.removeReservation(booking)).rejects.toThrow("connection lost");
  storage.read = original.read;
  const wrong = await serializeReservation(`${root}another`, { ...flight, tickets: [ticket] });
  await original.write(list.url, wrong, {
    ifMatch: (await original.head(list.url)).etag as string,
    contentType: "text/turtle",
  });
  await expect(store.removeReservation(booking)).rejects.toThrow("changed");
  expect(await store.removeUnusedTickets([ticket.url])).toEqual([]);
  expect((await original.list(parent)).items).toHaveLength(1);
});

it("requires a private ticket list at its exact, empty address and the version of that file", async () => {
  const { store, storage, original } = await fixture();
  const tickets = [await store.addTicket(file())];
  const book = () => store.addReservation({ ...flight, tickets });
  const parent = `${root}trips/ticket-lists/`;
  storage.create = (container, body, options) =>
    original.create(
      container,
      body,
      options?.name === "ticket-lists" ? { ...options, name: "lists2" } : options,
    );
  await expect(book()).rejects.toThrow("another place");
  storage.create = (container, body, options) =>
    original.create(
      container,
      body,
      container === parent ? { contentType: "text/turtle", name: "other.ttl" } : options,
    );
  await expect(book()).rejects.toThrow("another address");
  storage.create = async (...args) => ({
    ...(await original.create(...args)),
    etagSource: "none" as never,
  });
  storage.read = async (url, options) => {
    const read = await original.read(url, options);
    return url.startsWith(parent) ? Object.assign(read, { etag: null }) : read;
  };
  await expect(book()).rejects.toThrow("changed");
  storage.read = original.read;
  storage.write = async (url, body, options) => ({
    ...(await original.write(url, body, options)),
    etagSource: "none" as never,
  });
  const added = await book();
  expect((await store.load()).reservations).toEqual([expect.objectContaining({ tickets })]);
  expect(added.etag).toBeNull();
});

it("moves tickets written by an older Trips into a private list before sharing the booking", async () => {
  const { store, original } = await fixture();
  const ticket = await store.addTicket(file());
  const url = `${root}trips/reservations/older.ttl`;
  const body = await serializeReservation(url, { ...flight, tickets: [ticket] });
  await original.create(`${root}trips/reservations/`, body, {
    exactUrl: url,
    contentType: "text/turtle",
  });
  const [before] = (await store.load()).reservations;
  if (!before) throw new Error("Missing booking");
  await expect(
    store.prepareBookingShare({ ...before, title: "A different booking" }),
  ).rejects.toThrow("changed");
  await store.prepareBookingShare(before);
  const now = await original.read(url);
  expect(await now.text()).not.toContain(ticket.name);
  expect((await store.load()).reservations).toMatchObject([{ ...flight, tickets: [ticket] }]);
  await store.prepareBookingShare(before);
  expect((await original.head(url)).etag).toEqual(now.etag);
  await expect(store.prepareBookingShare({ ...before, id: `${root}other#it` })).rejects.toThrow();
});

it("blocks sharing an incomplete or unversioned older document and leaves extra data alone", async () => {
  const { store, storage, original } = await fixture();
  const url = `${root}trips/reservations/old.ttl`;
  const ticket = await store.addTicket(file());
  const body = await serializeReservation(url, {
    ...flight,
    tickets: [ticket],
    modified: "2025-04-03T09:40:00.000Z",
  });
  await original.create(`${root}trips/reservations/`, body, {
    exactUrl: url,
    contentType: "text/turtle",
  });
  const [booking] = (await store.load()).reservations;
  if (!booking) throw new Error("Expected the booking to be readable");
  for (const etag of [null, 'W/"1"']) {
    storage.read = async (at, options) => ({ ...(await original.read(at, options)), etag });
    await expect(store.prepareBookingShare(booking)).rejects.toThrow("changed");
  }
  storage.read = original.read;
  const write = async (text: string) =>
    original.write(url, text, {
      contentType: "text/turtle",
      ifMatch: (await original.head(url)).etag as string,
    });
  const extra = await serializeReservation(`${root}trips/reservations/foreign.ttl`, flight);
  for (const text of [body + extra, extra, ""]) {
    await write(text);
    await expect(store.prepareBookingShare(booking)).rejects.toThrow("changed");
    expect(await (await original.read(url)).text()).toEqual(text);
  }
  await expect(store.removeReservation(booking)).rejects.toThrow("changed");
  await write(body);
  await store.prepareBookingShare(booking);
  expect((await store.load()).reservations[0]).toMatchObject({
    modified: booking.modified,
    tickets: [ticket],
  });
});
it("compensates only its own new booking with its private ticket list", async () => {
  const { store, original } = await fixture();
  const saved = await store.addReservation({ ...flight, tickets: [await store.addTicket(file())] });
  await expect(
    store.deleteReservation({ ...saved, id: `${root}trips/reservations/deeper/r#it` }),
  ).rejects.toThrow("changed");
  await store.deleteReservation(saved);
  expect((await original.list(`${root}trips/ticket-lists/`)).items).toHaveLength(0);
});

it("keeps tickets on a server which assigns names from a hint", async () => {
  const storage = createMemoryStorage({ protocol: "lws", root });
  const store = createTripsStore({
    storage,
    protect: async () => {},
    index: { register: async () => {}, findAll: async () => new Map() },
  });
  await store.initialise();
  const ticket = await store.addTicket(file());
  const saved = await store.addReservation({ ...flight, tickets: [ticket] });
  expect((await store.load()).reservations[0]).toMatchObject({ id: saved.id, tickets: [ticket] });
});
it("does not make a second file when replaying a creation at a taken address", async () => {
  const { store } = await fixture();
  const trip = {
    name: "Paris",
    startDate: "2027-06-01",
    endDate: "2027-06-04",
    id: `${root}trips/only.ttl#it`,
    reservations: [],
  };
  const booking = `${root}trips/reservations/first.ttl#it`;
  await store.saveTrip(trip, { exact: true });
  await store.addReservation(flight, booking, { exact: true });
  await expect(store.saveTrip(trip, { exact: true })).rejects.toMatchObject({ status: 412 });
  await expect(store.addReservation(flight, booking, { exact: true })).rejects.toMatchObject({
    status: 412,
  });
  const after = await store.load();
  expect(after.trips).toHaveLength(1);
  expect(after.reservations).toHaveLength(1);
});

it("retires a spare when a different booking has no tickets at all", async () => {
  const { store, original } = await fixture();
  const ticket = await store.addTicket(file());
  await store.addReservation(flight);
  expect(await store.removeUnusedTickets([ticket.url])).toEqual([ticket.url]);
  await expect(original.head(ticket.url)).rejects.toMatchObject({ code: "not-found" });
});

it("uses another address only if a conflict means the server chooses the name and the first is absent", async () => {
  const { store, storage, original } = await fixture();
  const id = `${root}trips/reservations/first.ttl#it`;
  const create = () => store.addReservation(flight, id, { exact: true });
  const conflict = new StorageError("conflict", { url: id, method: "PUT", status: 409 });
  storage.create = (at, body, options) =>
    options?.exactUrl ? Promise.reject(conflict) : original.create(at, body, options);
  expect((await create()).id).not.toEqual(id);
  await original.create(`${root}trips/reservations/`, null, {
    exactUrl: id.split("#")[0] as string,
    contentType: "text/turtle",
  });
  await expect(create()).rejects.toBe(conflict);
});
