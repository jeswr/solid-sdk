// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://pod.example/";
const FOLDER = `${ROOT}calendar/team/`;
const FROM = new Date("2026-11-01T00:00Z");
const TO = new Date("2026-12-01T00:00Z");
const plan: CalendarEvent = {
  name: "Plan",
  start: new Date("2026-11-02T10:00Z"),
  end: new Date("2026-11-02T11:00Z"),
};
async function pod(answers: Record<string, () => Promise<Response>> = {}) {
  const demo = createDemoPod({ root: ROOT, seed: [] });
  const fetch = (async (input, init) => {
    const { method, url } = new Request(input, init);
    const answer = method === "GET" ? answers[url] : undefined;
    return answer ? answer() : demo.fetch(input, init);
  }) as typeof globalThis.fetch;
  const io = calendarIO(fetch, ROOT);
  await io.saveEvent(`${FOLDER}a.ttl`, plan, { create: true });
  await io.saveEvent(`${FOLDER}b.ttl`, { ...plan, name: "Other" }, { create: true });
  return { io, demo };
}
const names = (events: { data: CalendarEvent }[]) => events.map(({ data }) => data.name).sort();
const turtle = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/turtle" } });

it("shows the rest of a folder beside a document that is not RDF", async () => {
  const { io } = await pod({ [`${FOLDER}a.ttl`]: async () => turtle("<<< not turtle") });
  const unreadable = vi.fn();
  expect(names(await io.eventsInRange(FOLDER, FROM, TO, "UTC", unreadable))).toEqual(["Other"]);
  expect(unreadable).toHaveBeenCalledWith(`${FOLDER}a.ttl`, expect.anything());
});

it.each([
  ["the network fails", () => Promise.reject(new TypeError("network"))],
  ["the server fails", async () => turtle("", 500)],
  ["an event is refused", async () => turtle("", 403)],
  ["the answer comes from elsewhere", async () => Response.redirect(`${ROOT}else`)],
])("does not pass a folder off as complete when %s", async (_, answer) => {
  const { io } = await pod({ [`${FOLDER}a.ttl`]: answer });
  await expect(io.eventsInRange(FOLDER, FROM, TO)).rejects.toThrow();
});

it("leaves out an event of its own narrower access when asked to", async () => {
  const { io } = await pod({ [`${FOLDER}a.ttl`]: async () => turtle("", 403) });
  const unreadable = vi.fn();
  const events = io.eventsInRange(FOLDER, FROM, TO, "UTC", unreadable, { skipRefused: true });
  expect(names(await events)).toEqual(["Other"]);
  expect(unreadable).not.toHaveBeenCalled();
});

it("reads no more events than it is told to, and says that some are missing", async () => {
  const { io } = await pod();
  const unreadable = vi.fn();
  expect(
    await io.eventsInRange(FOLDER, FROM, TO, "UTC", unreadable, { maxEvents: 1 }),
  ).toHaveLength(1);
  expect(unreadable).toHaveBeenCalledWith(FOLDER, expect.any(RangeError));
  expect(await io.eventsInRange(FOLDER, FROM, TO, "UTC", undefined, { maxEvents: 1 })).toHaveLength(
    1,
  );
});

it("shows the rest beside a series that is too long to work through", async () => {
  const { io } = await pod();
  await io.saveEvent(
    `${FOLDER}old.ttl`,
    {
      ...plan,
      start: new Date("1900-01-01T10:00Z"),
      end: new Date("1900-01-01T11:00Z"),
      recurrence: { frequency: "DAILY", count: 40_000 },
    },
    { create: true },
  );
  const unreadable = vi.fn();
  expect(names(await io.eventsInRange(FOLDER, FROM, TO, "UTC", unreadable))).toEqual([
    "Other",
    "Plan",
  ]);
  expect(unreadable).toHaveBeenCalledWith(`${FOLDER}old.ttl`, expect.any(RangeError));
  expect(await io.eventsInRange(FOLDER, FROM, TO)).toHaveLength(2);
});
