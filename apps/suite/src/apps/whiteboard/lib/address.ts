// AUTHORED-BY Claude Opus 5.6
/** The open board is named in the address, so Back, reloading and links work as on any page. */
const PARAMETER = "board";
const SEARCH = "q";
const query = (id: string) => `?${new URLSearchParams({ [PARAMETER]: id })}`;
const read = (name: string) =>
  typeof location === "undefined" ? null : new URLSearchParams(location.search).get(name);
const go = (how: "push" | "replace", url: string) =>
  how === "push" ? history.pushState(null, "", url) : history.replaceState(null, "", url);
export const boardHref = (id: string) => `/whiteboard${query(id)}`;
/** A board's whole address, to give to someone. */
export const boardLink = (id: string) => new URL(boardHref(id), location.href).href;
export const boardInAddress = () => read(PARAMETER);
/** What the list of boards is searched for. */
export const searchInAddress = () => read(SEARCH) ?? "";
export function showInAddress(id: string | null, how: "push" | "replace" = "push"): void {
  if (typeof location === "undefined") return;
  if (boardInAddress() === id && (id !== null || !searchInAddress())) return;
  go(how, id === null ? location.pathname : `${location.pathname}${query(id)}`);
}
export function searchBoardsInAddress(words: string): void {
  if (searchInAddress() === words) return;
  go("push", `${location.pathname}${words ? `?${new URLSearchParams({ [SEARCH]: words })}` : ""}`);
}
/**
 * The address of a board linked to, when it is a file in the boards folder itself. A new board's
 * own id also names its file, so a link copied before it was saved still finds it.
 */
export function boardUrlIn(folder: string, id: string): string | null {
  const unsaved = /^local:([\da-f-]{36})$/.exec(id);
  if (unsaved) return `${folder}${unsaved[1]}.ttl`;
  try {
    const url = new URL(id).href;
    return new URL(".", url).href === folder && url !== folder ? url : null;
  } catch {
    return null;
  }
}
