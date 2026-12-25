// AUTHORED-BY Claude Opus 5.6
/** What the extension's own surfaces and the worker say to each other about a sign-in. */
import type { PageDraft, SaveKind } from './save';

/** What the person had put in the save form, field by field. */
export interface TypedSave {
  readonly kind: SaveKind;
  readonly values: Partial<Record<SaveKind, Readonly<Record<string, string>>>>;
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
  | { readonly save: 'held' };

/** The latest sign-in, for the popup and the side panel. */
export interface SignInState {
  /** A sign-in is under way; `window` once the provider's window is open. */
  readonly underway?: { readonly with: string; readonly window: boolean };
  /** What was entered for a sign-in that did not finish. */
  readonly address?: string;
  /** The title of the page whose half-filled form is kept. */
  readonly held?: string;
  /** Who has just signed in, until a surface has shown it. */
  readonly signedInAs?: string;
}

/** Accepted only from the extension's own popup and side panel. */
export interface SignInStepRequest {
  readonly type: 'SOLID_SIGN_IN_STEP';
  readonly step: 'show' | 'cancel' | 'seen' | 'open' | 'discard';
}
