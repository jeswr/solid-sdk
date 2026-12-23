// AUTHORED-BY Claude Opus 5.6
/**
 * What the save form and the worker say to each other. Every text field here started on a web
 * page or in a form, so the worker validates all of it again before writing.
 */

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

export interface PageDraft {
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly note: string;
  readonly recipe?: PageRecipe;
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
  readonly host: string;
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
      /** One of the calendars the worker listed; empty creates the first one. */
      readonly calendarUrl: string;
    };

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
    }
  | { readonly type: 'SOLID_SAVE_COMMIT'; readonly profileId: string; readonly item: SaveItem }
  | { readonly type: 'SOLID_SAVE_UNDO'; readonly undoId: string };

export interface SaveDraftResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly draft?: PageDraft;
  readonly defaults?: SaveDefaults;
  readonly accounts?: readonly SaveAccount[];
  readonly profileId?: string | null;
}
export interface SaveCheckResponse {
  readonly ok?: boolean;
  readonly error?: string;
  /** Present when this page is already in the pod. */
  readonly saved?: { readonly openUrl: string; readonly savedAt?: string };
  /** For events: the calendars to choose from. */
  readonly calendars?: readonly { readonly url: string; readonly title: string }[];
}
export interface SaveCommitResponse {
  readonly ok?: boolean;
  readonly error?: string;
  readonly openUrl?: string;
  /** Present while the save can still be taken back. */
  readonly undoId?: string;
}
export interface SaveUndoResponse {
  readonly ok?: boolean;
  readonly error?: string;
}
