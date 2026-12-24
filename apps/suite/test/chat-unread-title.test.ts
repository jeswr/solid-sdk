// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it } from "vitest";
import { useConversationTitle, useUnreadTitle } from "../src/apps/chat/state/unread-title";
import { pageDocumentTitle } from "../src/shell/lib/document-title";
import { act, h, mount } from "./drive-ui-dom";

function Title({ unread }: { unread: number }) {
  useUnreadTitle(unread);
  return null;
}
function Conversation({ name }: { name: string | undefined }) {
  useConversationTitle(name);
  useUnreadTitle(2);
  return null;
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));
beforeEach(() => {
  document.title = "";
});

it("puts the count before the title, through every change of either, and takes it off again", async () => {
  document.title = "Garden club · Chat";
  const view = await mount(h(Title, { unread: 3 }));
  expect(document.title).toBe("(3) Garden club · Chat");
  document.title = "Lisbon · Chat";
  await settle();
  expect(document.title).toBe("(3) Lisbon · Chat");
  await view.render(h(Title, { unread: 120 }));
  expect(document.title).toBe("(99+) Lisbon · Chat");
  await view.render(h(Title, { unread: 0 }));
  expect(document.title).toBe("Lisbon · Chat");
});

// The count used to be put on a page without a title, and stayed when its title came.
it("waits for the page to have a title", async () => {
  await mount(h(Title, { unread: 9 }));
  await settle();
  expect(document.title).toBe("");
  document.title = "Chat";
  await settle();
  expect(document.title).toBe("(9) Chat");
});

it("names the page after the open conversation, and gives Chat's own name back", async () => {
  const view = await mount(h(Conversation, { name: undefined }));
  document.title = "Chat · Solid Suite";
  await view.render(h(Conversation, { name: "Garden club" }));
  await settle();
  expect(document.title).toBe("(2) Garden club · Chat");
  // What Home remembers the page by has no count in it.
  expect(pageDocumentTitle()).toBe("Garden club · Chat");
  await view.render(h(Conversation, { name: "Lisbon" }));
  await settle();
  expect(document.title).toBe("(2) Lisbon · Chat");
  await view.render(h(Conversation, { name: undefined }));
  await settle();
  expect(document.title).toBe("(2) Chat · Solid Suite");
});
it("leaves the title of the page that comes next alone", async () => {
  const view = await mount(h(Conversation, { name: "Garden club" }));
  document.title = "Mail · Solid Suite";
  await view.render(null);
  await settle();
  expect(document.title).toBe("Mail · Solid Suite");
});
