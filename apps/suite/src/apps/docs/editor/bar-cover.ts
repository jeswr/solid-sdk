// AUTHORED-BY Claude Opus 5.6

/** How much of the page's lower edge the phone's formatting bar and the keyboard lie over. */
export function coveredBelow(): number {
  const bar = document.querySelector<HTMLElement>(".docs-toolbar");
  const page = document.getElementById("main-content");
  if (!bar || !page || getComputedStyle(bar).position !== "fixed") return 0;
  return Math.max(0, page.getBoundingClientRect().bottom - bar.getBoundingClientRect().top);
}

/** Scrolls the line being typed clear of the bar. ProseMirror reads these for each scroll. */
export const CLEAR_OF_BAR = {
  scrollThreshold: {
    top: 0,
    left: 0,
    right: 0,
    get bottom() {
      return coveredBelow();
    },
  },
  scrollMargin: {
    top: 5,
    left: 5,
    right: 5,
    get bottom() {
      return coveredBelow() + 5;
    },
  },
};
