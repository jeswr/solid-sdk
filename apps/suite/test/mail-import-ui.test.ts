// AUTHORED-BY Claude Opus 5.6
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import { MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";

const context = vi.hoisted(() => ({
  client: undefined as unknown,
  setAccount: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("../src/apps/mail/state/mail-context", () => ({ useMail: () => context }));

import { ImportWizard } from "../src/apps/mail/components/import-wizard";

const eml = (id: string, from: string) =>
  new File(
    [`Message-ID: <${id}@example.org>\nFrom: ${from}\nTo: x@example.org\nSubject: ${id}\n\nHello`],
    `${id}.eml`,
  );
async function open() {
  vi.stubGlobal("history", window.history);
  vi.stubGlobal("location", window.location);
  const pod = createDemoPod({ root: "https://wizard.example/" });
  const client = new MailClient(pod.fetch, pod.root);
  context.client = client;
  const view = await mount(h(ImportWizard));
  const find = <T extends Element>(selector: string) => view.host.querySelector<T>(selector) as T;
  return {
    view,
    client,
    text: () => view.host.textContent ?? "",
    alert: () => find('[role="alert"]')?.textContent,
    button: (name: string) =>
      [...view.host.querySelectorAll("button")].find(
        (b) => b.textContent === name,
      ) as HTMLButtonElement,
    async drop(...files: File[]) {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { files } });
      await act(() => find(".mail-file-picker").dispatchEvent(event));
    },
    async type(value: string) {
      const input = find<HTMLInputElement>('input[inputmode="email"]');
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    async run() {
      await act(() =>
        find("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
      await vi.waitFor(async () => {
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        if (find("h2")?.textContent !== "Import complete") throw new Error("Not done");
      });
    },
  };
}

it("imports several saved messages, and says which are here already", async () => {
  const page = await open();
  const files = [eml("one", "Nora <nora@example.org>"), eml("two", "Alice <alice@example.org>")];
  await page.drop(...files);
  expect(page.text()).toContain("one.eml, two.eml");
  await page.type("not an address");
  expect(page.alert()).toBe("Enter an address like name@example.org.");
  expect(page.button("Import mailbox").disabled).toBe(true);
  await page.type("alice@example.org, second@example.org");
  expect(page.alert()).toBeUndefined();
  await page.run();
  expect(page.text()).toContain("2 messages imported · 0 attachments · 0 failed");
  expect(page.text()).not.toContain("already here");
  expect(await page.client.search("imported", "in:sent")).toMatchObject([{ subject: "two" }]);
  await click(page.button("Import more mail"));
  await page.drop(...files, eml("three", "a@example.org"), eml("four", "a@example.org"));
  expect(page.text()).toContain("4 files");
  await page.run();
  expect(page.text()).toContain("2 messages imported · 0 attachments · 2 already here · 0 failed");
  expect(page.text()).toContain("left as they are");
  await page.view.unmount();
});

it("names what couldn't be imported by its subject and sender", async () => {
  const page = await open();
  const { store } = page.client;
  const save = store.save.bind(store);
  vi.spyOn(store, "save").mockImplementation(async (loaded, dataset) => {
    if (loaded.url.includes("/messages/~3Cbroken")) throw new Error("no");
    return save(loaded, dataset);
  });
  await page.drop(
    eml("fine", "a@example.org"),
    eml("broken", "Nora <nora@example.org>"),
    new File(["PNG"], "picture.eml"),
  );
  await page.run();
  const failures = [...page.view.host.querySelectorAll("details li")].map((li) => li.textContent);
  expect(failures).toEqual([
    "“broken” from Nora: Couldn't finish the mail operation. Try again.",
    "“picture.eml”: This file has no mail that can be read. Choose a mailbox export or a saved message.",
  ]);
  await page.view.unmount();
});

it("leaves out files that hold no mail and says which", async () => {
  const page = await open();
  await page.drop(eml("one", "a@example.org"), new File([""], "notes.txt"));
  expect(page.alert()).toBe(
    "Left out notes.txt: only .mbox, .mbx, .eml and Takeout .zip files hold mail.",
  );
  expect(page.button("Import mailbox").disabled).toBe(false);
  await page.drop();
  expect(page.button("Import mailbox").disabled).toBe(true);
  await page.view.unmount();
});
