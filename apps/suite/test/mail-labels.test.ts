// AUTHORED-BY Claude Opus 5.6
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { type FolderView, folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const context = vi.hoisted(() => ({
  client: undefined as unknown,
  invalidate: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: context.push }) }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("../src/apps/mail/state/mail-context", () => ({ useMail: () => context }));

import { LabelOptions } from "../src/apps/mail/components/label-options";

beforeEach(() => vi.clearAllMocks());
const account = "imported";
async function setup() {
  const pod = createDemoPod({ root: "https://labels.example/" });
  const fetch = vi.fn(pod.fetch);
  const client = new MailClient(fetch, pod.root);
  client.store.keep();
  const add = (id: string, labels: string) =>
    client.importMailbox(
      account,
      (async function* () {
        yield new TextEncoder().encode(
          `From - Mon Dec 21 10:00:00 2026\nMessage-ID: <${id}@example.org>\nFrom: a@example.org\nSubject: ${id}\nX-Gmail-Labels: ${labels}\n\nHello\n`,
        );
      })(),
    );
  await add("both", "Inbox,Travel");
  await add("only", "Travel");
  const label = folderIriFromKey(client.root(account), "label:Travel");
  const folder = async (title: string) =>
    (await client.folders(account)).find((f) => f.title === title);
  const subjects = async (query: string) =>
    (await client.search(account, query)).map((row) => row.subject).sort();
  return { pod, fetch, client, add, label, folder, subjects };
}

it("renames a label and keeps its messages, also when more mail with the old name is imported", async () => {
  const { client, add, label, folder, subjects } = await setup();
  await client.renameLabel(label, " Trips ");
  await client.renameLabel(label, "Trips");
  expect(await folder("Trips")).toMatchObject({ iri: label, total: 2 });
  expect(await subjects("label:trips")).toEqual(["both", "only"]);
  await add("later", "Travel");
  expect(await folder("Trips")).toMatchObject({ iri: label, total: 3 });
  // Its first name is free for another label.
  const second = await client.createLabel(account, "Travel");
  expect(second).not.toBe(label);
  expect(await folder("Travel")).toMatchObject({ iri: second, total: 0 });
  await expect(client.renameLabel(label, "travel")).rejects.toThrow("already exists");
  await client.renameLabel(label, "TRIPS");
  expect(await folder("TRIPS")).toMatchObject({ iri: label });
});

it("changes only labels, and only ones that are there", async () => {
  const { client, label } = await setup();
  const inbox = folderIriFromKey(client.root(account), "inbox");
  await expect(client.renameLabel(inbox, "Post")).rejects.toThrow("Only labels");
  await expect(client.deleteLabel(inbox)).rejects.toThrow("Only labels");
  const gone = label.replace("Travel", "Gone");
  await expect(client.renameLabel(gone, "Here")).rejects.toMatchObject({ code: "not-found" });
  expect(await client.deleteLabel(gone)).toEqual({ done: [], failed: [] });
  await client.store.fetch(label.replace("#it", ""), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  client.store.changed(label.replace("#it", ""));
  await expect(client.renameLabel(label, "Here")).rejects.toMatchObject({ code: "not-found" });
});

it("deletes a label without losing a message, and keeps it while one still has it", async () => {
  const { client, fetch, folder, label, pod, subjects } = await setup();
  fetch.mockImplementation(async (input, init) =>
    init?.method === "PUT" && String(input).includes("/messages/~3Conly")
      ? new Response(null, { status: 503 })
      : pod.fetch(input, init),
  );
  expect((await client.deleteLabel(label)).failed).toHaveLength(1);
  expect(await folder("Travel")).toMatchObject({ total: 1 });
  fetch.mockImplementation(pod.fetch);
  expect((await client.deleteLabel(label)).failed).toEqual([]);
  expect(await folder("Travel")).toBeUndefined();
  expect(await subjects("")).toEqual(["both", "only"]);
  expect(await subjects("in:inbox")).toEqual(["both"]);
  expect(await subjects("in:archive")).toEqual(["only"]);
});

it("offers both from the label's page, and says what went wrong in the dialog", async () => {
  const { client, folder, fetch, pod } = await setup();
  context.client = client;
  const view = await mount(h(LabelOptions, { folder: (await folder("Travel")) as FolderView }));
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLElement;
  const choose = async (name: string) => {
    await key(view.host.querySelector('[aria-label="Label options"]') as Element, "Enter");
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent === name,
    );
    await click(item as Element);
  };
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
  // Both dialogs can be left without a change.
  for (const what of ["Rename label", "Delete label"]) {
    await choose(what);
    await click(button("Cancel"));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  }
  expect((await folder("Travel"))?.title).toBe("Travel");
  await choose("Rename label");
  const input = document.querySelector('[role="dialog"] input') as HTMLInputElement;
  expect(input.value).toBe("Travel");
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = async () => {
    await act(() =>
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await settle();
  };
  await type("Inbox");
  await submit();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("already exists");
  await type("Trips");
  await submit();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(await folder("Trips")).toBeDefined();
  await choose("Delete label");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("No message is deleted");
  fetch.mockImplementation(async (input, init) =>
    init?.method === "PUT" ? new Response(null, { status: 503 }) : pod.fetch(input, init),
  );
  await click(button("Delete label"));
  await settle();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't take the label off 2 messages, so it is still here.",
  );
  fetch.mockImplementation(pod.fetch);
  await click(button("Delete label"));
  await settle();
  expect(context.push).toHaveBeenCalledWith("/mail/inbox");
  expect(await folder("Trips")).toBeUndefined();
  await view.unmount();
});
