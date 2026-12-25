// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { createGuardedFetch, readBoundedText, refuseRedirects } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import { boundedBlob } from "../../../drive/lib/preview/image-resolver";
import { type ChosenFiles, MAX_FILE_BYTES, pictureType } from "../files";
import { answersFolder, formDocument, newFileName, pictureUrl } from "../form-url";
import { type FormModel, type FormValues, formFrom } from "../questions";
import { MAX_ANSWER_BYTES, writeAnswer } from "./store";

/**
 * How this form is reached. "visitor": without credentials, even when signed in, because the form
 * is open to anyone. "account": with the person's account, after they agreed to use it there.
 * "own": it is theirs.
 */
export type Route = "own" | "visitor" | "account";
export interface OpenedForm {
  model: FormModel;
  route: Route;
}
export type FillProblem =
  | "needs-account"
  | "not-allowed"
  | "missing"
  | "unreadable"
  | "unreachable"
  | "too-long"
  | "too-large"
  | "refused"
  | "uncertain";
/** `status` lets the shared "Open with your account" consent recognise a request to sign in. */
export class FillError extends Error {
  constructor(
    readonly problem: FillProblem,
    readonly status?: number,
  ) {
    super(problem);
    this.name = "FillError";
  }
}
const MAX_FORM_BYTES = 1024 * 1024;
const TIMEOUT_MS = 30_000;
/** Ten megabytes on a slow line. */
const FILE_TIMEOUT_MS = 10 * 60_000;

const webFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: "omit" });
/** Requests to a stranger's address carry no credentials and never follow a redirect. */
function visitorFetch(
  session: PodSession | undefined,
  timeoutMs = TIMEOUT_MS,
  maxBytes = MAX_FORM_BYTES,
): typeof fetch {
  const guarded = createGuardedFetch({
    fetch: session && "publicFetch" in session ? session.publicFetch : webFetch,
    allowLoopback: process.env.NODE_ENV === "development",
    // This runs in the browser, which looks names up itself and offers no way to pin an address.
    requireDnsPinning: false,
    timeoutMs,
    maxBytes,
  });
  return (input, init) => guarded(input, { ...init, credentials: "omit", redirect: "error" });
}
export function isOwnForm(session: PodSession | undefined, shape: string): boolean {
  return !!session && formDocument(shape).startsWith(session.storageUrl);
}
function transport(
  session: PodSession | undefined,
  route: Route,
  timeoutMs?: number,
  maxBytes?: number,
): typeof fetch {
  if (route === "visitor") return visitorFetch(session, timeoutMs, maxBytes);
  if (!session) throw new FillError("needs-account", 401);
  return refuseRedirects(session.fetch);
}

/**
 * Read a form to answer it. A form is written by someone else: its size is capped, and only the
 * reviewed kinds of question are accepted. `account` is true once the person agreed to use their
 * account at this form's address.
 */
export async function openForm(
  shape: string,
  session: PodSession | undefined,
  account = false,
): Promise<OpenedForm> {
  const url = formDocument(shape);
  const route: Route = isOwnForm(session, shape) ? "own" : account ? "account" : "visitor";
  const fetch = transport(session, route);
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      headers: { accept: "text/turtle" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = response.ok ? await readBoundedText(response, MAX_FORM_BYTES) : "";
  } catch {
    throw new FillError("unreachable");
  }
  if (response.status === 401 || response.status === 403)
    throw new FillError(route === "visitor" ? "needs-account" : "not-allowed", response.status);
  if (response.status === 404 || response.status === 410) throw new FillError("missing");
  if (!response.ok) throw new FillError("unreachable");
  try {
    answersFolder(shape);
    const dataset = await parseRdf(text, response.headers.get("content-type"), { baseIRI: url });
    return { model: formFrom(dataset, shape), route };
  } catch {
    throw new FillError("unreadable");
  }
}

/**
 * A picture of a form, for someone answering it. It is asked for beside the form and nowhere else,
 * the same way the form was, and shown as the kind of picture its name says, whatever arrives.
 */
export async function openPicture(
  form: Pick<FormModel, "shape">,
  name: string,
  { route, session }: { route: Route; session: PodSession | undefined },
): Promise<Blob> {
  const url = pictureUrl(form.shape, name);
  const signal = AbortSignal.timeout(FILE_TIMEOUT_MS);
  const fetch = transport(session, route, FILE_TIMEOUT_MS, MAX_FILE_BYTES);
  const response = await fetch(url, { signal });
  const body = response.ok && (await boundedBlob(response, MAX_FILE_BYTES, signal));
  if (!body) throw new FillError("missing");
  return new Blob([body], { type: pictureType(name) as string });
}

/** Kinds of file that a storage keeps as they are. Anything else could be taken for a document. */
const KEPT_AS = /^(?:image\/(?:png|jpeg|gif|webp)|application\/pdf)$/;
/**
 * Send the files of an answer, before the answer that mentions them. `sent` remembers each one that
 * arrived, so that trying again goes on with the rest. Resolves with the answers as they are to be
 * stored, and the files' names.
 */
export async function sendFiles(
  form: FormModel,
  values: FormValues,
  options: {
    id: string;
    route: Route;
    session: PodSession | undefined;
    chosen: ChosenFiles;
    sent: Map<string, string>;
    progress?: (number: number, count: number) => void;
  },
): Promise<{ values: FormValues; files: Map<string, string> }> {
  const { chosen, sent } = options;
  const folder = answersFolder(form.shape);
  const keys = form.fields.filter(({ files }) => files).map(({ key }) => key);
  const tokens = keys.flatMap((key) => [values[key] ?? []].flat() as string[]);
  const files = new Map<string, string>();
  for (const [index, token] of tokens.entries()) {
    const file = chosen.get(token);
    if (!file) throw new FillError("refused");
    if (!sent.has(token)) {
      options.progress?.(index + 1, tokens.length);
      sent.set(token, await sendFile(folder, file, options));
    }
    files.set(sent.get(token) as string, file.name);
  }
  const stored = (value: FormValues[string]) =>
    Array.isArray(value)
      ? value.map((token) => sent.get(String(token)) as string)
      : (sent.get(String(value)) as string);
  return {
    values: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        keys.includes(key) ? stored(value) : value,
      ]),
    ),
    files,
  };
}
async function sendFile(
  folder: string,
  file: File,
  { id, route, session }: { id: string; route: Route; session: PodSession | undefined },
): Promise<string> {
  const name = newFileName(id);
  const fetch = transport(session, route, FILE_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(folder, {
      method: "POST",
      headers: {
        "content-type": KEPT_AS.test(file.type) ? file.type : "application/octet-stream",
        slug: name,
      },
      body: file,
      signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
    });
  } catch {
    throw new FillError("unreachable");
  }
  if ([401, 403, 404, 405, 410].includes(response.status)) throw new FillError("not-allowed");
  if (response.status === 413 || response.status === 507) throw new FillError("too-large");
  if (!response.ok) throw new FillError("refused");
  const at = new URL(response.headers.get("location") ?? name, folder).href;
  return at.startsWith(folder) ? at : `${folder}${name}`;
}

/**
 * Send answers to the form's own answers folder and nowhere else. `id` names this answer: sending
 * it again after an uncertain result sends the same answer, which its author counts once.
 */
export async function sendAnswer(
  form: FormModel,
  values: FormValues,
  options: {
    id: string;
    route: Route;
    session: PodSession | undefined;
    sender?: string | undefined;
    files?: ReadonlyMap<string, string>;
  },
): Promise<void> {
  const folder = answersFolder(form.shape);
  const name = `${options.id}.ttl`;
  const { body } = await writeAnswer(
    form,
    `${folder}${name}#response`,
    values,
    options.sender,
    options.files,
  );
  if (new TextEncoder().encode(body).byteLength > MAX_ANSWER_BYTES) throw new FillError("too-long");
  const fetch = transport(options.session, options.route);
  let response: Response;
  try {
    response = await fetch(folder, {
      method: "POST",
      headers: { "content-type": "text/turtle", slug: name },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new FillError("uncertain");
  }
  if (response.ok) return;
  if ([401, 403, 404, 405, 410].includes(response.status)) throw new FillError("not-allowed");
  if (response.status === 413) throw new FillError("too-long");
  throw new FillError(response.status >= 500 ? "uncertain" : "refused");
}
