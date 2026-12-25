// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6

import { createElement as h } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { OpenedFromOthers } from "../src/components/opened-from-others";
import { AddressRefused, OtherPodFailure, WrongItem } from "../src/components/other-pod-failure";
import type { PodSession } from "../src/lib/session/pod-session";

const url = "https://alice.example/recipes/soup.ttl";
const revoke = vi.fn();
const grantResource = vi.fn(async () => ({ revoke }));
const session = {
  mode: "solid",
  webId: "https://bob.example/profile/card#me",
  storageUrl: "https://bob.example/",
  fetch: vi.fn(),
  publicFetch: vi.fn(),
  grantResource,
} as unknown as PodSession;
const status = (code: number) => Object.assign(new Error("refused"), { status: code });
const onRetry = vi.fn();
const onGranted = vi.fn();
const show = (error: unknown, addresses?: string[]) =>
  render(
    h(
      OtherPodFailure,
      {
        session,
        url,
        error,
        kind: "recipe",
        ...(addresses ? { addresses } : {}),
        back: h("a", { href: "/recipes" }, "All recipes"),
        onGranted,
        onRetry,
      },
      h("a", { href: "/drive" }, "Open in Drive"),
    ),
  );
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("asks before using the reader's account, and opens the item once they agree", async () => {
  show(status(401), [url, "https://alice.example/recipes/pictures/soup.jpg"]);
  screen.getByText("This recipe is private");
  screen.getByText("alice.example/recipes/pictures/soup.jpg");
  expect(grantResource).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open with your account" }));
  await vi.waitFor(() => expect(onGranted).toHaveBeenCalledOnce());
  expect(grantResource).toHaveBeenCalledTimes(2);
});
it.each([
  [status(403), "You don't have access to this recipe"],
  [status(404), "This recipe isn't here any more"],
  [status(410), "This recipe isn't here any more"],
  [new AddressRefused(), "This link can't be opened"],
])("says why the item didn't open, and offers no second try that can't help", (error, title) => {
  show(error);
  screen.getByText(title);
  screen.getByRole("link", { name: "All recipes" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  // Asking for access helps only when the item is there and closed to this reader.
  const buttons = screen.queryAllByRole("button").map((button) => button.textContent);
  expect(buttons).toEqual(title.startsWith("You don't have access") ? ["Request access"] : []);
});
it("offers another way for a file of another kind, and a retry when the pod didn't answer", async () => {
  const view = show(new WrongItem());
  screen.getByText("This isn't a recipe");
  screen.getByRole("link", { name: "Open in Drive" });
  view.unmount();
  show(new TypeError("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledOnce();
});
it("lists what was opened, always with the host beside a claimed name", async () => {
  const onForget = vi.fn();
  render(
    h(OpenedFromOthers, {
      items: [
        { url, name: "Soup", owner: "Alice", opened: 0 },
        { url: `${url}#2`, name: "", opened: 0 },
      ],
      href: (address: string) => `/recipes?recipe=${address.length}`,
      untitled: "Untitled recipe",
      icon: null,
      onForget,
    }),
  );
  screen.getByText(/^Alice \(alice\.example\) · opened /);
  screen.getByRole("link", { name: "Untitled recipe" });
  fireEvent.click(screen.getByRole("button", { name: "Remove Soup from this list" }));
  expect(onForget).toHaveBeenCalledWith(url);
});
