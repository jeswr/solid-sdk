// AUTHORED-BY Claude Opus 5.6

const WORD_LIST = /mso-list:\s*l\d+\s+level(\d+)/i;
const WORD_MARKER = /mso-list:\s*ignore/i;

/** Word writes the number it drew; it says which kind of list this is and where it starts. */
function wordMarker(text: string): { type?: string; start: number } | undefined {
  const label = /^\(?([0-9]+|[a-z]+)[.)]$/i.exec(text.trim())?.[1];
  if (!label) return;
  if (/^\d/.test(label)) return { start: Number(label) };
  // "i" opens a roman list; a single other letter is alphabetical, and longer runs are roman.
  const lower = label === label.toLowerCase();
  if (/^[ivxlcdm]+$/i.test(label) && (label.length > 1 || /^i$/i.test(label)))
    return { type: lower ? "i" : "I", start: 1 };
  return { type: lower ? "a" : "A", start: label.toLowerCase().charCodeAt(0) - 96 };
}

/**
 * Desktop Word puts lists on the clipboard as indented paragraphs with a drawn bullet or number.
 * Rebuild real lists from its level markers, so they stay lists instead of becoming "· text".
 */
function wordLists(root: ParentNode) {
  let open: { list: HTMLElement; ordered: boolean; level: number }[] = [];
  let last: Element | undefined;
  for (const paragraph of root.querySelectorAll("p[style*='mso-list' i]")) {
    const level = Number(WORD_LIST.exec(paragraph.getAttribute("style") as string)?.[1]);
    if (!level) continue;
    const drawn = Array.from(paragraph.querySelectorAll("[style*='mso-list' i]")).find((element) =>
      WORD_MARKER.test(element.getAttribute("style") as string),
    );
    const marker = wordMarker(drawn?.textContent ?? "");
    drawn?.remove();
    const document = paragraph.ownerDocument;
    // Anything between two items, such as an ordinary paragraph, ends the list.
    if (!last || paragraph.previousElementSibling !== last) open = [];
    // A list may start below level 1 or skip a level, so Word's own levels are compared.
    open = open.filter(
      (list) => list.level < level || (list.level === level && list.ordered === !!marker),
    );
    if (open.at(-1)?.level !== level) {
      const list = document.createElement(marker ? "ol" : "ul");
      if (marker?.type) list.setAttribute("type", marker.type);
      if (marker && marker.start > 1) list.setAttribute("start", String(marker.start));
      const parent = open.at(-1)?.list.lastElementChild;
      if (parent) parent.append(list);
      else {
        open = [];
        paragraph.before(list);
        last = list;
      }
      open.push({ list, ordered: !!marker, level });
    }
    const item = document.createElement("li");
    const text = document.createElement("p");
    text.append(...paragraph.childNodes);
    item.append(text);
    open.at(-1)?.list.append(item);
    paragraph.remove();
  }
}

/** A ticked item's strike-through is how Google Docs draws it, not the person's formatting. */
function googleDocs(root: ParentNode) {
  // The whole selection arrives inside <b style="font-weight:normal">.
  for (const wrapper of root.querySelectorAll('b[id^="docs-internal-guid"]'))
    wrapper.replaceWith(...wrapper.childNodes);
  for (const item of root.querySelectorAll<HTMLElement>('li[role="checkbox"]')) {
    const done = item.getAttribute("aria-checked") === "true";
    item.querySelector(':scope > img[aria-roledescription*="checkbox" i]')?.remove();
    item.removeAttribute("role");
    const box = item.ownerDocument.createElement("input");
    box.type = "checkbox";
    box.toggleAttribute("checked", done);
    item.prepend(box);
    if (done)
      for (const struck of item.querySelectorAll<HTMLElement>("[style*='line-through']"))
        struck.style.removeProperty("text-decoration");
  }
}

const PAPER =
  /^(?:white|[#]fff(?:fff)?|transparent|rgba?\(255, 255, 255(?:, [\d.]+)?\)|rgba\(.*, 0\))$/;
const INK = /^(?:black|[#]000(?:000)?|rgb\(0, 0, 0\))$/;

/**
 * Turn what other apps put on the clipboard into the HTML the editor understands. Safe to run
 * twice: a paste with pictures is normalised before its pictures are uploaded and again when
 * the editor reads it.
 */
export function normalisePastedHtml(root: ParentNode) {
  for (const spacer of root.querySelectorAll("o\\:p")) {
    if (spacer.textContent?.trim()) spacer.replaceWith(...spacer.childNodes);
    else spacer.remove();
  }
  wordLists(root);
  googleDocs(root);
  // Browsers copy the page's white background and black text onto every run. On white paper
  // they say nothing, and they would hide a highlight added later.
  for (const element of root.querySelectorAll<HTMLElement>("[style]")) {
    if (PAPER.test(element.style.backgroundColor)) {
      element.style.removeProperty("background-color");
      element.style.removeProperty("background");
    }
    if (INK.test(element.style.color)) element.style.removeProperty("color");
    if (!element.style.length) element.removeAttribute("style");
  }
}
