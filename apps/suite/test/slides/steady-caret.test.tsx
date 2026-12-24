// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SlideTitleField } from "../../src/apps/slides/components/slide-fields";

afterEach(cleanup);
const show = (value: string) => (
  <SlideTitleField value={value} onChange={vi.fn()} onEnter={vi.fn()} />
);

// A browser puts the cursor at the end when a field's text is replaced, so the next letter went there.
it("keeps the cursor among the same words when someone else changes the title", () => {
  const { rerender } = render(show("Open day"));
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Slide title" });
  const at = (caret: number) => {
    field.focus();
    field.setSelectionRange(caret, caret);
    fireEvent.select(field);
  };
  at(4);
  rerender(show("Open day in June"));
  expect(field.selectionStart).toBe(4);
  rerender(show("Our Open day in June"));
  expect(field.selectionStart).toBe(8);
  // The words around it went: it stays where they were.
  rerender(show("O"));
  expect(field.selectionStart).toBe(1);
  // Someone who isn't in the title isn't put there.
  field.blur();
  rerender(show("Open day"));
  expect(document.activeElement).not.toBe(field);
});
