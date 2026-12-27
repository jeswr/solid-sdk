// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** What the save form shows and sends while the page it is on is already a bookmark. */
import type { BookmarkChanges, SavedBookmark } from '../shared/save';
import { tagList } from './tag-suggestions';

const FIELDS = ['title', 'description', 'note', 'tags'] as const;
export type BookmarkField = (typeof FIELDS)[number];
const LABEL: Record<BookmarkField, string> = {
  title: 'title',
  description: 'description',
  note: 'note',
  tags: 'tags',
};
type Values = Record<string, string>;

const shown = (saved: SavedBookmark): Record<BookmarkField, string> => ({
  title: saved.title,
  description: saved.description,
  note: saved.note,
  tags: saved.tags.join(', '),
});
const same = (field: BookmarkField, a: string, b: string) =>
  field === 'tags'
    ? JSON.stringify(tagList(a).sort()) === JSON.stringify(tagList(b).sort())
    : a === b;

export class BookmarkEdit {
  saved: SavedBookmark | undefined;
  /** What each field held before a stored bookmark was filled in: the page's own words. */
  private readonly page: Values;
  /** What the form filled in last: the stored values, with any selected text in the note. */
  private filled: Values;
  /** Source of edits that survive a conflicting read or a deletion on the pod. */
  private readonly inherited = new Map<BookmarkField, string>();
  private titleFromScratch = false;
  /** Fields the person changed that the pod's newest version changed too. */
  private clashes: BookmarkField[] = [];

  constructor(private readonly held: Values) {
    this.page = { ...held };
    this.filled = this.page;
  }

  private differing(base: Values): BookmarkField[] {
    return FIELDS.filter((field) => !same(field, this.held[field], base[field]));
  }

  /** The fields that saving would change: those that differ from what is stored, or the page. */
  get typed(): readonly BookmarkField[] {
    return this.differing(this.saved ? shown(this.saved) : this.page);
  }

  /** Keep the names only. A recovery copy need not retain an old, deleted bookmark. */
  get sources(): readonly BookmarkField[] | undefined {
    if (!this.inherited.size) return undefined;
    return [...this.inherited.keys()].filter(
      (field) => field !== 'title' || !this.titleFromScratch,
    );
  }

  restoreSources(fields: readonly BookmarkField[]): void {
    for (const field of fields) {
      if (!this.inherited.has(field)) this.inherited.set(field, this.held[field]);
    }
    this.titleFromScratch = this.inherited.has('title') && !fields.includes('title');
  }

  /** Moving an edited field can also move the private text it started with. */
  get carriesDetails(): boolean {
    return this.differing(this.filled).some((field) => {
      if (field === 'title' && this.titleFromScratch) return false;
      const edit = this.held[field];
      return !!edit && this.inherited.has(field) && !same(field, edit, this.page[field]);
    });
  }

  /** A title typed from scratch replaces the stored title. A partial edit, including
   * deleting part of a title, still belongs to the original account. */
  titleEdited(value: string, event: Event): void {
    const original = this.inherited.get('title');
    if (!original) return;
    // Keep the source even after a replacement. Undo can bring it back in one keystroke.
    if (event instanceof InputEvent) {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        this.titleFromScratch = false;
        return;
      }
      if (event.inputType === 'insertText' && event.data === value) {
        this.titleFromScratch = true;
        return;
      }
      if (value && event.data !== value) return;
    }
    // Some controls assign the whole value without telling us which part changed.
    this.titleFromScratch = !value;
    if (original.includes(value) || value.includes(original)) return;
    const pairs = new Set<string>();
    for (let i = 1; i < value.length; i++) pairs.add(value.slice(i - 1, i + 1));
    for (let i = 1; i < original.length; i++) if (pairs.has(original.slice(i - 1, i + 1))) return;
    this.titleFromScratch = true;
  }

  /** Fill in the stored bookmark. What the person typed stays, unless they asked to drop it. */
  fill(saved: SavedBookmark, replace = false): void {
    const before = this.saved && shown(this.saved);
    const typed = replace ? [] : this.differing(this.filled);
    const next = shown(saved);
    // Text selected on the page was chosen to be saved, so it joins the note already there.
    const quote = !replace && !typed.includes('note') ? this.page.note : '';
    for (const field of FIELDS) {
      if (typed.includes(field)) continue;
      this.held[field] = next[field];
      if (field === 'title') this.titleFromScratch = false;
      if (next[field] && !same(field, next[field], this.page[field]))
        this.inherited.set(field, next[field]);
      else this.inherited.delete(field);
    }
    if (quote && !next.note.includes(quote))
      this.held.note = next.note ? `${next.note}\n\n${quote}` : quote;
    this.clashes = before
      ? typed.filter(
          (field) =>
            !same(field, before[field], next[field]) && !same(field, this.held[field], next[field]),
        )
      : [];
    this.filled = Object.fromEntries(
      FIELDS.map((field) => [field, (typed.includes(field) ? next : this.held)[field]]),
    );
    this.saved = saved;
  }

  /** Back to the page's own words, for another account or when the bookmark is gone. */
  leave(): void {
    if (!this.saved) return;
    const typed = this.differing(this.filled);
    for (const field of FIELDS) {
      if (typed.includes(field)) continue;
      this.held[field] = this.page[field];
      this.inherited.delete(field);
    }
    this.filled = this.page;
    this.saved = undefined;
    this.clashes = [];
  }

  changes(): BookmarkChanges {
    return Object.fromEntries(this.typed.map((field) => [field, this.held[field]]));
  }

  /** Said after the pod turned out to hold a newer version than the form showed. */
  changedElsewhere(): string {
    const names = this.clashes.map((field) => LABEL[field]);
    const last = names.pop();
    const both = names.length ? `${names.join(', ')} and ${last}` : last;
    return [
      'This bookmark changed somewhere else, so your changes aren’t saved yet.',
      both
        ? `The newest version is loaded, but your own ${both} would replace what it says now.`
        : 'The newest version is loaded, with your changes kept.',
      'Check it, then save again.',
    ].join(' ');
  }
}
