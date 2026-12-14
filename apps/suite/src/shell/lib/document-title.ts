// AUTHORED-BY Claude Opus 5.5

interface OwnedTitle {
  title: string;
  path: string;
}
const owned = new WeakMap<Document, OwnedTitle>();

/**
 * Sets a title computed on the client so that it survives Next's route metadata.
 *
 * On a client navigation Next commits the route's static metadata `<title>` as a new element
 * in `<head>`, and that commit can land after the page's effects have set `document.title`.
 * The page then silently shows the route's generic title ("Project · Tasks") instead of the
 * one it computed ("Home · Tasks"). Every client title write goes through here: the latest one
 * is reapplied whenever a `<title>` element is added to `<head>`, but only while the location
 * is still the path it was set on, so a route that sets no client title keeps Next's.
 */
export function setDocumentTitle(title: string, doc: Document = document): void {
  const path = doc.location.pathname;
  let state = owned.get(doc);
  if (!state) {
    const created: OwnedTitle = { title, path };
    state = created;
    owned.set(doc, created);
    new MutationObserver((records) => {
      const titleAdded = records.some((record) =>
        Array.from(record.addedNodes).some((node) => node.nodeName === "TITLE"),
      );
      if (titleAdded && created.path === doc.location.pathname && doc.title !== created.title)
        doc.title = created.title;
    }).observe(doc.head, { childList: true });
  }
  state.title = title;
  state.path = path;
  doc.title = title;
}
