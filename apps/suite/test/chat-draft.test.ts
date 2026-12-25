// AUTHORED-BY Claude Opus 5.6
import { chipText } from "@jeswr/suite-sdk/chips";
import { expect, it } from "vitest";
import { draftQuery, editDraft, shownDraft } from "../src/apps/chat/lib/text";

const bob = chipText({ iri: "https://bob.example/card#me", kind: "person", label: "Bob Meadow" });
const plan = chipText({ iri: "https://a.example/plan", kind: "doc", label: "The [new]\nplan" });
const edit = (draft: string, next: string, caret = next.length) => editDraft(draft, next, caret);

it("shows a mention as its name", () => {
  expect(shownDraft(`Ask ${bob} about ${plan}.`)).toBe("Ask @Bob Meadow about @The [new] plan.");
  expect(shownDraft("")).toBe("");
  expect(shownDraft("bob@example.org")).toBe("bob@example.org");
});

it("keeps mentions while the words around them change", () => {
  const draft = `Ask ${bob} about ${plan}`;
  const shown = shownDraft(draft);
  expect(edit(draft, `${shown}!`)).toEqual({ draft: `${draft}!`, caret: shown.length + 1 });
  expect(edit(draft, `Please ask${shown.slice(3)}`, 10)).toEqual({
    draft: `Please ask ${bob} about ${plan}`,
    caret: 10,
  });
  expect(edit(draft, "Ask @Bob Meadow or @The [new] plan", 18).draft).toBe(`Ask ${bob} or ${plan}`);
  // Everything after the caret was there before, so the second of two is the one that stays.
  const other = bob.replace("bob.example", "other.example");
  expect(edit(`${bob} ${other}`, "@Bob Meadow", 0).draft).toBe(other);
  expect(edit(`${bob} ${other}`, "@Bob Meadow").draft).toBe(bob);
});

it("puts a chosen person in the draft and the caret after their name", () => {
  const next = `Hi ${bob} and more`;
  expect(edit("Hi @bo and more", next, next.length - " and more".length)).toEqual({
    draft: next,
    caret: "Hi @Bob Meadow".length,
  });
  // Text put in at once with the caret somewhere inside it.
  expect(edit("", "Ask @bo about it", 7)).toEqual({ draft: "Ask @bo about it", caret: 7 });
  expect(edit("", `${bob} x`, 0).caret).toBe(0);
  // Without a caret to go by, a mention further on still stays.
  expect(edit(`@bo ${plan}`, `${bob} @The [new] plan`).draft).toBe(`${bob} ${plan}`);
});

it("turns a mention that was edited into its words", () => {
  expect(edit(`Hi ${bob}`, "Hi @Bob Meado")).toEqual({ draft: "Hi @Bob Meado", caret: 13 });
  expect(edit(`Hi ${bob}`, "Hi @Bob the Meadow", 11).draft).toBe("Hi @Bob the Meadow");
  expect(edit(`Hi ${bob}`, "Hi Bob Meadow", 3).draft).toBe("Hi Bob Meadow");
  // Joined to the word before it, readers would see its address.
  expect(edit(`Hi ${bob}`, "Hi@Bob Meadow", 2).draft).toBe("Hi@Bob Meadow");
  expect(edit(`Hi ${bob}`, "", 0)).toEqual({ draft: "", caret: 0 });
});

it("looks for someone after a typed @, and not after a mention already made", () => {
  expect(draftQuery("Ask @bo", 7)).toEqual({ query: "bo", from: 4, to: 7 });
  expect(draftQuery("Ask bo", 6)).toBeNull();
  const said = `Ask ${bob} and `;
  expect(draftQuery(said, shownDraft(said).length)).toBeNull();
  const two = `${said}@pr`;
  expect(draftQuery(two, shownDraft(two).length)).toMatchObject({ query: "pr", from: 20 });
});
