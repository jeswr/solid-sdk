// AUTHORED-BY GPT-6.3 Astra
import { beforeEach, expect, it, vi } from "vitest";
import { hostingDrafts } from "../../src/apps/events/lib/hosting-drafts";
import { unsavedDrafts } from "../../src/shell/session/unsaved-drafts";
import "../drive-ui-dom";

const webId = "https://alex.example/profile/card#me",
  url = "https://host.example/hosted/events/event/hosting/assignment/brief.ttl";
beforeEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});
it("recovers only this account and assignment's own typing and warns before sign out, including after a turn changes", () => {
  const draft = hostingDrafts(webId, url);
  const fields = { operation: "edit", text: "   My words\n  ", field: "name" };
  expect(draft.read()).toEqual([]);
  expect(draft.write("turn", fields)).toBe(true);
  expect(draft.write("another", { text: "More" })).toBe(true);
  expect(unsavedDrafts()).toBe("Events");
  expect(hostingDrafts(webId, url).read()).toEqual([
    { turn: "turn", fields },
    { turn: "another", fields: { text: "More" } },
  ]);
  expect(hostingDrafts(webId, "other").read()).toEqual([]);
  expect(hostingDrafts("other", url).read()).toEqual([]);
  expect(draft.write("turn", undefined)).toBe(true);
  expect(draft.read()).toEqual([{ turn: "another", fields: { text: "More" } }]);
  draft.write("another", undefined);
  expect(unsavedDrafts()).toBeUndefined();
});
it("ignores bad stored text and reports when the browser cannot keep it", () => {
  const draft = hostingDrafts(webId, url);
  draft.write("turn", { text: "stay" });
  const key = sessionStorage.key(0) ?? "";
  for (const value of ["bad", "null", "[]", '{"text":false}']) {
    sessionStorage.setItem(key, value);
    expect(draft.read()).toEqual([]);
  }
  vi.spyOn(Object.getPrototypeOf(sessionStorage), "setItem").mockImplementation(() => {
    throw Error("full");
  });
  expect(draft.write("turn", { text: "stay" })).toBe(false);
  vi.spyOn(Object.getPrototypeOf(sessionStorage), "key").mockImplementation(() => {
    throw Error("disabled");
  });
  expect(draft.read()).toEqual([]);
});
