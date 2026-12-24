// AUTHORED-BY Claude Opus 5.6
import { act } from "react";
import { vi } from "vitest";

const named = (role: string, name: string) =>
  [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent) === name,
  );
const press = (element: HTMLElement, key: string) =>
  act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

/** Choose from one of the editor's lists with the keyboard, the way a person can. */
export async function chooseOption(list: string, option: string) {
  HTMLElement.prototype.scrollIntoView ??= () => {};
  const trigger = await vi.waitFor(() => {
    const found = named("combobox", list);
    if (!found) throw new Error(`No list called ${list}`);
    return found;
  });
  await act(async () => trigger.focus());
  await press(trigger, "Enter");
  const item = await vi.waitFor(() => {
    const found = named("option", option);
    if (!found) throw new Error(`No option called ${option} in ${list}`);
    return found;
  });
  await act(async () => item.focus());
  await press(item, "Enter");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}
