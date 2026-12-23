// AUTHORED-BY Claude Opus 5.6
import { createDocsStore } from "@/apps/docs/lib/model/store";
import {
  type Block,
  blocksToHtml,
  blocksToUpdate,
  bullets,
  heading,
  tasks,
  text,
  wordCount,
} from "./blocks";
import { daysAgo, type StoryContext } from "./context";
import { BRAM, LINKS, longDay, PEOPLE } from "./facts";
import { personChip } from "./notes";

export async function seedDocs(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const { bob, carol, dana, sam, alex } = PEOPLE;
  const documents: { title: string; slug: string; ago: number; body: Block[] }[] = [
    {
      title: LINKS.brief.label,
      slug: "harbour-map-brief",
      ago: 41,
      body: [
        heading("Harbour Map", 1),
        text(
          "A website that shows what is happening in the harbour right now, made by Northbank Studio for ",
          { bold: BRAM.company },
          ".",
        ),
        heading("Why"),
        text(
          "The harbour already publishes tide times, ferry times and moorings, in three places and three formats. People ask at the kiosk instead.",
        ),
        heading("Who it is for"),
        bullets(
          [{ bold: "Passengers" }, " who want to know if the ferry is running"],
          [{ bold: "Boat owners" }, " looking for a mooring tonight"],
          [{ bold: "Harbour staff" }, " who are tired of answering both questions"],
        ),
        heading("What good looks like"),
        text("Someone standing in the rain gets their answer in ten seconds, with one hand."),
        heading("Team"),
        bullets(
          [personChip(sam), ", producer"],
          ["Alice Wilder, design"],
          [personChip(bob), ", build"],
          [`${BRAM.name}, ${BRAM.company}`],
        ),
      ],
    },
    {
      title: LINKS.ghentDiary.label,
      slug: "three-days-in-ghent",
      ago: 17,
      body: [
        heading("Three days in Ghent", 1),
        text("With ", personChip(carol), ". The pictures are in ", LINKS.ghentAlbum, "."),
        heading("Friday"),
        text(
          "The train was on time and we were not. Dropped our bags and walked straight to ",
          { iri: story.place("Graslei waterfront"), kind: "place", label: "Graslei waterfront" },
          ", where everything had turned gold.",
        ),
        heading("Saturday"),
        text(
          "Up all the steps of ",
          { iri: story.place("Gravensteen castle"), kind: "place", label: "Gravensteen castle" },
          ". Then waffles. Then, after a serious discussion, more waffles.",
        ),
        heading("Sunday"),
        text("One last walk by the canal before the train home."),
        heading("Next time"),
        bullets(
          ["Stay four days"],
          ["Take the boat"],
          ["Learn to say thank you properly before we arrive"],
        ),
      ],
    },
    {
      title: LINKS.openDayPlan.label,
      slug: "open-day-plan",
      ago: 5.25,
      body: [
        heading("Little Lantern open day", 1),
        text(
          { bold: `${longDay(dates.openDay)}, 10:00 to 15:00` },
          ". Everyone is welcome and nobody needs to know anything about plants.",
        ),
        heading("The day"),
        bullets(
          ["10:00 Gate opens, tea on. ", personChip(alex)],
          ["10:30 Welcome and slides: ", LINKS.gardenDeck],
          ["11:00 Planting table for children"],
          ["12:30 Soup and bread"],
          ["13:30 Walk round the beds with ", personChip(dana)],
          ["14:30 Seed swap"],
        ),
        heading("Still to do"),
        tasks(
          [true, ["Ask the library about the long table"]],
          [false, [LINKS.posterTask]],
          [false, ["Fill the last two gaps in ", LINKS.rota]],
          [false, ["Plant the north border: ", LINKS.planting]],
        ),
        heading("If it rains"),
        text("Same plan, under the big tarpaulin, with more tea."),
      ],
    },
    {
      title: LINKS.launchPlan.label,
      slug: "launch",
      ago: 0.2,
      body: [
        heading("Harbour Map launch plan", 1),
        text(
          "We go live on ",
          { bold: longDay(dates.launch) },
          ": ",
          LINKS.launch,
          ". The background is in ",
          LINKS.brief,
          ".",
        ),
        heading("Before launch"),
        tasks(
          [true, ["Harbour office agrees the wording on the ferry page"]],
          [true, ["Sync service running for a full week without a gap (Bram)"]],
          [false, [LINKS.labelsTask]],
          [false, [LINKS.slidesTask, " for ", LINKS.launchDeck]],
          [false, ["Agree the last open questions at ", LINKS.review]],
        ),
        heading("On the day"),
        bullets(
          ["09:00 ", personChip(bob), " switches the address over"],
          ["09:30 Everyone checks it on their own phone, outside"],
          ["10:00 Bram opens at the harbour office, then Alice shows the map"],
          ["11:00 Cake. ", personChip(sam), " cuts it"],
        ),
        heading("Afterwards"),
        text(
          "Two weeks of feedback, then we fix the top five. There is a little left for that in ",
          LINKS.projectBudget,
          ".",
        ),
      ],
    },
  ];
  const store = createDocsStore({
    podRoot: session.storageUrl,
    webId: session.webId,
    fetchImpl: session.fetch,
  });
  for (const { ago, title, slug, body } of documents) {
    const at = daysAgo(now, ago);
    story.setClock(at);
    const instanceId = crypto.randomUUID();
    const { data } = await store.create(
      {
        title,
        instanceId,
        body: blocksToHtml(body),
        format: "text/html",
        wordCount: wordCount(body),
        now: new Date(at),
      },
      slug,
    );
    const saved = await session.fetch(`${data.updateLog}seed.bin`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: blocksToUpdate(body, instanceId) as Uint8Array<ArrayBuffer>,
    });
    if (!saved.ok) throw new Error(`Couldn't write the story document ${title}`);
  }
}
