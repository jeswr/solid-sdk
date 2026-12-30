// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// Step 3: form analysis. Reads every form on a page (method, action, fields, select options, hidden
// fields) and turns hidden anti-forgery fields and csrf meta tags into CsrfRules. Never submits.

import { createHash } from "node:crypto";
import { htmlControlType, isHtmlInputType } from "@jeswr/site-executor";
import type { CsrfRule } from "@jeswr/site-model";
import {
  attr,
  attrValue,
  type Document,
  descendants,
  type Element,
  parseHtml,
  selectAll,
  text,
} from "./html.js";
import type { FormField, FormInfo, SignInForm } from "./types.js";
import { nameWords, normaliseUrl } from "./util.js";

const CSRF_NAME =
  /csrf|xsrf|authenticity|anti-?forgery|_token$|^token$|requestverification|form[_-]?key/i;

export function isCsrfFieldName(name: string): boolean {
  return (
    CSRF_NAME.test(name) ||
    // As a word: an advertisement can be an `annonce`.
    nameWords(name).some((word) => /^(?:wp)?nonce$/.test(word)) ||
    CSRF_NAME.test(
      name
        .split(/[[\].]/)
        .filter(Boolean)
        .at(-1) ?? "",
    )
  );
}

function formSelector(form: Element, all: Element[]): string {
  const id = attr(form, "id");
  if (id && /^-?[_a-zA-Z][-_a-zA-Z0-9]*$/.test(id)) return `form#${id}`;
  const action = attr(form, "action");
  if (action !== undefined) {
    const sel = `form[action=${attrValue(action)}]`;
    const sameAction = all.filter((f) => attr(f, "action") === action);
    if (sameAction.length === 1) return sel;
    const method = attr(form, "method");
    if (method) return `${sel}[method=${attrValue(method)}]`;
    return sel;
  }
  return "form";
}

function labelFor(doc: Document, el: Element): string | undefined {
  const id = attr(el, "id");
  if (id) {
    const label = descendants(doc).find((l) => l.name === "label" && attr(l, "for") === id);
    if (label) return text(label);
  }
  let p = el.parent as Element | null;
  while (p && p.type === "tag") {
    if (p.name === "label") return text(p);
    p = p.parent as Element | null;
  }
  return attr(el, "placeholder") ?? attr(el, "aria-label");
}

/** Whether a control is disabled, by itself or by a fieldset around it. */
function isDisabled(el: Element): boolean {
  if (attr(el, "disabled") !== undefined) return true;
  let inner = el;
  for (let at = el.parent as Element | null; at?.type === "tag"; at = at.parent as Element | null) {
    if (at.name === "fieldset" && attr(at, "disabled") !== undefined) {
      const legend = at.children.find((c) => c.type === "tag" && c.name === "legend");
      if (legend !== inner) return true;
    }
    inner = at;
  }
  return false;
}

/** The elements that are part of the page. What a template holds is not, until a script copies it. */
function present(node: Document | Element): Element[] {
  const inert = new Set(
    descendants(node).flatMap((el) => (el.name === "template" ? descendants(el) : [])),
  );
  return descendants(node).filter((el) => !inert.has(el));
}

/** A form's controls in page order: those in it, and those elsewhere that name it with `form`. */
function controlsOf(doc: Document, form: Element): Element[] {
  const inside = new Set(present(form));
  const id = attr(form, "id");
  const page = present(doc);
  const named = id && page.find((el) => attr(el, "id") === id) === form;
  return (named ? page : [...inside]).filter((el) => {
    const owner = attr(el, "form");
    return owner === undefined ? inside.has(el) : named && owner === id;
  });
}

/** The one control outside the form with this name. Nothing tells two apart later. */
function outsideSelector(doc: Document, el: Element, name: string): string | undefined {
  const owner = attr(el, "form") ?? "";
  // A number in the id may be that of the item shown, and so another one on the next page.
  if (/\d/.test(owner)) return undefined;
  const same = descendants(doc).filter(
    (other) =>
      other.name === "input" && attr(other, "form") === owner && attr(other, "name") === name,
  );
  return same.length === 1 ? `input[form=${attrValue(owner)}][name=${attrValue(name)}]` : undefined;
}

function fieldsOf(doc: Document, form: Element): FormField[] {
  const fields: FormField[] = [];
  const inside = new Set(descendants(form));
  for (const el of controlsOf(doc, form)) {
    const name = attr(el, "name");
    if (!name || isDisabled(el)) continue;
    if (el.name === "input") {
      const type = htmlControlType(el) ?? "text";
      if (["submit", "button", "image", "reset", "file"].includes(type)) continue;
      if ((type === "checkbox" || type === "radio") && attr(el, "checked") === undefined) {
        const existing = fields.find((f) => f.name === name);
        const value = attr(el, "value") ?? "on";
        if (existing) existing.options = [...(existing.options ?? []), value];
        else
          fields.push({
            name,
            type,
            required: attr(el, "required") !== undefined,
            hidden: false,
            options: [value],
          });
        continue;
      }
      const field: FormField = {
        name,
        type,
        required: attr(el, "required") !== undefined,
        hidden: type === "hidden",
        ...(inside.has(el) ? {} : { outside: { selector: outsideSelector(doc, el, name) } }),
      };
      const value = attr(el, "value");
      if (value !== undefined) field.value = value;
      const label = labelFor(doc, el);
      if (label && type !== "hidden") field.label = label;
      fields.push(field);
    } else if (el.name === "select") {
      const options = descendants(el).filter((o) => o.name === "option");
      const values = options.map((o) => attr(o, "value") ?? text(o));
      const sel = options.find((o) => attr(o, "selected") !== undefined) ?? options[0];
      const field: FormField = {
        name,
        type: "select",
        required: attr(el, "required") !== undefined,
        hidden: false,
        options: values,
      };
      if (sel) field.selected = attr(sel, "value") ?? text(sel);
      if (field.selected !== undefined) field.value = field.selected;
      const label = labelFor(doc, el);
      if (label) field.label = label;
      fields.push(field);
    } else if (el.name === "textarea") {
      const field: FormField = {
        name,
        type: "textarea",
        required: attr(el, "required") !== undefined,
        hidden: false,
      };
      const label = labelFor(doc, el);
      if (label) field.label = label;
      fields.push(field);
    }
  }
  return fields;
}

/** Every form on a page. */
export function parseForms(html: string, pageUrl: string): FormInfo[] {
  const doc = parseHtml(html);
  const forms = descendants(doc).filter((el) => el.name === "form");
  const out: FormInfo[] = [];
  for (const form of forms) {
    const method = (attr(form, "method") ?? "get").toUpperCase() === "POST" ? "POST" : "GET";
    const action = normaliseUrl(attr(form, "action") || pageUrl, pageUrl);
    if (!action) continue;
    const fields = fieldsOf(doc, form);
    const submitLabels = descendants(form)
      .filter(
        (el) =>
          (el.name === "button" && htmlControlType(el) === "submit") ||
          isHtmlInputType(el, "submit"),
      )
      .map((el) =>
        el.name === "input"
          ? (attr(el, "value") ?? "Submit")
          : text(el) || attr(el, "aria-label") || attr(el, "title") || "Submit",
      );
    out.push({
      pageUrl,
      method,
      action,
      enctype:
        (attr(form, "enctype") ?? "").toLowerCase() === "multipart/form-data"
          ? "multipart/form-data"
          : "application/x-www-form-urlencoded",
      selector: formSelector(form, forms),
      fields,
      hasPassword: fields.some((f) => f.type === "password"),
      submitLabels,
    });
  }
  return out;
}

/**
 * CSRF rules for a form: each hidden anti-forgery field is read from the form's page (given as a
 * URL template) and written back into the same form field. One outside its form that its page
 * doesn't tell apart has no source.
 */
export function formCsrfRules(form: FormInfo, pageUrlTemplate: string): CsrfRule[] {
  return form.fields.flatMap((f) => {
    if (!f.hidden || !isCsrfFieldName(f.name)) return [];
    const selector = f.outside
      ? f.outside.selector
      : `${form.selector} input[name=${attrValue(f.name)}]`;
    if (!selector) return [];
    return {
      source: { kind: "html", urlTemplate: pageUrlTemplate, selector, attribute: "value" },
      target: { kind: "form", name: f.name },
    } satisfies CsrfRule;
  });
}

/** `<meta name="csrf-token" content="...">` style tokens; the header name is the common default. */
export function metaCsrfRules(html: string, pageUrlTemplate: string): CsrfRule[] {
  const doc = parseHtml(html);
  return selectAll(doc, "meta[name][content]")
    .filter((m) => isCsrfFieldName(attr(m, "name") ?? ""))
    .map((m) => ({
      source: { kind: "meta" as const, urlTemplate: pageUrlTemplate, name: attr(m, "name") ?? "" },
      target: { kind: "header" as const, name: "X-CSRF-Token" },
    }));
}

/**
 * Sample values for a GET form so the crawler can visit its result page: free-text fields get a
 * word seen on the site, selects their selected option, hidden fields their value.
 */
export function sampleGetUrl(form: FormInfo, word: string): string | undefined {
  if (form.method !== "GET") return undefined;
  const url = new URL(form.action);
  url.search = "";
  for (const f of form.fields) {
    if (f.hidden) url.searchParams.append(f.name, f.value ?? "");
    else if (f.type === "select")
      url.searchParams.append(f.name, f.selected ?? f.options?.[0] ?? "");
    else if (f.type === "checkbox" || f.type === "radio") continue;
    else if (f.type === "number" || f.type === "range")
      url.searchParams.append(f.name, f.value ?? "1");
    else url.searchParams.append(f.name, f.value || word);
  }
  return url.toString();
}

/** The words of a name that says that its address is where to go after signing in. */
const WAY_BACK =
  /^(?:(?:return|redirect|back|next|continue|success)(?:to|ur[il]|path)?|redir|goto|dest|destination|referer|referrer|came)$/;
const WAY_BACK_FILLER = /^(?:to|from|ur[il]|path|page|link|wp|http)$/;
/** Every word counts: `nextAction` says what the form does. */
const namesWayBack = (name: string): boolean => {
  const words = nameWords(name);
  return (
    words.some((word) => WAY_BACK.test(word)) &&
    words.every((word) => WAY_BACK.test(word) || WAY_BACK_FILLER.test(word))
  );
};

/**
 * The signature of a sign-in form. A hidden field counts with its value, such as `op=login`. Only a
 * form token counts by name, and an empty field or the address of the way back not at all.
 * A form with another value that changes on every load is never recognised again.
 */
export function signInSignature(form: FormInfo): SignInForm {
  const fields = form.fields.flatMap((f) => {
    const value = f.value ?? "";
    if (!f.hidden || isCsrfFieldName(f.name)) return [[f.name]];
    const wayBack = /^(?:\/|https?:)/i.test(value) && namesWayBack(f.name);
    return !value || wayBack ? [] : [[f.name, value]];
  });
  const names = [...new Set(fields.map((field) => JSON.stringify(field)))].sort();
  return {
    method: form.method,
    action: form.action.replace(/#.*$/, ""),
    fields: createHash("sha256").update(JSON.stringify(names)).digest("hex"),
  };
}
