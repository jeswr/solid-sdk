// AUTHORED-BY Claude Opus 5.6
import type { ChipRef } from "@jeswr/suite-sdk/chips/core";
import { createNotesStore } from "@/apps/notes/lib/model/store";
import { type Block, blocksToHtml, bullets, heading, tasks, text } from "./blocks";
import { daysAgo, type StoryContext } from "./context";
import { daysBetween, LINKS, longDay, PEOPLE, type Person, shortDay } from "./facts";

export const personChip = (person: Person): ChipRef => ({
  iri: person.webId,
  kind: "person",
  label: person.name,
});

export async function seedNotes(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const { bob, carol, dana, maya } = PEOPLE;
  const place = (name: string): ChipRef => ({ iri: story.place(name), kind: "place", label: name });
  const store = createNotesStore({
    fetch: session.fetch,
    podRoot: session.storageUrl,
    webId: session.webId,
    now: story.clock,
  });
  const notes: {
    title: string;
    ago: number;
    labels: string[];
    body: Block[];
    reminder?: string;
  }[] = [
    {
      title: "Books to look for",
      ago: 34,
      labels: ["Home"],
      body: [
        tasks(
          [true, ["The Clockwork Orchard (book club)"]],
          [false, ["Letters from the Moon"]],
          [true, ["A field guide to harbour birds, for work, honestly"]],
          [false, ["Something short for the plane"]],
        ),
      ],
    },
    {
      title: LINKS.gifts.label,
      ago: 15,
      labels: ["Family"],
      body: [
        text(personChip(carol), " keeps saying she needs nothing. She is wrong."),
        bullets(
          ["The blue mug from the shop by ", place("Graslei waterfront")],
          ["A print of one of the ", LINKS.ghentAlbum],
          ["Seeds for her balcony, ask ", personChip(dana)],
        ),
      ],
    },
    {
      title: "Weekday soup",
      ago: 12,
      labels: ["Home"],
      body: [
        text("Onion, carrot, celery, a tin of beans, a tin of tomatoes, stock, whatever is left."),
        text("Lemon at the end. ", { bold: "Always" }, " lemon at the end."),
      ],
    },
    {
      title: LINKS.planting.label,
      ago: 5,
      labels: ["Garden"],
      body: [
        text(
          "For ",
          LINKS.openDay,
          " at ",
          place("Little Lantern garden"),
          ". The plan is in ",
          LINKS.openDayPlan,
          ".",
        ),
        bullets(
          ["North border: lavender, 40 cm apart. ", personChip(dana), " brings the plants."],
          ["Beds 3 and 4: leave clear for the children's planting table"],
          ["Gate end: herbs, so people smell them first"],
        ),
        tasks(
          [true, ["Mend the gate"]],
          [true, ["Collect two trays of seedlings"]],
          [false, ["Borrow the long table from the library"]],
          [false, [LINKS.posterTask]],
        ),
      ],
    },
    {
      title: LINKS.lisbonIdeas.label,
      ago: 3,
      labels: ["Travel"],
      body: [
        text(
          "Collected with ",
          personChip(maya),
          " and ",
          personChip(bob),
          " in ",
          LINKS.lisbonRoom,
          ".",
        ),
        bullets(
          ["Tram up the hill early, before it is full"],
          ["A morning at the tile museum (Bob)"],
          ["Custard tarts. Compare at least three places, for science"],
          ["The ferry across the river at sunset, and call it research for the Harbour Map"],
          ["One slow day with no plan at all"],
        ),
      ],
    },
    {
      title: LINKS.packing.label,
      ago: 1,
      labels: ["Travel"],
      reminder: new Date(`${dates.lisbon.start}T06:00:00Z`).toISOString(),
      body: [
        text(
          "We leave on ",
          { bold: longDay(dates.lisbon.start) },
          ". Times are in ",
          LINKS.trips,
          ".",
        ),
        tasks(
          [true, ["Find passport"]],
          [false, [LINKS.insuranceTask]],
          [false, ["Good walking shoes, not the new ones"]],
          [false, ["Light raincoat"]],
          [false, ["Chargers and the travel plug"]],
          [false, ["Sketchbook and two pens"]],
          [false, ["Book for the plane"]],
        ),
        text("Costs so far are in ", LINKS.tripCosts, "."),
      ],
    },
    {
      title: LINKS.reviewNotes.label,
      ago: 0.3,
      labels: ["Work"],
      body: [
        text("For ", LINKS.review, " on ", { bold: longDay(dates.review) }, "."),
        heading("Decide", 3),
        tasks(
          [true, ["Ferry times go above tide times"]],
          [false, ["One colour for moorings, or two?"]],
          [false, ["Do we need a list view for launch, or can it wait?"]],
        ),
        heading("Bring", 3),
        bullets(
          [LINKS.launchPlan, " with the new dates"],
          ["What is left in ", LINKS.projectBudget],
          ["Bob's build, and ", LINKS.labelsTask, " if it is fixed by then"],
        ),
      ],
    },
  ];
  for (const { ago, title, labels, body, reminder } of notes) {
    story.setClock(daysAgo(now, ago));
    await store.create({
      title,
      labels,
      body: blocksToHtml(body),
      ...(reminder ? { reminder } : {}),
    });
  }
  // One finished note in the archive, so Archive is not an empty room.
  story.setClock(daysAgo(now, daysBetween(dates.ghent.start, dates.today) + 1));
  const done = await store.create({
    title: "Packing for Ghent",
    labels: ["Travel"],
    body: blocksToHtml([
      text(`${shortDay(dates.ghent.start)}, by train, with `, personChip(carol), "."),
      tasks(
        [true, ["Train tickets"]],
        [true, ["Two pairs of dry socks"]],
        [true, ["Camera, charged this time"]],
      ),
    ]),
  });
  await store.archive(done);
}
