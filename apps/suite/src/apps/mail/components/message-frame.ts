// AUTHORED-BY Claude Opus 5.6
/** Changes to a formatted message once it is in its frame. They only move or fill what is there. */

/** The place of every node in reading order, and where the message's first and last words are. */
function readingOrder(doc: Document) {
  const places = new Map<Node, number>();
  let first = Number.POSITIVE_INFINITY;
  let last = -1;
  const nodes = doc.createTreeWalker(doc.body, 5 /* elements and text */);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const place = places.size;
    places.set(node, place);
    if (node.nodeName !== "IMG" && !(node.nodeType === 3 && node.nodeValue?.trim())) continue;
    first = Math.min(first, place);
    last = place;
  }
  const placeOf = (node: Node) => places.get(node) as number;
  const endOf = (node: Node) => {
    let end = node;
    while (end.lastChild) end = end.lastChild;
    return placeOf(end);
  };
  return {
    wordsBefore: (node: Node) => first < placeOf(node),
    wordsAfter: (node: Node) => last > endOf(node),
  };
}

/** Folds the history at the end of a reply, as in plain-text mail. */
export function foldQuotes(doc: Document): void {
  const { wordsBefore, wordsAfter } = readingOrder(doc);
  for (const mark of doc.querySelectorAll<HTMLElement>("[data-quoted]")) {
    const parent = mark.parentElement;
    if (!parent || parent.closest("[data-quoted], details")) continue;
    // Thunderbird names the writer above each quote; Outlook puts one header above all the rest.
    const next = mark.nextElementSibling;
    const last =
      mark.dataset.quoted !== "rest"
        ? mark
        : next?.localName === "blockquote"
          ? next
          : (parent.lastChild as ChildNode);
    // Answers written between or under the quotes need them, and a forwarded message is the mail.
    if (
      !wordsBefore(mark) ||
      wordsAfter(last) ||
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

const hostOf = (address: string): string | undefined => {
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};
/** Says where a link goes when its words are the address of somewhere else. */
export function showLinkHosts(doc: Document): void {
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')) {
    const words = (link.textContent ?? "").trim();
    const address = /^(?:https?:\/\/)?((?:[^\s/?#:@.]+\.)+[^\s/?#:@.\d]{2,})(?:[/?#:]\S*)?$/i.exec(
      words,
    );
    const goesTo = hostOf(link.href);
    if (!address || !goesTo || hostOf(`https://${address[1]}`) === goesTo) continue;
    const note = doc.createElement("span");
    note.setAttribute("data-goes-to", "");
    note.textContent = ` (opens ${goesTo})`;
    link.append(note);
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
