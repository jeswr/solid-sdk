// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * The ISOLATED-world bridge between the page (MAIN-world `window.solid`) and the service
 * worker. It is the trust boundary: the page can only ASK; this script decides what to
 * forward and stamps the page's REAL origin (read here, not page-supplied) onto
 * origin-sensitive messages (login, set-client-id) so a page cannot impersonate another
 * origin's client-id mapping.
 */

import { validateBodyFields } from '../shared/body-codec';

const CHANNEL = 'solid-browser-ext';

// The provider can replace this page before Chrome announces the sign-in popup.
// A fragment directive is absent from location.hash but still on the navigation
// entry. Keep only the random window marker in this tab, never the sign-in URL.
const entry = (window as Window & { navigation?: { currentEntry?: { url?: string } } }).navigation
  ?.currentEntry;
const windowMarker = entry?.url?.match(/#:~:solid-window=[\da-f-]{36}$/)?.[0];
if (windowMarker) {
  try {
    window.sessionStorage.setItem(windowMarker, '1');
  } catch {
    // Disabled storage must not prevent sign-in or the rest of the bridge.
  }
}

interface PageMessage {
  channel: string;
  dir: string;
  type: string;
  requestId?: string;
  actionId?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
  cache?: RequestCache;
  webId?: string;
  clientId?: string;
  autoDivert?: boolean;
  // Access-management (Phase 2) payload fields.
  classes?: string[];
  modes?: string[];
  purpose?: string;
  duration?: string;
  classIRI?: string;
  grantId?: string;
}

function toPage(message: Record<string, unknown>): void {
  window.postMessage({ channel: CHANNEL, dir: 'to-page', ...message }, window.location.origin);
}

/** A closed port and an invalidated extension context must still settle the page promise. */
function sendToWorker(
  message: Record<string, unknown>,
  receive?: (reply: Record<string, unknown>) => void,
): void {
  const unavailable = { error: 'Extension worker unavailable' };
  try {
    chrome.runtime.sendMessage(message, (reply) => {
      const failed = chrome.runtime.lastError || !reply;
      receive?.(failed ? unavailable : reply);
    });
  } catch {
    receive?.(unavailable);
  }
}

window.addEventListener('message', (event) => {
  // Only same-window, our-channel, page->content messages.
  if (event.source !== window) return;
  const data = event.data as PageMessage | undefined;
  if (!data || data.channel !== CHANNEL || data.dir !== 'to-content') return;

  const accessReply = (response: Record<string, unknown>) =>
    toPage({ ...response, type: 'SOLID_ACCESS_RESPONSE', requestId: data.requestId });
  const actionReply = (response: Record<string, unknown>) =>
    toPage({
      type: 'SOLID_ACTION_RESPONSE',
      actionId: data.actionId,
      error: response.error ?? null,
    });
  switch (data.type) {
    case 'SOLID_FETCH_REQUEST': {
      try {
        validateBodyFields(data.body, data.bodyBase64);
      } catch (error) {
        toPage({
          type: 'SOLID_FETCH_RESPONSE',
          requestId: data.requestId,
          status: 400,
          error: (error as Error).message,
        });
        break;
      }
      sendToWorker(
        {
          type: 'SOLID_FETCH_REQUEST',
          requestId: data.requestId,
          url: data.url,
          method: data.method,
          headers: data.headers ?? {},
          ...(data.body !== undefined ? { body: data.body } : {}),
          ...(data.bodyBase64 !== undefined ? { bodyBase64: data.bodyBase64 } : {}),
          ...(data.cache !== undefined ? { cache: data.cache } : {}),
          // Forward whether this was the best-effort global-fetch patch (autoDivert) vs an
          // explicit window.solid.fetch — drives the SW's native-passthrough-vs-403 choice
          // (High #1). It is a behaviour HINT, never a security input: the SW still runs the
          // full origin gate; autoDivert only softens a DENY to a plain unauthenticated fetch.
          autoDivert: data.autoDivert === true,
          // Stamp the REAL page origin (read HERE in the ISOLATED world, not page-supplied)
          // so the worker's per-requesting-origin gate can cross-check it against the
          // browser-attested sender.origin. The worker trusts the browser value, not this.
          stampedOrigin: window.location.origin,
        },
        (response) => {
          try {
            validateBodyFields(response?.body, response?.bodyBase64);
          } catch (error) {
            toPage({
              type: 'SOLID_FETCH_RESPONSE',
              requestId: data.requestId,
              error: (error as Error).message,
            });
            return;
          }
          // Relay the whole worker response verbatim, INCLUDING the `passthrough` sentinel
          // flag (round-2 High #1): when the SW declines an autoDivert request without any
          // network, `response.passthrough === true` rides through here so the MAIN-world
          // inject can complete the request with the page's OWN native fetch (PRISTINE_FETCH).
          toPage({ ...response, type: 'SOLID_FETCH_RESPONSE', requestId: data.requestId });
        },
      );
      break;
    }

    case 'SOLID_GET_STATE':
      sendToWorker(
        { type: 'SOLID_GET_STATE', stampedOrigin: window.location.origin },
        (response) => {
          toPage({ type: 'SOLID_STATE_UPDATE', webId: response?.webId ?? null });
        },
      );
      break;

    case 'SOLID_SET_CLIENT_ID':
      // Stamp the REAL page origin; the page cannot set it for another origin.
      sendToWorker({
        type: 'SOLID_SET_CLIENT_ID',
        origin: window.location.origin,
        clientId: data.clientId,
      });
      break;

    case 'SOLID_LOGIN':
      sendToWorker(
        {
          type: 'SOLID_LOGIN',
          webId: data.webId,
          origin: window.location.origin,
          // The page-declared client-id is carried directly (avoids racing the
          // fire-and-forget setClientId storage write). The worker still validates it.
          clientId: data.clientId,
          // Read in the isolated world, as for SOLID_REQUEST_ACCESS below.
          userActivated: navigator.userActivation?.isActive === true,
        },
        actionReply,
      );
      break;

    case 'SOLID_LOGOUT':
      sendToWorker({ type: 'SOLID_LOGOUT', stampedOrigin: window.location.origin }, actionReply);
      break;

    // --- Access management (Phase 2) — all origin-sensitive, so the REAL page origin is
    // stamped HERE (ISOLATED world), never page-supplied. The worker cross-checks it against
    // the browser-attested sender.origin. Responses relay back verbatim keyed by requestId.
    case 'SOLID_REQUEST_ACCESS':
      sendToWorker(
        {
          type: 'SOLID_REQUEST_ACCESS',
          requestId: data.requestId,
          classes: data.classes ?? [],
          modes: data.modes ?? [],
          purpose: data.purpose,
          duration: data.duration,
          stampedOrigin: window.location.origin,
          // Stamp the browser-attested transient user activation, read HERE in the ISOLATED world
          // (the page cannot forge the isolated `navigator`). `isActive` is TRUE only within ~5s of
          // a genuine gesture, so an autonomous `requestAccess` loop reports false and is rejected
          // by the SW's anti-spam gate (residual c). Optional-chained so a context without the
          // User Activation API fails closed (undefined → false → gesture required).
          userActivated: navigator.userActivation?.isActive === true,
        },
        accessReply,
      );
      break;

    case 'SOLID_LIST_GRANTS':
    case 'SOLID_DISCONNECT':
      sendToWorker(
        {
          type: data.type,
          requestId: data.requestId,
          stampedOrigin: window.location.origin,
        },
        accessReply,
      );
      break;

    case 'SOLID_REVOKE_GRANT':
      sendToWorker(
        {
          type: 'SOLID_REVOKE_GRANT',
          requestId: data.requestId,
          grantId: data.grantId,
          stampedOrigin: window.location.origin,
        },
        accessReply,
      );
      break;

    case 'SOLID_RESOLVE_CLASS':
      sendToWorker(
        {
          type: 'SOLID_RESOLVE_CLASS',
          requestId: data.requestId,
          classIRI: data.classIRI,
          stampedOrigin: window.location.origin,
        },
        accessReply,
      );
      break;
  }
});

// Relay worker -> page state broadcasts.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message?.type === 'SOLID_PROVIDER_WINDOW' &&
    sender.id === chrome.runtime.id &&
    message.origin === window.location.origin &&
    /^#:~:solid-window=[\da-f-]{36}$/.test(message.marker)
  ) {
    try {
      if (window.sessionStorage.getItem(message.marker) === '1') {
        window.sessionStorage.removeItem(message.marker);
        reply(true);
        return;
      }
    } catch {
      // The provider can block storage on any page of the redirect chain.
    }
    reply(false);
  }
  if (message?.type === 'SOLID_STATE_CHANGED' && message.origin === window.location.origin) {
    toPage({ type: 'SOLID_STATE_UPDATE', webId: message.webId ?? null });
  }
});
