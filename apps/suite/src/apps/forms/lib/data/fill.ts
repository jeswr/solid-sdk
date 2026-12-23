// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { createGuardedFetch, readBoundedText, refuseRedirects } from "@jeswr/guarded-fetch";
import { compileForm } from "@jeswr/shacl-forms";
import type { PodSession } from "@/lib/session/pod-session";
import { answersFolder, formDocument } from "../form-url";
import type { FormModel, FormValues } from "../questions";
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

const webFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: "omit" });
/** Requests to a stranger's address carry no credentials and never follow a redirect. */
function visitorFetch(session: PodSession | undefined): typeof fetch {
  const guarded = createGuardedFetch({
    fetch: session && "publicFetch" in session ? session.publicFetch : webFetch,
    allowLoopback: process.env.NODE_ENV === "development",
    // This runs in the browser, which looks names up itself and offers no way to pin an address.
    requireDnsPinning: false,
  });
  return (input, init) => guarded(input, { ...init, credentials: "omit", redirect: "error" });
}
export function isOwnForm(session: PodSession | undefined, shape: string): boolean {
  return !!session && formDocument(shape).startsWith(session.storageUrl);
}
function transport(session: PodSession | undefined, route: Route): typeof fetch {
  if (route === "visitor") return visitorFetch(session);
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
    return { model: compileForm(dataset, shape), route };
  } catch {
    throw new FillError("unreadable");
  }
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
  },
): Promise<void> {
  const folder = answersFolder(form.shape);
  const name = `${options.id}.ttl`;
  const { body } = await writeAnswer(form, `${folder}${name}#response`, values, options.sender);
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
