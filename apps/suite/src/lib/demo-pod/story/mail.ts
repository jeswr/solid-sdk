// AUTHORED-BY Claude Opus 5.6
import { MailClient } from "@/apps/mail/lib/client";
import { daysAgo, type StoryContext } from "./context";
import { ALICE, addDays, BOOKINGS, BRAM, daysBetween, longDay, PEOPLE, shortDay } from "./facts";

interface Address {
  name: string;
  email: string;
}
interface Message {
  id: string;
  from: Address;
  to?: Address[];
  ago: number;
  subject: string;
  /** Mailbox and label names, as a mail export lists them. */
  labels: string[];
  text: string[];
  /** The message this answers. Its own thread, when absent. */
  replyTo?: string;
  attachment?: { name: string; type: string; text: string };
}
/** The mailbox's name in the account list. */
export const MAIL_ACCOUNT = "alice";
const messageId = (id: string) => `<${id}@example.org>`;

function mbox(messages: readonly Message[], now: number): string {
  return messages
    .map((message) => {
      const date = new Date(daysAgo(now, message.ago));
      const address = ({ name, email }: Address) => `${name} <${email}>`;
      const ancestors: string[] = [];
      for (let id = message.replyTo; id; id = messages.find((other) => other.id === id)?.replyTo)
        ancestors.unshift(messageId(id));
      const boundary = `story-${message.id}`;
      const body = message.text.join("\n\n");
      const headers = [
        `Message-ID: ${messageId(message.id)}`,
        `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
        `From: ${address(message.from)}`,
        `To: ${(message.to ?? [ALICE]).map(address).join(", ")}`,
        ...(message.from === ALICE ? [] : [`Delivered-To: ${ALICE.email}`]),
        `Subject: ${message.subject}`,
        `X-Gmail-Labels: ${message.labels.join(",")}`,
        ...(message.from === ALICE
          ? []
          : [`Received: by mx.example; ${date.toUTCString().replace("GMT", "+0000")}`]),
        ...(ancestors.length
          ? [`In-Reply-To: ${ancestors.at(-1)}`, `References: ${ancestors.join(" ")}`]
          : []),
        "MIME-Version: 1.0",
      ];
      const plain = "Content-Type: text/plain; charset=utf-8";
      const content = message.attachment
        ? [
            `Content-Type: multipart/mixed; boundary="${boundary}"`,
            "",
            `--${boundary}`,
            plain,
            "",
            body,
            `--${boundary}`,
            `Content-Type: ${message.attachment.type}; name="${message.attachment.name}"`,
            `Content-Disposition: attachment; filename="${message.attachment.name}"`,
            "",
            message.attachment.text,
            `--${boundary}--`,
          ]
        : [plain, "", body];
      const line = `From story@example.org ${date.toUTCString().replace(/,|GMT/g, "")}`;
      return `${[line, ...headers, ...content].join("\n")}\n\n`;
    })
    .join("");
}

export async function seedMail(story: StoryContext): Promise<void> {
  const { dates, now, session } = story;
  const { carol, dana, maya, sam, alex } = PEOPLE;
  const airline = { name: "Example Air", email: "bookings@air.example.org" };
  const stays = { name: "Example Stays", email: "hello@stays.example.org" };
  const rail = { name: "Example Rail", email: "tickets@rail.example.org" };
  const library = { name: "Merewick library", email: "desk@library.example.org" };
  const bakery = { name: "Quay Street Bakery", email: "orders@bakery.example.org" };
  const insurance = { name: "Fern & Finch Assurance", email: "cover@insurance.example.org" };
  const messages: Message[] = [
    {
      id: "ghent-train",
      from: rail,
      ago: daysBetween(dates.ghent.start, dates.today) + 14,
      subject: `Your tickets to Ghent (${BOOKINGS.ghentTrain})`,
      labels: ["Archived", "Opened", "Travel"],
      text: [
        "Dear Alice Wilder,",
        `Two return tickets from London St Pancras to Ghent Sint-Pieters, leaving at 10:00 on ${longDay(dates.ghent.start)}.`,
        `Booking reference: ${BOOKINGS.ghentTrain}`,
        "Have a good trip.",
      ],
    },
    {
      id: "brief-1",
      from: BRAM,
      ago: 43,
      subject: "Harbour Map: shall we do this?",
      labels: ["Archived", "Opened", "Harbour Map"],
      text: [
        "Hi Alice,",
        "We talked it over this morning and the answer is yes. The harbour office will give us the ferry and tide data, and the sync service can publish it every five minutes.",
        "Could you send a short brief we can all agree on?",
        "Bram\nOpen Data Works",
      ],
    },
    {
      id: "brief-2",
      from: ALICE,
      to: [BRAM],
      replyTo: "brief-1",
      ago: 41,
      subject: "Re: Harbour Map: shall we do this?",
      labels: ["Sent", "Opened", "Harbour Map"],
      text: [
        "Hi Bram,",
        "Very happy to hear it. The brief is written, it is called Harbour Map brief. The short version: someone standing in the rain gets their answer in ten seconds, with one hand.",
        "Alice",
      ],
    },
    {
      id: "ghent-photos",
      from: carol,
      ago: 17,
      subject: "The waffle picture!!",
      labels: ["Inbox", "Opened", "Starred", "Family"],
      text: [
        "Al,",
        "Please send me the big version of the waffle picture. And the one of the water when it all went gold.",
        "Same again next year? I already have a spreadsheet.",
        "C x",
      ],
    },
    {
      id: "open-day-1",
      from: dana,
      to: [ALICE, alex],
      ago: 7,
      subject: "Open day: we have a date",
      labels: ["Inbox", "Opened", "Garden"],
      text: [
        "Hello both,",
        `It is settled: ${longDay(dates.openDay)}, 10:00 to 15:00. The library will lend us the long table and put posters in the window.`,
        "Alice, are you still happy to do the poster and the welcome? Alex, could you run the rota?",
        "Dana",
      ],
    },
    {
      id: "open-day-2",
      from: ALICE,
      to: [dana, alex],
      replyTo: "open-day-1",
      ago: 6.8,
      subject: "Re: Open day: we have a date",
      labels: ["Sent", "Opened", "Garden"],
      text: ["Yes to both! I will share a plan for the day this week.", "Alice"],
    },
    {
      id: "open-day-3",
      from: alex,
      to: [ALICE, dana],
      replyTo: "open-day-2",
      ago: 2.4,
      subject: "Re: Open day: we have a date",
      labels: ["Inbox", "Opened", "Garden"],
      text: [
        "Rota attached as it stands, and it is in the shared sheet too. Two gaps left in the afternoon, both easy jobs.",
        "Alex",
      ],
      attachment: {
        name: "open-day-rota.csv",
        type: "text/csv",
        text: "Time,Job,First,Second\n10:00,Gate and tea,Alex,Priya\n13:30,Garden walk,Dana,Gap\n14:30,Seed swap,Tomas,Gap",
      },
    },
    {
      id: "flight",
      from: airline,
      ago: 6,
      subject: `Booking confirmed: London to Lisbon (${BOOKINGS.flight})`,
      labels: ["Inbox", "Opened", "Starred", "Travel"],
      text: [
        "Dear Alice Wilder,",
        "Your flights are booked for three passengers: Alice Wilder, Maya Quill and Bob Meadow.",
        `Out: EX204, ${longDay(dates.lisbon.start)}, 09:30 from London Heathrow, arriving in Lisbon at 12:15.\nBack: EX205, ${longDay(dates.lisbon.end)}, 17:20 from Lisbon, arriving at London Heathrow at 20:00.`,
        `Booking reference: ${BOOKINGS.flight}\nTotal paid: £408.00`,
        "Example Air",
      ],
    },
    {
      id: "sync-1",
      from: ALICE,
      to: [BRAM],
      ago: 4.5,
      subject: "Sync service: one question",
      labels: ["Sent", "Opened", "Harbour Map"],
      text: [
        "Hi Bram,",
        "Bob asks what happens on the map if the sync service misses a turn. Do we show the last times, or nothing?",
        "Alice",
      ],
    },
    {
      id: "sync-2",
      from: BRAM,
      replyTo: "sync-1",
      ago: 3.1,
      subject: "Re: Sync service: one question",
      labels: ["Inbox", "Opened", "Harbour Map"],
      text: [
        "Hi Alice,",
        "Show the last times and say how old they are. It has now run for a full week without a gap, so I hope nobody ever sees it.",
        "Bram",
      ],
    },
    {
      id: "flat",
      from: stays,
      ago: 3,
      subject: `You're staying at Casa da Aurora (${BOOKINGS.stay})`,
      labels: ["Inbox", "Opened", "Travel"],
      text: [
        "Hello Alice,",
        `Your stay is confirmed from 15:00 on ${longDay(dates.lisbon.start)} to 11:00 on ${longDay(dates.lisbon.end)}.`,
        "Casa da Aurora (fictional), 12 Example Square, Lisbon. The balcony gets the evening sun.",
        `Confirmation: ${BOOKINGS.stay}\nPaid: £330.00`,
      ],
    },
    {
      id: "insurance",
      from: insurance,
      ago: 1.6,
      subject: "Your travel insurance is about to end",
      labels: ["Inbox", "Unread", "Travel"],
      text: [
        "Dear Alice Wilder,",
        `Your policy DEMO-INS-731 ends on ${longDay(dates.lisbon.start)}. If you are planning to travel, please renew before then.`,
        "Fern & Finch Assurance",
      ],
    },
    {
      id: "library",
      from: library,
      ago: 1.3,
      subject: `Two books due back on ${longDay(addDays(dates.today, 1))}`,
      labels: ["Inbox", "Unread"],
      text: [
        "Hello Alice,",
        "A field guide to harbour birds\nThe Clockwork Orchard",
        "You can renew them once more if nobody else is waiting. And yes, the long table is yours for the open day.",
        "Merewick library",
      ],
    },
    {
      id: "maya",
      from: maya,
      ago: 0.9,
      subject: "Tarts: a shortlist",
      labels: ["Inbox", "Opened", "Travel"],
      text: [
        "I have done some very serious research and we need to visit at least five bakeries. I am only sorry it cannot be more.",
        "Also: are you bringing the big camera or the small one? I would like to pack exactly one of whatever you are not packing.",
        "M",
      ],
    },
    {
      id: "cake",
      from: bakery,
      ago: 0.6,
      subject: "Your question about a launch cake",
      labels: ["Inbox", "Unread"],
      text: [
        "Hello Alice,",
        `A lemon cake for twelve, without nuts, is no problem for ${longDay(dates.launch)}. We need to know two days before.`,
        "Could you tell us what it should say on top?",
        "Quay Street Bakery",
      ],
    },
    {
      id: "launch-1",
      from: BRAM,
      to: [ALICE, sam],
      ago: 0.15,
      subject: `Harbour Map: ready for ${shortDay(dates.launch)}?`,
      labels: ["Inbox", "Unread", "Starred", "Harbour Map"],
      text: [
        "Hi Alice, hi Sam,",
        "The harbour office asked me for the date again, so I would like to give them one we will keep. Are we still good for the launch?",
        "I will open the presentation and hand over to Alice after the first slide. Could you send me the slides the day before?",
        "Bram",
      ],
    },
  ];
  const ordered = [...messages].sort((a, b) => b.ago - a.ago);
  story.setClock(daysAgo(now, 0.1));
  const client = new MailClient(session.fetch, session.storageUrl, session.webId, session.mode);
  const result = await client.importMailbox(
    MAIL_ACCOUNT,
    (async function* () {
      yield new TextEncoder().encode(mbox(ordered, now));
    })(),
  );
  if (result.failed) throw new Error("Couldn't write the story's mail");
  // Alice has started the answer to Bram but not sent it.
  await client.saveDraft(MAIL_ACCOUNT, {
    to: [BRAM.email],
    cc: [],
    subject: `Re: Harbour Map: ready for ${shortDay(dates.launch)}?`,
    text: `Hi Bram,\n\nYes, ${longDay(dates.launch)} it is. Two small things to finish first, both on the list.\n\nSlides will be with you the day before.\n\nAlice`,
  });
}
