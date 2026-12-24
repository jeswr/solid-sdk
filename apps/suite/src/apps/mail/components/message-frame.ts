// AUTHORED-BY Claude Opus 5.6
/** Changes to a formatted message once it is in its frame. They only move or fill what is there. */

const visible = (range: Range) =>
  range.toString().trim() !== "" || !!range.cloneContents().querySelector("img");

/** Folds the history at the end of a reply, as in plain-text mail. */
export function foldQuotes(doc: Document): void {
  for (const mark of doc.querySelectorAll<HTMLElement>("[data-quoted]")) {
    const parent = mark.parentElement;
    if (!parent || parent.closest("[data-quoted], details")) continue;
    const last = mark.dataset.quoted === "rest" ? (parent.lastChild as ChildNode) : mark;
    const before = doc.createRange();
    before.setStart(doc.body, 0);
    before.setEndBefore(mark);
    const after = doc.createRange();
    after.setStartAfter(last);
    after.setEnd(doc.body, doc.body.childNodes.length);
    // Answers written between or under the quotes need them, and a forwarded message is the mail.
    if (
      !visible(before) ||
      visible(after) ||
      /^\s*-{2,}\s*Forwarded message/i.test(mark.textContent ?? "")
    )
      continue;
    const details = doc.createElement("details");
    const summary = doc.createElement("summary");
    summary.textContent = "Show quoted text";
    mark.before(details);
    const history = doc.createRange();
    history.setStartBefore(mark);
    history.setEndAfter(last);
    details.append(summary, history.extractContents());
    return;
  }
}

/** Gives each image its address, or its description while it has none to show. */
export function placeImages(
  doc: Document,
  inline: ReadonlyMap<string, string>,
  web: readonly string[],
): void {
  for (const image of doc.querySelectorAll("img")) {
    const own = image.dataset.inlineCid;
    const url = own ? inline.get(own) : web[Number(image.dataset.webImage ?? -1)];
    const next = image.nextElementSibling;
    const note = next?.hasAttribute("data-alt") ? next : undefined;
    if (url) {
      note?.remove();
      image.setAttribute("referrerpolicy", "no-referrer");
      if (image.getAttribute("src") !== url) image.src = url;
    } else if (image.alt.trim() && !note) {
      const alt = doc.createElement("span");
      alt.setAttribute("data-alt", "");
      alt.textContent = image.alt;
      image.after(alt);
    }
  }
}
