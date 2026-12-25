// AUTHORED-BY Claude Opus 5.6
/** Starting points for a new presentation. */
import { type Deck, newDeck, newSlide, renumber, type Slide } from "@jeswr/solid-slides";

/** A presentation's name until it is given one, by hand or from its first title. */
export const UNTITLED = "Untitled presentation";

export function blankDeck(now = new Date()): Deck {
  const deck = newDeck(UNTITLED, now);
  return { ...deck, slides: [{ ...(deck.slides[0] as Slide), title: "" }] };
}
type Page = Pick<Slide, "layout" | "title"> & Partial<Pick<Slide, "body" | "secondBody" | "notes">>;
export interface DeckTemplate {
  id: string;
  name: string;
  about: string;
  theme: Deck["theme"];
  look?: Pick<Deck, "fonts" | "accent" | "transition">;
  slides: Page[];
}
export const TEMPLATES: readonly DeckTemplate[] = [
  {
    id: "update",
    name: "Project update",
    about: "Where things stand, what is next and what you need.",
    theme: "light",
    slides: [
      { layout: "title", title: "Project update", body: "Your name, today's date" },
      {
        layout: "title-and-body",
        title: "In short",
        body: "- What we set out to do\n- Where we are now\n- What we need from you",
        notes: "Give the answer first. The detail can wait for the next slides.",
      },
      {
        layout: "two-column",
        title: "Progress",
        body: "**Done**\n\n- First finished thing\n- Second finished thing",
        secondBody: "**Next**\n\n- First thing to do\n- Second thing to do",
      },
      {
        layout: "title-and-body",
        title: "Risks",
        body: "1. What could slow us down\n2. What we are doing about it",
      },
      { layout: "section", title: "Decisions for today", body: "What we would like to agree" },
    ],
  },
  {
    id: "pitch",
    name: "Pitch",
    about: "A problem, your answer and what you are asking for.",
    theme: "dark",
    slides: [
      { layout: "title", title: "The idea in a few words", body: "Who you are" },
      {
        layout: "title-and-body",
        title: "The problem",
        body: "> A sentence from someone who has this problem.",
        notes: "Tell the story of one person. Pause after the quote.",
      },
      { layout: "image", title: "What it looks like", body: "Describe what people see here." },
      {
        layout: "two-column",
        title: "Why it works",
        body: "### Today\n\nHow people manage now",
        secondBody: "### With this\n\nWhat changes for them",
      },
      { layout: "section", title: "What we are asking for", body: "One clear request" },
    ],
  },
  {
    id: "lesson",
    name: "Lesson",
    about: "Aims, an activity and questions to finish.",
    theme: "warm",
    slides: [
      { layout: "title", title: "Lesson title", body: "Subject and class" },
      {
        layout: "title-and-body",
        title: "By the end you will be able to",
        body: "- Explain the main idea\n- Use it in an example\n- Say when it does not apply",
      },
      { layout: "image", title: "Look at this", body: "What do you notice?" },
      {
        layout: "title-and-body",
        title: "Your turn",
        body: "1. Work with the person next to you\n2. Try the example\n3. Be ready to share",
        notes: "Allow ten minutes, then ask two pairs to share.",
      },
      { layout: "section", title: "Questions", body: "What is still unclear?" },
    ],
  },
  {
    id: "photos",
    name: "Photo story",
    about: "Large pictures with a few words each.",
    theme: "contrast",
    slides: [
      { layout: "title", title: "Where we went", body: "When, and who came" },
      { layout: "image", title: "The first morning" },
      { layout: "image", title: "Something unexpected", body: "What happened next" },
      { layout: "image", title: "The way home" },
    ],
  },
  {
    id: "meeting",
    name: "Team meeting",
    about: "An agenda, what changed since last time, and who does what.",
    theme: "ocean",
    slides: [
      { layout: "title", title: "Team meeting", body: "Date and who is here" },
      {
        layout: "title-and-body",
        title: "Today",
        body: "1. Good news\n2. Since last time\n3. Needs a decision\n4. Who does what",
      },
      {
        layout: "two-column",
        title: "Since last time",
        body: "**Going well**\n\n- Something to celebrate\n- Something that worked",
        secondBody: "**Stuck**\n\n- What is in the way\n- Who could help",
      },
      {
        layout: "title-and-body",
        title: "Who does what",
        body: "| What | Who | By when |\n| --- | --- | --- |\n| First action | Name | Day |\n| Second action | Name | Day |\n| Third action | Name | Day |",
        notes: "Read each line out and ask its owner to say yes.",
      },
    ],
  },
  {
    id: "findings",
    name: "Research findings",
    about: "A question, how you looked into it and what you found.",
    theme: "slate",
    look: { fonts: "editorial" },
    slides: [
      { layout: "title", title: "What we found out", body: "Your names and where you work" },
      {
        layout: "title-and-body",
        title: "The question",
        body: "What we wanted to know, in one sentence.\n\n- Why it matters\n- What was known before",
      },
      {
        layout: "title-and-body",
        title: "How we looked into it",
        body: "1. Who or what we studied\n2. What we measured\n3. How we compared the results",
      },
      {
        layout: "image",
        title: "The main result",
        body: "Say what the chart shows, so nobody has to work it out.",
        notes: "Explain the axes before the result.",
      },
      {
        layout: "two-column",
        title: "What it means",
        body: "**We can say**\n\n- What the results support",
        secondBody: "**We can't say yet**\n\n- What needs another study",
      },
      { layout: "section", title: "Thank you", body: "Where to read more and how to reach us" },
    ],
  },
  {
    id: "workshop",
    name: "Workshop",
    about: "A welcome, a plan for the day and activities to do together.",
    theme: "citrus",
    look: { transition: "slide" },
    slides: [
      { layout: "title", title: "Welcome to the workshop", body: "Who is running it" },
      {
        layout: "title-and-body",
        title: "Our plan",
        body: "| Time | What we do |\n| --- | --- |\n| 10:00 | Say hello |\n| 10:15 | First activity |\n| 11:00 | Break |\n| 11:15 | Second activity |\n| 12:00 | Share and finish |",
      },
      {
        layout: "title-and-body",
        title: "Say hello",
        body: "- Your name\n- What brought you here\n- One thing you hope to take home",
      },
      {
        layout: "section",
        title: "Activity: ten ideas in ten minutes",
        body: "Write down every idea, even the odd ones",
        notes: "Start a timer. Say when there are two minutes left.",
      },
      {
        layout: "two-column",
        title: "What did we learn?",
        body: "**Keep doing**\n\n- What worked",
        secondBody: "**Try next**\n\n- What to change",
      },
    ],
  },
  {
    id: "celebration",
    name: "Celebration",
    about: "For a birthday, a leaving party or a wedding.",
    theme: "berry",
    look: { fonts: "classic", transition: "fade" },
    slides: [
      { layout: "title", title: "Happy birthday!", body: "With love from all of us" },
      { layout: "image", title: "How it started" },
      { layout: "image", title: "A day we still talk about", body: "What happened" },
      {
        layout: "title-and-body",
        title: "In our words",
        body: "> A kind sentence from a friend.\n\n> Another one, from family.",
      },
      { layout: "section", title: "Here's to the next one", body: "Raise a glass" },
    ],
  },
  {
    id: "portfolio",
    name: "Portfolio",
    about: "Who you are, your best work and how to reach you.",
    theme: "forest",
    look: { fonts: "editorial" },
    slides: [
      { layout: "title", title: "Your name", body: "What you make" },
      {
        layout: "title-and-body",
        title: "About me",
        body: "Two or three sentences about you and the work you enjoy most.",
      },
      { layout: "image", title: "First piece", body: "What it is and what you did" },
      { layout: "image", title: "Second piece", body: "What it is and what you did" },
      { layout: "section", title: "Get in touch", body: "Your email or website" },
    ],
  },
];
export function deckFromTemplate(template: DeckTemplate, now = new Date()): Deck {
  return {
    ...newDeck(template.name, now),
    ...template.look,
    theme: template.theme,
    slides: renumber(template.slides.map((page) => ({ ...newSlide(), ...page }))),
  };
}
/** The slide that shows what a template looks like. */
export const templateCover = ({ slides }: DeckTemplate): Slide => ({
  ...newSlide("cover"),
  ...(slides[0] as Page),
});
