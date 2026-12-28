// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** What the extension's own surfaces and the worker say to each other about a sign-in. */
import type { BookmarkChanges, PageDraft, SavedBookmark, SaveKind } from './save';

export const PROVIDER_UNAVAILABLE =
  'We couldn’t reach your sign-in provider. We’ll try again automatically.';

/** What the person had put in the save form, field by field. */
export interface TypedSave {
  readonly kind: SaveKind;
  readonly values: Partial<Record<SaveKind, Readonly<Record<string, string>>>>;
  /** The version that was being edited, so a late reply cannot turn an edit into a copy. */
  readonly bookmark?: SavedBookmark;
  /** Fields that can still contain private words from an earlier version. */
  readonly bookmarkSources?: readonly (keyof BookmarkChanges)[];
}

/** A recovery copy for one open document. Only Chrome identifies the document. */
export interface LocalDraftRequest {
  readonly type: 'SOLID_SAVE_LOCAL_DRAFT';
  readonly form?: {
    readonly profileId: string;
    readonly webId: string;
    readonly draft: PageDraft;
    readonly typed: TypedSave;
  };
}

/** What to go on with once somebody has signed in. */
export type AfterSignIn =
  /** The page behind the popup, as it was when the person started. */
  | {
      readonly save: 'page';
      readonly tabId: number;
      readonly address?: string;
      readonly title?: string;
    }
  /** A save that found its account signed out. */
  | { readonly save: 'typed'; readonly draft: PageDraft; readonly typed: TypedSave }
  /** The one the worker still holds from an earlier sign-in that did not finish. */
  | { readonly save: 'held'; readonly id: string };

/** The latest sign-in, for the popup and the side panel. */
export interface SignInState {
  /** A sign-in is under way; `window` once the provider's window is open. */
  readonly underway?: { readonly with: string; readonly window: boolean };
  /** What was entered for a sign-in that did not finish. */
  readonly address?: string;
  /** The title of the page whose half-filled form is kept. */
  readonly held?: string;
  /** Ties a choice in a popup to the draft that popup actually showed. */
  readonly heldId?: string;
  /** A different account owns this draft. Show the address instead of its contents. */
  readonly heldFor?: string;
  /** Who has just signed in, until a surface has shown it. */
  readonly signedInAs?: string;
}

/** Accepted only from the extension's own popup and side panel. */
export interface SignInStepRequest {
  readonly type: 'SOLID_SIGN_IN_STEP';
  readonly step: 'show' | 'cancel' | 'seen' | 'open' | 'discard';
  readonly id?: string;
}
