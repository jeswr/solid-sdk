// AUTHORED-BY Claude Opus 5.5
/**
 * `y-protocol-v1` (ADR-006 D1, ADR-008 A5): a Yjs relay advertised as `ssd:CrdtSyncService`.
 * The client POSTs `{ "room": <container> }` to the service endpoint with the pod-auth fetch and
 * receives `{ "url": "wss://…?ticket=…", "expires": … }`; it then speaks the y-websocket message
 * protocol (sync 0, awareness 1, auth 2, query-awareness 3) on that socket.
 *
 * This module holds the parts that need no Yjs document: service discovery, ticket exchange and
 * socket URL validation. Every check fails closed: credentials go only to an endpoint on the
 * container's origin, and the socket goes only to the advertised room (or the endpoint's host).
 */

/** The `dct:conformsTo` profile of a Yjs relay. */
export const Y_PROTOCOL_V1 = "https://jeswr.org/ns/solid-sd#y-protocol-v1";
/** The service type of a Yjs relay. */
export const CRDT_SYNC_SERVICE = "https://jeswr.org/ns/solid-sd#CrdtSyncService";
const ROOM_TEMPLATE_IRI = "https://jeswr.org/ns/solid-sd#roomTemplate";
/** Cap on the ticket response body. */
export const MAX_TICKET_BYTES = 64 * 1024;

/** Where the Yjs relay lives. */
export interface LiveService {
  /** Ticket endpoint (`did:serviceEndpoint` of the `CrdtSyncService`). */
  endpoint: string;
  /** `ssd:roomTemplate`, a URI template containing `{room}`. */
  roomTemplate?: string;
}

/** The subset of a storage-capabilities `StorageDescription` this module reads. */
export interface ServiceDescriptionLike {
  services: readonly {
    type: readonly string[];
    endpoint: string;
    conformsTo?: readonly string[];
    extra: Readonly<Record<string, unknown>>;
  }[];
}

/**
 * Find a `y-protocol-v1` CrdtSyncService (with its room template) in a storage description.
 * Pass `endpoint` (e.g. `features.realtimeCollab.detail.endpoint`) to take the template from the
 * same service entry that capability resolution chose.
 */
export function liveServiceFrom(
  description: ServiceDescriptionLike,
  endpoint?: string,
): LiveService | undefined {
  for (const service of description.services) {
    if (!service.type.includes(CRDT_SYNC_SERVICE)) continue;
    if (endpoint !== undefined && service.endpoint !== endpoint) continue;
    if (!service.conformsTo?.includes(Y_PROTOCOL_V1)) continue;
    const template = service.extra[ROOM_TEMPLATE_IRI] ?? service.extra.roomTemplate;
    const value = Array.isArray(template) ? template[0] : template;
    return typeof value === "string"
      ? { endpoint: service.endpoint, roomTemplate: value }
      : { endpoint: service.endpoint };
  }
  return undefined;
}

/** A failure to go live. `retry` says whether a later attempt may succeed. */
export class LiveError extends Error {
  readonly retry: boolean;
  readonly denied: boolean;
  constructor(message: string, options: { retry: boolean; denied?: boolean; cause?: unknown }) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "LiveError";
    this.retry = options.retry;
    this.denied = options.denied ?? false;
  }
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function parse(url: string, what: string): URL {
  try {
    return new URL(url);
  } catch {
    throw new LiveError(`[y-solid] ${what} is not an absolute URL`, { retry: false });
  }
}

/** Expand `{room}` with the percent-encoded container URL. */
export function expandRoom(template: string, container: string): string {
  if (!template.includes("{room}")) {
    throw new LiveError("[y-solid] roomTemplate has no {room} variable", { retry: false });
  }
  return template.split("{room}").join(encodeURIComponent(container));
}

/**
 * Why `template` cannot be the room of a relay reached through `endpoint`, or `undefined` when
 * it can: it needs a `{room}` variable and must expand to an absolute `wss:` URL (`ws:` only on
 * a loopback host for an `http:` loopback endpoint) on the endpoint's host, without
 * credentials, a query or a fragment. These are the checks storage-capabilities applies before
 * it carries a template in `features.realtimeCollab.detail.roomTemplate`.
 */
export function roomTemplateProblem(template: string, endpoint: string): string | undefined {
  if (!template.includes("{room}")) return "roomTemplate has no {room} variable";
  let room: URL;
  let service: URL;
  try {
    room = new URL(expandRoom(template, endpoint));
    service = new URL(endpoint);
  } catch {
    return "expanded roomTemplate is not an absolute URL";
  }
  const loopback =
    room.protocol === "ws:" && service.protocol === "http:" && isLoopback(room.hostname);
  if (room.protocol !== "wss:" && !loopback)
    return `roomTemplate must use wss: (got ${room.protocol})`;
  if (room.username !== "" || room.password !== "" || room.hash !== "")
    return "roomTemplate carries credentials or a fragment";
  if (room.search !== "") return "roomTemplate carries a query";
  if (room.hostname !== service.hostname) return "roomTemplate is not on the sync service host";
  return undefined;
}

function checkSocketUrl(socket: URL, endpoint: URL, room: URL | undefined): void {
  const secure = socket.protocol === "wss:";
  const loopback =
    socket.protocol === "ws:" && endpoint.protocol === "http:" && isLoopback(socket.hostname);
  if (!secure && !loopback) {
    throw new LiveError(`[y-solid] sync socket must use wss: (got ${socket.protocol})`, {
      retry: false,
    });
  }
  if (socket.username !== "" || socket.password !== "" || socket.hash !== "") {
    throw new LiveError("[y-solid] sync socket URL carries credentials or a fragment", {
      retry: false,
    });
  }
  if (room) {
    if (socket.host !== room.host || socket.pathname !== room.pathname) {
      throw new LiveError("[y-solid] ticket URL does not match the advertised room", {
        retry: false,
      });
    }
  } else if (socket.hostname !== endpoint.hostname) {
    throw new LiveError("[y-solid] ticket URL is not on the sync service host", { retry: false });
  }
}

async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_TICKET_BYTES) {
      await reader.cancel().catch(() => {});
      throw new LiveError("[y-solid] ticket response is too large", { retry: false });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(out);
}

function expiresAt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Seconds or milliseconds since the epoch.
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

/**
 * Exchange the pod-auth fetch's credentials for a short-lived socket URL.
 *
 * @throws LiveError: `retry` for network/5xx/429, `denied` for 401/403, neither otherwise.
 */
export async function requestTicket(options: {
  fetch: typeof globalThis.fetch;
  service: LiveService;
  container: string;
  now: () => number;
  signal?: AbortSignal;
}): Promise<string> {
  const { service, container } = options;
  const endpoint = parse(service.endpoint, "sync ticket endpoint");
  const containerUrl = parse(container, "container");
  if (endpoint.origin !== containerUrl.origin) {
    throw new LiveError("[y-solid] sync ticket endpoint is not on the container's origin", {
      retry: false,
    });
  }
  if (endpoint.protocol !== "https:" && !isLoopback(endpoint.hostname)) {
    throw new LiveError("[y-solid] sync ticket endpoint must use https:", { retry: false });
  }
  const problem =
    service.roomTemplate === undefined
      ? undefined
      : roomTemplateProblem(service.roomTemplate, endpoint.href);
  if (problem) throw new LiveError(`[y-solid] ${problem}`, { retry: false });
  const room =
    service.roomTemplate === undefined
      ? undefined
      : new URL(expandRoom(service.roomTemplate, container));
  let response: Response;
  try {
    response = await options.fetch(endpoint.href, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ room: container }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (cause) {
    throw new LiveError("[y-solid] sync ticket request failed", { retry: true, cause });
  }
  const { status } = response;
  if (status === 401 || status === 403) {
    await response.body?.cancel().catch(() => {});
    throw new LiveError(`[y-solid] sync ticket refused (${status})`, {
      retry: false,
      denied: true,
    });
  }
  if (!response.ok || response.type === "opaqueredirect") {
    await response.body?.cancel().catch(() => {});
    const retry = status === 429 || status >= 500;
    throw new LiveError(`[y-solid] sync ticket request failed (${status})`, { retry });
  }
  let ticket: unknown;
  try {
    ticket = JSON.parse(await readCapped(response));
  } catch (cause) {
    if (cause instanceof LiveError) throw cause;
    throw new LiveError("[y-solid] sync ticket response is not JSON", { retry: false, cause });
  }
  if (typeof ticket !== "object" || ticket === null || Array.isArray(ticket)) {
    throw new LiveError("[y-solid] sync ticket response is not an object", { retry: false });
  }
  const record = ticket as Record<string, unknown>;
  const expires = expiresAt(record.expires);
  if (expires !== undefined && expires <= options.now()) {
    throw new LiveError("[y-solid] sync ticket has already expired", { retry: true });
  }
  let socketUrl: string;
  if (typeof record.url === "string") {
    socketUrl = record.url;
  } else if (typeof record.ticket === "string" && room) {
    const built = new URL(room.href);
    built.searchParams.set("ticket", record.ticket);
    socketUrl = built.href;
  } else {
    throw new LiveError("[y-solid] sync ticket response has no url", { retry: false });
  }
  const socket = parse(socketUrl, "sync socket URL");
  checkSocketUrl(socket, endpoint, room);
  return socket.href;
}

/** The browser `WebSocket` surface the live channel uses. */
export interface YWebSocket {
  binaryType: string;
  readonly readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  addEventListener(
    type: "open" | "message" | "close" | "error",
    listener: (event: never) => void,
  ): void;
  removeEventListener(
    type: "open" | "message" | "close" | "error",
    listener: (event: never) => void,
  ): void;
}

/** Constructs a socket; defaults to the global `WebSocket`. */
export type YWebSocketConstructor = new (url: string) => YWebSocket;

/** y-websocket message types. */
export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;
export const MESSAGE_AUTH = 2;
export const MESSAGE_QUERY_AWARENESS = 3;
/** Close code a y-protocol-v1 relay uses for a write by a read-only grantee. */
export const CLOSE_FORBIDDEN = 4403;
/** Close code this client uses after a protocol violation. */
export const CLOSE_PROTOCOL_ERROR = 4400;
