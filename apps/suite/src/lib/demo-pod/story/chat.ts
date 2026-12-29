// AUTHORED-BY Claude Opus 5.6
import { type ChipRef, chipText } from "@jeswr/suite-sdk/chips/core";
import {
  createRoom,
  memberContainer,
  react,
  roomContainer,
  saveJoinedRoom,
  saveSeen,
  sendMessage,
} from "@/apps/chat/lib/model";
import { daysAgo, type StoryContext } from "./context";
import { LINKS, longDay, PEOPLE, type Person, shortDay } from "./facts";

type Words = string | ChipRef;
interface StoryMessage {
  from: Person | "me";
  /** How long ago it was sent, in days. Messages are listed oldest first. */
  ago: number;
  text: readonly Words[];
  /** Position of the message this one answers. */
  replyTo?: number;
  reactions?: readonly (readonly [Person | "me", string])[];
}

export async function seedChat(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const { bob, carol, dana, maya, sam, alex } = PEOPLE;
  const rooms: {
    slug: string;
    name: string;
    people: Person[];
    messages: StoryMessage[];
    /** Who read up to which message (its position), and how many days ago. */
    seen: readonly (readonly [Person, number, number])[];
  }[] = [
    {
      slug: "harbour-map",
      name: "Harbour Map",
      people: [bob, sam],
      seen: [
        [bob, 6, 0.2],
        [sam, 7, 0.04],
      ],
      messages: [
        { from: sam, ago: 6.1, text: ["Harbour office is happy with the ferry wording."] },
        {
          from: "me",
          ago: 6.05,
          text: ["That was the last thing on their list. I'll update ", LINKS.launchPlan],
          reactions: [[sam, "🎉"]],
        },
        {
          from: bob,
          ago: 2.2,
          text: ["Mooring names overlap on my phone. Is it just mine?"],
        },
        {
          from: "me",
          ago: 2.15,
          text: ["Not just yours. Made a task: ", LINKS.labelsTask],
          replyTo: 2,
        },
        {
          from: bob,
          ago: 1.1,
          text: ["Tiles are fixed, by the way. The boats show up now."],
          reactions: [
            ["me", "❤️"],
            [sam, "🎉"],
          ],
        },
        {
          from: sam,
          ago: 0.3,
          text: [
            "Can we do the last open questions in ",
            LINKS.review,
            "? I would like to leave with none.",
          ],
        },
        {
          from: "me",
          ago: 0.25,
          text: ["Yes. I've put them in ", LINKS.reviewNotes],
          replyTo: 5,
          reactions: [[sam, "👍"]],
        },
        {
          from: bob,
          ago: 0.05,
          text: ["Labels are done on my side. Can you look on a real phone before lunch?"],
        },
      ],
    },
    {
      slug: "lisbon-weekend",
      name: "Lisbon weekend",
      people: [maya, bob],
      // Maya has yet to see the last message.
      seen: [
        [maya, 6, 1.38],
        [bob, 7, 1.3],
      ],
      messages: [
        {
          from: maya,
          ago: 9,
          text: [`${shortDay(dates.lisbon.start)} works for me. Shall we?`],
          reactions: [
            ["me", "🎉"],
            [bob, "👍"],
          ],
        },
        { from: "me", ago: 8.9, text: ["Yes! I'll look at flights tonight."] },
        {
          from: "me",
          ago: 6,
          text: ["Flights are booked for the three of us. Everything is in ", LINKS.trips],
          reactions: [[maya, "❤️"]],
        },
        {
          from: maya,
          ago: 3.2,
          text: ["Found a flat with a balcony. 12 Example Square, three nights, £330 between us."],
        },
        { from: bob, ago: 3.1, text: ["Book it before someone else does"], replyTo: 3 },
        {
          from: "me",
          ago: 3,
          text: ["Booked. I've started ", LINKS.tripCosts, " so we can settle up at the end."],
        },
        {
          from: bob,
          ago: 1.4,
          text: ["Can the tile museum be non-negotiable please"],
          reactions: [
            ["me", "👍"],
            [maya, "😂"],
          ],
        },
        {
          from: "me",
          ago: 1.35,
          text: ["Added to ", LINKS.lisbonIdeas, ". Tarts are also non-negotiable."],
          replyTo: 6,
        },
      ],
    },
    {
      slug: "little-lantern",
      name: "Little Lantern",
      people: [dana, alex],
      seen: [
        [dana, 4, 1],
        [alex, 4, 0.8],
      ],
      messages: [
        {
          from: dana,
          ago: 5.3,
          text: [`The library said yes to ${longDay(dates.openDay)}. We can have the long table.`],
        },
        {
          from: "me",
          ago: 5.2,
          text: ["Wonderful. I've written it all down in ", LINKS.openDayPlan],
          reactions: [
            [dana, "❤️"],
            [alex, "👍"],
          ],
        },
        {
          from: alex,
          ago: 2.4,
          text: ["Two gaps left in ", LINKS.rota, ", both in the afternoon. Any volunteers?"],
        },
        { from: dana, ago: 1.2, text: ["The lavender is ready. North border on Saturday?"] },
        { from: "me", ago: 1.1, text: ["I'll be there with gloves and biscuits."], replyTo: 3 },
      ],
    },
    {
      slug: "carol",
      name: "",
      people: [carol],
      seen: [[carol, 1, 16.85]],
      messages: [
        { from: carol, ago: 17, text: ["Did you put the photos somewhere?"] },
        {
          from: "me",
          ago: 16.9,
          text: ["Here: ", LINKS.ghentAlbum, ". And I wrote it all up in ", LINKS.ghentDiary],
          reactions: [[carol, "❤️"]],
        },
        { from: carol, ago: 16.8, text: ["The waffle one is going on my wall."] },
        { from: carol, ago: 0.4, text: ["Lunch on Sunday? I'm cooking. Bring the good bread."] },
      ],
    },
  ];
  for (const { slug, name, people, messages, seen } of rooms) {
    const first = messages[0]?.ago ?? 0;
    story.setClock(daysAgo(now, first, 1));
    const { url } = await createRoom(session.fetch, session.storageUrl, slug, {
      name,
      creator: session.webId,
      created: story.clock(),
      members: people.map(({ webId }) => webId),
    });
    const room = roomContainer(new URL("./", url).href);
    await saveJoinedRoom(session.fetch, session.storageUrl, room);
    const sent: string[] = [];
    const webId = (who: Person | "me") => (who === "me" ? session.webId : who.webId);
    for (const [index, message] of messages.entries()) {
      story.setClock(daysAgo(now, message.ago));
      const id = `story-${index + 1}`;
      const { url: day } = await sendMessage(session.fetch, room, {
        id,
        author: webId(message.from),
        content: message.text
          .map((part) => (typeof part === "string" ? part : chipText(part)))
          .join(""),
        at: story.clock(),
        ...(message.replyTo === undefined ? {} : { inReplyTo: sent[message.replyTo] as string }),
      });
      const subject = `${day}#${id}`;
      sent.push(subject);
      for (const [who, emoji] of message.reactions ?? [])
        await react(session.fetch, room, {
          id: `story-${index + 1}-${webId(who).split(".")[0]?.slice(8)}`,
          actor: webId(who),
          message: subject,
          emoji,
          at: new Date(story.clock().getTime() + 60_000),
        });
    }
    for (const [{ webId: owner }, index, ago] of seen) {
      story.setClock(daysAgo(now, ago));
      const folder = { url: await memberContainer(room, owner), owner };
      const upTo = new Date(daysAgo(now, messages[index]?.ago ?? 0));
      await saveSeen(session.fetch, room, folder, upTo, story.clock());
    }
  }
}
