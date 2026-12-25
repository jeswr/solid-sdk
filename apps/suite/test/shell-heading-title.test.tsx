// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useHeadingTitle } from "../src/shell/heading-title";
import { setDocumentTitle } from "../src/shell/lib/document-title";

function Page({ heading, path, suffix }: { heading?: string; path: string; suffix?: string }) {
  useHeadingTitle(suffix, path);
  return <main id="main-content">{heading && <h1>{heading}</h1>}</main>;
}
const pause = () => act(() => vi.advanceTimersByTimeAsync(300));
const drive = "Drive · Solid Suite";
beforeEach(() => {
  vi.useFakeTimers();
  document.title = "Before";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("names the tab after the heading, also when that comes or changes later", async () => {
  history.pushState(null, "", "/drive/f/a");
  const view = render(<Page path="/drive/f/a" suffix={drive} />);
  expect(document.title).toBe(drive);
  view.rerender(<Page path="/drive/f/a" suffix={drive} heading="Harbour Map" />);
  await pause();
  expect(document.title).toBe("Harbour Map · Drive · Solid Suite");
  view.rerender(<Page path="/drive/f/a" suffix={drive} heading="Lisbon" />);
  await pause();
  expect(document.title).toBe("Lisbon · Drive · Solid Suite");
});
it("does not say the app's name twice", () => {
  history.pushState(null, "", "/drive");
  render(<Page path="/drive" suffix={drive} heading="Drive" />);
  expect(document.title).toBe(drive);
});
it("leaves a page that names itself alone, and does nothing without a suffix", () => {
  history.pushState(null, "", "/docs/d/1");
  setDocumentTitle("Launch plan · Docs");
  render(<Page path="/docs/d/1" suffix="Docs · Solid Suite" heading="Other" />);
  expect(document.title).toBe("Launch plan · Docs");
  cleanup();
  document.title = "Mine";
  history.pushState(null, "", "/home");
  render(<Page path="/home" heading="Good morning" />);
  expect(document.title).toBe("Mine");
});
it("keeps the title while things are selected, and drops the name of a heading that went", async () => {
  history.pushState(null, "", "/notes");
  const main = Object.assign(document.createElement("main"), { id: "main-content" });
  function Bare() {
    useHeadingTitle("Notes · Solid Suite", "/notes");
    return null;
  }
  main.innerHTML = "<h1>Garden</h1>";
  document.body.append(main);
  render(<Bare />);
  expect(document.title).toBe("Garden · Notes · Solid Suite");
  main.innerHTML = `<h1 data-page-title="off">3 selected</h1>`;
  await pause();
  expect(document.title).toBe("Garden · Notes · Solid Suite");
  main.innerHTML = `<div contenteditable="true"><h1>My words</h1></div>`;
  await pause();
  expect(document.title).toBe("Notes · Solid Suite");
  main.remove();
});
it("takes the name out of the tab with the page, as signing out does", () => {
  history.pushState(null, "", "/chat");
  const view = render(<Page path="/chat" suffix="Chat · Solid Suite" heading="Book club" />);
  expect(document.title).toBe("Book club · Chat · Solid Suite");
  view.rerender(<p>Signed out</p>);
  expect(document.title).toBe("Chat · Solid Suite");
});
