// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
/**
 * The message protocol shared across the four contexts (MAIN-world inject, ISOLATED
 * content script, service worker, popup). All payloads MUST be JSON-serialisable —
 * `window.postMessage` (page ↔ content) and `chrome.runtime` (content/popup ↔ worker)
 * carry text directly and binary bodies as bounded standard base64 strings.
 *
 * The injected `window.solid` NEVER receives a token — only the WebID + a proxied fetch
 * result. The credential boundary is enforced entirely in the service worker.
 */

import type { FieldCategory } from '../content/formfill/detect';
import type { FormFillField, FormFillValue } from './formfill';
import type { SaveDefaults, SaveRequest } from './save';
import type { AfterSignIn, LocalDraftRequest, SignInState, SignInStepRequest } from './sign-in';

/** A namespacing tag on every page↔content postMessage so we ignore unrelated messages. */
export const CHANNEL = 'solid-browser-ext' as const;

// --- Requests (page/popup -> worker) --------------------------------------------------

export interface FetchRequest {
  readonly type: 'SOLID_FETCH_REQUEST';
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  /** Text request body, absent when bodyBase64 is present or there is no body. */
  readonly body?: string;
  /** Binary request bytes as standard base64 (at most 25 MiB raw), exclusive with body. */
  readonly bodyBase64?: string;
  /** The page's cache mode, absent when it named none. */
  readonly cache?: RequestCache;
  /**
   * The page-supplied requesting origin (`window.location.origin`), stamped by the content
   * script. ADVISORY ONLY — the worker cross-checks it against the browser-attested
   * `sender.origin` and trusts the browser value. A mismatch is denied; this is never the
   * sole authority. (Per design §4.3 "Forge the access-control anchor".)
   */
  readonly stampedOrigin?: string;
  /**
   * `true` ⇒ this request came from the BEST-EFFORT global-`fetch` transparency patch
   * (inject.ts §5.1), NOT an explicit `window.solid.fetch(...)` API call. The inject is
   * deliberately DUMB — it routes EVERY cross-origin request and lets the SW (the sole
   * boundary) decide. For an auto-diverted request the SW must NEVER hard-fail the page's
   * normal web traffic: when the gate does not ALLOW (a non-pod target, or an un-granted
   * requesting origin) the SW returns a {@link FetchResponse.passthrough} SENTINEL (no body,
   * no status, NO network from the SW) and the page-side inject completes it with its OWN
   * native `fetch` — so an app's calls to third-party APIs/CDNs behave EXACTLY as native
   * (CORS, credentials, headers all preserved) and the SW never acts as a cross-origin proxy.
   * Credentials + the replica are applied ONLY on an explicit gate ALLOW. (Round-2 High #1.)
   *
   * An EXPLICIT `window.solid.fetch(...)` (this flag absent/false) keeps the 403 deny — the
   * caller deliberately asked for the gated fetch, so a deny is the correct, expected result.
   * It NEVER receives a passthrough sentinel.
   */
  readonly autoDivert?: boolean;
}

export interface LoginRequest {
  readonly type: 'SOLID_LOGIN';
  readonly webId: string;
  /** The requesting page's origin (for per-origin client-id resolution). */
  readonly origin?: string;
  /** A page-supplied Client Identifier Document URL. */
  readonly clientId?: string;
  /** Whether a page asked during a user action, read in the content script's own world. */
  readonly userActivated?: boolean;
}

/** Sign-in window → worker: read the request it was opened for. */
export interface GetPendingLoginRequest {
  readonly type: 'SOLID_GET_PENDING_LOGIN';
  readonly loginId: string;
}

/** What the sign-in window shows before a site's request goes any further. */
export interface PendingLoginView {
  readonly origin: string;
  /** Null when the site asked for access rather than for one account. */
  readonly webId: string | null;
  /** What signing in changes in the extension. */
  readonly effect: 'first' | 'added' | 'known';
}

export interface LoginDecisionMessage {
  readonly type: 'SOLID_LOGIN_DECISION';
  readonly loginId: string;
  readonly approved: boolean;
}

/**
 * Sign in from the extension's own form, by provider or account address. A web page can only
 * send `SOLID_LOGIN`, which names an account.
 */
export interface SignInRequest {
  readonly type: 'SOLID_SIGN_IN';
  readonly address: string;
  /** The address is an account used before: sign in to that one or fail. */
  readonly account?: boolean;
  /** What to go on with afterwards, when the person was saving a page. */
  readonly next?: AfterSignIn;
}

export interface LogoutRequest {
  readonly type: 'SOLID_LOGOUT';
  readonly stampedOrigin?: string;
}

export interface GetStateRequest {
  readonly type: 'SOLID_GET_STATE';
  /**
   * The page-supplied requesting origin, stamped by the content script. ADVISORY ONLY —
   * cross-checked against the browser-attested `sender` so the worker only exposes the WebID
   * (PII) to a verified, granted page origin. Absent for the extension's own contexts.
   */
  readonly stampedOrigin?: string;
}

export interface SetClientIdRequest {
  readonly type: 'SOLID_SET_CLIENT_ID';
  readonly origin: string;
  readonly clientId: string;
}

/** Display-only profile metadata. Tokens and CryptoKeys have no message representation. */
export interface Profile {
  readonly id: string;
  readonly webId: string;
  readonly issuer: string;
  readonly label: string;
  readonly avatar?: string;
  readonly sessionState: 'active' | 'signed-out' | 'removing';
  readonly dpopKeyRef: string;
  /** A web page started this account's first sign-in, and the person hasn't chosen it since. */
  readonly addedByPage?: boolean;
}

/** Accepted only from browser-attested popup/side-panel contexts. */
export type ProfileRequest =
  | { readonly type: 'SOLID_PROFILES_LIST' }
  | { readonly type: 'SOLID_PROFILE_ADD'; readonly address: string }
  | { readonly type: 'SOLID_PROFILE_RENAME'; readonly profileId: string; readonly label: string }
  | { readonly type: 'SOLID_PROFILE_REMOVE'; readonly profileId: string }
  | { readonly type: 'SOLID_PROFILE_SET_DEFAULT'; readonly profileId: string };

export interface ProfilesResponse {
  readonly ok?: boolean;
  readonly profiles?: readonly Profile[];
  readonly defaultProfileId?: string | null;
  readonly error?: string;
}

// --- Per-data-class access management (Phase 2, design §4.2) ---------------------------

/**
 * A page's token-free view of a class grant it holds — the enforceable substance (targets +
 * modes + expiry) plus the consent anchors (dataClass + purpose). NO credential, NO webId.
 */
export interface GrantSummary {
  readonly grantId: string;
  readonly dataClass: string;
  readonly modes: readonly string[];
  readonly purpose: string | null;
  readonly expiresAt: number;
  readonly targets: ReadonlyArray<{ url: string; kind: 'instance' | 'container' }>;
}

/** `window.solid.requestAccess(...)` — a typed, per-class access request (triggers consent). */
export interface RequestAccessRequest {
  readonly type: 'SOLID_REQUEST_ACCESS';
  readonly requestId: string;
  readonly classes: readonly string[];
  readonly modes: readonly string[];
  readonly purpose?: string;
  readonly duration?: string;
  /** Page-supplied origin stamp — cross-checked against the browser-attested sender. */
  readonly stampedOrigin?: string;
  /**
   * Whether the call carried a genuine transient user activation, read in the ISOLATED content
   * script (`navigator.userActivation.isActive`) — page-unforgeable. Drives the anti-spam gesture
   * requirement (residual c); an autonomous (non-gesture) call is rejected before consent.
   */
  readonly userActivated?: boolean;
}

/** `window.solid.listGrants()` — the grants THIS origin currently holds. */
export interface ListGrantsRequest {
  readonly type: 'SOLID_LIST_GRANTS';
  readonly requestId: string;
  readonly stampedOrigin?: string;
}

/** `window.solid.revokeGrant(grantId)` — revoke one of THIS origin's grants. */
export interface RevokeGrantRequest {
  readonly type: 'SOLID_REVOKE_GRANT';
  readonly requestId: string;
  readonly grantId: string;
  readonly stampedOrigin?: string;
}

/** End THIS origin's binding and all nested grants without signing the account out. */
export interface DisconnectRequest {
  readonly type: 'SOLID_DISCONNECT';
  readonly requestId: string;
  readonly stampedOrigin?: string;
}

/** `window.solid.resolveClass(classIRI)` — read-only introspection of a class → targets. */
export interface ResolveClassRequest {
  readonly type: 'SOLID_RESOLVE_CLASS';
  readonly requestId: string;
  readonly classIRI: string;
  readonly stampedOrigin?: string;
}

/** The worker's reply to an access-management request (correlated by requestId). */
export interface AccessResponse {
  /** Sent only after explicit origin consent; enables the newly granted API before resolving. */
  readonly webId?: string;
  readonly requestId: string;
  readonly ok?: boolean;
  readonly grants?: readonly GrantSummary[];
  readonly shape?: string | null;
  readonly targets?: ReadonlyArray<{ url: string; kind: 'instance' | 'container' }>;
  readonly error?: string;
}

/** The consent window asks the worker for the pending record to render (extension context only). */
export interface GetPendingConsentRequest {
  readonly type: 'SOLID_GET_PENDING_CONSENT';
  readonly consentId: string;
  readonly profileId?: string;
}

/** The consent surface → worker decision (from the extension's own consent window only). */
export interface ConsentDecisionMessage {
  readonly type: 'SOLID_CONSENT_DECISION';
  readonly consentId: string;
  /**
   * Per approved class, the opaque ids of the targets the person selected (BWC3 C5). Every id
   * must belong to that class in the pending snapshot or the decision is refused; a class with
   * no selected id is not granted; `{}` denies everything.
   */
  readonly approvedTargets: Readonly<Record<string, readonly string[]>>;
  readonly profileId?: string;
}

/** What the consent window renders — a token-free view of the pending request. */
export interface PendingConsentView {
  readonly consentId: string;
  readonly origin: string;
  readonly webId: string;
  readonly profileId: string;
  readonly profiles: readonly Pick<Profile, 'id' | 'label' | 'webId'>[];
  readonly classes: ReadonlyArray<{
    readonly dataClass: string;
    readonly modes: readonly string[];
    readonly purpose: string | null;
    readonly expiresAt: number;
    readonly targets: ReadonlyArray<{
      readonly id: string;
      readonly url: string;
      readonly kind: 'instance' | 'container';
      /** Which rung found it: SAI data registries or the Type Index. */
      readonly source: 'sai' | 'type-index';
      readonly check: 'conforms' | 'mixed' | 'unchecked';
      readonly preselected: boolean;
    }>;
    readonly shape: string | null;
    readonly truncated?: boolean;
  }>;
}

export type OriginGrantRequest =
  | { readonly type: 'SOLID_ORIGIN_GRANTS_LIST' }
  | { readonly type: 'SOLID_ORIGIN_GRANT_REVOKE'; readonly origin: string }
  | {
      readonly type: 'SOLID_ORIGIN_GRANT_PROFILE';
      readonly origin: string;
      readonly profileId: string;
    }
  | {
      readonly type: 'SOLID_ORIGIN_GRANT_EXPIRY';
      readonly origin: string;
      readonly expiresAt: number;
    };

/**
 * Extension settings. Accepted only from this extension's own top-level settings page
 * (`options/options.html`): never a web page, content script, another extension or any
 * other extension page.
 */
export type SettingsRequest =
  | { readonly type: 'SOLID_SETTINGS_GET' }
  | {
      readonly type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE';
      /** `dcr` or `document`; the worker validates the value against that closed set. */
      readonly clientIdMode: 'dcr' | 'document';
    }
  | {
      readonly type: 'SOLID_SETTINGS_SET_SAVE_DEFAULTS';
      readonly saveDefaults: SaveDefaults;
    };

export interface SettingsResponse {
  readonly ok?: boolean;
  readonly clientIdMode?: 'dcr' | 'document';
  readonly saveDefaults?: SaveDefaults;
  readonly error?: string;
}

/** Worker-to-ISOLATED message; never exposed to the MAIN world. */
export interface FormFillTrigger {
  readonly type: 'SOLID_FORMFILL_TRIGGER';
}

/** Only the requesting document may echo the pending request's nonce, or null if stale. */
export interface FormFillCheck {
  readonly type: 'SOLID_FORMFILL_CHECK';
  readonly nonce: string;
}

/** Nobody is signed in any more: take form filling out of the page. */
export interface FormFillStop {
  readonly type: 'SOLID_FORMFILL_STOP';
}

/** ISOLATED-only request: no page origin, DOM, or values are accepted. */
export interface FormFillRequest {
  readonly type: 'SOLID_FORMFILL_REQUEST';
  /** Fresh for each fill, even after restoring the same document from the back/forward cache. */
  readonly nonce: string;
  readonly fields: readonly FormFillField[];
}
export type FormFillPreviewRequest =
  | {
      readonly type: 'SOLID_FORMFILL_PREVIEW';
      readonly requestId: string;
      readonly profileId?: string;
    }
  | {
      readonly type: 'SOLID_FORMFILL_DECISION';
      readonly requestId: string;
      readonly profileId?: string;
      readonly categories: readonly FieldCategory[];
      readonly remember: boolean;
    };
export interface FormFillPreview {
  readonly requestId: string;
  readonly origin: string;
  readonly profileId: string;
  readonly profiles: readonly { id: string; label: string }[];
  readonly values: readonly FormFillValue[];
  readonly selected: readonly FieldCategory[];
  /**
   * Present when no address is offered because the account's knowledge store could not be
   * fully read ('unreadable') or was too large or slow to check ('over-budget'). A reason
   * code for the preview's explanation; it carries no profile data.
   */
  readonly addressNotice?: 'unreadable' | 'over-budget';
}
export interface FormFillResponse {
  readonly origin?: string;
  readonly values: readonly FormFillValue[];
  /** The person's details could not be read, so there was nothing to review. */
  readonly failed?: true;
}
export interface FormFillReport {
  readonly type: 'SOLID_FORMFILL_REPORT';
  readonly filled: number;
  readonly skipped: number;
}

export type WorkerRequest =
  | FormFillRequest
  | FormFillPreviewRequest
  | FormFillReport
  | OriginGrantRequest
  | SettingsRequest
  | ProfileRequest
  | FetchRequest
  | LoginRequest
  | SignInRequest
  | SignInStepRequest
  | LocalDraftRequest
  | SaveRequest
  | GetPendingLoginRequest
  | LoginDecisionMessage
  | LogoutRequest
  | GetStateRequest
  | SetClientIdRequest
  | RequestAccessRequest
  | ListGrantsRequest
  | RevokeGrantRequest
  | DisconnectRequest
  | ResolveClassRequest
  | GetPendingConsentRequest
  | ConsentDecisionMessage;

// --- Responses (worker -> caller) -----------------------------------------------------

export interface FetchResponse {
  readonly requestId: string;
  readonly status?: number;
  readonly statusText?: string;
  /** Final authorized resource URL, present only when serving a response. */
  readonly url?: string;
  /** Whether the worker followed a resource redirect before serving this response. */
  readonly redirected?: boolean;
  readonly headers?: Record<string, string>;
  /** Valid UTF-8 textual response body, exclusive with bodyBase64. */
  readonly body?: string;
  /** Binary or invalid-UTF-8 response bytes as standard base64 (at most 25 MiB raw). */
  readonly bodyBase64?: string;
  readonly error?: string;
  /**
   * A PASSTHROUGH SENTINEL: `true` ⇒ the SW declined this `autoDivert` request WITHOUT
   * performing any network — there is NO `status`/`headers`/`body` here, no fetched bytes. The
   * page-side inject (MAIN world) must complete it by calling the page's own PRISTINE native
   * `fetch` with the ORIGINAL input/init, in the page's origin context, so CORS / credentials /
   * headers behave EXACTLY as if the extension were not installed. The SW is NEVER a
   * cross-origin proxy: it does ZERO egress for a non-allowed `autoDivert` request and returns
   * only this flag, so it can never read cross-origin bytes a page's own CORS would block.
   * Only `autoDivert` requests receive a sentinel; an explicit `window.solid.fetch` gets its
   * 403 / "Not authenticated" instead.
   */
  readonly passthrough?: boolean;
}

/**
 * The popup's and side panel's only window into the session: display details, never a token.
 */
export interface SessionState {
  readonly webId: string | null;
  readonly isActive: boolean;
  readonly name: string | null;
  readonly photoUrl: string | null;
  readonly recentAccounts: ReadonlyArray<{
    webId: string;
    name: string | null;
    photoUrl: string | null;
  }>;
  /**
   * Why the last sign-in from the extension's own form failed. The toolbar popup closes when
   * the provider's window opens, so it is shown the next time a surface opens. Extension
   * contexts only.
   */
  readonly signInError?: string;
  /** Extension contexts only. This account is waiting for a renewal retry. */
  readonly providerUnavailable?: boolean;
  /** Extension contexts only. */
  readonly signIn?: SignInState;
}

export interface ActionResult {
  readonly ok?: boolean;
  readonly webId?: string;
  readonly error?: string;
}

/** Broadcast from the worker to all tabs/popup when auth state changes. */
export interface StateChanged {
  readonly type: 'SOLID_STATE_CHANGED';
  /** Required for tab delivery; omitted for trusted extension-context broadcasts. */
  readonly origin?: string;
  readonly webId: string | null;
}
