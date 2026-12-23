// AUTHORED-BY Claude Opus 5.6

import { type ChipRef, chipText } from "@jeswr/suite-sdk/chips/core";
import { PROJECT_COLOURS, type ProjectColour } from "@jeswr/suite-ui/tokens";
import { TaskCommentStore } from "@/apps/tasks/lib/model/comments";
import { type StoredProject, TaskStore } from "@/apps/tasks/lib/model/store";
import type { TaskDetails } from "@/apps/tasks/lib/model/task";
import { ensurePrivateIndexAccess, ensurePrivateTasksAccess } from "@/apps/tasks/state/access";
import { daysAgo, type StoryContext } from "./context";
import { addDays, LINKS, PEOPLE, type Person } from "./facts";

/** Plain text and links, as a task's description stores them. */
const words = (...parts: (string | ChipRef)[]) =>
  parts.map((part) => (typeof part === "string" ? part : chipText(part))).join("");

/** Colours of projects and labels, from the palette that Tasks offers. */
const colour = (name: ProjectColour["name"]) =>
  PROJECT_COLOURS.find((entry) => entry.name === name)?.hex;
const COLOURS = {
  blue: colour("Blue"),
  green: colour("Green"),
  orange: colour("Orange"),
  purple: colour("Purple"),
};
interface StoryTask {
  id: string;
  title: string;
  /** Section name; absent for the project's default list. */
  section?: string;
  label?: string;
  due?: string;
  time?: string;
  priority?: TaskDetails["priority"];
  assignee?: Person;
  description?: string;
  /** Days since it was finished; absent while it is open. */
  done?: number;
  recurrence?: TaskDetails["recurrence"];
  comments?: readonly (readonly [author: Person | "me", daysAgo: number, text: string])[];
}
interface StoryProject {
  title: string;
  colour: string | undefined;
  created: number;
  people: Person[];
  sections: string[];
  labels: [name: string, colour: string | undefined][];
  tasks: StoryTask[];
}

export async function seedTasks(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const { bob, dana, maya, sam, alex } = PEOPLE;
  const store = new TaskStore({
    storage: session.storageUrl,
    webId: session.webId,
    fetch: session.fetch,
    now: story.clock,
    ensurePrivateTasksAccess: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
    ensurePrivateIndexAccess: (url, owner) => ensurePrivateIndexAccess(session, url, owner),
  });
  const projects: StoryProject[] = [
    {
      title: "Harbour Map",
      colour: COLOURS.blue,
      created: 40,
      people: [bob, sam],
      sections: ["Design", "Build", "Launch"],
      labels: [
        ["Client", COLOURS.blue],
        ["Accessibility", COLOURS.purple],
      ],
      tasks: [
        {
          id: "interviews",
          title: "Write up the harbour interviews",
          section: "Design",
          label: "Client",
          done: 30,
          description: words("Six interviews. The best quote is in ", LINKS.launchDeck, "."),
        },
        { id: "colours", title: "Choose the map colours", section: "Design", done: 13 },
        {
          id: "map-labels",
          title: LINKS.labelsTask.label,
          section: "Design",
          label: "Accessibility",
          priority: "high",
          due: dates.today,
          description: words(
            "Mooring names overlap below 400 pixels. Bring it to ",
            LINKS.review,
            ".",
          ),
          comments: [
            [
              bob,
              2,
              "It is the font size, not the tiles. I can move the labels once you pick one.",
            ],
            ["me", 1, "14 pixels, and hide the pontoon numbers until you zoom in."],
            [bob, 0.4, "Done on my side. Have a look on a real phone?"],
          ],
        },
        {
          id: "ferry-page",
          title: "Check the ferry page with a screen reader",
          section: "Design",
          label: "Accessibility",
          due: dates.review,
        },
        {
          id: "sync-service",
          title: "Ask Bram about the sync service",
          section: "Build",
          label: "Client",
          assignee: bob,
          done: 3,
        },
        {
          id: "offline",
          title: "Keep the last tide times when there is no signal",
          section: "Build",
          assignee: bob,
          priority: "medium",
          due: addDays(dates.launch, -3),
        },
        {
          id: "launch-slides",
          title: LINKS.slidesTask.label,
          section: "Launch",
          priority: "medium",
          due: addDays(dates.launch, -2),
          description: words(LINKS.launchDeck, " needs a picture on slide two."),
        },
        {
          id: "press-note",
          title: "Send the short announcement to the harbour office",
          section: "Launch",
          label: "Client",
          assignee: sam,
          due: addDays(dates.launch, -1),
          description: words("The dates are in ", LINKS.launchPlan, "."),
        },
        {
          id: "cake",
          title: "Order the launch cake",
          section: "Launch",
          due: addDays(dates.launch, -2),
          description: "Lemon. Bob is allergic to nuts.",
        },
      ],
    },
    {
      title: "Lisbon weekend",
      colour: COLOURS.orange,
      created: 9,
      people: [maya, bob],
      sections: [],
      labels: [["Book", COLOURS.orange]],
      tasks: [
        { id: "flights", title: "Book flights", label: "Book", done: 6 },
        { id: "flat", title: "Choose a flat", label: "Book", assignee: maya, done: 3 },
        {
          id: "insurance",
          title: LINKS.insuranceTask.label,
          priority: "high",
          due: addDays(dates.today, 2),
          description: "The old policy ends the day we fly. It is in Wallet.",
        },
        {
          id: "museum",
          title: "Tickets for the tile museum",
          label: "Book",
          assignee: bob,
          due: addDays(dates.lisbon.start, -7),
        },
        {
          id: "pack",
          title: "Pack",
          due: addDays(dates.lisbon.start, -1),
          description: words("The list is ", LINKS.packing, "."),
        },
        {
          id: "settle-up",
          title: "Settle up with Maya and Bob",
          due: addDays(dates.lisbon.end, 2),
          description: words("Everything we spend goes in ", LINKS.tripCosts, "."),
        },
      ],
    },
    {
      title: "Little Lantern open day",
      colour: COLOURS.green,
      created: 17,
      people: [dana, alex],
      sections: ["Before the day", "On the day"],
      labels: [["Garden", COLOURS.green]],
      tasks: [
        {
          id: "gate",
          title: "Mend the gate",
          section: "Before the day",
          done: dates.gardenDaysAgo,
        },
        {
          id: "poster",
          title: LINKS.posterTask.label,
          section: "Before the day",
          priority: "medium",
          due: addDays(dates.openDay, -6),
          description: words(
            "Twenty copies, on green paper. Times are in ",
            LINKS.openDayPlan,
            ".",
          ),
          comments: [
            [dana, 1, "The library will put two in the window if we bring them by the weekend."],
          ],
        },
        {
          id: "north-border",
          title: "Plant the lavender in the north border",
          section: "Before the day",
          label: "Garden",
          assignee: dana,
          due: addDays(dates.openDay, -1),
          description: words("Spacing and jobs are in ", LINKS.planting, "."),
        },
        {
          id: "rota",
          title: "Fill the last two gaps in the rota",
          section: "Before the day",
          assignee: alex,
          due: addDays(dates.openDay, -4),
          description: words(LINKS.rota),
        },
        {
          id: "welcome",
          title: "Give the welcome talk",
          section: "On the day",
          due: dates.openDay,
          description: words("With ", LINKS.gardenDeck, "."),
        },
      ],
    },
  ];
  story.setClock(daysAgo(now, 41));
  const inbox = await store.bootstrapInbox();
  for (const project of projects) {
    story.setClock(daysAgo(now, project.created));
    let stored = await store.createProject(project.title);
    stored = await store.updateProject(stored, (tracker) => {
      tracker.color = project.colour;
      tracker.setGroupMembers([session.webId, ...project.people.map(({ webId }) => webId)]);
      for (const [position, name] of project.sections.entries())
        tracker.defineCategory("Section", name, position);
      for (const [name, colour] of project.labels)
        tracker.defineCategory("Label", name, undefined, colour);
    });
    await addTasks(stored, project.tasks, project.created);
  }
  await addTasks(
    inbox,
    [
      {
        id: "call-carol",
        title: "Call Carol about Sunday lunch",
        due: dates.today,
        time: "18:00",
      },
      { id: "library-books", title: "Take the library books back", due: addDays(dates.today, 1) },
      { id: "umbrella", title: "Give Maya her umbrella back", due: addDays(dates.today, -1) },
      {
        id: "water-seedlings",
        title: "Water the seedlings",
        due: dates.today,
        recurrence: { frequency: "DAILY" },
      },
      { id: "gift", title: "Find a present for Carol", description: words(LINKS.gifts) },
      { id: "boots", title: "Get the boots repaired", done: 5 },
    ],
    8,
  );

  async function addTasks(project: StoredProject, tasks: StoryTask[], created: number) {
    for (const [index, item] of tasks.entries()) {
      const { tracker } = project;
      const categories = [
        tracker.sections.find(({ name }) => name === item.section)?.id,
        tracker.labels.find(({ name }) => name === item.label)?.id,
      ].filter((id): id is string => !!id);
      const made = daysAgo(now, Math.max(created - index * 0.4, (item.done ?? 0) + 0.5));
      story.setClock(item.done === undefined ? made : daysAgo(now, item.done));
      const task = await store.createTask(
        project,
        {
          title: item.title,
          state: item.done === undefined ? "open" : "closed",
          created: new Date(made),
          creator: session.webId,
          rank: index + 1,
          ...(item.done === undefined ? {} : { endedAt: story.clock() }),
          ...(item.description ? { description: item.description } : {}),
          ...(item.priority ? { priority: item.priority } : {}),
          ...(item.assignee ? { assignee: item.assignee.webId } : {}),
          ...(categories.length ? { categoryTypes: categories } : {}),
          ...(item.recurrence ? { recurrence: item.recurrence } : {}),
          ...(!item.due
            ? {}
            : item.time
              ? { dueDate: new Date(`${item.due}T${item.time}:00`) }
              : { allDay: item.due, dueDate: new Date(`${item.due}T00:00:00`) }),
        },
        item.id,
      );
      for (const [author, ago, text] of item.comments ?? []) {
        story.setClock(daysAgo(now, ago));
        const webId = author === "me" ? session.webId : author.webId;
        await new TaskCommentStore(project, task, webId, session.fetch).create(
          text,
          webId,
          story.clock(),
        );
      }
    }
  }
}
