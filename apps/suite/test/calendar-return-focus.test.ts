// AUTHORED-BY Claude Opus 5.6
import "./helpers/british-dates";
import { afterEach, expect, it } from "vitest";
import {
  findEvent,
  findReturnPlace,
  placeOf,
  savedEventOf,
  savedPlace,
} from "../src/apps/calendar/state/return-focus";
import "./drive-ui-dom";

const start = new Date(2026, 10, 4, 14, 45);
const button = (id: string, name: string, at: Date | string) =>
  `<button id="${id}" data-occurrence='${JSON.stringify([`https://a.example/${id}`, at])}' aria-label="${name}, 14:45, Work"></button>`;
function find(html: string, ...place: Parameters<typeof placeOf>) {
  document.body.innerHTML = html;
  return findReturnPlace(document, placeOf(...place))?.id;
}
afterEach(() => {
  document.body.innerHTML = "";
});
const slot = '<i id="slot" data-slot="2026-11-04:29"></i>';
const day =
  '<i id="small-month" data-day="2026-11-04"></i>' +
  '<i id="day" class="cal-month-day" data-day="2026-11-04"></i>';
const allDay = '<i id="all-day" data-all-day="2026-11-04"></i>';

it("finds a saved event by its name and start, whatever its address is now", () => {
  const html =
    slot +
    button("other", "Choir", start) +
    button("later", "Lunch", new Date(+start + 60_000)) +
    button("it", "Lunch", start);
  expect(find(html, { name: "Lunch", start })).toBe("it");
  expect(find(button("trip", "Trip", "2026-11-04"), { name: "Trip", start: "2026-11-04" })).toBe(
    "trip",
  );
});
it("goes to the time or the day of an event that is gone or not shown", () => {
  const namesake = button("it", "Lunch", start);
  expect(find(namesake + slot, { name: "Lunch", start }, true)).toBe("slot");
  expect(find(day, { name: "Lunch", start })).toBe("day");
  expect(find(slot + allDay, { name: "Trip", start: "2026-11-04" }, true)).toBe("all-day");
});
it("goes to the grid's own place when the event is on another page of it", () => {
  const grid = '<i class="cal-slot"></i><i id="stop" class="cal-slot" tabindex="0"></i>';
  expect(find(button("near", "Choir", start) + grid, { name: "Lunch", start })).toBe("stop");
});
it("goes on to the next event of a list, or back to the last", () => {
  const list =
    button("before", "Choir", new Date(+start - 60_000)) +
    button("after", "Swim", new Date(+start + 60_000));
  expect(find(list, { name: "Lunch", start }, true)).toBe("after");
  expect(find(list, { name: "Lunch", start: "2026-12-01" }, true)).toBe("after");
  expect(find(list, { name: "Lunch", start: "2026-11-01" }, true)).toBe("before");
  expect(find("", { name: "Lunch", start }, true)).toBeUndefined();
});
it("finds the button of an event that was just saved, and no other", () => {
  document.body.innerHTML = slot + button("near", "Choir", start) + button("it", "Lunch", start);
  expect(findEvent(document, { name: "Lunch", start })?.id).toBe("it");
  expect(findEvent(document, { name: "Swim", start })).toBeUndefined();
});
it("knows whether a saved event is among the days on show", () => {
  const range = { from: "2026-11-02", to: "2026-11-09" };
  const work = "https://a.example/work.ttl";
  const saved = savedEventOf({ name: "Lunch", start, end: new Date(+start + 3600000) }, work, 1000);
  expect(saved).toMatchObject({ name: "Lunch", start, calendar: work, at: 1000 });
  expect(saved.when).toContain("4 November 2026");
  expect(savedPlace(saved, range, [], 2000)).toBe("here");
  expect(savedPlace(saved, { from: "2026-11-09", to: "2026-11-16" }, [], 2000)).toBe("elsewhere");
  expect(savedPlace(saved, { from: "2026-10-26", to: "2026-11-02" }, [], 2000)).toBe("elsewhere");
  expect(savedPlace(saved, range, [work], 2000)).toBe("hidden");
  // Long after, the person has moved on.
  expect(savedPlace(saved, range, [], 60_000)).toBe("gone");
  expect(savedPlace(savedEventOf({ name: "Trip", start: "2026-11-02" }, work), range, [])).toBe(
    "here",
  );
});
