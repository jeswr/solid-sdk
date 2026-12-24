// AUTHORED-BY Claude Opus 5.6
import { type ComponentProps, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, key, mount } from "./drive-ui-dom";

const address = vi.hoisted(() => {
  let url = "/mail/search";
  const listeners = new Set<() => void>();
  const go = (next: string) => {
    url = next;
    for (const listener of listeners) listener();
  };
  return {
    go,
    now: () => url,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    router: { push: go, replace: go },
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => address.router,
  usePathname: () => "/mail/search",
  useSearchParams: () =>
    new URLSearchParams(useSyncExternalStore(address.subscribe, address.now).split("?")[1]),
}));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));

// Loaded after the DOM above: the dialogs look for it once, when their module loads.
import { SearchPage } from "../src/apps/mail/components/views";
import { MailProvider } from "../src/apps/mail/state/mail-context";

beforeEach(() => address.go("/mail/search"));
const source = (subject: string, day: string, labels: string, body: string, more = "") =>
  [
    "From a@example.org Thu Jan 01 00:00:00 2026",
    `Message-ID: <${subject.replaceAll(" ", "-")}@example.org>`,
    "From: Noel Hart <noel@example.org>",
    `Date: ${new Date(`${day}T12:00:00Z`).toUTCString()}`,
    `Subject: ${subject}`,
    `X-Gmail-Labels: ${labels}`,
    more || "Content-Type: text/plain; charset=utf-8",
    "",
    body,
    "",
  ].join("\n");
async function open(query?: string) {
  const pod = createDemoPod({ root: "https://search.example/" });
  const client = new MailClient(pod.fetch, pod.root);
  const long = `${"Nothing to see here. ".repeat(30)}The invoice for the café is attached.`;
  await client.importMailbox(
    "imported",
    (async function* () {
      yield new TextEncoder().encode(
        [
          source("Garden", "2026-02-01", "Inbox,Unread", long),
          source("Rota", "2026-02-10", "Inbox", "Who brings the invoice?"),
          source("Prize", "2026-02-11", "Spam", "Your invoice is ready"),
        ].join("\n"),
      );
    })(),
  );
  const session: PodSession = {
    mode: "demo",
    webId: `${pod.root}profile/card#me`,
    displayName: "Reader",
    storageUrl: pod.root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  if (query !== undefined) address.go(`/mail/search?q=${encodeURIComponent(query)}`);
  const view = await mount(h(MailProvider, { session, children: h(SearchPage) }));
  const settled = () =>
    act(() =>
      vi.waitFor(() => {
        if (view.host.querySelector('.suite-loading, [aria-busy="true"], [data-loading]'))
          throw new Error("Still loading");
        if (!view.host.querySelector("tr[data-thread], .mail-empty")) throw new Error("No list");
      }),
    );
  await settled();
  const control = (name: string) =>
    [...view.host.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLElement;
  return {
    view,
    settled,
    control,
    text: () => view.host.textContent ?? "",
    subjects: () =>
      [...view.host.querySelectorAll("tr[data-thread] a")].map((a) => a.textContent ?? ""),
    async press(name: string) {
      await click(control(name));
      await settled();
    },
    async type(label: string, value: string) {
      const id = [...view.host.querySelectorAll("label")].find(
        (l) => l.textContent === label,
      )?.htmlFor;
      const input = document.getElementById(id as string) as HTMLInputElement;
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await key(input, "Enter");
      await settled();
    },
  };
}
const query = () => new URLSearchParams(address.now().split("?")[1]).get("q");

it("finds a word deep in a message and shows the words around it", async () => {
  const page = await open("CAFE");
  expect(page.subjects()).toHaveLength(1);
  expect(page.text()).toContain("The invoice for the café is attached.");
  expect(page.text()).toContain("Results for “CAFE”.");
  await page.view.unmount();
});

it("narrows a search with the filters, which work with the keyboard and say when they are on", async () => {
  const page = await open("invoice");
  expect(page.subjects()).toHaveLength(2);
  expect(page.text()).toContain("2 results");
  expect(page.control("Unread").getAttribute("aria-pressed")).toBe("false");
  await page.press("Unread");
  expect(query()).toBe("invoice is:unread");
  expect(page.control("Unread").getAttribute("aria-pressed")).toBe("true");
  expect(page.subjects()).toHaveLength(1);
  // The words stay as they were typed; the filter shows as the pressed chip.
  expect(page.text()).toContain("Results for “invoice”.");
  await page.press("Has attachment");
  expect(page.text()).toContain("No results for ‘invoice’");
  expect(page.text()).toContain("clear a filter");
  await page.press("Clear");
  expect(query()).toBe("invoice");
  expect(page.subjects()).toHaveLength(2);
  await page.view.unmount();
});

it("searches a range of days, the last one included", async () => {
  const page = await open("invoice");
  expect(page.view.host.querySelector('input[type="date"]')).toBeNull();
  await page.press("Dates");
  // Opening the dates looks for nothing yet.
  expect(query()).toBe("invoice");
  await page.type("From", "2026-02-02");
  expect(query()).toBe("invoice after:2026-02-02");
  await page.type("Until", "2026-02-10");
  expect(query()).toBe("invoice after:2026-02-02 before:2026-02-11");
  expect(page.subjects()).toHaveLength(1);
  expect(page.text()).toContain("Rota");
  await page.press("Dates");
  expect(query()).toBe("invoice");
  expect(page.view.host.querySelector('input[type="date"]')).toBeNull();
  await page.view.unmount();
});

it("waits for something to look for, and takes filters without words", async () => {
  const page = await open();
  expect(page.text()).toContain("What are you looking for?");
  expect(page.subjects()).toHaveLength(0);
  await page.press("Has attachment");
  expect(page.text()).toContain("No mail fits these filters");
  await page.view.unmount();
});

it("answers anything that is typed with results or with none, never with an error", async () => {
  const page = await open('unknown:operator "(');
  expect(page.text()).toContain(`No results for ‘unknown:operator "(’`);
  expect(page.view.host.querySelector('[role="alert"]')).toBeNull();
  await page.view.unmount();
});
