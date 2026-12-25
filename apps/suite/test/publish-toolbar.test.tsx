// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { BodyEditor } from "../src/apps/publish/components/body-editor";
import { openBody } from "../src/apps/publish/lib/body/parse";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function editing(body: string, chooseStyle = true) {
  const changed = vi.fn();
  render(
    <BodyEditor
      opened={openBody(body)}
      siteUrl="https://storage.example/publish/notes/site.ttl"
      cover=""
      onCover={vi.fn()}
      onChange={changed}
      addPicture={vi.fn()}
      theme="paper"
      before={null}
    />,
  );
  const text = await screen.findByRole("textbox", { name: "Text" });
  if (chooseStyle)
    fireEvent.keyDown(screen.getByRole("button", { name: /Text style/ }), { key: "ArrowDown" });
  return { text, changed };
}

it.each([
  ["Heading", "h2"],
  ["Subheading", "h3"],
  ["Text", "p"],
])("returns the caret before the first key after choosing %s", async (style, tag) => {
  const { text } = await editing(style === "Text" ? "## Title" : "Title");
  const item = await screen.findByRole("menuitem", { name: style });
  fireEvent.click(item);
  expect(document.activeElement).toBe(text);
  expect(text.querySelector(tag)?.textContent).toBe("Title");
  expect(text.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
});

const session = { fetch: vi.fn() };
vi.mock("../src/apps/publish/state/publish-context", () => ({ usePublish: () => ({ session }) }));
const remote = "https://outside.example/seen.png";

it("keeps third-party picture addresses in the draft without loading them in the editor", async () => {
  const { text, changed } = await editing(`![A landscape](${remote})`);
  const description = await screen.findByLabelText("Description");
  expect((description as HTMLInputElement).value).toBe("A landscape");
  expect(text.querySelector("img[src]")).toBeNull();
  expect(text.textContent).toContain("Picture from another site");
  expect(changed).not.toHaveBeenCalled();
  expect(session.fetch).not.toHaveBeenCalled();
});

it("keeps the controls for a third-party cover without requesting it", async () => {
  const { PageDetails } = await import("../src/apps/publish/components/page-details");
  const change = vi.fn();
  const view = render(
    <PageDetails
      draft={{
        title: "Film",
        slug: "film",
        body: "",
        summary: "",
        keywords: "",
        image: remote,
        published: "",
      }}
      change={change}
      kind="page"
      taken={[]}
      knownTags={[]}
      siteUrl="https://storage.example/publish/notes/site.ttl"
      publicUrl="https://storage.example/public/sites/notes/"
      publishedSlug={undefined}
      addPicture={vi.fn()}
    />,
  );
  expect(view.container.querySelector("img[src]")).toBeNull();
  expect(screen.getByText(/Picture from another site/)).toBeDefined();
  expect(session.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove cover" }));
  expect(change).toHaveBeenCalledWith({ image: "" });
});

const tool = (name: string | RegExp) => screen.getByRole("button", { name });
it("keeps toolbar navigation on available actions in both directions", async () => {
  await editing("A page", false);
  const first = tool(/Text style/);
  const last = tool("Divider");
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(last);
  fireEvent.keyDown(last, { key: "ArrowRight" });
  expect(document.activeElement).toBe(first);
  const unavailable = tool("Undo");
  unavailable.focus();
  fireEvent.keyDown(unavailable, { key: "ArrowRight" });
  expect(document.activeElement).toBe(first);
});

it("offers links and buttons only where text can carry a link", async () => {
  const { text, changed } = await editing("```\nplain\n```", false);
  expect(text.querySelector("pre")).toBeTruthy();
  for (const name of ["Link", "Button"]) {
    const action = tool(name);
    expect(action.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(action);
    expect(screen.queryByLabelText("Link to")).toBeNull();
  }
  fireEvent.keyDown(text, { key: "k", ctrlKey: true });
  expect(screen.queryByLabelText("Link to")).toBeNull();
  expect(changed).not.toHaveBeenCalled();
});

it("returns to the same words on Escape from the link editor", async () => {
  const { text, changed } = await editing("A page", false);
  text.focus();
  fireEvent.keyDown(text, { key: "k", ctrlKey: true });
  const input = await screen.findByLabelText("Link to");
  await waitFor(() => expect(document.activeElement).toBe(input));
  fireEvent.keyDown(input, { key: "Escape" });
  await waitFor(() => expect(screen.queryByLabelText("Link to")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(text));
  expect(changed).not.toHaveBeenCalled();
});

const availableForms = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/forms/lib/data/browse", () => ({ availableForms }));
it("distinguishes forms with the same name and waits for composition before accepting Enter", async () => {
  const shape = "https://storage.example/forms/a.ttl#form";
  const another = "https://storage.example/forms/b.ttl#form";
  availableForms.mockResolvedValue({
    forms: [
      { label: "Join", shape },
      { label: "Join", shape: another },
      { label: "Vote", shape: "https://storage.example/forms/v.ttl#form" },
    ],
    incomplete: false,
  });
  const { changed } = await editing("", false);
  fireEvent.click(tool("Button"));
  fireEvent.click(await screen.findByRole("button", { name: "Choose a form" }));
  const search = await screen.findByLabelText("Your forms");
  await screen.findByText("a.ttl");
  expect(screen.getByText("b.ttl")).toBeTruthy();
  fireEvent.change(search, { target: { value: "Join" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(document.body.contains(search)).toBe(true);
  fireEvent.change(search, { target: { value: "Vote" } });
  for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
    fireEvent.keyDown(search, { key: "Enter", ...event });
    expect(document.body.contains(search)).toBe(true);
  }
  fireEvent.keyDown(search, { key: "Enter" });
  const label = (await screen.findByLabelText("Button text")) as HTMLInputElement;
  expect(label.value).toBe("Vote");
  fireEvent.click(tool("Add button"));
  expect(changed).toHaveBeenCalledWith(expect.stringContaining("[Vote]("));
  expect(changed).toHaveBeenCalledWith(expect.stringContaining("{.button}"));
});
