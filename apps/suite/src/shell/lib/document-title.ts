// AUTHORED-BY Claude Opus 5.5

interface OwnedTitle {
  title: string;
  path: string;
  source: TitleSource;
  /** An element the browser made for this title while the page had none. Next never removes it. */
  made?: HTMLTitleElement | undefined;
}
/** A page names itself; the shell only fills in for pages that don't. */
type TitleSource = "page" | "shell";
const owned = new WeakMap<Document, OwnedTitle>();

/** Between two pages Next takes its `<title>` away for a moment, and the browser makes one. */
function write(doc: Document, state: OwnedTitle) {
  const had = doc.head.querySelector("title");
  doc.title = state.title;
  if (!had) state.made = doc.head.querySelector("title") as HTMLTitleElement;
}

/**
 * Sets a title computed on the client so that it survives Next's route metadata.
 *
 * On a client navigation Next commits the route's static metadata `<title>` as a new element
 * in `<head>`, and that commit can land after the page's effects have set `document.title`.
 * The page then silently shows the route's generic title ("Project · Tasks") instead of the
 * one it computed ("Home · Tasks"). On a page load Next may instead rewrite the text of the
 * `<title>` that is already there. Every client title write goes through here: the latest one is
 * reapplied whenever a `<title>` is added to `<head>` or its text is edited, but only while the
 * location is still the path it was set on, so a route that sets no client title keeps Next's.
 */
export function setDocumentTitle(
  title: string,
  doc: Document = document,
  source: TitleSource = "page",
): void {
  const path = doc.location.pathname;
  let state = owned.get(doc);
  // Effects run child first, so the shell's title arrives after the page's own.
  if (source === "shell" && state?.source === "page" && state.path === path) return;
  if (!state) {
    const created: OwnedTitle = { title, path, source };
    state = created;
    owned.set(doc, created);
    new MutationObserver((records) => {
      const titleChanged = records.some(
        ({ addedNodes, target, type }) =>
          // Next edits the text node in place; a direct `document.title` write replaces it.
          (type === "characterData" && target.parentNode?.nodeName === "TITLE") ||
          Array.from(addedNodes).some((node) => node.nodeName === "TITLE"),
      );
      if (!titleChanged) return;
      // With Next's own back, the stand-in would keep a document's name after signing out.
      if (created.made && doc.head.querySelectorAll("title").length > 1) {
        created.made.remove();
        created.made = undefined;
      }
      if (created.path === doc.location.pathname && doc.title !== created.title)
        write(doc, created);
    }).observe(doc.head, { childList: true, subtree: true, characterData: true });
  }
  state.title = title;
  state.path = path;
  state.source = source;
  write(doc, state);
}

/** The title the current page gave itself, if it has. */
export function pageDocumentTitle(doc: Document = document): string | undefined {
  const state = owned.get(doc);
  return state?.source === "page" && state.path === doc.location.pathname ? state.title : undefined;
}
