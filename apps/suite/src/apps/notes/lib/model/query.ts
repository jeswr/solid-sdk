// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { noteImages } from "../images";
import { filterNotesByLabels, type LabelFilterMode } from "../labels";
import { orderNotes } from "../ordering";
import { rankNotes } from "../organise/search";
import { isRecording, readLabel } from "../recordings";
import { reminderRound } from "../reminders/repeat";
import { arrangeCards } from "../ui/card-order";
import type { Note, NoteLocation } from "./note";
import type { NotesPreferences } from "./prefs";
import { noteText } from "./text";

export interface NotesFilter {
  location: NoteLocation | "reminders";
  now?: number;
  labels?: readonly string[] | undefined;
  labelMode?: LabelFilterMode | undefined;
  query?: string | undefined;
  /** Only files belonging to this storage can contribute a description to the search. */
  podRoot?: string;
  /** Find words one slip away from the query's, for a query that finds nothing. */
  close?: boolean | undefined;
}

export function hasNoteReminder(note: Pick<Note, "reminder">): boolean {
  return Number.isFinite(Date.parse(note.reminder ?? ""));
}

// Search the words kept with approved pictures, drawings and recordings. Never
// index addresses, file names or durations, or fetch the files to look inside them.
const searchable = new WeakMap<Note, { root: string; text: string }>();
function searchText(note: Note, root: string | undefined) {
  const plain = noteText(note.body);
  if (!root || !/<img\b/i.test(note.body)) return plain;
  const known = searchable.get(note);
  if (known?.root === root) return known.text;
  const names = noteImages(note.body, root).map(({ src, alt }) =>
    isRecording(src) ? readLabel(alt).name : alt,
  );
  const text = [plain, ...names].join("\n");
  searchable.set(note, { root, text });
  return text;
}

export function selectNotes<T extends Note>(
  notes: readonly T[],
  prefs: NotesPreferences,
  filter: NotesFilter,
): { pinned: T[]; others: T[]; sections?: { title: string; notes: T[] }[] } {
  if (filter.location === "reminders") {
    const now = filter.now ?? Date.now();
    const reminders = notes
      .filter((note) => note.location !== "trashed" && hasNoteReminder(note))
      .map((note) => ({ note, ...reminderRound(note, now) }));
    return {
      pinned: [],
      others: [],
      sections: [
        {
          title: "Upcoming",
          notes: reminders
            .filter(({ next }) => next !== undefined)
            .sort((a, b) => (a.next as number) - (b.next as number))
            .map(({ note }) => note),
        },
        {
          title: "Past",
          notes: reminders
            .filter(({ next }) => next === undefined)
            .sort((a, b) => (b.last as number) - (a.last as number))
            .map(({ note }) => note),
        },
      ],
    };
  }
  const projected = filterNotesByLabels(
    notes.filter((note) => note.location === filter.location),
    filter.labels ?? [],
    filter.labelMode ?? "intersection",
  ).map((note) => {
    const time = Date.parse(note.modified ?? note.created ?? "");
    return {
      original: note,
      title: note.title,
      body: searchText(note, filter.query?.trim() ? filter.podRoot : undefined),
      labels: note.labels,
      updatedAt: Number.isNaN(time) ? 0 : time,
      pinned: note.location === "active" && prefs.pinned.includes(note.url),
    };
  });
  const ordered = orderNotes(projected);
  const selected = filter.query?.trim()
    ? rankNotes(ordered, filter.query, filter.close).map((hit) => hit.note)
    : ordered;
  // The person's own order holds in the main list and its labels; search ranks by relevance.
  const arrange = (list: T[]) =>
    filter.location === "active" && !filter.query?.trim() ? arrangeCards(list, prefs.order) : list;
  return {
    pinned: arrange(selected.filter((note) => note.pinned).map((note) => note.original)),
    others: arrange(selected.filter((note) => !note.pinned).map((note) => note.original)),
  };
}
