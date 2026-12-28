// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RadioGroup, RadioGroupItem } from "../src/index.js";
import { DurationChips } from "../src/sharing/duration-chips.js";

afterEach(cleanup);
/** Radix moves the focus in a timer after the key goes down. */
const focusMoves = () => act(() => new Promise<void>((done) => setTimeout(done, 5)));
const chosen = () =>
  screen.getAllByRole("radio").filter((radio) => radio.getAttribute("aria-checked") === "true");
const focused = () => document.activeElement as HTMLElement;
const letters = (onValueChange?: (value: string) => void) =>
  render(
    <RadioGroup defaultValue="a" loop={false} {...(onValueChange ? { onValueChange } : {})}>
      {["a", "b", "c"].map((value) => (
        <RadioGroupItem key={value} value={value} aria-label={value} />
      ))}
    </RadioGroup>,
  );

// The focus moved and the choice did not, so the screen reader read an option that wasn't chosen.
it("chooses the option an arrow key moves to, also when the key is up before the focus moves", async () => {
  const onValueChange = vi.fn();
  letters(onValueChange);
  act(() => screen.getByRole("radio", { name: "a" }).focus());
  fireEvent.keyDown(focused(), { key: "ArrowDown" });
  fireEvent.keyUp(focused(), { key: "ArrowDown" });
  await focusMoves();
  expect(focused().getAttribute("aria-label")).toBe("b");
  expect(chosen()).toEqual([focused()]);
  // A key that is held a little longer chooses once too.
  fireEvent.keyDown(focused(), { key: "ArrowDown" });
  await focusMoves();
  fireEvent.keyUp(focused(), { key: "ArrowDown" });
  expect(chosen()).toEqual([screen.getByRole("radio", { name: "c" })]);
  expect(onValueChange.mock.calls).toEqual([["b"], ["c"]]);
});

it("chooses nothing when the focus comes by another way after an arrow that moved nothing", async () => {
  const onValueChange = vi.fn();
  letters(onValueChange);
  const [a, b] = screen.getAllByRole("radio");
  act(() => a?.focus());
  fireEvent.keyDown(focused(), { key: "ArrowUp" });
  fireEvent.keyUp(focused(), { key: "ArrowUp" });
  await focusMoves();
  act(() => a?.blur());
  act(() => b?.focus());
  await focusMoves();
  expect(chosen()).toEqual([a]);
  expect(onValueChange).not.toHaveBeenCalled();
});

it("chooses nothing after an arrow with another key, which moves nothing", async () => {
  letters();
  const [a, , c] = screen.getAllByRole("radio");
  act(() => a?.focus());
  fireEvent.keyDown(focused(), { key: "ArrowDown", shiftKey: true });
  fireEvent.keyUp(focused(), { key: "ArrowDown", shiftKey: true });
  await focusMoves();
  // A press that is dragged off again moves the focus and chooses nothing.
  act(() => c?.focus());
  expect(chosen()).toEqual([a]);
});

it("chooses how long sharing lasts with a quick arrow key", async () => {
  const onChange = vi.fn();
  render(<DurationChips value="until-revoked" onChange={onChange} />);
  act(() => screen.getByRole("radio", { name: "Until revoked" }).focus());
  fireEvent.keyDown(focused(), { key: "ArrowRight" });
  fireEvent.keyUp(focused(), { key: "ArrowRight" });
  await focusMoves();
  expect(focused().textContent).toBe("1 day");
  expect(onChange).toHaveBeenCalledExactlyOnceWith("day");
});
