// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { createElement as h } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { readAgreements } from "../src/lib/other-pods/agreements";
import { AgreedItems } from "../src/shell/settings/agreed-items";

const account = {
  kind: "solid" as const,
  webId: "https://bob.example/#me",
  storageUrl: "https://bob.example/",
};
const key = `suite.agreed-addresses.v1:${JSON.stringify([account.webId, account.storageUrl])}`;
const entry = (path: string, more: object) => {
  const url = `https://alice.example/${path}`;
  return { url, addresses: [url], agreed: Date.UTC(2026, 11, 24, 12), ...more };
};
beforeEach(() => localStorage.clear());
afterEach(cleanup);

it("lists what opens with the account by name and host, and takes one back", () => {
  localStorage.setItem(
    key,
    JSON.stringify([
      entry("trips/walk.ttl", { kind: "trip", name: "Island walk" }),
      entry("soup.ttl", { kind: "recipe" }),
    ]),
  );
  render(h(AgreedItems, { account }));
  expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    expect.stringMatching(/^Island walk · trip at alice\.example · agreed .*24/),
    expect.stringMatching(/^Untitled recipe · recipe at alice\.example · agreed /),
  ]);
  fireEvent.click(
    screen.getByRole("button", { name: "Ask again before opening Island walk at alice.example" }),
  );
  expect(readAgreements(account).map(({ kind }) => kind)).toEqual(["recipe"]);
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByRole("status").textContent).toBe(
    "You'll be asked before Island walk opens with your account.",
  );
  expect(document.activeElement).toBe(screen.getByRole("heading"));
});

it("follows a change made in another tab", () => {
  localStorage.setItem(key, JSON.stringify([entry("a.txt", { kind: "file", name: "Gate code" })]));
  render(h(AgreedItems, { account }));
  screen.getByText(/^Gate code/);
  localStorage.clear();
  act(() => void dispatchEvent(new StorageEvent("storage", { key })));
  expect(screen.queryByRole("listitem")).toBeNull();
  screen.getByText(/^None\./);
});

it("shows nothing for an account that is never asked", () => {
  const { container } = render(h(AgreedItems, { account: { ...account, kind: "demo" } }));
  expect(container.textContent).toBe("");
});
