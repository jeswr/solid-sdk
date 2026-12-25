// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { rowName } from "../../src/apps/tasks/lib/format/row-name";
import type { TaskView } from "../../src/apps/tasks/lib/views/types";

const now = new Date(2026, 11, 24, 19, 0);
const view = (over: Partial<TaskView>) =>
  ({ title: "Call Carol", state: "open", priority: 4, ...over }) as TaskView;

it.each<[Partial<TaskView>, string]>([
  [{}, "Call Carol"],
  [
    { due: new Date(2026, 11, 24, 18, 0), priority: 1 },
    "Call Carol, Today 6:00 PM, overdue, priority 1",
  ],
  [{ allDay: "2026-12-25", recurring: true }, "Call Carol, Tomorrow, repeats"],
  [{ allDay: "2026-12-23", state: "closed" }, "Call Carol, Dec 23, completed"],
])("names a row by its task, date and priority: %o", (over, name) => {
  expect(rowName(view(over), now, "en-US").replaceAll("\u202f", " ")).toBe(name);
});
