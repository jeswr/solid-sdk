// AUTHORED-BY Claude Opus 5.6
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  createTripsStore,
  MAX_TICKET_BYTES,
  type ReservationInput,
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
