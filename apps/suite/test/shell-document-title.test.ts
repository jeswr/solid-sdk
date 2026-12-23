// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it } from "vitest";
import { pageDocumentTitle, setDocumentTitle } from "../src/shell/lib/document-title";

// MutationObserver callbacks run as microtasks.
const observed = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** What Next does on a client navigation: commit the route's metadata title as a new element. */
function commitMetadataTitle(text: string) {
  for (const old of document.head.querySelectorAll("title")) old.remove();
  const title = document.createElement("title");
  title.textContent = text;
  document.head.append(title);
}

afterEach(() => window.history.replaceState(null, "", "/"));

it("keeps a client title when Next commits the route's static title after it", async () => {
  window.history.replaceState(null, "", "/tasks/p/home");
  setDocumentTitle("Home · Tasks · Solid Suite");
  expect(document.title).toBe("Home · Tasks · Solid Suite");
  commitMetadataTitle("Project · Tasks · Solid Suite");
  await observed();
  expect(document.title).toBe("Home · Tasks · Solid Suite");
});

it("reapplies the latest client title, also when the title's text is changed in place", async () => {
  window.history.replaceState(null, "", "/docs/d/1");
  setDocumentTitle("Draft · Docs · Solid Suite");
  setDocumentTitle("Plan · Docs · Solid Suite");
  // React does this on a full load: it writes the route's title into the existing element.
  document.title = "Docs · Solid Suite";
  await observed();
  expect(document.title).toBe("Plan · Docs · Solid Suite");
  commitMetadataTitle("Document · Docs · Solid Suite");
  await observed();
  expect(document.title).toBe("Plan · Docs · Solid Suite");
});

it("leaves Next's title on a path where no client title was set", async () => {
  window.history.replaceState(null, "", "/tasks/p/home");
  setDocumentTitle("Home · Tasks · Solid Suite");
  window.history.pushState(null, "", "/tasks/today");
  commitMetadataTitle("Today · Tasks · Solid Suite");
  await observed();
  expect(document.title).toBe("Today · Tasks · Solid Suite");
});

it("does not rewrite a committed title that already matches", async () => {
  window.history.replaceState(null, "", "/tasks/inbox");
  setDocumentTitle("Inbox · Tasks · Solid Suite");
  let writes = 0;
  const watcher = new MutationObserver((records) => {
    writes += records.length;
  });
  watcher.observe(document.head, { childList: true, subtree: true, characterData: true });
  commitMetadataTitle("Inbox · Tasks · Solid Suite");
  await observed();
  watcher.disconnect();
  expect(document.title).toBe("Inbox · Tasks · Solid Suite");
  // Only the removal and the insertion: no reapplied text.
  expect(writes).toBe(2);
});

it("lets a page's own title win over the shell's on the same path only", () => {
  history.replaceState(null, "", "/tasks/today");
  setDocumentTitle("Today · Tasks · Solid Suite");
  setDocumentTitle("Tasks · Solid Suite", document, "shell");
  expect(document.title).toBe("Today · Tasks · Solid Suite");
  expect(pageDocumentTitle()).toBe("Today · Tasks · Solid Suite");
  history.replaceState(null, "", "/drive/my");
  expect(pageDocumentTitle()).toBeUndefined();
  setDocumentTitle("My Drive · Drive · Solid Suite", document, "shell");
  expect(document.title).toBe("My Drive · Drive · Solid Suite");
  expect(pageDocumentTitle()).toBeUndefined();
});
