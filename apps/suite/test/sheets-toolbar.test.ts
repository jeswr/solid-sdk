// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { easeLists } from "../src/apps/sheets/lib/engine/lists";
import {
  commonFirst,
  localCurrency,
  showCurrency,
  toolbarMenu,
} from "../src/apps/sheets/lib/engine/toolbar";
import { setDateLocale } from "../src/lib/dates";

beforeEach(() => document.body.replaceChildren());
afterEach(() => setDateLocale(undefined));

describe("the toolbar", () => {
  it("offers no protection, which a pod can't keep", () => {
    const items = toolbarMenu as Record<string, { hidden?: boolean }>;
    const protection = Object.keys(items).filter((id) => /protection|permission/i.test(id));
    expect(protection.length).toBeGreaterThan(4);
    for (const id of protection) expect(items[id]?.hidden).toBe(true);
  });

  it.each([
    ["en-GB", "Currency (£)"],
    ["en-IM", "Currency (£)"],
    ["en-IE", "Currency (€)"],
    ["pt-PT", "Currency (€)"],
    ["en-US", "Currency ($)"],
    ["en", "Currency ($)"],
  ])("knows the money of %s", (locale, format) => {
    setDateLocale(locale);
    expect(localCurrency()).toBe(format);
  });

  // "=su" and Tab used to write SUBTOTAL.
  it("asks the browser when the reader has set no place", () => {
    expect(localCurrency(undefined)).toMatch(/^Currency \(.\)$/);
  });

  it("shows the reader's own money on the button, also when they change it", () => {
    const container = document.createElement("div");
    const sign = () => container.style.getPropertyValue("--sht-currency");
    setDateLocale("en-GB");
    const shown = showCurrency(container);
    expect(sign()).toBe('"£"');
    setDateLocale("en-IE");
    expect(sign()).toBe('"€"');
    shown.dispose();
    setDateLocale("en-US");
    expect(sign()).toBe('"€"');
  });

  it("suggests the functions people use most first, and the exact name before them", () => {
    const names = ["SUBTOTAL", "SUM", "SUMIF", "SUMSQ"].map((name) => ({ name }));
    const all = (_typed: string) => [...names];
    const search = { getSearchListByNameFirstLetter: all, getSearchListByName: all };
    commonFirst(search);
    const found = (text: string) => search.getSearchListByName(text);
    expect(found("su").map(({ name }) => name)).toEqual(["SUM", "SUMIF", "SUBTOTAL", "SUMSQ"]);
    expect(found(" sumsq ")[0]?.name).toBe("SUMSQ");
    expect(search.getSearchListByNameFirstLetter("s")[0]?.name).toBe("SUM");
  });

  // Enter after "=Rate" and after "=true" used to add a bracket and wait for more.
  it("suggests nothing for a word that is whole by itself", () => {
    const all = (_typed: string) => [{ name: "TRUE" }, { name: "RATE" }];
    const search = { getSearchListByNameFirstLetter: all, getSearchListByName: all };
    commonFirst(search, (word) => word === "RATE");
    for (const word of ["true", "FALSE", "Rate"])
      expect(search.getSearchListByNameFirstLetter(word)).toEqual([]);
    expect(search.getSearchListByNameFirstLetter("ra")).toHaveLength(2);
    // The list of all functions is there to look things up.
    expect(search.getSearchListByName("rate")).toHaveLength(2);
  });
});

describe("the drop-down list panel", () => {
  function panel() {
    const container = document.createElement("div");
    container.innerHTML =
      '<div data-u-comp="sidebar"><div><input value="one"><input type="radio"><a>Add</a></div></div><a>Elsewhere</a>';
    document.body.append(container);
    const add = container.querySelector("a") as HTMLElement;
    // The engine draws the new option a moment later.
    const option = () => setTimeout(() => add.before(document.createElement("input")), 2);
    add.addEventListener("click", option);
    return { container, add, eased: easeLists(container) };
  }
  const enter = (target: Element, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const drawn = () => new Promise((resolve) => setTimeout(resolve, 20));

  // The words for a new option used to go into the spreadsheet.
  it("puts the keyboard in the option it adds", async () => {
    const { container, add, eased } = panel();
    expect([add.getAttribute("role"), add.tabIndex]).toEqual(["button", 0]);
    add.click();
    // Something else on the page is drawn before the option is.
    container.append(document.createElement("p"));
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
    await drawn();
    const [, added] = container.querySelectorAll("input:not([type=radio])");
    expect(document.activeElement).toBe(added);
    // Enter goes to the next option, and asks for another one after the last.
    expect(enter(container.querySelector("input") as Element)).toBe(true);
    expect(document.activeElement).toBe(added);
    expect(enter(added as Element)).toBe(true);
    await drawn();
    expect(document.activeElement).not.toBe(added);
    expect(enter(add)).toBe(true);
    await drawn();
    expect(container.querySelectorAll("input:not([type=radio])")).toHaveLength(4);
    expect(enter(added as Element, { key: "a" })).toBe(false);
    expect(enter(added as Element, { isComposing: true })).toBe(false);
    expect(enter(container.querySelector("[type=radio]") as Element)).toBe(false);
    const elsewhere = container.querySelector<HTMLElement>(":scope > a");
    elsewhere?.click();
    expect(elsewhere?.hasAttribute("tabindex")).toBe(false);
    eased.dispose();
    expect(enter(add)).toBe(false);
  });

  it("starts a new list with its first option ready to be typed over", async () => {
    const { container } = panel();
    const later = document.createElement("div");
    later.dataset.uComp = "sidebar";
    later.innerHTML = '<div><input value="Option 1"><input value="Option 2"><a>Add</a></div>';
    container.append(later);
    await drawn();
    const first = later.querySelector("input") as HTMLInputElement;
    expect(document.activeElement).toBe(first);
    expect([first.selectionStart, first.selectionEnd]).toEqual([0, 8]);
  });

  it("copes with a link that is taken away while it is pressed", async () => {
    const { add, eased } = panel();
    const event = new MouseEvent("click", { bubbles: true });
    add.addEventListener("click", () => add.remove());
    add.dispatchEvent(event);
    await drawn();
    expect(document.activeElement).toBe(document.body);
    eased.dispose();
  });

  it("does the same in a panel that opens later, and copes without options", async () => {
    const { container } = panel();
    const later = document.createElement("div");
    later.dataset.uComp = "sidebar";
    later.innerHTML = "<a>Add</a>";
    container.append(later);
    await drawn();
    const add = later.querySelector("a") as HTMLElement;
    expect(add.tabIndex).toBe(0);
    add.click();
    await drawn();
    expect(document.activeElement).toBe(document.body);
  });
});
