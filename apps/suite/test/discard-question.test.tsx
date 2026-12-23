// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { useDiscardQuestion } from "../src/components/discard-question";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => document.body.replaceChildren());

// The next form used to open with the question of the last one still showing.
it("stops asking once there is nothing left to lose", async () => {
  let close = () => {};
  function Form({ unsaved }: { unsaved: boolean }) {
    const discard = useDiscardQuestion(unsaved, "Discard this?", () => {});
    close = discard.close;
    return discard.question;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (unsaved: boolean) => act(async () => root.render(<Form unsaved={unsaved} />));
  const question = () => document.querySelector('[role="alertdialog"]');
  await show(true);
  await act(async () => close());
  expect(question()?.textContent).toContain("Discard this?");
  // An Escape that reaches the form behind the question closes the question.
  await act(async () => close());
  expect(question()).toBeNull();
  await act(async () => close());
  expect(question()).not.toBeNull();
  await show(false);
  expect(question()).toBeNull();
  await show(true);
  expect(question()).toBeNull();
  await act(async () => root.unmount());
});
