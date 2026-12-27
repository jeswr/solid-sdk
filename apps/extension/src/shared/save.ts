// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * What the save form and the worker say to each other. Every text field here started on a web
 * page or in a form, so the worker validates all of it again before writing.
 */

import type { TypedSave } from './sign-in';

export type SaveKind = 'bookmark' | 'recipe' | 'event';

/** The recipe package's `RecipeData` after JSON: plain data, revalidated by the package. */
export interface PageRecipe {
  readonly name: string;
  readonly ingredients: readonly string[];
  readonly instructions: readonly string[];
  readonly description?: string;
  readonly image?: string;
  readonly author?: string;
  readonly recipeYield?: string;
  readonly prepTime?: string;
  readonly cookTime?: string;
  readonly totalTime?: string;
  readonly category?: string;
  readonly cuisine?: string;
  readonly keywords?: readonly string[];
  readonly calories?: string;
}

/**
 * `start` and `end` are `YYYY-MM-DD` for an all-day event (`end` is its last day) and
 * `YYYY-MM-DDTHH:mm` on this computer's clock otherwise.
 */
export interface PageEvent {
  readonly name: string;
  readonly allDay: boolean;
  readonly start: string;
  readonly end?: string;
  readonly location?: string;
  readonly description?: string;
}

/** Who, besides the person, can see what goes in a calendar. */
export type CalendarAudience = 'private' | 'unknown' | 'shared' | 'public';

/** For a save that may or may not have reached the pod. */
export const UNCONFIRMED =
  'Something went wrong and we can’t confirm the save. Check your pod before trying again.';
export const UNCONFIRMED_UNDO = 'We couldn’t confirm the undo. Check your pod before trying again.';

export interface PageDraft {
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly note: string;
  readonly recipe?: PageRecipe;
  /** The rest of what a recipe save stores, as a label and plain text. */
  readonly recipeFacts?: readonly (readonly [label: string, value: string])[];
  readonly event?: PageEvent;
  /** The page itself could not be read, so only its address and title are filled in. */
  readonly limited?: boolean;
}

/** A person's defaults, changed on the settings page. */
export interface SaveDefaults {
  /** Offer to save the recipe or event a page describes, before offering a bookmark. */
  readonly suggest: boolean;
  /** Comma-separated tags added to every new save. */
  readonly tags: string;
}
export const SAVE_DEFAULTS: SaveDefaults = { suggest: true, tags: '' };
export const MAX_DEFAULT_TAGS = 500;

export interface SaveAccount {
  readonly id: string;
  readonly label: string;
  readonly webId: string;
  /** The site the account is on, with its path when several accounts share the site. */
  readonly host: string;
  /** A website, not the person, added it. */
  readonly addedByPage?: boolean;
}

export type SaveItem =
  | {
      readonly kind: 'bookmark';
      readonly url: string;
      readonly title: string;
      readonly description: string;
      readonly note: string;
      readonly tags: string;
    }
  | {
      readonly kind: 'recipe';
      readonly url: string;
      readonly title: string;
      readonly description: string;
      readonly tags: string;
      readonly recipe: PageRecipe;
    }
  | {
      readonly kind: 'event';
      readonly url: string;
      readonly title: string;
      readonly description: string;
      readonly allDay: boolean;
      readonly start: string;
      readonly end: string;
      readonly location: string;
      /** One of the calendars the worker listed; empty creates the first when there is none. */
      readonly calendarUrl: string;
      /** Who the form said can see that calendar; the save stops if it is now more people. */
      readonly audience?: CalendarAudience;
    };

/** A stored bookmark's file and the version of it that the form showed. */
export interface BookmarkVersion {
  readonly url: string;
  readonly etag: string;
}
export interface SavedBookmark extends BookmarkVersion {
  readonly title: string;
  readonly description: string;
  readonly note: string;
  readonly tags: readonly string[];
}
/** Only the fields the person changed, as typed; the rest of the document is left alone. */
export type BookmarkChanges = Partial<
  Readonly<Record<'title' | 'description' | 'note' | 'tags', string>>
>;

/** Accepted only from this extension's own popup, side panel and save window. */
export type SaveRequest =
  | { readonly type: 'SOLID_SAVE_DRAFT'; readonly tabId: number }
  | { readonly type: 'SOLID_SAVE_DRAFT'; readonly draftId: string }
  | {
      readonly type: 'SOLID_SAVE_CHECK';
      readonly kind: SaveKind;
      readonly profileId: string;
      readonly url: string;
      readonly start?: string;
      /** After a lost reply, check the edits too. A previous copy may have the same URL. */
      readonly verify?: SaveItem;
    }
  | { readonly type: 'SOLID_SAVE_CALENDARS'; readonly profileId: string }
  | { readonly type: 'SOLID_SAVE_COMMIT'; readonly profileId: string; readonly item: SaveItem }
  /** `open` also sends what can be sent; `send` and `remove` name one item. */
  | {
      readonly type: 'SOLID_SAVE_WAITING';
      readonly action: 'list' | 'open' | 'send' | 'remove';
      readonly id?: string;
    }
  | {
      readonly type: 'SOLID_SAVE_UPDATE';
      readonly profileId: string;
      readonly bookmark: BookmarkVersion;
      readonly changes: BookmarkChanges;
    }
  | {
      readonly type: 'SOLID_SAVE_REMOVE';
      readonly profileId: string;
      readonly bookmark: BookmarkVersion;
    }
  | { readonly type: 'SOLID_SAVE_UNDO'; readonly undoId: string };

export interface SaveDraftResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly draft?: PageDraft;
  /** What the person had typed before a sign-in interrupted them. */
  readonly typed?: TypedSave;
  readonly defaults?: SaveDefaults;
  readonly accounts?: readonly SaveAccount[];
  /** The account to preselect. Null when the person has to choose one. */
  readonly profileId?: string | null;
}
export interface SaveCheckResponse {
  readonly ok?: boolean;
  readonly error?: string;
  /** Try the read again when the account reconnects. */
  readonly providerUnavailable?: boolean;
  /** The stored copy has the edits that were being sent. */
  readonly matches?: boolean;
  /** Present when this page is already in the pod. */
  readonly saved?: {
    readonly openUrl: string;
    readonly savedAt?: string;
    /** The stored bookmark, when it can be changed from the form. */
    readonly bookmark?: SavedBookmark;
  };
  /** Tags on the bookmarks read so far, most used first. */
  readonly tags?: readonly string[];
  /** Every saved item was looked at, so no `saved` means this page is not there. */
  readonly checked?: boolean;
  /** The library is large and only part of it was read. Asking again goes on from there. */
  readonly more?: boolean;
  /** The pod stopped answering during the check. */
  readonly unreachable?: boolean;
}
export interface SaveCalendar {
  readonly url: string;
  readonly title: string;
  readonly audience: CalendarAudience;
}
export interface SaveCalendarsResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly providerUnavailable?: boolean;
  readonly signedOut?: boolean;
  readonly calendars?: readonly SaveCalendar[];
  /** Some calendars exist but could not be read. */
  readonly incomplete?: boolean;
}
export interface SaveCommitResponse {
  readonly ok?: boolean;
  readonly error?: string;
  /** The save may have reached the pod although it failed here. */
  readonly unconfirmed?: boolean;
  /** Nothing was sent; the save is kept here until it can be. */
  readonly waiting?: 'offline' | 'provider' | 'unreachable' | 'reconnecting';
  /** The account has to sign in again before anything can be saved to it. */
  readonly signedOut?: boolean;
  readonly openUrl?: string;
  /** Present while the save can still be taken back. */
  readonly undoId?: string;
}
/** A save kept on this computer until it can be sent. */
export interface SaveWaiting {
  readonly id: string;
  readonly profileId: string;
  readonly title: string;
  readonly account: string;
  readonly webId: string;
  readonly sending?: boolean;
  /** Its account has to sign in again first. */
  readonly signedOut?: boolean;
  /** What the last try said. */
  readonly reason?: string;
}
export interface SaveWaitingResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly waiting?: readonly SaveWaiting[];
}
export interface SaveEditResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly unconfirmed?: boolean;
  readonly signedOut?: boolean;
  /** The pod holds another version than the form showed, or none, so nothing was changed. */
  readonly changed?: boolean;
  /** Present when a removed bookmark can be put back. */
  readonly undoId?: string;
}
export interface SaveUndoResponse {
  readonly ok?: boolean;
  readonly error?: string;
}
