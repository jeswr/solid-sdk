// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
import { formatDay } from "@/lib/dates";
import { buildOutline, documentStatistics, projectPlainText } from "../outline";

export type SaveState = "saving" | "saved" | "retrying" | "failed";
/** The reader's own calendar day, as `yyyy-mm-dd`. */
export function localDay(date: Date): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}
/** How long ago for a week, then the day. */
export function relativeTime(timestamp: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes === 0) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`;
  const days = Math.floor(minutes / 1440);
  if (days > 7) return formatDay(localDay(new Date(timestamp)));
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}
export function saveStatus(
  state: SaveState,
  localState: SaveState,
  online: boolean,
  timestamp: number,
  now: number,
  readOnly = false,
  /** The pod said no: a connection that comes back would not change that. */
  refused = false,
): string {
  if (readOnly) return "View only";
  if (!online) return `Offline. ${deviceSaveStatus(localState)}`;
  if (refused)
    return localState === "saved" ? "Not saved. Kept on this device" : deviceSaveStatus(localState);
  // Both at once is ordinary typing: one word for it, not two that alternate with each letter.
  if (state === "saving" && localState === "saving") return "Saving…";
  if (localState !== "saved") return deviceSaveStatus(localState);
  if (state === "saving") return "Saving…";
  if (state === "retrying") return "Couldn't save. Trying again";
  if (state === "failed") return "Couldn't save";
  return `Saved to your pod · ${relativeTime(timestamp, now)}`;
}
export function deviceSaveStatus(state: SaveState): string {
  if (state === "saving") return "Saving on this device…";
  if (state === "retrying") return "Not saved. Trying again on this device";
  if (state === "failed") return "Couldn't save on this device";
  return "Saved on this device";
}
export const slashItems = [
  "Heading 1",
  "Heading 2",
  "Heading 3",
  "Bulleted list",
  "Numbered list",
  "Checklist",
  "Quote",
  "Code block",
  "Table",
  "Image",
  "Link to an item",
  "Horizontal rule",
  "Page break",
  "Table of contents",
  "Footnote",
  "Date",
] as const;
export type SlashItem = (typeof slashItems)[number];
export function filterSlash(query: string): readonly SlashItem[] {
  const needle = query.trim().toLocaleLowerCase();
  return slashItems.filter((item) => item.toLocaleLowerCase().includes(needle));
}
export function slashQuery(beforeCursor: string): { query: string; length: number } | null {
  const match = /(?:^| )\/([^/\n]*)$/.exec(beforeCursor);
  if (!match) return null;
  const query = match[1] as string;
  return { query, length: query.length + 1 };
}
export function validLink(input: string): string | null {
  try {
    const value = input.trim();
    // biome-ignore lint/suspicious/noControlCharactersInRegex: reject URL parser control-character normalization
    if (/[\u0000-\u0020\u007f]/u.test(value)) return null;
    // Asked of every cell of a spreadsheet: a refused `new URL` is slow, so look at the scheme first.
    if (!/^(?:https?|mailto):/i.test(value)) return null;
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === "mailto:" && !/^[^@]+@[^@]+$/.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}
/** The first heading, or the first words outside a table: a table starts with "Column 1". */
export function deriveTitle(input: unknown): string {
  const heading = buildOutline(input)[0]?.text;
  const doc = input as { content?: { type?: string }[] } | null;
  const prose = Array.isArray(doc?.content)
    ? { ...doc, content: doc.content.filter((block) => block?.type !== "table") }
    : input;
  const text = heading || projectPlainText(prose).text;
  return (
    text
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, heading ? 200 : 60) || "Untitled document"
  );
}
export function wordCount(input: unknown) {
  return documentStatistics(input);
}
export function keyboardLabel(keys: string, mac: boolean): string {
  return keys.replace(/Mod/g, mac ? "⌘" : "Ctrl").replace(/Alt/g, mac ? "⌥" : "Alt");
}
export function validateImage(file: { type: string; size: number }): string | null {
  if (file.size > 20 * 1024 * 1024) return "Images must be under 20 MB";
  if (!["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"].includes(file.type))
    return "Choose a PNG, JPEG, GIF, WebP or SVG image";
  return null;
}
export const shortcuts = [
  ["Mod+B / I / U / Shift+X", "Bold / Italic / Underline / Strikethrough"],
  ["Mod+E", "Inline code"],
  ["Mod+Shift+H", "Highlight"],
  ["Mod+. / ,", "Superscript / subscript"],
  ["Mod+Shift+> / <", "Larger / smaller text"],
  ["Mod+] / [", "Increase / decrease indent"],
  ["Mod+Enter", "Page break"],
  ["Mod+Alt+0 / 1 / 2 / 3", "Normal text / Heading 1 / 2 / 3"],
  ["Mod+Shift+7 / 8 / 9", "Numbered list / Bulleted list / Checklist"],
  ["Tab / Shift+Tab", "Indent / outdent; move between table cells"],
  ["Mod+Shift+B", "Blockquote"],
  ["Mod+Alt+C", "Code block"],
  ["Mod+Shift+L / E / R / J", "Align left / centre / right / justify"],
  ["Mod+K", "Insert or edit link"],
  ["Mod+Alt+F", "Add footnote"],
  ["Mod+Alt+Shift+F", "Go to footnote and back"],
  ["Enter", "Show the card of a selected linked item"],
  ["Mod+F / Mod+H", "Find and replace"],
  ["Mod+Alt+O", "Find a heading or page"],
  ["Mod+Shift+C", "Word count"],
  ["Mod+Z / Mod+Shift+Z", "Undo / Redo"],
  ["Mod+\\", "Clear formatting"],
  ["Mod+/", "Keyboard shortcuts"],
  ["Mod+S", "Save now"],
  ["Esc / Esc", "Focus title / top bar"],
  ["/", "Insert a block"],
  ["[", "Toggle outline outside the editor"],
  ["Mod+Alt+M", "Add comment"],
  ["Mod+Alt+N / P", "Next / previous comment"],
  ["]", "Toggle comments outside the editor"],
] as const;

/** Intercept app commands without stealing TipTap's formatting shortcuts. */
export function editorShortcut(
  key: string,
  mod: boolean,
  shift: boolean,
  alt: boolean,
): "save" | "find" | "link" | "count" | "help" | null {
  if (!mod || alt) return null;
  const normalized = key.toLowerCase();
  if (shift) return normalized === "c" ? "count" : null;
  switch (normalized) {
    case "s":
      return "save";
    case "f":
    case "h":
      return "find";
    case "k":
      return "link";
    case "/":
      return "help";
    default:
      return null;
  }
}
