// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DriveClient, DriveError, type DriveItem } from "../src/apps/drive/lib/client/client";
import { driveListingsKey } from "../src/apps/drive/state/listings-key";
import {
  isUnreachable,
  keepListings,
  listingsOf,
  MAX_LISTINGS_CHARS,
  SavedListings,
} from "../src/apps/drive/state/saved-listings";

const POD = "https://alice.example/";
const DRIVE = `${POD}drive/`;
const scope = { webId: `${POD}profile#me`, storageUrl: POD };
const KEY = driveListingsKey(scope.webId, POD);
const note: DriveItem = {
  url: `${DRIVE}notes.md`,
  name: "notes.md",
  kind: "file",
  contentType: "text/markdown",
  size: 12,
  modified: new Date("2026-12-01T10:00:00Z"),
  etag: '"v1"',
  verifyHeaders: () => undefined,
};
const trip: DriveItem = { url: `${DRIVE}Trip/`, name: "Trip", kind: "folder" };
const budget: DriveItem = {
  url: `${POD}sheets/budget/`,
  name: "Budget",
  kind: "folder",
  workbook: true,
};
const list = vi.fn<DriveClient["list"]>();
const client = { list } as unknown as DriveClient;
const online = (value: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T09:00:00Z") });
  localStorage.clear();
  list.mockResolvedValue([note, trip, budget]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  list.mockReset();
});

/** What another visit finds on the device. */
async function visited(): Promise<SavedListings> {
  const first = new SavedListings(scope, localStorage);
  first.root = DRIVE;
  await first.reading(client, { opened: true }).list(DRIVE);
  first.flush();
  return new SavedListings(scope, localStorage);
}

describe("Drive's saved listings", () => {
  it("show a folder offline as it was, without what a write would need", async () => {
    const later = await visited();
    online(false);
    list.mockRejectedValue(new TypeError("Failed to fetch"));
    const items = await later.reading(client).list(DRIVE);
    const { etag: _etag, verifyHeaders: _verify, ...shown } = note;
    expect(items).toEqual([shown, trip, budget]);
    expect(later.savedAt(items)).toEqual(new Date("2026-12-24T09:00:00Z"));
    expect(later.root).toBe(DRIVE);
    expect(later.find(note.url)?.name).toBe("notes.md");
    expect(later.find(trip.url)?.name).toBe("Trip");
    expect(later.find(`${DRIVE}other`)).toBeUndefined();
    // A folder never read here still says it couldn't be.
    await expect(later.reading(client).list(trip.url)).rejects.toThrow("Failed to fetch");
  });

  it("never stand in while there is a connection, nor for an answer of the storage", async () => {
    const later = await visited();
    online(true);
    list.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(later.reading(client).list(DRIVE)).rejects.toThrow("Failed to fetch");
    online(false);
    const refused = new DriveError("failed", 503, DRIVE);
    list.mockRejectedValue(refused);
    await expect(later.reading(client).list(DRIVE)).rejects.toBe(refused);
    expect(isUnreachable(refused)).toBe(false);
  });

  it.each([
    401, 403, 404, 410,
  ])("are forgotten, with what was inside, after a %d", async (status) => {
    const later = await visited();
    const reading = later.reading(client);
    await reading.list(trip.url);
    list.mockRejectedValue(new DriveError("forbidden", status, DRIVE));
    await expect(reading.list(DRIVE)).rejects.toBeInstanceOf(DriveError);
    later.flush();
    expect(localStorage.getItem(KEY)).not.toContain("notes.md");
    online(false);
    list.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(reading.list(trip.url)).rejects.toThrow("Failed to fetch");
    // Asking again about a folder that isn't kept changes nothing.
    list.mockRejectedValue(new DriveError("not-found", 404, DRIVE));
    await expect(reading.list(DRIVE)).rejects.toBeInstanceOf(DriveError);
  });

  // The names in a deleted or renamed folder stayed on the device until the person signed out.
  it("forget a folder that left its parent's listing, and keep the others", async () => {
    const later = await visited();
    const reading = later.reading(client);
    const inside = `${trip.url}Day%201/`;
    list.mockResolvedValueOnce([{ ...note, url: `${trip.url}visa.pdf`, name: "visa.pdf" }]);
    await reading.list(trip.url);
    list.mockResolvedValueOnce([{ ...note, url: `${inside}hotel.pdf`, name: "hotel.pdf" }]);
    await reading.list(inside);
    list.mockResolvedValueOnce([{ ...note, url: `${budget.url}rows.ttl`, name: "rows.ttl" }]);
    await reading.list(budget.url);
    // Read again with the folder still in it: nothing is lost.
    await reading.list(DRIVE);
    later.flush();
    expect(localStorage.getItem(KEY)).toContain("hotel.pdf");
    list.mockResolvedValueOnce([note, budget]);
    await reading.list(DRIVE);
    later.flush();
    const saved = localStorage.getItem(KEY);
    expect(saved).not.toContain("visa.pdf");
    expect(saved).not.toContain("hotel.pdf");
    expect(saved).toContain("notes.md");
    expect(saved).toContain("rows.ttl");
    // Nor does a folder that is refused take the others along.
    list.mockRejectedValueOnce(new DriveError("forbidden", 403, budget.url));
    await expect(reading.list(budget.url)).rejects.toBeInstanceOf(DriveError);
    later.flush();
    expect(localStorage.getItem(KEY)).not.toContain("rows.ttl");
    expect(localStorage.getItem(KEY)).toContain("notes.md");
    online(false);
    list.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(reading.list(trip.url)).rejects.toThrow("Failed to fetch");
  });

  it("are not kept for another person's folder, or a reading that was given up", async () => {
    const listings = new SavedListings(scope, localStorage);
    await listings.reading(client).list("https://bob.example/shared/");
    listings.flush();
    expect(localStorage.getItem(KEY)).toBeNull();
    const later = await visited();
    online(false);
    list.mockRejectedValue(new TypeError("aborted"));
    const signal = AbortSignal.abort();
    await expect(later.reading(client).list(DRIVE, { signal })).rejects.toThrow("aborted");
  });

  it("follow Settings > Offline", async () => {
    const listings = new SavedListings(scope, localStorage, null);
    listings.root = DRIVE;
    await listings.reading(client).list(DRIVE);
    listings.flush();
    // Not known yet: nothing is written.
    expect(localStorage.getItem(KEY)).toBeNull();
    listings.setEnabled(true);
    expect(localStorage.getItem(KEY)).toContain("notes.md");
    listings.setEnabled(false);
    expect(localStorage.getItem(KEY)).toBeNull();
    listings.root = DRIVE;
    expect(listings.root).toBeUndefined();
    await listings.reading(client).list(DRIVE);
    expect(listings.find(note.url)).toBeUndefined();
    listings.flush();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("are written once for many folders, and never after signing out", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    const listings = new SavedListings(scope, localStorage);
    for (const name of ["a", "b", "c"]) await listings.reading(client).list(`${DRIVE}${name}/`);
    expect(set).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(set).toHaveBeenCalledTimes(1);
    await listings.reading(client).list(DRIVE);
    listings.close();
    vi.runAllTimers();
    await listings.reading(client).list(trip.url);
    vi.runAllTimers();
    listings.flush();
    expect(set).toHaveBeenCalledTimes(1);
    const other = new SavedListings({ ...scope, active: () => false }, localStorage);
    await other.reading(client).list(DRIVE);
    other.flush();
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("leave out what doesn't fit, last the folders the person opened", async () => {
    const listings = new SavedListings(scope, localStorage);
    await listings.reading(client, { opened: true }).list(DRIVE);
    list.mockResolvedValue([{ ...note, name: "x".repeat(MAX_LISTINGS_CHARS / 2) }]);
    vi.advanceTimersByTime(10);
    for (const name of ["old", "new"]) {
      vi.advanceTimersByTime(10);
      await listings.reading(client).list(`${DRIVE}${name}/`);
    }
    listings.flush();
    const saved = localStorage.getItem(KEY) as string;
    expect(saved.length).toBeLessThan(MAX_LISTINGS_CHARS + 100);
    expect(saved).toContain("notes.md");
    expect(saved).toContain(`${DRIVE}new/`);
    expect(saved).not.toContain(`${DRIVE}old/`);
  });

  it("do without a device that is full, blocked or holds something else", async () => {
    localStorage.setItem(KEY, '{"folders":[{"url":1}]}');
    const listings = new SavedListings(scope, localStorage);
    expect(listings.root).toBeUndefined();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Quota");
    });
    await listings.reading(client).list(DRIVE);
    listings.flush();
    expect(localStorage.getItem(KEY)).toBeNull();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    await listings.reading(client).list(DRIVE);
    expect(() => listings.flush()).not.toThrow();
    expect(() => listings.setEnabled(false)).not.toThrow();
  });

  it("belong to the account's own client", async () => {
    const listings = new SavedListings(scope, localStorage);
    keepListings(client, listings);
    expect(listingsOf(client)).toBe(listings);
    const other = { list } as unknown as DriveClient;
    expect(listingsOf(other).reading(other)).toBe(other);
  });
});
