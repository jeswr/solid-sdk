// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Sharing a trip from its page, and opening one that someone else shared.
import { setGrants } from "@jeswr/pod-access/roles";
import type { Reservation } from "@jeswr/solid-trips";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readAgreements, withdrawAgreement } from "../src/lib/other-pods/agreements";
import type { PodSession } from "../src/lib/session/pod-session";
import type { ShareDialogProps } from "../src/shell/share";
import { ANNA, dinner, documentOf, MAIL, stay, tripsPod } from "./trips-pod";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  search: "",
  online: "online",
  replace: vi.fn(),
  share: undefined as unknown,
  entries: [] as { source: string }[],
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/trips",
  useRouter: () => ({ push: () => {}, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  AppFrame: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => mocks.online }));
vi.mock("@/apps/calendar/components/add-to-calendar", () => ({
  AddToCalendar: ({ entries }: { entries: { source: string }[] }) => {
    mocks.entries = entries;
    return <button type="button">Add to calendar</button>;
  },
}));
vi.mock("@/apps/drive/state/foreign-owner", () => ({
  useForeignOwner: (_session: unknown, _url: string, ask: boolean) => (ask ? "Olga" : undefined),
}));
vi.mock("@/shell/share", async (original) => ({
  ...(await original<object>()),
  // The dialog has tests of its own. These are about what Trips gives it.
  ShareDialog: (props: ShareDialogProps) => {
    mocks.share = props;
    return (
      <div role="dialog" aria-label={`Share ${props.name}`}>
        {props.notice}
        <button type="button" onClick={() => props.onOpenChange(false)}>
          Done
        </button>
      </div>
    );
  },
}));
const { TripsApp } = await import("../src/apps/trips/components/trips-app");

type Kit = Awaited<ReturnType<typeof tripsPod>>;
let kit: Kit;
let id: string;
beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  localStorage.clear();
  mocks.online = "online";
  mocks.replace.mockClear();
  kit = await tripsPod();
  id = await kit.make("Lisbon", [{ ...stay, underName: "Olga Reis" }]);
});
afterEach(cleanup);

const dialogProps = () => mocks.share as ShareDialogProps;
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
/** The trip's page as its owner sees it. */
async function openOwn(search = new URLSearchParams({ trip: documentOf(id) }).toString()) {
  mocks.session = kit.session;
  mocks.search = search;
  render(<TripsApp />);
  await screen.findByRole("heading", { level: 1, name: "Lisbon" });
}
const sharing = () => screen.queryByRole("region", { name: "Sharing" });
async function shareWithAnna() {
  for (const item of [...kit.trip(id).reservations, id]) await kit.allow(item, ANNA);
  await kit.state.lookAgain(id);
}

it("shares from the trip's page, naming each booking with its confirmation number and name", async () => {
  await openOwn();
  expect(sharing()).toBeNull();
  await press("Share");
  const dialog = screen.getByRole("dialog", { name: "Share Lisbon" });
  const listed = within(dialog).getByRole("list", { name: "Bookings that are shared" });
  expect(listed.textContent).toBe("Casa Azulconfirmation HOTEL7, booked under Olga Reis");
  expect(dialog.textContent).toContain("change or cancel a booking");
  const { url, roles, adapter, suiteHref, additionalAction, onSaved } = dialogProps();
  expect(url).toBe(documentOf(id));
  expect(roles).toEqual(["viewer", "editor"]);
  const link = new URL(suiteHref);
  expect(link.searchParams.get("trip")).toBe(documentOf(id));
  expect(link.searchParams.getAll("with")).toHaveLength(1);
  await act(async () => {
    await adapter.load(url, new AbortController().signal);
    await adapter.setPerson(url, ANNA, "viewer");
    onSaved?.({ url, change: "people" });
  });
  expect(await screen.findByText("Shared with 1 person")).toBeDefined();
  await act(async () => additionalAction?.run());
  expect(await kit.who(kit.trip(id).reservations[0] as string)).toEqual([ANNA]);
  await press("Done");
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => kit.open(id));
  await press("Share");
  await press("Done");
  expect(await screen.findByText("Anyone with the link can view it")).toBeDefined();
});

it("lists the cost and the notes that go along with each booking", async () => {
  const [first] = kit.trip(id).reservations as [string];
  kit.state.editBooking(first, {
    ...stay,
    price: 240.5,
    currency: "EUR",
    notes: "Door code 4471",
  });
  await vi.waitFor(() => expect(kit.state.getSnapshot().saving).toBe(0));
  await openOwn();
  await press("Share");
  const listed = screen.getByRole("list", { name: "Bookings that are shared" });
  expect(listed.textContent).toContain("costs €240.50, with your notes on it");
});
it("says which bookings aren't shared yet and shares them with one press", async () => {
  await shareWithAnna();
  kit.state.addBooking(id, dinner);
  await kit.settle();
  await openOwn();
  expect(sharing()?.textContent).toContain("1 booking isn't shared yet: Marisol.");
  await press("Share 1 booking");
  await waitFor(() => expect(sharing()).toBeNull());
  const added = kit.trip(id).reservations.at(-1) as string;
  expect(await kit.who(added)).toEqual([ANNA]);
});

it("offers to close a booking that people who can't open the trip can open", async () => {
  const item = kit.trip(id).reservations[0] as string;
  await kit.allow(item, ANNA);
  await openOwn();
  expect(sharing()?.textContent).toContain("can be opened by people who can't open this trip");
  await press("Remove their access");
  await waitFor(() => expect(sharing()).toBeNull());
  expect(await kit.who(item)).toEqual([]);
});

it("says when it can't tell who has access, and looks again", async () => {
  await kit.allow(id, ANNA);
  // A rule for anyone signed in, which Trips doesn't count as sharing with a person.
  const grant = async (authenticated: boolean) => {
    const { fetch, webId, storageUrl: root } = kit.session;
    const result = await setGrants(
      [documentOf(id)],
      [
        { agent: { type: "webid", id: webId }, role: "manager", inherited: false, source: "" },
        { agent: { type: "webid", id: ANNA }, role: "viewer", inherited: false, source: "" },
        ...(authenticated
          ? [
              {
                agent: { type: "authenticated" },
                role: "viewer",
                inherited: false,
                source: "",
              } as const,
            ]
          : []),
      ],
      { fetch, webId, root, kind: "resource", ownOnly: true },
    );
    expect(result.failed).toEqual([]);
  };
  await grant(true);
  await openOwn();
  expect(sharing()?.textContent).toContain("couldn't check who can open this trip");
  await press("See who has access");
  await press("Done");
  await grant(false);
  await kit.allow(id, ANNA, null);
  await kit.allow(kit.trip(id).reservations[0] as string, ANNA, "editor");
  await press("Check again");
  await waitFor(() => expect(sharing()?.textContent).toContain("who can open Casa Azul"));
  cleanup();
  mocks.online = "offline";
  await openOwn();
  expect(sharing()).toBeNull();
  expect(screen.getByRole("button", { name: "Share" }).hasAttribute("disabled")).toBe(true);
});

it("never offers to share a booking from Mail, only a copy of it", async () => {
  await kit.pod.fetch(documentOf(MAIL), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `@prefix s: <http://schema.org/>. <#it> a s:FlightReservation; s:reservationNumber "MAIL9".`,
  });
  const mail: Reservation = { id: MAIL, kind: "FlightReservation", reservationNumber: "MAIL9" };
  kit.state.link(id, [mail]);
  await kit.settle();
  await shareWithAnnaOwn();
  await openOwn();
  const read = kit.state.getSnapshot().reservations.find((item) => item.id === MAIL);
  expect(read).toBeDefined();
  await waitFor(() =>
    expect(sharing()?.textContent).toContain("1 booking from Mail isn't shared."),
  );
  await press("Share");
  const listed = screen.getByRole("list", { name: "Bookings that aren't shared" });
  expect(listed.textContent).toContain("Flight");
  await press("Done");
  await press("Copy Flight into Trips");
  await waitFor(() => expect(sharing()?.textContent).toContain("isn't shared yet: Flight"));
});
async function shareWithAnnaOwn() {
  for (const item of kit.trip(id).reservations) if (item !== MAIL) await kit.allow(item, ANNA);
  await kit.allow(id, ANNA);
}

/** The documents that Anna may change. */
const mayWrite = new Set<string>();
/** Anna's account, whose requests the pod answers by its own rules once she agrees to be known. */
function anna(overrides: Partial<Record<keyof PodSession, unknown>> = {}) {
  const granted = new Set<string>();
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    asked.push(url);
    const rules = await kit.pod.fetch(`${url}.acl`);
    const text = rules.ok ? await rules.text() : "";
    const open = text.includes("foaf/0.1/Agent") || (granted.has(url) && text.includes(ANNA));
    if (!open) return new Response(null, { status: granted.has(url) ? 403 : 401 });
    const answer = await kit.pod.fetch(input, init);
    const headers = new Headers(answer.headers);
    headers.set("wac-allow", mayWrite.has(url) ? 'user="read write"' : 'user="read"');
    return new Response(answer.body, { status: answer.status, headers });
  };
  const session = {
    mode: "solid",
    webId: ANNA,
    displayName: "Anna",
    storageUrl: "https://anna.example/",
    fetch,
    publicFetch: fetch,
    subscribe: () => () => {},
    grantResource: async (url: string) => {
      granted.add(url);
      return { revoke: () => granted.delete(url) };
    },
    ...overrides,
  } as unknown as PodSession;
  return { session, granted, asked };
}
async function openTheirs(session: PodSession, names?: string[], trip = documentOf(id)) {
  mocks.session = session;
  const query = new URLSearchParams({ trip });
  for (const name of names ?? kit.trip(id).reservations.map((item) => item.split(/[/#]/).at(-2)))
    query.append("with", name as string);
  mocks.search = query.toString();
  return render(<TripsApp />);
}
const list = () => {
  cleanup();
  mocks.search = "";
  render(<TripsApp />);
};

it("opens a trip someone shared after asking once, to view, and remembers it", async () => {
  await shareWithAnna();
  const { session, granted, asked } = anna();
  await openTheirs(session);
  expect(await screen.findByText("This trip is private")).toBeDefined();
  await press("Open with your account");
  await screen.findByRole("heading", { level: 1, name: "Lisbon" });
  expect([...granted].sort()).toEqual([id, ...kit.trip(id).reservations].map(documentOf).sort());
  expect(document.body.textContent).toContain(
    `Olga (${new URL(id).host}) shared this trip. You can view it, and not change it.`,
  );
  const card = screen.getByRole("article", { name: "Casa Azul" });
  expect(card.textContent).toContain("HOTEL7");
  expect(card.textContent).toContain("Booked under Olga Reis");
  for (const name of [/^Actions for/, /^Add a booking/, "Share", "Add bookings", /^More actions/])
    expect(screen.queryByRole("button", { name })).toBeNull();
  expect(mocks.entries.map(({ source }) => source)).toEqual([id, kit.trip(id).reservations[0]]);
  // Nothing is set up or written in Anna's own pod.
  expect(asked.some((url) => url.startsWith("https://anna.example/"))).toBe(false);

  // Another visit asks nothing, also when the address names no booking.
  cleanup();
  const later = anna();
  await openTheirs(later.session, []);
  await screen.findByRole("article", { name: "Casa Azul" });
  expect(screen.queryByRole("button", { name: "Open with your account" })).toBeNull();
  expect(later.granted.size).toBe(2);
  expect(readAgreements(later.session).map(({ name }) => name)).toEqual(["Lisbon"]);

  // Her own list of trips has it, and lets go of it.
  const { OpenedTrips } = await import("../src/apps/trips/components/opened-trips");
  cleanup();
  render(<OpenedTrips session={later.session} />);
  const link = screen.getByRole("link", { name: "Lisbon" });
  expect(new URL(link.getAttribute("href") as string, location.href).searchParams.get("trip")).toBe(
    documentOf(id),
  );
  await press("Remove Lisbon from this list");
  expect(screen.queryByRole("heading", { name: "Opened from other people" })).toBeNull();
  expect(localStorage).toHaveLength(0);
  // Removed from the list, it asks again.
  expect(later.granted.size).toBe(0);
  cleanup();
  await openTheirs(anna().session);
  await screen.findByText("This trip is private");
});

it("asks once for both known bookings after a partial refresh and a withdrawn agreement", async () => {
  const hotel = documentOf(kit.trip(id).reservations[0] as string);
  kit.state.addBooking(id, dinner);
  await kit.settle();
  await shareWithAnna();
  const { session } = anna();
  await openTheirs(session);
  await screen.findByText("This trip is private");
  await press("Open with your account");
  await screen.findByRole("article", { name: "Casa Azul" });
  expect(screen.getByRole("article", { name: "Marisol" })).toBeDefined();

  cleanup();
  const later = anna();
  const interrupted: typeof fetch = async (input, init) => {
    if (String(input) === hotel) throw new TypeError("Interrupted");
    return later.session.fetch(input, init);
  };
  await openTheirs({ ...later.session, fetch: interrupted }, []);
  await screen.findByText(/1 booking on this trip couldn't be read/);
  expect(screen.getByRole("article", { name: "Marisol" })).toBeDefined();
  withdrawAgreement(later.session, documentOf(id));

  cleanup();
  const next = anna();
  await openTheirs(next.session, []);
  await screen.findByText("This trip is private");
  expect(next.granted.size).toBe(0);
  await press("Open with your account");
  await screen.findByRole("article", { name: "Marisol" });
  expect(screen.getByRole("article", { name: "Casa Azul" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Open with your account" })).toBeNull();
});

it("shows the list of trips opened from other people under the reader's own", async () => {
  localStorage.setItem(
    `trips:shared:${kit.session.webId}`,
    JSON.stringify([{ url: "https://ben.example/trips/a.ttl", name: "Porto", opened: 1 }]),
  );
  mocks.session = kit.session;
  list();
  expect(await screen.findByRole("link", { name: "Porto" })).toBeDefined();
});

it("says which bookings aren't shared with the reader, and asks for a private one by name", async () => {
  await shareWithAnna();
  kit.state.addBookings(id, [dinner, { ...dinner, title: "Museum" }]);
  await kit.settle();
  const [, museum] = kit.trip(id).reservations.slice(1) as [string, string];
  await kit.allow(museum, ANNA);
  const { session } = anna();
  await openTheirs(session, [
    documentOf(kit.trip(id).reservations[0] as string)
      .split("/")
      .at(-1) as string,
  ]);
  await screen.findByText("This trip is private");
  await press("Open with your account");
  await screen.findByRole("heading", { level: 1, name: "Lisbon" });
  expect(document.body.textContent).toContain("2 bookings on this trip are private.");
  await press("Open with your account");
  await screen.findByRole("article", { name: "Museum" });
  expect(document.body.textContent).toContain(
    "1 booking on this trip isn't shared with you. Ask Olga",
  );
  expect(screen.queryByRole("button", { name: "Open with your account" })).toBeNull();
});

it("tells a booking that has gone from one that couldn't be read, and tries again", async () => {
  await kit.open(id);
  for (const item of kit.trip(id).reservations) await kit.open(item);
  await kit.state.lookAgain(id);
  kit.state.addBookings(id, [dinner, { ...dinner, title: "Museum" }]);
  await kit.settle();
  const [first, gone, flaky] = kit.trip(id).reservations.map(documentOf) as [
    string,
    string,
    string,
  ];
  const { session } = anna({ mode: "extension" });
  const { fetch } = session;
  let down = true;
  const answering: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === gone) return new Response(null, { status: 404 });
    if (url === flaky)
      return down ? new Response(null, { status: 500 }) : kit.pod.fetch(input, init);
    return fetch(input, init);
  };
  await openTheirs({ ...session, publicFetch: answering } as PodSession);
  await screen.findByRole("heading", { level: 1, name: "Lisbon" });
  expect(first).toBeDefined();
  expect(document.body.textContent).toContain("1 booking on this trip isn't there any more.");
  expect(document.body.textContent).toContain("1 booking on this trip couldn't be read.");
  down = false;
  await press("Try again");
  await screen.findByRole("article", { name: "Museum" });
  expect(document.body.textContent).not.toContain("couldn't be read");
});

it("marks a booking its owner hasn't checked", async () => {
  await kit.open(id);
  await kit.state.lookAgain(id);
  kit.state.addBooking(id, { ...dinner, trust: "unverified" });
  await kit.settle();
  for (const item of kit.trip(id).reservations) await kit.open(item);
  await openTheirs(anna().session);
  const card = await screen.findByRole("article", { name: "Marisol" });
  expect(card.textContent).toContain("Not checked by its owner");
  expect(screen.getByRole("article", { name: "Casa Azul" }).textContent).not.toContain("checked");
});

it.each([
  ["http://192.168.1.4/trips/a.ttl", "This link can't be opened"],
  ["https://ben.example/trips/gone.ttl", "This trip isn't here any more"],
  ["https://ben.example/trips/list.ttl", "This isn't a trip"],
  ["https://ben.example/trips/down.ttl", "Couldn't open this trip"],
])("explains why %s doesn't open", async (url, title) => {
  const { session } = anna();
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const name = String(input);
    if (name.includes("gone")) return new Response(null, { status: 404 });
    if (name.includes("down")) return new Response(null, { status: 503 });
    return new Response("<#it> a <http://schema.org/ItemList>.", {
      headers: { "content-type": "text/turtle" },
    });
  });
  await openTheirs({ ...session, fetch } as unknown as PodSession, [], url);
  expect(await screen.findByText(title)).toBeDefined();
  if (url.startsWith("http:")) expect(fetch).not.toHaveBeenCalled();
  if (url.includes("down")) {
    const before = fetch.mock.calls.length;
    await press("Try again");
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(before));
  }
  expect(localStorage).toHaveLength(0);
});

it("leaves no note of a trip for an account that has been signed out", async () => {
  await kit.open(id);
  await openTheirs(anna({ active: () => false }).session, []);
  await screen.findByRole("heading", { level: 1, name: "Lisbon" });
  expect(localStorage).toHaveLength(0);
});

it("the owner's own link opens the trip to edit, at its usual address", async () => {
  await openOwn(new URLSearchParams({ trip: documentOf(id), with: "a.ttl" }).toString());
  expect(screen.getByRole("button", { name: "Add bookings" })).toBeDefined();
  expect(mocks.replace).toHaveBeenCalledWith(
    `/trips?trip=${encodeURIComponent(documentOf(id).split("/").at(-1) as string)}`,
  );
});

it("someone who may edit a trip changes it from their own account", async () => {
  await kit.allow(id, ANNA, "editor");
  mayWrite.add(documentOf(id));
  await openTheirs(anna().session);
  await screen.findByText("This trip is private");
  await press("Open with your account");
  expect(await screen.findByText(/You can edit it and add bookings/)).toBeDefined();
  await press("Edit trip");
  fireEvent.change(screen.getByLabelText("Trip name"), { target: { value: "Lisboa" } });
  await press("Save changes");
  await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Lisboa"));
  const item = screen.getByLabelText("Add to the packing list");
  fireEvent.change(item, { target: { value: "Passport" } });
  await press("Add");
  await waitFor(async () => {
    const [trip] = (await kit.store.load()).trips.filter((entry) => entry.id === id);
    expect(trip).toMatchObject({ name: "Lisboa", checklist: "- [ ] Passport" });
  });
  mayWrite.clear();
});

async function editor() {
  await kit.allow(id, ANNA, "editor");
  mayWrite.add(documentOf(id));
  const { session } = anna();
  await openTheirs(session);
  await screen.findByText("This trip is private");
  await press("Open with your account");
  await screen.findByText(/You can edit it and add bookings/);
  return session;
}

it("gives back a refused trip edit when the editor becomes a viewer", async () => {
  await editor();
  await press("Edit trip");
  const name = "  Lisboa with friends  ";
  fireEvent.change(screen.getByLabelText("Trip name"), { target: { value: name } });
  mayWrite.clear();
  await press("Save changes");
  const recover = await screen.findByRole("button", { name: "Open what you typed" });
  fireEvent.click(recover);
  expect(((await screen.findByLabelText("Trip name")) as HTMLInputElement).value).toBe(name);
  expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(screen.getByText(/Copy what you want to keep/)).toBeDefined();
  expect((await kit.store.load()).trips[0]?.name).toBe("Lisbon");
});

it("offers the full booking again after the trip is no longer shared", async () => {
  await editor();
  await press("Add booking");
  fireEvent.change(screen.getByLabelText("Flight number"), { target: { value: "EX 123" } });
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "LHR" } });
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "LIS" } });
  await kit.allow(id, ANNA, null);
  mayWrite.clear();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add booking" }));
  await screen.findByText("You don't have access to this trip");
  expect(screen.queryByRole("heading", { name: "Lisbon" })).toBeNull();
  await press("Open what you typed");
  expect(((await screen.findByLabelText("Flight number")) as HTMLInputElement).value).toBe(
    "EX 123",
  );
  expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("LHR");
  expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("LIS");
  expect((screen.getByRole("button", { name: "Add booking" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it("edits the cached trip offline, reopens it and saves one booking inside it on reconnection", async () => {
  const session = await editor();
  cleanup();
  mocks.online = "offline";
  const fetch = vi.fn(session.fetch);
  const account = { ...session, fetch };
  await openTheirs(account);
  await screen.findByText(/Offline copy/);
  expect(screen.queryByRole("article", { name: "Casa Azul" })).toBeNull();
  await press("Edit trip");
  fireEvent.change(screen.getByLabelText("Trip name"), { target: { value: "By train to Lisbon" } });
  await press("Save changes");
  await press("Add booking");
  fireEvent.change(screen.getByLabelText("Flight number"), { target: { value: "EX 124" } });
  fireEvent.change(screen.getByLabelText("From"), { target: { value: "LHR" } });
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "LIS" } });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add booking" }));
  await screen.findByText(/Your changes are on this device/);
  cleanup();
  const page = await openTheirs(account);
  await screen.findByRole("heading", { name: "By train to Lisbon" });
  expect(fetch).not.toHaveBeenCalled();
  expect((await kit.store.load()).trips[0]?.name).toBe("Lisbon");
  kit.state.edit(id, { destination: "Portugal" });
  await kit.settle();
  mocks.online = "online";
  page.rerender(<TripsApp />);
  await waitFor(() => expect(screen.queryByText(/Your changes are on this device/)).toBeNull());
  expect((await kit.store.load()).trips[0]).toMatchObject({
    name: "By train to Lisbon",
    destination: "Portugal",
    inline: [{ number: "EX 124", trust: "unverified" }],
  });
  expect(
    fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url)),
  ).toEqual([documentOf(id)]);
  mayWrite.clear();
});

it.each([
  true,
  false,
])("keeps an offline edit for copying when the editor loses write access (may read %s)", async (mayRead) => {
  const session = await editor();
  cleanup();
  mocks.online = "offline";
  const fetch = vi.fn(session.fetch);
  const account = { ...session, fetch };
  const page = await openTheirs(account);
  await screen.findByText(/Offline copy/);
  await press("Edit trip");
  fireEvent.change(screen.getByLabelText("Trip name"), { target: { value: "Lisbon by ferry" } });
  await press("Save changes");
  mayWrite.clear();
  await kit.allow(id, ANNA, mayRead ? "viewer" : null);
  mocks.online = "online";
  page.rerender(<TripsApp />);
  await screen.findByText(/You no longer have permission to edit/);
  expect((screen.getByLabelText("Your changes") as HTMLTextAreaElement).value).toContain(
    "Lisbon by ferry",
  );
  expect(screen.queryByRole("button", { name: "Edit trip" })).toBeNull();
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  expect((await kit.store.load()).trips[0]?.name).toBe("Lisbon");
  cleanup();
  mayWrite.add(documentOf(id));
  await kit.allow(id, ANNA, "editor");
  await openTheirs(account);
  await screen.findByRole("heading", { name: "Lisbon" });
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  await press("Retry my changes");
  await waitFor(async () =>
    expect((await kit.store.load()).trips[0]?.name).toBe("Lisbon by ferry"),
  );
  mayWrite.clear();
});

it("does not leave a shared trip or a refused draft on screen for another account", async () => {
  await kit.allow(id, ANNA, "editor");
  mayWrite.add(documentOf(id));
  const page = await openTheirs(anna().session);
  await screen.findByText("This trip is private");
  await press("Open with your account");
  await screen.findByText(/You can edit it and add bookings/);
  await press("Edit trip");
  fireEvent.change(screen.getByLabelText("Trip name"), { target: { value: "Anna’s plans" } });
  mocks.session = anna({ webId: "https://other.example/#me" }).session;
  page.rerender(<TripsApp />);
  await screen.findByText("This trip is private");
  expect(screen.queryByDisplayValue("Anna’s plans")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Lisbon" })).toBeNull();
  mayWrite.clear();
});

it("shares only the bookings listed when the dialog opened, even after removing the last editor", async () => {
  const [item] = kit.trip(id).reservations as [string];
  await kit.allow(id, ANNA, "editor");
  await openOwn();
  await press("Share");
  const list = screen.getByRole("list", { name: "Bookings you haven't shared" });
  expect(list.textContent).toContain("Casa Azul");
  const { url, adapter } = dialogProps();
  await act(async () => {
    await adapter.load(url, new AbortController().signal);
    await adapter.setPerson(url, ANNA, null);
    await adapter.setPerson(url, "https://ben.example/profile#me", "viewer");
  });
  expect(await kit.who(id)).toEqual(["https://ben.example/profile#me"]);
  expect(await kit.who(item)).toEqual([]);
});

it("returns a packing item to its owner after a refused save", async () => {
  await openOwn();
  const input = screen.getByLabelText("Add to the packing list");
  const text = "  Buy a day pass  ";
  fireEvent.change(input, { target: { value: text } });
  kit.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(id) ? new Response(null, { status: 403 }) : undefined;
  await press("Add");
  const copy = await screen.findByLabelText("Unsaved packing items");
  expect((copy as HTMLTextAreaElement).value).toBe(text);
  await press("Discard packing text");
  await press("Discard");
  expect(screen.queryByLabelText("Unsaved packing items")).toBeNull();
});

it("returns the full pasted list after the editor loses access, even with a line already started", async () => {
  await editor();
  const input = screen.getByLabelText("Add to the packing list") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Bring this too" } });
  input.setSelectionRange(6, 10);
  await kit.allow(id, ANNA, null);
  mayWrite.clear();
  fireEvent.paste(input, { clipboardData: { getData: () => "socks\nPassport" } });
  await screen.findByText("You don't have access to this trip");
  expect((screen.getByLabelText("Unsaved packing items") as HTMLTextAreaElement).value).toBe(
    "Bring socks\nPassport too",
  );
  expect(screen.queryByRole("heading", { name: "Lisbon" })).toBeNull();
});

it("keeps the line an editor was still typing when access changes", async () => {
  await editor();
  const text = "Pick up a ticket";
  fireEvent.change(screen.getByLabelText("Add to the packing list"), { target: { value: text } });
  mayWrite.clear();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  const copy = await screen.findByLabelText("Unsaved packing items");
  expect((copy as HTMLTextAreaElement).value).toBe(text);
});

it("never silently shortens a long packing line on paste", async () => {
  await openOwn();
  const pasted = "Hat\n" + "P".repeat(250);
  fireEvent.paste(screen.getByLabelText("Add to the packing list"), {
    clipboardData: { getData: () => pasted },
  });
  expect((screen.getByLabelText("Unsaved packing items") as HTMLTextAreaElement).value).toBe(
    pasted,
  );
  expect(screen.getByText(/200 characters/)).toBeDefined();
  expect((await kit.store.load()).trips[0]?.checklist).toBeUndefined();
});
