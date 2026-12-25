// AUTHORED-BY Claude Opus 5.6
/** The suite's own places, its apps and the pages of Settings, as things a search can find. */
import { createSuiteI18n, type en, type Translator } from "@jeswr/suite-i18n";
import type { AppSlug } from "@jeswr/suite-ui";
import { settingsPages } from "../settings/sections";
import type { AppDefinition, CreateLink } from "./registry";

export interface SearchPlace {
  id: string;
  /** Its name in the person's language, then in English. */
  names: readonly [string, string];
  href: string;
  /** Missing for a page of Settings and for Notifications. */
  app?: AppSlug;
  /** Everyday words for what it does, in English, as the text inside apps is. */
  words: string;
}
export interface PlaceMatch extends SearchPlace {
  /** Its name has the words typed; otherwise only what it does. */
  named: boolean;
}

const appWords: Record<AppSlug, string> = {
  home: "today start overview dashboard",
  drive: "files folders upload download",
  docs: "documents write word text",
  tasks: "todo to do list reminders",
  permissions: "access sharing privacy security who can see",
  calendar: "events meetings appointments schedule diary",
  contacts: "people address book phone numbers",
  notes: "notebook jot memo",
  photos: "pictures images albums camera gallery",
  chat: "messages conversations talk",
  sheets: "spreadsheets excel tables numbers",
  mail: "email inbox letters",
  music: "songs audio playlists listen",
  money: "budget bank spending finance transactions accounts",
  health: "fitness steps sleep weight medical",
  bookmarks: "links websites read later",
  insights: "statistics charts trends",
  forms: "surveys questionnaires polls",
  recipes: "cooking food meals shopping",
  media: "films movies tv shows books watch",
  journal: "diary mood writing",
  events: "invitations party rsvp",
  whiteboard: "drawing sketch canvas",
  wallet: "cards passes tickets id loyalty",
  places: "maps locations saved",
  slides: "presentations powerpoint deck",
  publish: "blog website pages",
  trips: "travel holidays flights itinerary",
  ask: "questions answers assistant",
  agent: "assistant automatic ai helper",
};
const settingsWords: Record<(typeof settingsPages)[number]["id"], string> = {
  account: "profile name picture email password sign out",
  legacy: "recovery death heirs family trusted people",
  appearance: "theme dark mode light language colours font text size density motion time format",
  groups: "family household team members",
  storage: "space usage pod quota",
  export: "download backup my data takeout copy",
  notifications: "alerts sounds quiet hours push",
  offline: "sync saved copies device connection",
  shortcuts: "keyboard keys hotkeys",
  assistants: "ai connect claude chatgpt",
  advanced: "technical developer install account ids",
  calendar: "week start working hours time zone",
};

const english = createSuiteI18n().t;

export function searchPlaces(
  t: Translator<typeof en>,
  apps: readonly Pick<AppDefinition, "slug" | "basePath">[],
): SearchPlace[] {
  return [
    ...apps.map(
      ({ slug, basePath }): SearchPlace => ({
        id: `app:${slug}`,
        names: [t(`apps.${slug}`), english(`apps.${slug}`)],
        href: basePath,
        app: slug,
        words: appWords[slug],
      }),
    ),
    {
      id: "settings",
      names: [t("settings.title"), english("settings.title")],
      href: "/settings",
      words: "preferences options",
    },
    {
      id: "notifications",
      names: [t("notifications.title"), english("notifications.title")],
      href: "/notifications",
      words: "alerts updates",
    },
    ...settingsPages.map(
      ({ id, label, href }): SearchPlace => ({
        id: `settings:${id}`,
        names: [t(label), english(label)],
        href,
        words: settingsWords[id],
      }),
    ),
  ];
}

/** What can be made, such as a presentation, found by the same words as in the palette. */
export const searchCreates = (links: readonly CreateLink[]): SearchPlace[] =>
  links.map(({ id, label, href, app, words }) => ({
    id: `create:${id}`,
    names: [label, label],
    href,
    app,
    words: `create ${words ?? ""}`,
  }));

/** Lower-case words without accents, so "sante" finds "Santé". */
const wordsOf = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * The places meant by what is typed, those named so first. Every word typed begins one of the name;
 * for what a place does, a short one must be the whole word, so "tea" doesn't find "team".
 */
export function findPlaces(places: readonly SearchPlace[], query: string, limit = 4): PlaceMatch[] {
  const typed = wordsOf(query);
  // One letter says nothing yet.
  if (typed.join("").length < 2) return [];
  const found = places.flatMap((place): PlaceMatch[] => {
    const names = wordsOf(place.names.join(" "));
    const words = wordsOf(place.words);
    const inName = (part: string) => names.some((word) => word.startsWith(part));
    const inWords = (part: string) =>
      words.some((word) => word === part || (part.length > 3 && word.startsWith(part)));
    if (typed.every(inName)) return [{ ...place, named: true }];
    return typed.every((part) => inName(part) || inWords(part)) ? [{ ...place, named: false }] : [];
  });
  return [...found.filter(({ named }) => named), ...found.filter(({ named }) => !named)].slice(
    0,
    limit,
  );
}
