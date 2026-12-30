// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// Shared negative evidence; callers still need positive resource/success evidence.
import { createHash } from "node:crypto";
import type { Extraction, Operation } from "@jeswr/site-model";
import { endpointItemType, SCHEMA } from "@jeswr/site-model";
import { compileOperation } from "./compile.js";
import { attribute, jsonPointer, parseHtml } from "./dom.js";
import { isInert, passwordControls, renderedElements, renderedText } from "./rendered.js";
import { effectiveWireFields } from "./wire.js";

/** Include compound keys such as http_status, errorCode, failureReason, err and errMsg. */
export const isDiscriminatorKey = (key: string): boolean =>
  /status|code|error|type|reason|^errs?$|^err[a-z]|[a-z]err$/.test(
    key.toLowerCase().replace(/[^a-z0-9]/g, ""),
  );
/** Separator-insensitive tokens ("log in", "please log in" and "access denied" reduce to them). */
const authenticationMarker = (value: string) =>
  /auth|login|signin|credential|token|forbidden|permission|denied|unauthor|unauthenticated|notauthenticated|restricted|notprovided/.test(
    value.toLowerCase().replace(/[^a-z0-9]/g, ""),
  );
/**
 * The same tokens in a title or heading. The short ones count only as whole words there, because
 * "Authors", "Blog in brief" and "Design ideas" hold them too. "Permissions updated" is no refusal.
 */
const HEADING_WORDS =
  /\b(?:o?auth2?|\w*authentica\w*|\w*authori[sz]\w*|log[\s_-]*in|sign[\s_-]*in|tokens?|credentials?|forbidden|(?:not?|don['’]?t|insufficient|missing|without|lack|needs?|requires?|request|invalid)\s+(?:\w+\s+){0,3}permissions?|permissions?\s+(?:\w+\s+){0,6}(?:not|required|needed|missing|error)|denied|restricted|not[\s_-]*provided)\b/i;
const authenticationHeading = (text: string): boolean =>
  HEADING_WORDS.test(
    text
      .replace(/[\u2010-\u2015]/g, "-")
      .replace(/([a-z\d])([A-Z])/g, "$1 $2")
      .replaceAll("_", " "),
  );
/**
 * The same tokens for prose (message-like values, element-less documents, main document text):
 * whole words, so "No such blog in this forum" is not "login". Round 19 adds "logged in/out",
 * "session expired/ended/timed out", "members only", "private", "sign up" and "register"
 * (defence in depth: this list can never be complete, and it only ever rejects). A single-token
 * value such as "AccessDenied" or "auth_required" also gets the separator-insensitive rule.
 */
const AUTHENTICATION_WORDS =
  /\b(?:auth|authentica\w*|authori[sz]\w*|unauthori[sz]\w*|unauthenticated|not[\s_-]*authenticated|log[\s_-]*(?:in|on)|logged[\s_-]*(?:in|on|out)|sign[\s_-]*(?:in|on|up)|sso|credentials?|tokens?|forbidden|permissions?|denied|restricted|not[\s_-]*provided|session[\s_-]+(?:has[\s_-]+)?(?:expired|ended|timed[\s_-]*out)|members?[\s_-]*only|private|register)\b/i;
export function authenticationText(value: string): boolean {
  const text = value.trim();
  return AUTHENTICATION_WORDS.test(text) || (!/\s/.test(text) && authenticationMarker(text));
}
/** Message-like members (title, detail, message, msg, description, error_description, ...). */
export const isMessageKey = (key: string): boolean =>
  /message|msg|detail|description|title|summary|hint|reason|cause|notice/.test(
    key.toLowerCase().replace(/[^a-z0-9]/g, ""),
  );
/** Not-found context only: an authentication phrase in a message-like string at this level. */
function jsonAuthenticationMessage(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.entries(value).some(
      ([key, member]) =>
        isMessageKey(key) &&
        (Array.isArray(member) ? member : [member]).some(
          (text) => typeof text === "string" && authenticationText(text),
        ),
    )
  );
}
const authenticationDiscriminator = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some(authenticationDiscriminator)
    : (typeof value === "string" || typeof value === "number") &&
      (authenticationMarker(String(value)) || [401, 403, 407, 419, 440].includes(Number(value)));

/**
 * Scalars outside every object member: the document root itself and, for an array root, its
 * (nested) elements. They carry no key, so they are always treated as discriminators.
 */
const rootScalars = (doc: unknown): unknown[] =>
  Array.isArray(doc)
    ? doc.flatMap(rootScalars)
    : doc === null || typeof doc !== "object"
      ? [doc]
      : [];

/** A scalar JSON root (or array-root element) carrying an authentication token or status. */
export function jsonRootFailure(doc: unknown): boolean {
  return rootScalars(doc).some(authenticationDiscriminator);
}

const SIGN_IN_PART =
  /(?:^|[^a-z])(?:(?:log|sign)[-_]?[io]n|sso|oauth2?|saml2?|openid|auth|authenticate|authentication|authorize)(?:[-_]?(?:form|page|check|required))?$/i;
const SIGN_IN_WORD = /(?:Log|Sign)(?:In|On|in|on)(?:Form|Page)?$/;
const SIGN_IN_HOST = /^(?:(?:log|sign)-?[io]n|sso|auth)\./i;
const PAGE_PARAMETER = /^(?:route|page|action|view|do|mode|controller|r|p|q)$/i;

/**
 * Whether an address names a sign-in page: with the last part of its path, or of the page that its
 * query or fragment asks for, or with another host. Any other part, such as the way back, says
 * nothing.
 */
function namesSignIn(address: unknown, base = "https://site.invalid/"): boolean {
  if (typeof address !== "string" || !/^\S+$/.test(address)) return false;
  let url: URL;
  try {
    url = new URL(address, base);
  } catch {
    return false;
  }
  if (url.host !== new URL(base).host && SIGN_IN_HOST.test(url.host)) return true;
  const pages = [...url.searchParams].flatMap(([name, page]) =>
    PAGE_PARAMETER.test(name) ? [page] : [],
  );
  return [url.pathname, url.hash.slice(1), ...pages].some((page) => {
    const part =
      page
        .replace(/[?;].*$/s, "")
        .split("/")
        .filter(Boolean)
        .at(-1) ?? "";
    const name = part.replace(/\.[a-z]{2,5}$/i, "");
    return SIGN_IN_PART.test(name) || SIGN_IN_WORD.test(name);
  });
}

const REDIRECT_MEMBER = /^(?:ajax_?)?redirect(?:_?(?:ur[il]|to))?$/i;

/** The addresses that a JSON answer tells the page to go to. An item in it tells nothing. */
const jsonRedirects = (envelope: readonly EnvelopePart[]): string[] =>
  envelope.flatMap(({ value }) =>
    Object.entries(value).flatMap(([key, to]) =>
      REDIRECT_MEMBER.test(key) && typeof to === "string" && to ? [to] : [],
    ),
  );

export function jsonFailure(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.entries(value).some(
      ([key, member]) =>
        (isDiscriminatorKey(key) && authenticationDiscriminator(member)) ||
        (REDIRECT_MEMBER.test(key) && namesSignIn(member)) ||
        (/^(?:errors?|validationErrors|exception)$/i.test(key) &&
          member !== false &&
          member != null &&
          member !== "" &&
          JSON.stringify(member) !== "[]") ||
        (/^(?:message|detail|reason)$/i.test(key) &&
          typeof member === "string" &&
          /\b(?:unauthenticated|unauthorized|please (?:(?:sign|log)[ -]?in|authenticate)|(?:authentication|authorization|sign[ -]?in|log[ -]?in) (?:required|failed))\b/i.test(
            member,
          )) ||
        (/^(?:success|ok|authenticated|authorized|loggedIn)$/i.test(key) && member === false) ||
        (/^(?:status|statusCode|code)$/i.test(key) &&
          ["string", "number"].includes(typeof member) &&
          /^(?:error|fail|failed|failure)$/i.test(String(member).trim())),
    )
  );
}

/** Every object on the path to the collection, excluding collection contents. */
export function jsonEnvelope(doc: unknown, pointer = ""): { failed: boolean; keys?: string[][] } {
  const keys: string[][] = [];
  const parts = pointer.split("/");
  let failed = false;
  for (let i = 1; i < parts.length; i++) {
    const ancestor = jsonPointer(doc, parts.slice(0, i).join("/"));
    if (!ancestor || typeof ancestor !== "object" || Array.isArray(ancestor))
      return { failed: true };
    failed ||= jsonFailure(ancestor);
    keys.push(Object.keys(ancestor).sort());
  }
  // An object root is the main item; an array root has no envelope ancestors.
  if (!pointer && !Array.isArray(doc)) failed ||= jsonFailure(doc);
  return { failed, keys };
}

const FLAG_TRUE =
  /^(?:ajaxexpired|sessionexpired|sessiontimeout|sessiontimedout|authrequired|authenticationrequired|loginrequired|requireslogin|requiresauthentication|needslogin|unauthenticated|notauthenticated|reauthenticate|relogin)$/;
const FLAG_FALSE = /^(?:authenticated|isauthenticated|loggedin|isloggedin|signedin|issignedin)$/;
export const keyName = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
const truthy = (v: unknown) =>
  v === true || v === 1 || (typeof v === "string" && /^(?:1|true|yes)$/i.test(v.trim()));
const falsy = (v: unknown) =>
  v === false || v === 0 || (typeof v === "string" && /^(?:0|false|no)$/i.test(v.trim()));

/** Whether an object names an address to sign in at, by its key or in a redirect. */
const offersSignIn = (value: object): boolean =>
  Object.entries(value).some(([name, address]) => {
    const key = keyName(name);
    if (typeof address !== "string" || !/^\S+$/.test(address)) return false;
    return (
      /(?:login|signin)(?:url|uri|href|link|page|path|route|redirect)$/.test(key) ||
      (/^(?:login|signin)$/.test(key) &&
        (/^(?:\/|https?:)/i.test(address) || namesSignIn(address))) ||
      (/redirect|location/.test(key) && namesSignIn(address))
    );
  });

/**
 * Plain `expired` can describe the item. It says that the session ended only when the same object
 * names a sign-in address, or has a notice about signing in or that this session ended.
 */
const saysExpired = (value: object): boolean =>
  Object.entries(value).some(([key, flag]) => keyName(key) === "expired" && truthy(flag)) &&
  (offersSignIn(value) ||
    Object.entries(value).some(
      ([key, text]) =>
        NOTICE_KEY.test(keyName(key)) &&
        typeof text === "string" &&
        (SIGN_IN_NOTICE.test(text) || saysSessionEnded(text)),
    ));

interface JsonAnswer {
  contentType?: string;
  body: string;
}

/** The members of a JSON envelope carrying an explicit expiry/authentication flag. */
export function flaggedEnvelope(answer: JsonAnswer): (readonly [string, unknown])[] | undefined {
  if (!/json/i.test(answer.contentType ?? "") && !/^\s*[[{]/.test(answer.body)) return;
  let doc: unknown;
  try {
    doc = JSON.parse(answer.body);
  } catch {
    return;
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return;
  const members = (value: object) =>
    Object.entries(value).map(([key, member]) => [keyName(key), member] as const);
  const entries = members(doc);
  if (
    saysExpired(doc) ||
    entries.some(
      ([key, value]) =>
        (FLAG_TRUE.test(key) && truthy(value)) || (FLAG_FALSE.test(key) && falsy(value)),
    )
  )
    return entries;
  const nested = envelopeOf(doc).find(({ value }) => saysExpired(value));
  return nested && members(nested.value);
}

/**
 * A notice that starts by saying that this session ended. A question, or a word about another
 * device, is help or history.
 */
const SESSION_END_NOTICE =
  /^(?:(?:sorry|oops|error|warning|notice)\W+)?(?:(?:(?:your|this|the)\s+)?(?:(?:login|user|browser|web)\s+)?session\s+(?:(?:has|is)\s+)?(?:now\s+)?(?:expired|ended|timed[\s-]*out|been\s+closed|no\s+longer\s+(?:valid|active))\b|you(?:['’]ve|\s+have|\s+were|\s+are)?\s+(?:now\s+)?(?:been\s+)?(?:(?:automatically|now)\s+)?(?:logged|signed)[\s-]*out\b)(?!\s*\?|\s+(?:on|from|in)\s+(?:another|other|a\s+different|all)\b)/i;
const NOTICE_KEY =
  /^(?:message|msg|notice|detail|details|reason|error|errormessage|errordescription)$/;
/** Members that wrap an answer rather than belong to an item. */
const ENVELOPE_KEY = /^(?:data|result|response|payload|status|meta|session|ajax|json|body)$/;
interface EnvelopePart {
  value: object;
  /** It, or an object around it, names an address to sign in at. */
  offered: boolean;
}
/** The object that a JSON answer consists of and those that wrap or explain it, never an item. */
function envelopeOf(doc: unknown): EnvelopePart[] {
  const parts: EnvelopePart[] = [];
  const open = [{ value: doc, offered: false }];
  for (let next = open.pop(); next; next = open.pop()) {
    const { value } = next;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const offered = next.offered || offersSignIn(value);
    parts.push({ value, offered });
    for (const [key, member] of Object.entries(value))
      if (NOTICE_KEY.test(keyName(key)) || ENVELOPE_KEY.test(keyName(key)))
        open.push({ value: member, offered });
  }
  return parts;
}
const saysSessionEnded = (text: unknown): boolean =>
  typeof text === "string" && SESSION_END_NOTICE.test(text.replace(/\s+/g, " ").trim());
const SIGN_IN_NOTICE =
  /\b(?:sign|log)(?:ged)?[\s-]*(?:back\s+)?(?:in|on)\b|\bre-?authenticate\b|\bauthentication required\b/i;
const SIGN_IN_TEXT = /^(?:please\s+)?(?:sign|log)[\s-]*(?:back\s+)?(?:in|on)\b/i;
const SIGN_OUT_TEXT = /^(?:sign|log)[\s-]*(?:out|off)\b/i;

/**
 * True when an answer says itself that the session ended or is not signed in. An explicit JSON
 * flag is enough. A notice in words counts only beside a way to sign in: in JSON an address
 * to sign in at, on a page a password field or a sign-in link without a sign-out link.
 */
export function reportsSessionEnd(answer: JsonAnswer): boolean {
  if (flaggedEnvelope(answer) !== undefined) return true;
  if (/json/i.test(answer.contentType ?? "") || /^\s*[[{]/.test(answer.body)) {
    let doc: unknown;
    try {
      doc = JSON.parse(answer.body);
    } catch {
      return false;
    }
    // The address may stand beside the notice's words or around them.
    return envelopeOf(doc).some(
      ({ value, offered }) =>
        offered &&
        Object.entries(value).some(
          ([key, text]) => NOTICE_KEY.test(keyName(key)) && saysSessionEnded(text),
        ),
    );
  }
  if (!/html/i.test(answer.contentType ?? "") && !/^\s*</.test(answer.body)) return false;
  const page = parseHtml(answer.body);
  const heads = 'title, h1, h2, h3, h4, h5, h6, [role=heading], [role~="alert"]';
  if (!renderedElements(heads, page).some((el) => saysSessionEnded(renderedText(el)))) return false;
  if (passwordControls(page).length) return true;
  const actions = renderedElements("a, button, [role=button]", page).map((el) =>
    renderedText(el).replace(/\s+/g, " ").trim(),
  );
  return (
    actions.some((text) => SIGN_IN_TEXT.test(text)) &&
    !actions.some((text) => SIGN_OUT_TEXT.test(text))
  );
}

const FLASH_SELECTOR =
  '[aria-invalid]:not([aria-invalid="false"]), [role~="alert"], [aria-live="assertive"], .error, .errors, .form-error-message, .form-errors, .error-message, .validation-error, .validation-errors, .invalid-feedback, .alert-danger, .message-error';

const FAILURE_SELECTOR =
  '[aria-invalid]:not([aria-invalid="false"]), .error, .errors, .form-error-message, .form-errors, .error-message, .validation-error, .validation-errors, .invalid-feedback, .alert-danger, .message-error';

/** Opaque equality evidence only: page text is never interpreted as an instruction. */
export function responseFlash(body: string, contentType: string | undefined): string[] {
  if (!/html/i.test(contentType ?? "")) return [];
  return renderedElements(FLASH_SELECTOR, parseHtml(body))
    .map((el) =>
      createHash("sha256")
        .update(
          JSON.stringify([
            attribute(el, "role") ?? "",
            attribute(el, "aria-live") ?? "",
            (attribute(el, "class") ?? "").split(/\s+/).filter(Boolean).sort(),
            renderedText(el).replace(/\s+/g, " ").trim(),
          ]),
        )
        .digest("hex"),
    )
    .sort();
}

/** What an answer says itself, besides its status. */
export interface AnswerVerdict {
  /** The session ended, or the answer leads to a sign-in page. */
  signedOut: boolean;
  failed: boolean;
  /** It tells the page to go on somewhere. */
  goesOn: boolean;
}

/**
 * The one judgement of an answer, for each redirect and for the last answer alike, by the address
 * that gave it. `known` tells the learned sign-in addresses.
 */
export function judgeAnswer(
  answer: JsonAnswer & { url: string },
  known: (address: string) => boolean,
): AnswerVerdict {
  const { body, contentType, url } = answer;
  const json = /json/i.test(contentType ?? "") || /^\s*[[{]/.test(body);
  const instructions: string[] = [];
  if (json)
    try {
      instructions.push(...jsonRedirects(envelopeOf(JSON.parse(body))));
    } catch {
      /* no JSON, no instruction */
    }
  return {
    signedOut:
      reportsSessionEnd(answer) || instructions.some((to) => namesSignIn(to, url) || known(to)),
    failed: !!body.trim() && responsePageError(body, contentType, false),
    goesOn: instructions.length > 0,
  };
}

export function responsePageError(
  body: string,
  contentType: string | undefined,
  includeAlerts = true,
  allowNotFound = false,
): boolean {
  if (!body) return false;
  if (reportsSessionEnd({ body, ...(contentType !== undefined ? { contentType } : {}) }))
    return true;
  if (/json/i.test(contentType ?? "") || /^\s*[[{]/.test(body)) {
    try {
      const doc: unknown = JSON.parse(body);
      const walk = (value: unknown): boolean =>
        jsonFailure(value) ||
        (allowNotFound && jsonAuthenticationMessage(value)) ||
        (value !== null && typeof value === "object" && Object.values(value).some(walk));
      return jsonRootFailure(doc) || walk(doc);
    } catch {
      return true;
    }
  }
  if (!/html/i.test(contentType ?? "") && !/^\s*</.test(body)) return false;
  const doc = parseHtml(body);
  // Not-found context: an element-less document is one scalar text, and authentication
  // phrases in the main text (outside nav, header and footer) reject too. Neither verifies.
  if (allowNotFound) {
    if (!elementChildren(doc)) {
      const text = renderedText(doc);
      if (authenticationDiscriminator(text) || authenticationText(text)) return true;
    } else if (AUTHENTICATION_WORDS.test(mainDocumentText(doc))) return true;
  }
  if (
    renderedElements("title, h1, h2, h3, h4, h5, h6, [role=heading]", doc).some((el) =>
      authenticationHeading(renderedText(el)),
    ) ||
    passwordControls(doc).length > 0 ||
    renderedElements("form", doc).some((el) =>
      /(?:^|[/_-])(?:oauth2?|saml|openid|sso|login|signin|sign-in|auth|authenticate|authentication|signon|logon)(?:[/_?#-]|$)/i.test(
        attribute(el, "action") ?? "",
      ),
    ) ||
    renderedElements("title, h1, h2, form, [role=heading], button", doc).some((el) =>
      /\b(?:log[ -]?in|sign[ -]?in|single[ -]?sign[ -]?on|sso|authentication required|session expired)\b/i.test(
        el.name === "form" ? (attribute(el, "action") ?? "") : renderedText(el),
      ),
    ) ||
    renderedElements(FAILURE_SELECTOR, doc).length ||
    renderedElements('[role~="alert"], [aria-live="assertive"]', doc).some((el) =>
      /(?:^|[\s_-])(?:error|danger|warning)(?:$|[\s_-])/i.test(attribute(el, "class") ?? ""),
    ) ||
    (includeAlerts && renderedElements(FLASH_SELECTOR, doc).length)
  )
    return true;
  return renderedElements("title, h1", doc).some(
    (el) =>
      /\b(error|invalid|validation|forbidden|not found|access denied)\b/i.test(renderedText(el)) &&
      !(
        allowNotFound &&
        /^(?:\d{3}\s*[-:]?\s*)?(?:page |resource |item )?(?:not found|gone)[.!]?$/i.test(
          renderedText(el).trim(),
        )
      ),
  );
}

/** True when the parsed document has an element (doctype, comments and text are not elements). */
export function elementChildren(doc: ReturnType<typeof parseHtml>): boolean {
  return doc.children.some((node) => "name" in node && "attribs" in node);
}

const NON_MAIN = new Set([
  "head",
  "nav",
  "header",
  "footer",
  "script",
  "style",
  "template",
  "noscript",
]);
/** Headings and body text, excluding navigation chrome and non-rendered content. */
export function mainDocumentText(doc: ReturnType<typeof parseHtml>): string {
  const parts: string[] = [];
  const visit = (nodes: ReturnType<typeof parseHtml>["children"]) => {
    for (const node of nodes) {
      if ("name" in node && "attribs" in node) {
        if (!NON_MAIN.has(node.name.toLowerCase())) visit(node.children);
      } else if (node.type === "text" && "data" in node) parts.push(String(node.data));
    }
  };
  visit(doc.children);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** An array or a repeated-item selector always denotes a collection, even with one row. */
export function landingItemValues(ex: Extraction, body: string): Map<string, string[]> | undefined {
  const values = new Map<string, string[]>();
  let count = 0;
  const bounded = (scalars: string[]) => {
    count += scalars.length;
    return scalars.length <= 100 && count <= 1000 && scalars.every((value) => value.length <= 4000);
  };
  if (ex.format === "json") {
    let doc: unknown;
    try {
      doc = JSON.parse(body);
    } catch {
      return;
    }
    if (jsonEnvelope(doc, ex.itemPath).failed) return;
    const item = jsonPointer(doc, ex.itemPath ?? "");
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    for (const f of ex.fields) {
      const value = jsonPointer(item, f.path);
      if (Array.isArray(value) && value.length > 100) return;
      const scalars = (Array.isArray(value) ? value : [value])
        .filter((v) => ["string", "number", "boolean"].includes(typeof v))
        .map(String);
      if (!bounded(scalars)) return;
      values.set(f.property, [...(values.get(f.property) ?? []), ...scalars]);
    }
  } else {
    if (ex.itemPath) return;
    const doc = parseHtml(body);
    for (const f of ex.fields) {
      const elements = renderedElements(f.path, doc);
      if (elements.length > 100) return;
      const scalars = elements.flatMap((el) => {
        const value = f.attribute ? attribute(el, f.attribute) : renderedText(el);
        return value === undefined ? [] : [value];
      });
      if (!bounded(scalars)) return;
      values.set(f.property, [...(values.get(f.property) ?? []), ...scalars]);
    }
  }
  return values;
}

/** Object class from the operation's typed object, semantic inputs or endpoint-owned noun. */
export function createdObjectType(op: Operation): string | undefined {
  const typed = op.inputs.find(
    (p) => p.path.length === 1 && p.path[0] === `${SCHEMA}object` && p.range.startsWith(SCHEMA),
  );
  if (typed) return typed.range;
  if (op.actionType === `${SCHEMA}CommentAction`) return `${SCHEMA}Comment`;
  if (op.inputs.some((p) => p.path.at(-1) === `${SCHEMA}headline`))
    return `${SCHEMA}DiscussionForumPosting`;
  if (
    ["PayAction", "OrderAction", "BuyAction"].some((type) => op.actionType === `${SCHEMA}${type}`)
  )
    return `${SCHEMA}Order`;
  return endpointItemType(op.request.urlTemplate)?.itemType;
}

/** Read the whole submitted input from the concrete wire inventory, excluding unused inputs. */
export function sentInputValue(
  op: Operation,
  inputs: Record<string, string>,
  input: string,
  origin: string,
): string | undefined {
  if (!op.inputs.some((p) => p.name === input) || inputs[input] === undefined) return;
  try {
    const actual = effectiveWireFields(compileOperation(op, inputs, origin));
    let marker = "sab_success_input_marker";
    while (actual.some((field) => field.value.includes(marker))) marker += "_x";
    const probe = effectiveWireFields(
      compileOperation(op, { ...inputs, [input]: marker }, origin, {
        placeholders: new Set([input]),
      }),
    );
    const values = probe
      .filter((f) => f.value === marker && !f.sessionToken)
      .flatMap((f) =>
        actual
          .filter((a) => a.location === f.location && a.name === f.name && !a.sessionToken)
          .map((a) => a.value),
      );
    return values.length && values.every((v) => v === values[0]) ? values[0] : undefined;
  } catch {
    return;
  }
}

/** Opaque structural evidence for a witnessed missing resource, never a generic HTTP-status rule. */
export function notFoundSignature(
  status: number,
  contentType: string | undefined,
  body: string,
): { status: 404 | 410; contentType: string; structure: string } | undefined {
  if (status !== 404 && status !== 410) return;
  const media = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const detected = /^\s*</.test(body)
    ? "text/html"
    : /^\s*[[{]/.test(body)
      ? "application/json"
      : media;
  if (responsePageError(body, detected, false, true)) return;
  let structure: unknown;
  try {
    if (/json/i.test(detected)) {
      const shape = (value: unknown, discriminator = false): unknown => {
        if (Array.isArray(value)) return ["array", value.map((v) => shape(v, discriminator))];
        if (value && typeof value === "object")
          return Object.keys(value)
            .sort()
            .map((key) => [
              key,
              shape((value as Record<string, unknown>)[key], isDiscriminatorKey(key)),
            ]);
        return discriminator ? [typeof value, value] : value === null ? "null" : typeof value;
      };
      // Root scalars keep their exact value: "not_found" never matches another scalar.
      structure = shape(JSON.parse(body), true);
    } else if (/html/i.test(detected) && elementChildren(parseHtml(body))) {
      const shape = (nodes: ReturnType<typeof parseHtml>["children"]): unknown =>
        nodes.flatMap((node): unknown[] =>
          "name" in node && "attribs" in node && "children" in node && !isInert(node)
            ? [[node.name, Object.keys(node.attribs).sort(), shape(node.children)]]
            : [],
        );
      const doc = parseHtml(body);
      structure = [
        shape(doc.children),
        renderedElements("title, h1, h2, h3, h4, h5, h6, [role=heading]", doc).map((el) =>
          renderedText(el),
        ),
        // Text beside the top-level elements keeps its exact normalised value.
        doc.children.flatMap((node) =>
          node.type === "text" && "data" in node && String(node.data).trim()
            ? [String(node.data).replace(/\s+/g, " ").trim()]
            : [],
        ),
      ];
    } else {
      // A non-JSON, non-HTML body, or an HTML document without elements (empty, bare text,
      // doctype plus text), is one scalar text document: its exact normalised text is the
      // structure and the same token/status rules apply.
      const text = /html/i.test(detected) ? renderedText(parseHtml(body)) : body.trim();
      let scalar: unknown = text;
      try {
        scalar = JSON.parse(text);
      } catch {
        /* Plain text stays the scalar value. */
      }
      if (jsonRootFailure(scalar) || authenticationDiscriminator(text) || authenticationText(text))
        return;
      structure = text;
    }
    return {
      status,
      contentType: media,
      structure: createHash("sha256").update(JSON.stringify(structure)).digest("hex"),
    };
  } catch {
    return;
  }
}

/** Cache-hit metadata invalidates effect evidence even when the transport ignored no-store. */
export function staleVerificationResponse(
  headers: Headers | Readonly<Record<string, string>>,
): boolean {
  // Playwright joins repeated Set-Cookie with newlines. Preserve its response
  // metadata without constructing Fetch Headers, which rejects those values.
  const entries =
    headers instanceof Headers
      ? [...headers]
      : Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value] as const);
  const ages = entries.filter(([name]) => name === "age").map(([, value]) => value);
  const age = ages.length ? ages.join(", ") : null;
  return (
    (age !== null && (!/^\s*\d+\s*$/.test(age) || Number(age) > 0)) ||
    entries.some(
      ([name, value]) =>
        (/(?:cache|cached|varnish)/i.test(name) &&
          /(?:^|[^a-z])(?:hit|stale|cached|true)(?:[^a-z]|$)/i.test(value)) ||
        (/cache.hits?$/i.test(name) && Number(value) > 0),
    )
  );
}
