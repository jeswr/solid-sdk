// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { ITEM_KINDS, type WalletItemData } from "@jeswr/solid-wallet";
import { expect, it, vi } from "vitest";
import { arrangeCards } from "@/apps/wallet/lib/arrange";
import {
  CARD_TYPES,
  type CardType,
  cardType,
  defaultName,
  duplicateCard,
  groupCounts,
  issuerText,
  numberTail,
  orderCards,
  ownTags,
  searchCards,
  storedTags,
} from "@/apps/wallet/lib/card-types";
import {
  addYears,
  daysUntil,
  expiryAlert,
  expiryText,
  renewalDay,
  renewsFrom,
} from "@/apps/wallet/lib/dates";
import { addReminder, type ReminderSink, reminderTitle } from "@/apps/wallet/lib/reminder";
import { trustLimit, verdict } from "@/apps/wallet/lib/verdict";

const type = (id: string) => CARD_TYPES.find((entry) => entry.id === id) as CardType;
const card = (data: Partial<WalletItemData>): WalletItemData => ({
  name: "Card",
  kind: "other",
  created: new Date(0),
  modified: new Date(0),
  ...data,
});
const day = (value: string) => new Date(`${value}T00:00:00Z`);

it("gives every stored kind a card of its own and still reads cards saved with a marker tag", () => {
  for (const kind of ITEM_KINDS) expect(cardType(card({ kind })).kind).toBe(kind);
  expect(cardType(card({ kind: "membership" })).id).toBe("membership");
  expect(cardType(card({ kind: "membership", tags: ["  Library Card "] })).id).toBe("library");
  expect(cardType(card({ kind: "other", tags: ["health card"] })).id).toBe("health");
  // A marker only counts on the kind it belongs to.
  expect(cardType(card({ kind: "passport", tags: ["library card"] })).id).toBe("passport");
  expect(cardType(card({ kind: "certificate", credential: "https://x/c" })).id).toBe("credential");
  expect(cardType(card({ kind: "unknown" as WalletItemData["kind"] })).id).toBe("other");
});
it("reads an old card's own tags without its marker, and keeps every tag of other cards", () => {
  const old = card({ kind: "membership", tags: ["Books", "merewick", " Library card"] });
  expect(cardType(old).kind).toBe("library-card");
  expect(ownTags(old)).toEqual(["Books", "merewick"]);
  // Somebody may well tag a card with the words that used to mark it.
  for (const kind of ["library-card", "passport"] as const)
    expect(ownTags(card({ kind, tags: ["Library card", "mine"] }))).toEqual([
      "Library card",
      "mine",
    ]);
  const credential = card({
    kind: "membership",
    credential: "https://x/c",
    tags: ["library card"],
  });
  expect(cardType(credential).id).toBe("credential");
  expect(ownTags(credential)).toEqual(["library card"]);
  expect(ownTags(card({}))).toEqual([]);
  expect(storedTags("Books, , merewick , library card")).toEqual([
    "Books",
    "merewick",
    "library card",
  ]);
  expect(storedTags("")).toEqual([]);
});
it("names an unnamed card from who issued it, without repeating a word", () => {
  expect(defaultName(type("membership"), " Willow Leisure Club ")).toBe(
    "Willow Leisure Club membership",
  );
  expect(defaultName(type("library"), "Merewick library")).toBe("Merewick library card");
  expect(defaultName(type("insurance"), "Fern Insurance")).toBe("Fern Insurance");
  expect(defaultName(type("passport"), "")).toBe("Passport");
  expect(defaultName(type("ticket"), "Old Hall")).toBe("Old Hall ticket");
  expect(defaultName(type("ticket"), "")).toBe("Ticket");
  expect(defaultName(type("other"), "Bike shed")).toBe("Bike shed");
  expect(defaultName(type("other"), "")).toBe("Card");
});
it("puts favourites first, then keeps like with like", () => {
  const items = [
    card({ name: "Zoo", kind: "membership" }),
    card({ name: "Aquarium", kind: "membership" }),
    card({ name: "Books", kind: "membership", tags: ["library card"], favourite: true }),
    card({ name: "Passport", kind: "passport" }),
  ];
  expect(orderCards(items).map(({ name }) => name)).toEqual([
    "Books",
    "Passport",
    "Aquarium",
    "Zoo",
  ]);
  expect(groupCounts(items)).toEqual([
    { group: "id", count: 1 },
    { group: "memberships", count: 3 },
  ]);
});
it("puts today's ticket first, the next ones soonest first, and those that are over apart", () => {
  const now = new Date("2026-12-24T12:00:00Z");
  const ticket = (name: string, on?: string, favourite = false) =>
    card({ name, kind: "ticket", favourite, ...(on && { expires: day(on) }) });
  const { cards, past } = arrangeCards(
    [
      ticket("A play in spring", "2027-04-01"),
      ticket("Undated B"),
      ticket("Undated A"),
      ticket("Long ago", "2025-03-03", true),
      ticket("Night train", "2026-12-23"),
      ticket("Tuesday", "2026-12-22"),
      ticket("Concert", "2026-12-24"),
      ticket("Ferry", "2026-12-30"),
      card({ name: "Gym", kind: "membership", favourite: true }),
      // A card that ran out is not a ticket: it still needs renewing.
      card({ name: "Old passport", kind: "passport", expires: day("2020-01-01") }),
    ],
    now,
  );
  expect(cards.map(({ name }) => name)).toEqual([
    "Concert",
    "Gym",
    "Old passport",
    "Night train",
    "Ferry",
    "A play in spring",
    "Undated A",
    "Undated B",
  ]);
  expect(past.map(({ name }) => name)).toEqual(["Tuesday", "Long ago"]);
});
it("finds cards by any word in their details or by what they are", () => {
  const items = [
    card({ name: "Willow", kind: "membership", identifier: "GYM-108", issuerName: "Leisure Club" }),
    card({ name: "Alice", kind: "passport", notes: "renew online" }),
  ];
  const names = (query: string, group: Parameters<typeof searchCards>[2] = "all") =>
    searchCards(items, query, group).map(({ name }) => name);
  expect(names("")).toEqual(["Willow", "Alice"]);
  expect(names("club gym")).toEqual(["Willow"]);
  expect(names("PASSPORT")).toEqual(["Alice"]);
  expect(names("gym", "id")).toEqual([]);
  expect(names("", "id")).toEqual(["Alice"]);
});
it("shows only the end of a number, and nothing of one too short to hide", () => {
  expect(numberTail("DEMO-INS-731")).toBe("731");
  expect(numberTail("DEMO-P000042")).toBe("0042");
  expect(numberTail("2901 5550 0173 64")).toBe("7364");
  expect(numberTail("12-345")).toBeUndefined();
  expect(numberTail(undefined)).toBeUndefined();
});
it("finds flights and licences in everyday words, without matching every ticket", () => {
  const flight = card({ kind: "ticket", name: "Flight to Lisbon" });
  const train = card({ kind: "ticket", name: "Rail pass" });
  const licence = card({ kind: "driving-licence", name: "My car", identifier: "AB-123 456" });
  const search = (words: string) => searchCards([flight, train, licence], words, "all");
  for (const words of ["boarding pass", "plane", "Airplane ticket", "plane LISBON"])
    expect(search(words)).toEqual([flight]);
  expect(search("ticket")).toEqual([flight, train]);
  for (const words of ["license", "driver's license", "licence", "AB123456"])
    expect(search(words)).toEqual([licence]);
});
it("spots the same kind and number with different spaces or dashes, or the same scannable code", () => {
  const existing = {
    ...card({ kind: "loyalty-card", identifier: "AB-6338 1234 5678" }),
    code: "qrCode:claim",
  };
  const same = (identifier: string, code = "") =>
    duplicateCard([existing], type("loyalty"), identifier, code);
  expect(same("Ab6338 1234–5678")).toEqual({ card: existing, by: "number" });
  expect(same("other", "qrCode:claim")).toEqual({ card: existing, by: "code" });
  expect(same("AB-6338 1234 567")).toBeUndefined();
  expect(same("", "qrCode:Claim")).toBeUndefined();
  expect(duplicateCard([card({})], type("other"), " - ", "")).toBeUndefined();
  expect(duplicateCard([existing], type("passport"), "AB633812345678", "")).toBeUndefined();
});
it("shows an issuer known only by its address as a site", () => {
  expect(issuerText("https://academy.example/profile#issuer")).toBe("academy.example");
  expect(issuerText("did:key:z6Mk")).toBe("did:key:z6Mk");
  expect(issuerText("Example Air")).toBe("Example Air");
  expect(issuerText(undefined)).toBeUndefined();
});

it("counts days on the person's own calendar, not in UTC", () => {
  vi.stubEnv("TZ", "America/New_York");
  try {
    // 21:00 on 10 May in New York is already 11 May in UTC.
    expect(daysUntil(day("2026-05-10"), new Date("2026-05-11T01:00:00Z"))).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("says when a card runs out in plain words", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  const text = (expires: string, kind: WalletItemData["kind"] = "insurance") =>
    expiryText(card({ kind, expires: day(expires) }), now, "en-GB");
  expect(text("2027-01-08")).toBe("Expires in 16 days");
  expect(text("2026-12-24")).toBe("Expires tomorrow");
  expect(text("2026-12-23")).toBe("Expires today");
  expect(text("2026-12-22")).toBe("Expired yesterday");
  expect(text("2026-12-01")).toBe("Expired 22 days ago");
  expect(text("2026-03-01")).toBe("Expired 1 March 2026");
  expect(text("2028-09-18")).toBe("Expires 18 September 2028");
  expect(text("2027-01-08", "ticket")).toBe("Fri 8 Jan, in 16 days");
  expect(text("2026-12-24", "ticket")).toBe("Tomorrow");
  expect(text("2026-12-23", "ticket")).toBe("Today");
  expect(text("2026-12-22", "ticket")).toBe("Was 22 December 2026");
  expect(text("2027-09-01", "ticket")).toBe("1 September 2027");
  expect(expiryText(card({}), now)).toBeUndefined();
});
it("warns as early as each kind needs, and never about a ticket", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  const alert = (kind: WalletItemData["kind"], expires?: string) =>
    expiryAlert(card({ kind, ...(expires ? { expires: day(expires) } : {}) }), now);
  // A passport with five months left can already be refused at a border.
  expect(alert("passport", "2027-05-23")).toBe("soon");
  expect(alert("insurance", "2027-05-23")).toBeUndefined();
  expect(alert("insurance", "2027-01-22")).toBe("soon");
  expect(alert("insurance", "2026-12-23")).toBe("soon");
  expect(alert("insurance", "2026-12-22")).toBe("expired");
  expect(alert("ticket", "2026-12-24")).toBeUndefined();
  expect(alert("passport")).toBeUndefined();
});
it("suggests a renewal day ahead of the warning, or tomorrow when that has passed", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  expect(renewalDay(type("insurance"), day("2027-06-30"), now)).toBe("2027-05-31");
  expect(renewalDay(type("insurance"), day("2027-01-08"), now)).toBe("2026-12-24");
  expect(addYears("2024-02-29", 1)).toBe("2025-02-28");
  expect(addYears("2026-12-23", 10)).toBe("2036-12-23");
});
it("counts a renewal on from the old one's end, except for an ID, which counts from its issue", () => {
  const now = new Date("2026-12-24T12:00:00Z");
  expect(renewsFrom(type("insurance"), day("2027-01-20"), now)).toBe("2027-01-20");
  expect(renewsFrom(type("insurance"), day("2026-12-01"), now)).toBe("2026-12-24");
  expect(renewsFrom(type("insurance"), undefined, now)).toBe("2026-12-24");
  expect(renewsFrom(type("passport"), day("2027-01-20"), now)).toBe("2026-12-24");
});

it("only calls a completed, passing check good", () => {
  const states = [
    "verified",
    "invalid",
    "expired",
    "revoked",
    "suspended",
    "not-yet-valid",
    "unknown",
  ] as const;
  expect(states.filter((state) => verdict(state).tone === "good")).toEqual(["verified"]);
  expect(verdict("unknown")).toMatchObject({ tone: "unknown" });
  // Nothing but a pass may suggest that a signature was good.
  for (const state of states.slice(1)) {
    const { title, body, brief } = verdict(state);
    expect(`${title} ${body} ${brief}`).not.toMatch(/signed by|verified|unchanged|checked the/i);
  }
});

it("names who signed, whatever form their address takes", () => {
  expect(trustLimit("https://college.example/issuer")).toContain("signed by college.example.");
  expect(trustLimit("did:web:college.example:staff")).toContain("signed by college.example.");
  expect(trustLimit("did:key:z6Mk")).toContain("an issuer without a web address");
});

type Sink = ReminderSink<{ tracker: { stateStore?: string } }>;
function sink(tasks: Awaited<ReturnType<Sink["listTasks"]>>, stateStore = "https://pod/tasks/") {
  return {
    bootstrapInbox: vi.fn(async () => ({ tracker: { stateStore } })),
    listTasks: vi.fn(async () => tasks),
    createTask: vi.fn(async (..._args: Parameters<Sink["createTask"]>) => undefined),
    updateTask: vi.fn(async (...[item, change]: Parameters<Sink["updateTask"]>) => {
      change(item.task);
    }),
  };
}
it("adds one all-day task after the others, carrying nothing but the card's name", async () => {
  const store = sink([
    { task: { rank: 4, title: "Water the plants", state: "open" } },
    { task: { title: "renew travel insurance", state: "closed" } },
  ]);
  const title = reminderTitle({ name: " Travel insurance " });
  expect(await addReminder(store, title, "2027-01-04", "https://me/#i")).toBe("added");
  expect(store.createTask.mock.calls[0]?.[1]).toEqual({
    title: "Renew Travel insurance",
    state: "open",
    creator: "https://me/#i",
    rank: 5,
    dueDate: new Date(2027, 0, 4),
    allDay: "2027-01-04",
  });
});
it("leaves an open task with the same title and day alone", async () => {
  const store = sink([
    { task: { title: "Untitled", state: "open" } },
    { task: { title: " renew travel insurance", state: "open", allDay: "2027-01-04" } },
    { task: { state: "open" } },
  ]);
  expect(await addReminder(store, "Renew Travel insurance", "2027-01-04", "https://me/#i")).toBe(
    "existing",
  );
  expect(store.createTask).not.toHaveBeenCalled();
  expect(store.updateTask).not.toHaveBeenCalled();
  const timed = sink([
    { task: { title: "Renew it", state: "open", dueDate: new Date(2027, 0, 4, 9) } },
  ]);
  expect(await addReminder(timed, "Renew it", "2027-01-04", "https://me/#i")).toBe("existing");
});
// The task from the last renewal used to count as this one, so nothing came up in the new year.
it("moves last year's open task to the new day", async () => {
  const old = { task: { title: "Renew it", state: "open", allDay: "2026-12-04" } };
  const store = sink([{ task: { title: "Renew it", state: "closed" } }, old]);
  expect(await addReminder(store, "Renew it", "2027-12-04", "https://me/#i")).toBe("moved");
  expect(old.task.allDay).toBe("2027-12-04");
  expect(store.createTask).not.toHaveBeenCalled();
  const undated = { task: { title: "Renew it", state: "open", allDay: undefined } };
  expect(await addReminder(sink([undated]), "Renew it", "2027-12-04", "https://me/#i")).toBe(
    "moved",
  );
});
it("leaves the task of another card with the same name where it is, and adds one", async () => {
  const theirs = { task: { title: "Renew Passport", state: "open", allDay: "2026-12-04" } };
  const store = sink([theirs]);
  const add = (day: string) => addReminder(store, "Renew Passport", day, "https://me/#i", true);
  expect(await add("2027-12-04")).toBe("added");
  expect(await add("2026-12-04")).toBe("existing");
  expect(theirs.task.allDay).toBe("2026-12-04");
  expect(store.createTask).toHaveBeenCalledOnce();
});
it("fails rather than guessing where an Inbox without a task folder keeps its tasks", async () => {
  await expect(
    addReminder(sink([], ""), "Renew it", "2027-01-04", "https://me/#i"),
  ).rejects.toThrow("stateStore");
});
