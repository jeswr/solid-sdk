// AUTHORED-BY Claude Opus 5.6
import { vi } from "vitest";
import { act } from "./drive-ui-dom";

export const ROW = 50;
export const LINE = 20;
export const VIEW = 400;

/** jsdom draws nothing: gives a message list a height, a scroll position and a place for each row. */
export function layOutMessages() {
  const log = () => document.querySelector<HTMLElement>('[role="log"]');
  // Measured once until the page changes: a list asks for the place of every row.
  let measured: { tops: Map<Element, [number, number]>; total: number } | undefined;
  const observer = new MutationObserver(() => {
    measured = undefined;
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  const measure = (list: HTMLElement) => {
    if (observer.takeRecords().length || !measured) {
      const tops = new Map<Element, [number, number]>();
      let top = 0;
      for (const node of list.querySelectorAll<HTMLElement>(
        "[data-row-id], [aria-hidden=true][style]",
      )) {
        const line = node.querySelector(".chat-unread-line");
        const height = node.dataset.rowId ? ROW : Number.parseFloat(node.style.height) || 0;
        tops.set(node, [top, height + (line ? LINE : 0)]);
        if (line) {
          tops.set(line, [top, LINE]);
          top += LINE;
        }
        for (const article of node.querySelectorAll("article")) tops.set(article, [top, height]);
        top += height;
      }
      measured = { tops, total: top };
    }
    return measured;
  };
  const total = (list: HTMLElement) => measure(list).total;
  let position = 0;
  const limit = (list: HTMLElement, value: number) =>
    Math.max(0, Math.min(value, total(list) - VIEW));
  const spies = [
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute("role") === "log" ? VIEW : 0;
    }),
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute("role") === "log" ? Math.max(VIEW, total(this)) : 0;
    }),
    vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.getAttribute("role") !== "log") return 0;
      position = limit(this, position);
      return position;
    }),
    vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation(function (
      this: HTMLElement,
      value: number,
    ) {
      if (this.getAttribute("role") === "log") position = limit(this, value);
    }),
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const list = this.closest<HTMLElement>('[role="log"]');
      const rect = (top: number, height: number) =>
        ({
          top,
          height,
          bottom: top + height,
          left: 0,
          right: 0,
          width: 0,
          x: 0,
          y: top,
        }) as DOMRect;
      if (!list || this === list) return rect(0, VIEW);
      position = limit(list, position);
      const at = measure(list).tops.get(this);
      if (at) return rect(at[0] - position, at[1]);
      return rect(0, 0);
    }),
  ];
  return {
    restore() {
      observer.disconnect();
      for (const spy of spies) spy.mockRestore();
    },
    /** The reader's own scroll; `told` false is one the page has not heard of yet. */
    async scrollTo(top: number, told = true) {
      const list = log() as HTMLElement;
      await act(() => {
        list.scrollTop = top;
        if (told) list.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
    },
    async wheelUp() {
      const event = new Event("wheel", { bubbles: true });
      Object.defineProperty(event, "deltaY", { value: -100 });
      await act(() => {
        (log() as HTMLElement).querySelector("article")?.dispatchEvent(event);
      });
    },
    /** What can be read at the top edge, and how far it is from it. */
    reading() {
      const list = log() as HTMLElement;
      const first = [...list.querySelectorAll<HTMLElement>("article")].find(
        (row) => row.getBoundingClientRect().bottom > 0,
      );
      return [
        first?.querySelector(".chat-message-text")?.textContent,
        first?.getBoundingClientRect().top,
      ];
    },
    atEnd() {
      const list = log() as HTMLElement;
      return list.scrollTop + VIEW >= total(list);
    },
  };
}
