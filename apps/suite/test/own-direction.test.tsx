// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MessageText } from "../src/apps/chat/components/message-text";
import { DocumentGrid } from "../src/apps/docs/components/document-grid";
import { TitleField } from "../src/apps/tasks/components/composer/title-field";
import { DescriptionText } from "../src/apps/tasks/components/detail/description";

const ARABIC = "مرحبا بالعالم";
const HEBREW = "שלום עולם";

function draw(element: React.ReactNode) {
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(element);
  return page;
}

/** The nearest element that says which way these words read. */
const directionOf = (page: HTMLElement, words: string) =>
  [...page.querySelectorAll<HTMLElement>("[dir]")]
    .filter((element) => element.textContent === words)
    .map((element) => element.dir);

it("gives each paragraph, quote and list item of a chat message its own direction", () => {
  const page = draw(<MessageText text={`${ARABIC}\n\n> ${HEBREW}\n\n- Hello`} />);
  expect(directionOf(page, ARABIC)).toEqual(["auto"]);
  expect(directionOf(page, HEBREW)).toEqual(["auto"]);
  expect(directionOf(page, "Hello")).toEqual(["auto"]);
});

it("gives a document's name its own direction, apart from the icons beside it", () => {
  const page = draw(
    <DocumentGrid
      entries={[{ url: "https://pod.example/a.docx", title: ARABIC } as never]}
      starred={[]}
      store={{ read: async () => ({}) as never }}
      actions={() => null}
    />,
  );
  expect(directionOf(page, ARABIC)).toEqual(["auto"]);
  expect(page.querySelector(".docs-card-title")?.hasAttribute("dir")).toBe(false);
});

it("draws a task's title and the coloured words under it in the same direction", () => {
  const page = draw(
    <TitleField
      {...({
        id: "title",
        label: "Title",
        text: HEBREW,
        chips: [],
        suggest: () => [],
      } as unknown as React.ComponentProps<typeof TitleField>)}
    />,
  );
  expect(page.querySelector("textarea")?.dir).toBe("auto");
  expect(page.querySelector<HTMLElement>(".tsk-title-highlight")?.dir).toBe("auto");
});

it("shows a task's description", () => {
  expect(draw(<DescriptionText text={ARABIC} />).textContent).toContain(ARABIC);
});

it.each([
  ["notes/components/notes.css", ".notes-editor :is(p,"],
  ["docs/components/docs.css", ".docs-page .tiptap :is(p,"],
  ["journal/components/journal.css", ".jn-prose :is(p,"],
  ["tasks/components/detail/detail.css", ".tsk-detail-description-text :is(p, h1,"],
])("lets each paragraph of formatted text read its own way in %s", (file, selector) => {
  const css = readFileSync(`src/apps/${file}`, "utf8");
  const rule = css.slice(css.indexOf(selector), css.indexOf("}", css.indexOf(selector)));
  expect(rule).toContain("unicode-bidi: plaintext");
  // An alignment here would win over one the writer chose for a table or a parent block.
  expect(rule).not.toContain("text-align");
});
