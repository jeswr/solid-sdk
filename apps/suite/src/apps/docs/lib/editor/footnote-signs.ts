// AUTHORED-BY Claude Opus 5.6
import type { Node } from "@tiptap/pm/model";
import type { JSONContent } from "@tiptap/react";

/**
 * A footnote is one sign in the text with a link to an address that never answers, which names
 * the note. An open tab that doesn't know footnotes shows a linked sign and keeps it; a node of
 * its own would be deleted there for everyone. The notes' words are kept beside the text in the
 * shared document, each on its own, where such a tab passes them on untouched.
 */
export const SIGN = "\u2217";
// Adjacent signs to one note share a single link in ProseMirror and HTML.
// Only its first run of signs belongs to the note. Later prose stays literal.
export const SIGN_RUN = new RegExp(`${SIGN}+`);
export const FOOTNOTE_ID = "[A-Za-z0-9][\\w-]{0,63}";
const HREF = new RegExp(`^https://footnote\\.invalid/#(${FOOTNOTE_ID})$`);
export const footnoteHref = (id: string) => `https://footnote.invalid/#${id}`;
export const footnoteId = (href: unknown): string | undefined => HREF.exec(String(href ?? ""))?.[1];
export const newFootnoteId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);

export interface FootnoteSign {
  id: string;
  /** Where the sign is; it is one character long. */
  from: number;
}
interface Marked {
  readonly type: { name: string } | string;
  readonly attrs?: Record<string, unknown> | undefined;
}
/** The note that a character with these marks belongs to. */
export const signOf = (marks: readonly Marked[] | undefined): string | undefined => {
  const link = marks?.find(({ type }) => (typeof type === "string" ? type : type.name) === "link");
  return link && footnoteId(link.attrs?.href);
};
/** The signs in order, and words that go on in a sign's link: a tab that sees a link does that. */
export function footnoteSigns(doc: Node): {
  signs: FootnoteSign[];
  stray: { from: number; to: number }[];
} {
  const signs: FootnoteSign[] = [];
  const stray: { from: number; to: number }[] = [];
  doc.descendants((node, from) => {
    const id = node.isText && signOf(node.marks);
    if (!id) return;
    const run = SIGN_RUN.exec(node.text as string);
    const to = from + node.nodeSize;
    if (!run) return void stray.push({ from, to });
    const start = from + run.index;
    const end = start + run[0].length;
    for (let pos = start; pos < end; pos++) signs.push({ id, from: pos });
    if (from < start) stray.push({ from, to: start });
    if (end < to) stray.push({ from: end, to });
  });
  return { signs, stray };
}
/** Two signs with one name are two signs to one note, with one number. */
export function footnoteNumbers(ids: Iterable<string>): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const id of ids) if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
  return numbers;
}
/** The words of a block as they are read, without the signs. */
export function wordsOf(node: Node): string {
  let words = "";
  node.descendants((child) => {
    if (child.isText)
      words += signOf(child.marks) ? (child.text as string).replace(SIGN_RUN, "") : child.text;
  });
  return words;
}
export function jsonWords(node: JSONContent): string {
  if (node.text === undefined) return (node.content ?? []).map(jsonWords).join("");
  return signOf(node.marks) ? node.text.replace(SIGN_RUN, "") : node.text;
}

/** The same document with each sign's link on the sign alone. */
export function tidySigns(node: JSONContent): JSONContent {
  if (!node.content) return node;
  return {
    ...node,
    content: node.content.flatMap((child) => {
      if (child.text === undefined || !signOf(child.marks)) return [tidySigns(child)];
      const run = SIGN_RUN.exec(child.text);
      const marks = child.marks?.filter(({ type }) => type !== "link");
      const words = (text: string) => (text ? [{ ...child, marks, text }] : []);
      if (!run) return words(child.text);
      return [
        ...words(child.text.slice(0, run.index)),
        ...Array.from(run[0], () => ({ ...child, text: SIGN })),
        ...words(child.text.slice(run.index + run[0].length)),
      ];
    }),
  };
}
/** The same words for somewhere that shows no notes. */
export function withoutSigns(node: JSONContent): JSONContent {
  const tidied = tidySigns(node);
  if (!tidied.content) return tidied;
  return {
    ...tidied,
    content: tidied.content.filter((child) => !jsonFootnote(child)).map(withoutSigns),
  };
}
/** The name of the note whose sign this is, in a document that has been tidied. */
export const jsonFootnote = (node: JSONContent): string | undefined =>
  node.text === SIGN ? signOf(node.marks) : undefined;
export function jsonFootnotes(node: JSONContent): string[] {
  if (node.text === undefined) return (node.content ?? []).flatMap(jsonFootnotes);
  const id = signOf(node.marks);
  return id ? Array.from(SIGN_RUN.exec(node.text)?.[0] ?? "", () => id) : [];
}
