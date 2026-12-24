// AUTHORED-BY Claude Opus 5.6
/**
 * The everyday tools: calendar, tasks, contacts, notes and links, read and written with the
 * same model packages and in the same folders as the Suite's apps, so that both show the same
 * things. They return compact JSON, never RDF.
 */
import { z } from "zod";
import type { PodPort } from "../pod-port.js";
import { defineTool, type PodTool, READ_HINTS } from "../tool.js";
import { bookmarkTools } from "./bookmarks.js";
import { calendarTools, eventShape, readAllCalendars, readEvents } from "./calendar.js";
import { calendarChangeTools } from "./calendar-change.js";
import { contactTools } from "./contacts.js";
import { contactChangeTools } from "./contacts-change.js";
import { noteTools } from "./notes.js";
import { noteChangeTools } from "./notes-change.js";
import { withAppReader } from "./reader.js";
import { removeTool } from "./remove.js";
import { hintField, hintOf, jsonResult, truncatedField } from "./result.js";
import { byUrgency, dueOn, readLists, readTasks, taskShape, taskTools } from "./tasks.js";
import { clock, dayInput, dayText, resolveDay, timeZoneInput, ZONE_ASSUMED } from "./time.js";

const MOST = 50;

function dayOverview(pod: PodPort, readOnly: boolean, defaultZone: string | undefined): PodTool {
  return defineTool(
    {
      name: "day_overview",
      aliases: [],
      title: "See a day at a glance",
      readOnly: true,
      annotations: READ_HINTS,
      description:
        'Everything about one day in a single call: its calendar events, the tasks due that day, and open tasks that are overdue. Start here for "what does my day look like?" or "what\'s on tomorrow?".',
      inputSchema: z.object({
        date: dayInput
          .default("today")
          .describe('YYYY-MM-DD, "today" or "tomorrow". Default today.'),
        timeZone: timeZoneInput,
      }),
      outputSchema: z.object({
        date: z.string(),
        day: z.string(),
        timeZone: z.string(),
        events: z.array(eventShape),
        tasksDue: z.array(taskShape),
        overdue: z.array(taskShape),
        truncated: truncatedField,
        hint: hintField,
      }),
      async handler(input) {
        const at = clock(input.timeZone, defaultZone);
        const date = resolveDay(input.date, at);
        return withAppReader(pod, async (reader) => {
          const [events, tasks] = await Promise.all([
            readAllCalendars(pod, reader).then((calendars) =>
              readEvents(pod, reader, calendars, { from: date, to: date, timeZone: at.timeZone }),
            ),
            readLists(pod, reader).then((lists) =>
              readTasks(
                pod,
                reader,
                lists.filter((list) => !list.archived),
                at,
              ),
            ),
          ]);
          reader.requireSomeAccess();
          const open = tasks.filter((task) => !task.done).sort(byUrgency);
          const due = open.filter((task) => dueOn(task) === date);
          const overdue = open.filter((task) => task.overdue && (dueOn(task) as string) < date);
          const cutShort = [events, due, overdue].some((items) => items.length > MOST);
          return jsonResult({
            date,
            day: dayText(date),
            timeZone: at.timeZone,
            events: events.slice(0, MOST),
            tasksDue: due.slice(0, MOST),
            overdue: overdue.slice(0, MOST),
            truncated: cutShort || reader.partial,
            hint: hintOf(
              cutShort &&
                `Only the first ${MOST} of each are shown. Use calendar_list or tasks_list for the rest.`,
              ...reader.hints(),
              !at.known && ZONE_ASSUMED,
            ),
          });
        });
      },
    },
    readOnly,
  );
}

/** Build the everyday tools over one pod. `timeZone` is the person's own zone, when known. */
export function createEverydayTools(
  pod: PodPort,
  readOnly = true,
  timeZone?: string,
): readonly PodTool[] {
  const tools = [
    dayOverview(pod, readOnly, timeZone),
    ...calendarTools(pod, readOnly, timeZone),
    ...calendarChangeTools(pod, readOnly, timeZone),
    ...taskTools(pod, readOnly, timeZone),
    ...contactTools(pod, readOnly),
    ...contactChangeTools(pod, readOnly),
    ...noteTools(pod, readOnly),
    ...noteChangeTools(pod, readOnly),
    ...bookmarkTools(pod, readOnly),
    removeTool(pod, readOnly, timeZone),
  ];
  // A misnamed input dropped in silence would leave the model believing that it was applied.
  return tools.map((tool) =>
    tool.readOnly ? tool : { ...tool, inputSchema: tool.inputSchema.strict() },
  );
}
