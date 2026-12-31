// AUTHORED-BY Claude Opus 5.6
// Whether the site says that a write of the fallback browser succeeded. An HTTP status alone says
// nothing: many sites answer 200 to a change that they refuse.
import { jsonFailure, responsePageError } from "@jeswr/site-executor";
import { parseHtml, selectAll } from "@jeswr/site-profiler";

export interface WriteAnswer {
  status: number;
  contentType?: string;
  body: string;
  /** The answer to a script, whose HTML the page may never show. */
  toScript?: boolean;
}
export type Verdict = "succeeded" | "failed" | "unknown";

const DONE =
  "saved|updated|created|added|removed|deleted|cancell?ed|sent|submitted|posted|published|confirmed|completed?|changed|done|recorded|registered|received";
const SUCCESS = new RegExp(`\\b(?:${DONE}|success(?:ful(?:ly)?)?|thank(?:s| you))\\b`, "i");
const FAILURE =
  /\b(?:not|no|never|nothing|failed|failure|fails|errors?|invalid|denied|rejected|refused|declined|unable|sorry|expired|problem|wrong|cannot|\w+n['’]t|unsuccessful(?:ly)?|incomplete|already|try again|required|missing|unchanged|blocked|unauthori[sz]ed)\b/i;
/** A heading can be the name of a list, such as "Saved items", so the success must end it. */
const SUCCESS_HEADING = new RegExp(
  `(?:^|\\s)(?:${DONE})[.!]?$|\\bsuccess(?:ful(?:ly)?)?\\b|^thank(?:s| you)\\b`,
  "i",
);
const saysSuccess = (text: string, pattern = SUCCESS) => pattern.test(text) && !FAILURE.test(text);

const FLAG =
  /^(?:success|succeeded|ok|accepted|saved|updated|created|deleted|removed|done|valid)$/i;
const STATE = /^(?:status|state|result|outcome)$/i;
const MESSAGE = /^(?:message|msg|detail|title|reason|description|notice)$/i;
const GOOD_STATE = new RegExp(`^(?:ok|success(?:ful)?|succeeded|accepted|${DONE})$`, "i");

function jsonVerdict(value: unknown, depth = 0): Verdict {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "unknown";
  if (jsonFailure(value)) return "failed";
  let verdict: Verdict = "unknown";
  for (const [key, member] of Object.entries(value)) {
    if (FLAG.test(key) && member === false) return "failed";
    if (FLAG.test(key) && member === true) verdict = "succeeded";
    if (STATE.test(key) && typeof member === "string") {
      if (FAILURE.test(member)) return "failed";
      if (GOOD_STATE.test(member.trim())) verdict = "succeeded";
    }
    if (MESSAGE.test(key) && typeof member === "string" && FAILURE.test(member)) return "failed";
    // An envelope may hold the outcome one or two levels down.
    if (depth < 2) {
      const inner = jsonVerdict(member, depth + 1);
      if (inner === "failed") return "failed";
      if (inner === "succeeded" && /^(?:data|result|response|meta)$/i.test(key)) verdict = inner;
    }
  }
  return verdict;
}

/** What one answer says itself. */
export function answerVerdict({ status, contentType, body, toScript }: WriteAnswer): Verdict {
  // An answer without a body, whatever its declared type, says only what its status says.
  if (status < 400 && !body.trim()) return status === 201 ? "succeeded" : "unknown";
  if (status >= 400 || responsePageError(body, contentType, false)) return "failed";
  if (/json/i.test(contentType ?? "") || /^\s*[[{]/.test(body)) {
    try {
      const verdict = jsonVerdict(JSON.parse(body));
      if (verdict !== "unknown") return verdict;
    } catch {
      return "failed";
    }
  } else if (toScript && /html/i.test(contentType ?? "")) {
    const verdict = pageVerdict("", body, [], false);
    if (verdict !== "unknown") return verdict;
  } else if (!/html/i.test(contentType ?? "") && !/^\s*</.test(body)) {
    const text = body.trim();
    if (text.length <= 200 && FAILURE.test(text)) return "failed";
    if (/^ok[.!]?$/i.test(text) || (text.length <= 200 && saysSuccess(text, SUCCESS_HEADING)))
      return "succeeded";
  }
  return status === 201 ? "succeeded" : "unknown";
}

const NOTICE =
  "[role=status], [role=alert], output, .success, .alert-success, .flash-success, .message-success, .notice-success, .confirmation";
const HEADING = "title, h1, h2";
type Node = Parameters<typeof selectAll>[0];
const textOf = (node: Node): string =>
  node.children
    .map((child) =>
      child.type === "text"
        ? child.data
        : "children" in child &&
            child.type === "tag" &&
            !/^(?:script|style|template)$/.test(child.name)
          ? textOf(child)
          : "",
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** The name of a form field, and its value. */
export type Field = [name: string, value: string];

function notices(html: string): {
  notices: Set<string>;
  headings: Set<string>;
  page: string;
  values: Set<string>;
  controls: Field[];
} {
  const doc = parseHtml(html);
  const texts = (selector: string) => new Set(selectAll(doc, selector).map(textOf).filter(Boolean));
  const values = selectAll(doc, "p, td, dd, li, span, strong, b, address").map(textOf);
  // Each option counts, chosen or not: a script can choose one without a mark in the HTML.
  const controls = [
    ...selectAll(doc, "input, textarea").map((el) => ({ el, name: el.attribs.name })),
    ...selectAll(doc, "select").flatMap((select) =>
      selectAll(select, "option").map((el) => ({ el, name: select.attribs.name })),
    ),
  ].map(({ el, name = "" }): Field => {
    const box = el.name === "input" && /^(?:checkbox|radio)$/i.test(el.attribs.type ?? "");
    const text = box ? "on" : textOf(el);
    return [name, (el.name === "textarea" ? text : (el.attribs.value ?? text)).trim()];
  });
  return {
    notices: texts(NOTICE),
    headings: texts(HEADING),
    page: textOf(doc as unknown as Node),
    values: new Set(values),
    controls,
  };
}

/**
 * What the page says after the write that it didn't say before: a notice or a heading of success,
 * or, on the page that the site led to, every value that was sent with at least one new among them.
 */
export function pageVerdict(
  before: string,
  after: string,
  sent: readonly Field[],
  redirected: boolean,
  /** What the address of the write held besides its body: no proof, but a form can hold it. */
  addressed: readonly Field[] = [],
): Verdict {
  if (responsePageError(after, "text/html", false)) return "failed";
  const old = notices(before);
  const now = notices(after);
  const fresh = (kind: "notices" | "headings") =>
    [...now[kind]].filter((text) => !old[kind].has(text));
  if (fresh("notices").some((text) => FAILURE.test(text))) return "failed";
  if (
    fresh("notices").some((text) => saysSuccess(text)) ||
    fresh("headings").some((text) => saysSuccess(text, SUCCESS_HEADING)) ||
    // A page that says nothing else.
    (now.page !== old.page && now.page.length <= 80 && saysSuccess(now.page, SUCCESS_HEADING))
  )
    return "succeeded";
  // A form that holds a value again can still be waiting for the person to confirm it. Many forms
  // hold a short value such as "2", so that one counts only in a control of its own name.
  const held = [...sent, ...addressed].some(([name, value]) =>
    now.controls.some(
      ([control, holds]) =>
        value.trim() !== "" && holds === value.trim() && (holds.length >= 3 || control === name),
    ),
  );
  const values = sent.map(([, value]) => value.trim()).filter((value) => value.length >= 3);
  return redirected &&
    values.length > 0 &&
    !held &&
    values.every((value) => now.values.has(value)) &&
    values.some((value) => !old.values.has(value))
    ? "succeeded"
    : "unknown";
}
