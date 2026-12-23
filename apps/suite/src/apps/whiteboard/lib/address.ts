// AUTHORED-BY Claude Opus 5.6
/** The open board is named in the address, so Back, reloading and links work as on any page. */
const PARAMETER = "board";
const query = (id: string) => `?${new URLSearchParams({ [PARAMETER]: id })}`;
export const boardHref = (id: string) => `/whiteboard${query(id)}`;
export function boardInAddress(): string | null {
  return typeof location === "undefined"
    ? null
    : new URLSearchParams(location.search).get(PARAMETER);
}
export function showInAddress(id: string | null, how: "push" | "replace" = "push"): void {
  if (typeof location === "undefined" || boardInAddress() === id) return;
  const url = id === null ? location.pathname : `${location.pathname}${query(id)}`;
  if (how === "push") history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}
