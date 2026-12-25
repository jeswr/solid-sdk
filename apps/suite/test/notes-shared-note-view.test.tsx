// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { plainFileHref } from "../src/apps/drive/lib/files/urls";
import { SharedNote } from "../src/apps/notes/components/shared-note";
import { encodeRef } from "../src/lib/refs";

const url = "https://bob.example/notes/shopping.ttl";
const show = (answer: Response) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answer),
  );
  render(<SharedNote reference={encodeRef(url)} podRoot="https://alice.example/" />);
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("hands a file that isn't a note back to Drive, as the file it is", async () => {
  show(
    new Response('<#it> <https://schema.org/name> "Shopping" .', {
      headers: { "content-type": "text/turtle" },
    }),
  );
  const link = await screen.findByRole("link", { name: "Open in Drive" });
  expect(link.getAttribute("href")).toBe(plainFileHref(url));
});

it("offers no such thing for a private one", async () => {
  show(new Response(null, { status: 401 }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/This note is private/);
  expect(screen.queryByRole("link", { name: "Open in Drive" })).toBeNull();
});
