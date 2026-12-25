// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import {
  MAX_ADDRESS,
  MAX_SUBSCRIPTION_BYTES,
  readSubscription,
  SUBSCRIPTION_PROBLEMS,
  SUBSCRIPTION_TIMEOUT_MS,
  type SubscriptionContent,
  subscriptionAddress,
} from "../src/apps/calendar/state/subscription";

const ADDRESS = "https://calendar.example/private-s3cret/basic.ics";
const event = (uid: string, ...lines: string[]) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${uid}`, ...lines, "END:VEVENT"].join("\r\n");
const DAY = "DTSTART;VALUE=DATE:20261225";
const calendar = (...parts: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...parts, "END:VCALENDAR", ""].join("\r\n");
const answers = (body: BodyInit | null, init?: ResponseInit) =>
  vi.fn<typeof fetch>(async () => new Response(body, init));

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  ["https://calendar.example/a.ics", "https://calendar.example/a.ics"],
  ["  webcal://Calendar.example/a.ics?key=1#top \n", "https://calendar.example/a.ics?key=1"],
  ["WEBCAL://calendar.example/a.ics", "https://calendar.example/a.ics"],
  ["HTTPS://calendar.example:8443/a.ics", "https://calendar.example:8443/a.ics"],
])("takes the address %j", (typed, url) => {
  expect(subscriptionAddress(typed)).toEqual({ url });
});

it.each([
  ["   ", "empty"],
  [`https://calendar.example/${"a".repeat(MAX_ADDRESS)}`, "long"],
  [`https://calendar.example/${"é".repeat(MAX_ADDRESS / 2)}`, "long"],
  ["http://calendar.example/a.ics", "insecure"],
  ["calendar.example/a.ics", "invalid"],
  ["javascript:alert(1)", "invalid"],
  ["https://", "invalid"],
  ["https://bob@calendar.example/a.ics", "credentials"],
  ["webcal://:s3cret@calendar.example/a.ics", "credentials"],
  ["https://127.0.0.1/a.ics", "local"],
  ["https://2130706433/a.ics", "local"],
  ["https://93.184.215.14/a.ics", "local"],
  ["https://[2606:2800:21f::1]/a.ics", "local"],
  ["https://localhost:3000/a.ics", "local"],
  ["https://localhost./a.ics", "local"],
  ["https://app.localhost/a.ics", "local"],
  ["https://printer.local/a.ics", "local"],
  ["https://intranet/a.ics", "local"],
])("refuses the address %j", (typed, reason) => {
  const refused = subscriptionAddress(typed);
  expect(refused).toEqual({ reason, message: expect.stringMatching(/\.$/) });
  expect(JSON.stringify(refused)).not.toMatch(/s3cret|calendar\.example/);
});

it("asks as nobody, with nothing that needs the host's permission first", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const fetcher = answers(calendar());
  await readSubscription("webcal://calendar.example/a.ics#x", fetcher);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith("https://calendar.example/a.ics", {
    headers: { Accept: "text/calendar" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "default",
    signal: timeout.mock.results[0]?.value,
  });
  expect(timeout).toHaveBeenCalledExactlyOnceWith(SUBSCRIPTION_TIMEOUT_MS);
});

it("reads the events and the title, and counts the events it can't read", async () => {
  const text = calendar(
    "X-WR-CALNAME:Bank\\, holidays \u202e\\n and more",
    event("one", DAY),
    event("two", "DTSTART:20261226T100000Z", "DTEND:20261226T110000Z"),
    event("broken"),
  );
  expect(await readSubscription(ADDRESS, answers(text))).toEqual({
    status: "ok",
    title: "Bank, holidays and more",
    events: [
      expect.objectContaining({ uid: "one", start: "2026-12-25" }),
      expect.objectContaining({ uid: "two", start: new Date("2026-12-26T10:00:00Z") }),
    ],
    unread: 1,
    version: expect.stringMatching(/^[\da-f]{64}$/),
  });
});

it("accepts a calendar without events or a title, and shortens an endless title", async () => {
  expect(await readSubscription(ADDRESS, answers(calendar()))).toMatchObject({
    status: "ok",
    events: [],
    title: undefined,
    unread: 0,
  });
  const long = await readSubscription(
    ADDRESS,
    answers(calendar(`X-WR-CALNAME:${"🎄".repeat(300)}`)),
  );
  expect(long).toMatchObject({ title: "🎄".repeat(200) });
});

it("gives back what it had when the file is the same, and reads it again when it is not", async () => {
  const text = calendar(event("one", DAY));
  const first = (await readSubscription(ADDRESS, answers(text))) as SubscriptionContent;
  expect(await readSubscription(ADDRESS, answers(text), first)).toBe(first);
  const next = calendar(event("one", DAY), event("two", DAY));
  const second = await readSubscription(ADDRESS, answers(next), first);
  expect(second).toMatchObject({ events: [{ uid: "one" }, { uid: "two" }] });
});

it.each([
  [401, "refused"],
  [403, "refused"],
  [404, "gone"],
  [410, "gone"],
  [429, "unavailable"],
  [503, "unavailable"],
])("tells what an answer of %i means", async (status, outcome) => {
  expect(await readSubscription(ADDRESS, answers("No", { status }))).toEqual({ status: outcome });
  expect(await readSubscription(ADDRESS, answers(null, { status }))).toEqual({ status: outcome });
});

it("lets go of the body of a refusal, even when that fails", async () => {
  const cancel = vi.fn(() => Promise.reject(new Error("already gone")));
  const fetcher = answers(new ReadableStream({ cancel }), { status: 403 });
  expect(await readSubscription(ADDRESS, fetcher)).toEqual({ status: "refused" });
  expect(cancel).toHaveBeenCalledOnce();
});

it("tells a host that can't be read from one that is slow, and logs neither", async () => {
  const logs = (["log", "warn", "error"] as const).map((name) => vi.spyOn(console, name));
  const fails = (error: unknown) => vi.fn<typeof fetch>().mockRejectedValue(error);
  const blocked = await readSubscription(ADDRESS, fails(new TypeError(`Failed: ${ADDRESS}`)));
  expect(blocked).toEqual({ status: "blocked" });
  const slow = await readSubscription(ADDRESS, fails(new DOMException("Slow", "TimeoutError")));
  expect(slow).toEqual({ status: "unavailable" });
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});

it("stops waiting for a body that never ends", async () => {
  const controller = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  const reading = readSubscription(ADDRESS, answers(new ReadableStream()));
  setTimeout(() => controller.abort(new DOMException("Slow", "TimeoutError")), 5);
  expect(await reading).toEqual({ status: "unavailable" });
});

it("stops at the size limit while the body is still arriving", async () => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1024 * 1024;
      controller.enqueue(new Uint8Array(1024 * 1024).fill(0x20));
    },
  });
  expect(await readSubscription(ADDRESS, answers(body))).toEqual({ status: "too-big" });
  expect(sent).toBeLessThan(MAX_SUBSCRIPTION_BYTES + 3 * 1024 * 1024);
});

it.each([
  ["a page", "<!doctype html><title>Sign in</title>"],
  ["nothing", ""],
  ["a page that talks about calendars", `<pre>${calendar()}</pre>`],
  ["a calendar that was cut short", calendar(event("one", DAY)).slice(0, -20)],
])("doesn't take %s for a calendar", async (_, text) => {
  expect(await readSubscription(ADDRESS, answers(text))).toEqual({ status: "not-a-calendar" });
});

it("doesn't ask at a saved address that isn't allowed", async () => {
  const fetcher = answers(calendar());
  expect(await readSubscription("https://192.168.0.1/a.ics", fetcher)).toEqual({
    status: "address",
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it("has something plain to say about every problem", () => {
  for (const message of Object.values(SUBSCRIPTION_PROBLEMS))
    expect(message).toMatch(/^[A-Z][^—]+\.$/);
});
