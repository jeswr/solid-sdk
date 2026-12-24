// AUTHORED-BY Claude Opus 5.6

import { type ComponentProps, type ReactNode, useSyncExternalStore } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { MailClient } from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, key, mount } from "./drive-ui-dom";
import { shellTestAccounts } from "./shell-test-accounts";

const page = vi.hoisted(() => {
  let url = "/mail/inbox";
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
    session: undefined as PodSession | undefined,
    accounts: undefined as unknown,
  };
});
vi.mock("next/navigation", () => {
  const now = () =>
    new URL(useSyncExternalStore(page.subscribe, page.now), "https://suite.example");
  return {
    useRouter: () => page.router,
    usePathname: () => now().pathname,
    useSearchParams: () => now().searchParams,
    useParams: () => ({}),
  };
});
vi.mock("next/link", () => ({
  default: ({ prefetch: _, ...props }: ComponentProps<"a"> & { prefetch?: unknown }) =>
    h("a", props),
}));
vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }),
}));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: page.session }),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => page.accounts }));
/** The shell's header and content, without the parts that have nothing to do with searching. */
vi.mock("../src/shell/app-frame-loaders", () => ({
  LazyShell: ({ search, children }: { search: ReactNode; children: ReactNode }) =>
    h("div", null, h("header", null, search), h("main", null, children)),
  LazyGuard: () => null,
}));

import { ChatApp } from "../src/apps/chat/components/chat-app";
import { ConversationsPage } from "../src/apps/chat/components/conversation-list";
import { MailApp } from "../src/apps/mail/components/mail-app";
import { ShellSearchProvider } from "../src/shell/search/search-context";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
let requests: string[];
function pod() {
  const made = createDemoPod({ root: ROOT });
  requests = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    requests.push(String(input));
    return made.fetch(input, init);
  };
  page.session = {
    mode: "demo",
    fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: made.subscribe,
  };
  page.accounts = { ...shellTestAccounts(), fetch };
  return made;
}
beforeEach(() => localStorage.clear());

async function open(app: ReactNode) {
  const view = await mount(h(ShellSearchProvider, null, app));
  const box = () => view.host.querySelector("input[data-global-search]") as HTMLInputElement;
  const matches = () =>
    [...view.host.querySelectorAll<HTMLAnchorElement>('ul[aria-label^="Matches in"] a')].map(
      (link) => ({
        text: [...link.querySelectorAll(".truncate")].map((part) => part.textContent).join(" | "),
        href: decodeURIComponent(link.getAttribute("href") as string),
        link,
      }),
    );
  return {
    view,
    box,
    matches,
    titles: () => matches().map(({ text }) => text),
    async type(text: string) {
      await act(() => {
        box().focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          box(),
          text,
        );
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    },
    ready: (test: () => boolean) =>
      act(() =>
        vi.waitFor(() => {
          if (!test()) throw new Error("Not there yet");
        }),
      ),
  };
}

const mail = (subject: string, from: string, day: number, labels = "Inbox") =>
  [
    "From a@example.org Thu Jan 01 00:00:00 2026",
    `Message-ID: <${day}@example.org>`,
    `From: ${from}`,
    "To: Alice <alice@example.org>",
    `Date: ${new Date(Date.UTC(2026, 1, day)).toUTCString()}`,
    `Subject: ${subject}`,
    `X-Gmail-Labels: ${labels}`,
    "",
    "Nothing about it here",
    "",
  ].join("\n");
async function openMail() {
  const made = pod();
  await new MailClient(made.fetch, ROOT).importMailbox(
    "imported",
    (async function* () {
      yield new TextEncoder().encode(
        [
          mail("Garden rota", "Noel Hart <noel@example.org>", 1),
          mail("Garden party", "Bea Lund <bea@example.org>", 3),
          mail("Lunch", "Noel Hart <noel@example.org>", 2),
          mail("Garden prize", "Win Big <win@example.org>", 4, "Spam"),
        ].join("\n"),
      );
    })(),
  );
  page.go("/mail/inbox");
  const app = await open(h(MailApp, null, h("p", null, "Inbox")));
  await app.ready(() => !!app.view.host.querySelector("header input"));
  return app;
}

it("lists matching conversations under Mail's box while someone types, the newest first", async () => {
  const { type, titles, matches, box } = await openMail();
  await type("gard");
  expect(titles()).toEqual(["Garden party | Mail · Bea Lund", "Garden rota | Mail · Noel Hart"]);
  expect(matches()[0]?.href).toMatch(/^\/mail\/t\//);
  // The same keys as in the other apps.
  await key(box(), "ArrowDown");
  expect(document.activeElement).toBe(matches()[0]?.link);
  await key(document.activeElement as Element, "Escape");
  expect(document.activeElement).toBe(box());
  expect(titles()).toEqual([]);
});

it("offers the people who wrote, to see only their mail, and asks the pod nothing per key", async () => {
  const { type, titles, matches, box } = await openMail();
  await type("no");
  const before = requests.length;
  await type("noel");
  expect(requests.slice(before)).toEqual([]);
  expect(titles()).toHaveLength(3);
  expect(titles()[0]).toBe("Noel Hart | Mail · All mail from them");
  expect(matches()[0]?.href).toBe('/mail/search?q=from:"Noel Hart"');
  // The page it leads to shows the filter in the box, to change or take out.
  await act(() => page.go(matches()[0]?.link.getAttribute("href") as string));
  expect(box().value).toBe('from:"Noel Hart"');
  await act(() => page.go("/mail/inbox"));
  expect(box().value).toBe("");
});

it("lists conversations and people by name before messages under Chat's box", async () => {
  const made = pod();
  const chat = new ChatClient(made.fetch, ROOT, ME);
  const bea = `${ROOT}people/bea#me`;
  await made.fetch(`${ROOT}people/bea`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#me> <http://xmlns.com/foaf/0.1/name> "Bea Lund".`,
  });
  const club = await chat.createRoom({ name: "Garden club", members: [bea] });
  const lunch = await chat.createRoom({ name: "Lunch", members: [bea] });
  await new ChatClient(made.fetch, ROOT, bea).send(club.url, "Bring gloves");
  await chat.send(lunch.url, "Is the garden open?");
  page.go("/chat");
  const { type, titles, matches, ready, view } = await open(h(ChatApp, null, h(ConversationsPage)));
  await ready(() => !!view.host.textContent?.includes("Bea: Bring gloves"));
  await type("gard");
  const before = requests.length;
  await type("garden");
  expect(requests.slice(before)).toEqual([]);
  expect(titles()).toEqual([
    "Garden club | Chat · Bring gloves",
    "Message: Is the garden open? | Chat · You in Lunch",
  ]);
  // Somebody in a room, but without a direct message yet.
  await type("bea");
  expect(titles()[0]).toMatch(/^Bea Lund \| Chat · In (Lunch|Garden club) and 1 more$/);
  expect(matches()[0]?.href).toBe(`/chat/new?with=${bea}`);
  await type("garden");
  expect(matches()[0]?.href).toMatch(/^\/chat\/r\/[^?]+$/);
  expect(matches()[1]?.href).toMatch(/^\/chat\/r\/[^?]+\?message=/);
});
