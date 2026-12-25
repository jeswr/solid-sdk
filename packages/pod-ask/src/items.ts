// AUTHORED-BY Claude Opus 5.6

/** What a pod item is, in the words a person would use for it. */
export type PodItemKind =
  | "event"
  | "task"
  | "contact"
  | "note"
  | "document"
  | "sheet"
  | "slides"
  | "chat"
  | "email"
  | "transaction"
  | "booking"
  | "trip"
  | "journal"
  | "place"
  | "recipe"
  | "bookmark"
  | "media"
  | "health"
  | "other";

/** A single labelled value, such as a booking reference, a phone number or an expiry date. */
export interface PodFact {
  /** Lower-case label in plain words: "email", "phone", "booking reference", "expires". */
  label: string;
  /** Shown as it is. Dates are ISO 8601 when `kind` is "date". */
  value: string;
  kind?: "date" | "email" | "phone" | "reference" | "text";
}

export interface PodOccurrence {
  start: string;
  end?: string;
}

/** One thing measured again and again, such as a weight or the steps of each day. */
export interface PodReadings {
  /**
   * "kg", "bpm", "mmHg", "steps", or "s" for a length of time, which is written in hours. The
   * values of "st" are pounds and those of "ft" are inches: "11 st 4 lb".
   */
  unit: string;
  /** Each value is the total of the whole day that `at` names. */
  daily?: boolean;
  /** Oldest first. `second` is the lower half of a pair, as in a blood pressure. */
  values: readonly { at: string; value: number; second?: number }[];
}
/** One time that a medication was taken, or left out on purpose. */
export interface PodDose {
  at: string;
  taken: boolean;
  /** The time it was due, if it had one. */
  due?: string;
}
/**
 * A time at which a dose of a medication is due: marked as taken or skipped, "missed" on a day that
 * is over, "due" earlier today with no mark yet, or "later".
 */
export interface PodDue {
  at: string;
  state: "taken" | "skipped" | "missed" | "due" | "later";
}

/** One table of a spreadsheet, as it is shown: numbers, dates and times are text. */
export interface PodTable {
  /** The name of the tab, when the spreadsheet has several or gives one. */
  name?: string;
  /** What each column is called, in order. A column without a heading is "". */
  columns: readonly string[];
  /** The rows below the headings. A row may be shorter than `columns`. */
  rows: readonly (readonly string[])[];
}
/** One line of a list with boxes to tick, in the order it is written. */
export interface PodCheck {
  text: string;
  done: boolean;
}

/**
 * Labels that `answerQuestion` knows more about than their name: "email", "phone", "address",
 * "birthday", "organisation", "expires", "number", "issued by", "booking reference",
 * "flight number", "type" ("flight", "train", "stay" and so on for a booking), "from", "to",
 * "assigned to", "status" ("unread"), "category" (of a place: "food", "home", "work") and "part of"
 * (a parent category, for a payment or a budget). A type can also be "profile" (the owner's own
 * details, with "role", "website" and "webid"), "account" and "budget", "planned meal" (`date` is its
 * day and `group` its meal, if it has one), "food diary" (`group` is the meal) and "symptom". A song also has "by". Any other label can be
 * asked for by its own words, for example "balance" or "servings".
 *
 * An item of the kind "health" has the type "medication", "condition", "immunisation", "reading"
 * or "workout". A medication can also have "dose", "repeats" ("every day", "as needed"), "times"
 * ("08:00, 20:00"), "started" and "ends"; `date` is the day of an immunisation, the
 * day a condition began or the moment a workout did. The `group` of a workout is its activity.
 */

/**
 * One thing from the owner's pod, reduced to what a question can be answered from. The caller
 * reads the pod and maps its RDF to items; this package never fetches or parses RDF.
 * Text is untrusted data: it is quoted, never followed.
 */
export interface PodItem {
  /** Address of the thing itself (its RDF subject, with a fragment where it has one). */
  url: string;
  kind: PodItemKind;
  /** Suite app slug that opens it. */
  app: string;
  /** The page that opens it, for a caller that links its sources. Never part of an answer. */
  href?: string;
  title: string;
  /**
   * Plain text of its body, if it has one. A recipe has a line that starts with "Ingredients: ",
   * and a playlist has the name of one song on each line.
   */
  text?: string;
  /**
   * Start and end of an event, booking or trip: an ISO day (all day) or an ISO instant.
   * An `end` that is a day is the last day itself, not the day after it.
   */
  start?: string;
  end?: string;
  /**
   * Every time it takes place, soonest first, when there is more than one: a repeating event
   * near today, or the visits to a place. `start` and `end` are then one of these.
   */
  occurrences?: readonly PodOccurrence[];
  /**
   * For a repeating event: the first and last ISO day that `occurrences` was written out for. A
   * side is left out when nothing is missing there. An answer about another day says so.
   */
  repeats?: { from?: string; to?: string };
  /** When a task is due: an ISO day or an ISO instant. */
  due?: string;
  done?: boolean;
  /** When it was sent, written, paid or saved; for a task that is done, when it was finished. */
  date?: string;
  /** For a song: every moment it was played, oldest first. */
  plays?: readonly string[];
  /** Money paid out is negative and money received is positive, as on a bank statement. */
  amount?: { value: number; currency: string };
  /**
   * Set when this is one category's part of a payment that is split between several, each an item
   * with the same title. `payment` is the same for all of them: an answer about payments counts
   * them as one.
   */
  part?: { payment: string };
  /**
   * Spending category, project, notebook, calendar or chat name. A move between the owner's own
   * accounts has the group "Transfers", so that it never counts as spending or income.
   */
  group?: string;
  /** Names of the people in it: attendees, participants, the sender of a message. */
  people?: readonly string[];
  /** Who wrote or sent it, if someone in particular did. */
  from?: string;
  location?: string;
  facts?: readonly PodFact[];
  /** The cells of a spreadsheet, for questions about one of them. `text` has the same words. */
  tables?: readonly PodTable[];
  /** The boxes to tick in a note or document. `text` has the same words. */
  checks?: readonly PodCheck[];
  readings?: PodReadings;
  /** The doses of a medication that were recorded, oldest first. */
  doses?: readonly PodDose[];
  /**
   * Its times, oldest first: from the day that somebody began to mark them to a week from now.
   * Nothing is said about earlier days.
   */
  schedule?: readonly PodDue[];
  /** How far a workout went and how long it took. `unit` is what its distance is written in. */
  effort?: { metres?: number; seconds?: number; unit?: "km" | "mi" };
  modified?: string;
}

/** `answerQuestion` reads the clock and calendar only from here, so answers are repeatable. */
export interface AnswerOptions {
  now: Date;
  /** IANA zone in which "today" and event times are read. Defaults to the runtime's own. */
  timeZone?: string;
  /**
   * The locale that dates and times are written in: "Friday 8 January at 09:30" or "Friday,
   * January 8 at 9:30 AM". Sentences are English, so of another language only the 12 or 24-hour
   * clock is used. Defaults to "en-GB".
   */
  locale?: string;
  /** The owner's name, so "I" and "my" can be told apart from other people. */
  owner?: string;
  /** The question that was asked before, for one that leans on it: "And the month before?" */
  after?: string;
}

export interface PodAnswer {
  /**
   * `fact`: one direct answer. `list`: a sentence and the matching items. `total`: a sum or a
   * count, with the items it was made from. `excerpt`: the closest text, when the question was
   * not understood as one of the others. `not-found`: nothing in the pod answers it.
   */
  kind: "fact" | "list" | "total" | "excerpt" | "not-found";
  /** The answer in one or two plain sentences, for example "You fly on Friday 8 January at 09:40." */
  text: string;
  /** What the answer was made from, most relevant first. Everything in `text` comes from these. */
  sources: readonly PodItem[];
  /**
   * For a source that repeats, the time that the answer is about, by its `url`: a lesson "last
   * Tuesday" is not the next one.
   */
  times?: Readonly<Record<string, PodOccurrence>>;
  /** How the question was read, for example "Tasks due before today", so a misreading shows. */
  understood?: string;
  /**
   * Words of the question that the answer did not take into account. `text` names them, never says
   * yes or no, and gives only the closest thing that was found.
   */
  unchecked?: readonly string[];
  /** The whole question that was answered, when the one asked leaned on the one before it. */
  asked?: string;
  /** The app in which something can be done that was asked of Ask, which only reads. */
  open?: string;
  /** Questions that would follow naturally and that this pod can answer. */
  followUps?: readonly string[];
}
