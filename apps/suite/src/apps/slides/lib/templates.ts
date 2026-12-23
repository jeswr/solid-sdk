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
];
export function deckFromTemplate(template: DeckTemplate, now = new Date()): Deck {
  return {
    ...newDeck(template.name, now),
    theme: template.theme,
    slides: renumber(template.slides.map((page) => ({ ...newSlide(), ...page }))),
  };
}
/** The slide that shows what a template looks like. */
export const templateCover = ({ slides }: DeckTemplate): Slide => ({
  ...newSlide("cover"),
  ...(slides[0] as Page),
});
