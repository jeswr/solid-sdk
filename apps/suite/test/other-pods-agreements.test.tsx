// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { OpenSharedLink } from "../src/components/open-shared-link";
import {
  AGREEMENTS_PREFIX,
  agreedAddresses,
  canKeep,
  hasAgreed,
  keepAgreement,
  LONGEST_ADDRESS,
  LONGEST_LIST,
  MOST_ADDRESSES,
  MOST_ITEMS,
  nameAgreement,
  onAgreementsChange,
  readAgreements,
  withdrawAgreement,
} from "../src/lib/other-pods/agreements";
import { sharedTransport } from "../src/lib/other-pods/transport";
import { clearCopiedKeys, purgeDeviceKeys } from "../src/lib/session/device-storage";
import type { PodSession } from "../src/lib/session/pod-session";

type Solid = Extract<PodSession, { mode: "solid" }>;
const TRIP = "https://alice.example/trips/walk/trip.ttl";
const BOOKING = "https://alice.example/trips/walk/flight.ttl";
const item = (url = TRIP, kind = "trip") => ({ url, kind });
const bob = { webId: "https://bob.example/#me", storageUrl: "https://bob.example/" };
const keyFor = ({ webId, storageUrl }: typeof bob) =>
  `${AGREEMENTS_PREFIX}${JSON.stringify([webId, storageUrl])}`;
const account = (who = bob) => ({ id: `solid:${who.webId}`, kind: "solid" as const, ...who });

/**
 * One page of one account. As in pod-auth, a grant without a gesture needs `agreedBefore`, covers
 * the exact address, or what is inside a folder, and is shared until its last holder lets go.
 */
function page(who = bob) {
  const holders = new Map<string, number>();
  const sent: { url: string; as: string | undefined }[] = [];
  const live = { active: true };
  const covered = (url: string) =>
    [...holders.keys()].some((at) => (at.endsWith("/") ? url.startsWith(at) : url === at));
  const grantResource = vi.fn(async (url: string, options?: { agreedBefore?: boolean }) => {
    if (!live.active) throw new Error("Sign in to continue");
    if (!options?.agreedBefore && !pressing) throw new Error("no-user-activation");
    holders.set(url, (holders.get(url) ?? 0) + 1);
    return {
      revoke: () => {
        const left = (holders.get(url) as number) - 1;
        if (left) holders.set(url, left);
        else holders.delete(url);
      },
    };
  });
  const session = {
    mode: "solid",
    ...who,
    active: () => live.active,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      const as = live.active && covered(url) ? who.webId : undefined;
      sent.push({ url, as });
      return new Response(null, { status: as ? 200 : 401 });
    }),
    publicFetch: vi.fn(),
    grantResource,
  } as unknown as Solid;
  const get = async (url: string, input: RequestInfo = url) => {
    await sharedTransport(session)(input);
    return sent.at(-1)?.as;
  };
  return { session, sent, live, get, grantResource, holders };
}
let pressing = false;
/** The person presses the button that names these addresses. */
async function press(
  session: Solid,
  addresses: readonly string[],
  of: { url: string; kind: string } | null = item(),
) {
  const opened = vi.fn();
  const view = render(
    h(OpenSharedLink, {
      grant: session.grantResource as NonNullable<Solid["grantResource"]>,
      addresses,
      kind: "trip",
      ...(of ? { keep: { session, item: of } } : {}),
      onGranted: opened,
    }),
  );
  pressing = true;
  fireEvent.click(screen.getByRole("button", { name: "Open with your account" }));
  pressing = false;
  await vi.waitFor(() =>
    expect(
      opened.mock.calls.length + (view.container.querySelector("[role=alert]") ? 1 : 0),
    ).toBeGreaterThan(0),
  );
  const words = view.container.textContent;
  view.unmount();
  return words;
}
const stored = (who = bob) => JSON.parse(localStorage.getItem(keyFor(who)) ?? "[]");
const told = (key: string | null) => dispatchEvent(new StorageEvent("storage", { key }));
const blocked = () => {
  throw new DOMException("blocked", "SecurityError");
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("no request carries the account without a standing agreement", () => {
  it("sends nothing as the reader before a press, and after one also in the next page", async () => {
    const first = page();
    expect(await first.get(TRIP)).toBeUndefined();
    expect(first.grantResource).not.toHaveBeenCalled();
    expect(await press(first.session, [TRIP, BOOKING])).toContain(
      "This device remembers that until you sign out.",
    );
    expect(await first.get(TRIP)).toBe(bob.webId);
    const reloaded = page();
    expect(await reloaded.get(TRIP)).toBe(bob.webId);
    expect(await reloaded.get(BOOKING, new Request(BOOKING))).toBe(bob.webId);
    expect(reloaded.grantResource.mock.calls).toEqual([
      [TRIP, { agreedBefore: true }],
      [BOOKING, { agreedBefore: true }],
    ]);
    // Asked for once in a page, however many read it.
    await Promise.all([reloaded.get(TRIP), reloaded.get(TRIP)]);
    expect(reloaded.grantResource).toHaveBeenCalledTimes(2);
    const at = page();
    await Promise.all([at.get(TRIP), at.get(TRIP)]);
    expect(at.grantResource).toHaveBeenCalledOnce();
    expect(at.sent.every(({ as }) => as === bob.webId)).toBe(true);
  });

  it("covers the exact address only", async () => {
    await press(page().session, [TRIP]);
    const next = page();
    for (const url of [
      BOOKING,
      "https://alice.example/trips/walk/",
      `${TRIP}/x`,
      `${TRIP}?a=b`,
      TRIP.replace("trip.ttl", "TRIP.ttl"),
      TRIP.replace("alice.example", "alice.example.evil.example"),
      TRIP.replace("https", "http"),
    ])
      expect(await next.get(url), url).toBeUndefined();
    expect(next.grantResource).not.toHaveBeenCalled();
  });

  it("belongs to one account", async () => {
    await press(page().session, [TRIP]);
    for (const who of [
      { ...bob, webId: "https://bob.example/#other" },
      { ...bob, storageUrl: "https://bob.example/second/" },
    ]) {
      const other = page(who);
      expect(await other.get(TRIP)).toBeUndefined();
      expect(other.grantResource).not.toHaveBeenCalled();
      expect(hasAgreed(other.session, TRIP)).toBe(false);
    }
  });

  it("ends before a withdrawal returns, for this page and for another tab's next request", async () => {
    const here = page();
    await press(here.session, [TRIP, BOOKING]);
    const elsewhere = page();
    await elsewhere.get(TRIP);
    withdrawAgreement(bob, TRIP);
    for (const at of [here, elsewhere]) {
      expect(at.holders.size).toBe(0);
      expect(await at.get(TRIP)).toBeUndefined();
      expect(await at.get(BOOKING)).toBeUndefined();
    }
    expect(localStorage.getItem(keyFor(bob))).toBeNull();
  });

  it.each([
    ["withdrawn", keyFor(bob)],
    ["cleared", null],
  ])("lets go when another tab's list was %s", async (_how, key) => {
    const here = page();
    await press(here.session, [TRIP]);
    localStorage.clear();
    told("something else");
    expect(here.holders.size).toBe(1);
    told(key);
    expect(here.holders.size).toBe(0);
  });

  it("reads the list before each request, also when no tab said that it changed", async () => {
    const here = page();
    await press(here.session, [TRIP]);
    localStorage.clear();
    expect(await here.get(TRIP)).toBeUndefined();
  });

  it("gives back a permission that arrives after the withdrawal", async () => {
    await press(page().session, [TRIP]);
    const next = page();
    const reading = next.get(TRIP);
    withdrawAgreement(bob, TRIP);
    expect(await reading).toBeUndefined();
    expect(next.holders.size).toBe(0);
  });

  it("is deleted when its account signs out, whoever else is signed in, and by clearing copies", async () => {
    const other = { ...bob, storageUrl: "https://bob.example/second/" };
    const [here, second] = [page(), page(other)];
    await press(here.session, [TRIP]);
    await press(second.session, [TRIP]);
    purgeDeviceKeys(account(), [account(other)]);
    here.live.active = false;
    expect(localStorage.getItem(keyFor(bob))).toBeNull();
    expect(await here.get(TRIP)).toBeUndefined();
    expect(await page().get(TRIP)).toBeUndefined();
    expect(await second.get(TRIP)).toBe(bob.webId);
    clearCopiedKeys(["https://someone.example/#me"]);
    expect(await second.get(TRIP)).toBe(bob.webId);
    clearCopiedKeys([bob.webId]);
    expect(second.holders.size).toBe(0);
    expect(await second.get(TRIP)).toBeUndefined();
    await press(second.session, [TRIP]);
    purgeDeviceKeys();
    expect(localStorage.length).toBe(0);
    expect(second.holders.size).toBe(0);
  });

  it("writes nothing back for an account that signed out while it opened", async () => {
    const here = page();
    here.live.active = false;
    keepAgreement(here.session, item(), new Map([[TRIP, { revoke: vi.fn() }]]));
    expect(localStorage.length).toBe(0);
  });

  it("asks again when the account can't be allowed there now", async () => {
    await press(page().session, [TRIP]);
    const next = page();
    next.grantResource.mockRejectedValueOnce(new TypeError("offline"));
    expect(await next.get(TRIP)).toBeUndefined();
    expect(await next.get(TRIP)).toBe(bob.webId);
  });

  it("asks nothing of an address that a link may not lead to", async () => {
    const inside = "https://192.168.0.1/a.ttl";
    localStorage.setItem(
      keyFor(bob),
      JSON.stringify([{ url: inside, kind: "file", addresses: [inside], agreed: 1 }]),
    );
    const here = page();
    expect(hasAgreed(here.session, inside)).toBe(true);
    await here.get(inside);
    expect(here.grantResource).not.toHaveBeenCalled();
  });

  it("is not used by a session that can't be asked", async () => {
    await press(page().session, [TRIP]);
    const { grantResource: _, ...session } = page().session;
    expect(sharedTransport(session as Solid)).toBe(session.fetch);
    const demo = { ...session, mode: "demo" } as unknown as PodSession;
    expect(hasAgreed(demo, TRIP)).toBe(false);
    expect(agreedAddresses(demo, TRIP)).toEqual([]);
  });
});

describe("what is kept", () => {
  it("asks again for a folder, and keeps nothing else of the same press", async () => {
    const here = page();
    const folder = "https://alice.example/trips/walk/";
    expect(await press(here.session, [TRIP, folder])).toContain("After that you are asked again.");
    expect(localStorage.length).toBe(0);
    expect(await here.get(BOOKING)).toBe(bob.webId);
    // Forgetting an item in that folder ends what the folder's agreement allowed.
    withdrawAgreement(bob, BOOKING);
    expect(await here.get(BOOKING)).toBeUndefined();
    expect(await page().get(TRIP)).toBeUndefined();
  });

  it("adds to an item what is agreed to later, and names it once it has opened", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
    const here = page();
    nameAgreement(bob, TRIP, "Walk");
    expect(localStorage.length).toBe(0);
    await press(here.session, [TRIP]);
    nameAgreement(bob, TRIP, "Island\u202e walk");
    const written = vi.spyOn(Storage.prototype, "setItem");
    nameAgreement(bob, TRIP, "Island walk");
    nameAgreement(bob, TRIP, " ");
    expect(written).not.toHaveBeenCalled();
    vi.setSystemTime(2000);
    await press(here.session, [BOOKING]);
    expect(stored()).toEqual([
      {
        url: TRIP,
        kind: "trip",
        name: "Island walk",
        addresses: [TRIP, BOOKING],
        agreed: expect.any(Number),
      },
    ]);
    expect(stored()[0].agreed).toBeGreaterThanOrEqual(2000);
    expect(agreedAddresses(here.session, TRIP)).toEqual([TRIP, BOOKING]);
    expect(agreedAddresses(here.session, BOOKING)).toEqual([]);
    // Another item keeps its own name and agreement.
    const other = "https://alice.example/trips/other/trip.ttl";
    await press(here.session, [other], item(other));
    nameAgreement(bob, TRIP, "Coast walk");
    expect(readAgreements(bob).map(({ name }) => name)).toEqual([undefined, "Coast walk"]);
    withdrawAgreement(bob, TRIP);
    expect(await here.get(other)).toBe(bob.webId);
    expect(await here.get(BOOKING)).toBeUndefined();
  });

  it("stores no more than addresses, a name, a kind and a time", async () => {
    await press(page().session, [TRIP]);
    expect(Object.keys(stored()[0]).sort()).toEqual(["addresses", "agreed", "kind", "url"]);
  });

  it("keeps nothing that isn't an exact address on the item's own site", () => {
    const at = (addresses: string[], of = item()) => canKeep(of, addresses);
    expect(at([TRIP, BOOKING])).toBe(true);
    for (const address of [
      "https://alice.example/",
      "https://alice.example/trips/",
      "https://elsewhere.example/a.ttl",
      `${TRIP}?a`,
      `${TRIP}#a`,
      "https://me@alice.example/a.ttl",
      "https://:pw@alice.example/a.ttl",
      "https://ALICE.example/a.ttl",
      "ftp://alice.example/a.ttl",
      "not an address",
      `https://alice.example/${"a".repeat(LONGEST_ADDRESS)}`,
    ])
      expect(at([TRIP, address]), address).toBe(false);
    expect(at([])).toBe(false);
    expect(at([TRIP], item("https://alice.example/trips/"))).toBe(false);
    expect(at([TRIP], item(TRIP, "calendar"))).toBe(false);
    const many = (count: number, length = 1) =>
      Array.from({ length: count }, (_, i) => `https://alice.example/${"a".repeat(length)}${i}`);
    expect(at(many(MOST_ADDRESSES))).toBe(true);
    expect(at(many(MOST_ADDRESSES + 1))).toBe(false);
    expect(at(many(20, 1500))).toBe(false);
  });

  it("keeps the newest items, and lets go of one that is dropped", async () => {
    const here = page();
    const at = (i: number, length = 1) => `https://alice.example/${"a".repeat(length)}${i}.ttl`;
    const allow = (i: number, length?: number) => {
      const url = at(i, length);
      const revoke = vi.fn();
      keepAgreement(here.session, item(url, "file"), new Map([[url, { revoke }]]));
      return revoke;
    };
    const oldest = allow(0);
    for (let i = 1; i < MOST_ITEMS; i++) allow(i);
    expect(oldest).not.toHaveBeenCalled();
    allow(MOST_ITEMS);
    expect(readAgreements(bob)).toHaveLength(MOST_ITEMS);
    expect(readAgreements(bob)[0]?.url).toBe(at(MOST_ITEMS));
    expect(oldest).toHaveBeenCalledOnce();
    for (let i = 0; i < MOST_ITEMS; i++) allow(i, 1900);
    expect(localStorage.getItem(keyFor(bob))?.length).toBeLessThanOrEqual(LONGEST_LIST);
    expect(readAgreements(bob).length).toBeGreaterThan(20);
    expect(readAgreements(bob)[0]?.url).toBe(at(MOST_ITEMS - 1, 1900));
  });
});

describe("a list that can't be trusted", () => {
  const good = { url: TRIP, kind: "trip", addresses: [TRIP], agreed: 1 };
  it("ignores every entry that breaks a rule, and all of anything else", () => {
    const name = `Walk\u202e ${"x".repeat(200)}`;
    localStorage.setItem(
      keyFor(bob),
      JSON.stringify([
        { ...good, name },
        { ...good, addresses: [TRIP, BOOKING] },
        null,
        "x",
        { ...good, url: "javascript:alert(1)" },
        { ...good, url: 4 },
        { ...good, url: BOOKING, kind: "folder" },
        { ...good, url: BOOKING, addresses: TRIP },
        { ...good, url: BOOKING, addresses: [BOOKING, "https://alice.example/"] },
        { ...good, url: BOOKING, addresses: [4] },
        { ...good, url: BOOKING, agreed: "today" },
        { ...good, url: BOOKING, name: 4, token: "x" },
      ]),
    );
    const [first, second, ...rest] = readAgreements(bob);
    expect(first?.addresses).toEqual([TRIP]);
    expect(first?.name).toHaveLength(80);
    expect(first?.name).not.toContain("\u202e");
    expect(second).toEqual({ ...good, url: BOOKING });
    expect(rest).toEqual([]);
    for (const text of [
      "{",
      '{"a":1}',
      JSON.stringify([{ ...good, pad: "x".repeat(LONGEST_LIST) }]),
    ]) {
      localStorage.setItem(keyFor(bob), text);
      expect(readAgreements(bob)).toEqual([]);
    }
  });

  it("asks each time without device storage, and allows only the page that was asked", async () => {
    const here = page();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    await press(here.session, [TRIP]);
    expect(await here.get(TRIP)).toBe(bob.webId);
    expect(await page().get(TRIP)).toBeUndefined();
    withdrawAgreement(bob, TRIP);
    expect(await here.get(TRIP)).toBeUndefined();
  });

  it("deletes a list that it can't shorten, and keeps the old name when it can't write one", async () => {
    const here = page();
    await press(here.session, [TRIP]);
    await press(here.session, [BOOKING], item(BOOKING, "file"));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    nameAgreement(bob, TRIP, "Walk");
    expect(readAgreements(bob).map(({ name }) => name)).toEqual([undefined, undefined]);
    withdrawAgreement(bob, TRIP);
    expect(localStorage.length).toBe(0);
    expect(here.holders.size).toBe(0);
  });

  it("stops at a withdrawal even when storage refuses to change at all", async () => {
    const here = page();
    await press(here.session, [TRIP]);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
    withdrawAgreement(bob, TRIP);
    expect(here.holders.size).toBe(0);
    expect(await here.get(TRIP)).toBeUndefined();
    vi.restoreAllMocks();
    // What is agreed to from now on counts again.
    await press(here.session, [BOOKING], item(BOOKING, "file"));
    expect(readAgreements(bob).map(({ url }) => url)).toEqual([BOOKING]);
  });
});

it("tells the page when a list changes, until it stops listening", async () => {
  const heard = vi.fn();
  const stop = onAgreementsChange(heard);
  await press(page().session, [TRIP]);
  expect(heard).toHaveBeenCalledOnce();
  expect(readAgreements(bob)).toBe(readAgreements(bob));
  told(null);
  expect(heard).toHaveBeenCalledTimes(2);
  stop();
  told(null);
  expect(heard).toHaveBeenCalledTimes(2);
});

it("keeps nothing for a page that doesn't say whose agreement it is", async () => {
  expect(await press(page().session, [TRIP], null)).toContain("Until you sign out of this session");
  expect(localStorage.length).toBe(0);
});

it("allows and keeps nothing when one of the addresses is refused", async () => {
  const here = page();
  here.grantResource.mockImplementationOnce(async () => {
    throw new Error("refused");
  });
  expect(await press(here.session, [TRIP, BOOKING])).toContain("Couldn't open this trip");
  expect(here.holders.size).toBe(0);
  expect(localStorage.length).toBe(0);
});
