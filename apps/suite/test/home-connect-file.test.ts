// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GOODREADS_CSV,
  NETFLIX_CSV,
  TAKEOUT_VCF,
  zipOf,
} from "../../../packages/pod-connectors/test/export-samples";
import { demoResources } from "../src/apps/home/lib/connect/connection-state";
import { takePendingFile } from "../src/apps/home/lib/connect/pending-file";
import { createConnectorPreferences } from "../src/apps/home/state/connectors";
import { allTransactions } from "../src/apps/money/lib/data/ledger";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { act, click, h, mount } from "./drive-ui-dom";

let session: { webId: string; storageUrl: string; fetch: typeof fetch; mode: "demo" | "solid" };
const push = vi.fn();
const service = vi.hoisted(() => ({ fetch: undefined as typeof fetch | undefined }));

vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => session }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push }),
}));
vi.mock("../src/apps/home/components/connect/oauth-login", async (original) => ({
  ...(await original<object>()),
  sourceFetch: (...args: Parameters<typeof fetch>) => service.fetch?.(...args),
}));

import { ConnectCatalogue } from "../src/apps/home/components/connect/catalogue";
import { ConnectFlow } from "../src/apps/home/components/connect/flow";
import { githubToken, NEW_TOKEN_URL } from "../src/apps/home/components/connect/github-token";

beforeEach(async () => {
  localStorage.clear();
  push.mockClear();
  takePendingFile("none");
  service.fetch = undefined;
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.parse("2026-11-01T12:00:00Z")),
  });
  session = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: pod.fetch, mode: "demo" };
});
afterEach(() => vi.restoreAllMocks());

const heading = (host: HTMLElement) => host.querySelector(".hm-connect-result h2")?.textContent;
const headingBecomes = (host: HTMLElement, text: string | RegExp) =>
  vi.waitFor(async () => {
    await act(() => {});
    expect(heading(host)).toMatch(text);
  });
function button(host: HTMLElement, label: string) {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!found) throw new Error(`Missing ${label} button in ${host.textContent}`);
  return found;
}
async function choose(host: HTMLElement, ...files: File[]) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Missing file picker");
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
}
async function drop(host: HTMLElement, ...files: File[]) {
  const area = host.querySelector(".hm-connect-drop");
  if (!area) throw new Error("Missing drop area");
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  await act(() => area.dispatchEvent(event));
  // A browser that is not stopped opens the dropped file instead of the page.
  expect(event.defaultPrevented).toBe(true);
}
async function set(control: HTMLInputElement | HTMLSelectElement | null, value: string) {
  if (!control) throw new Error("Missing control");
  const proto = Object.getPrototypeOf(control);
  await act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(control, value);
    const kind = control.tagName === "SELECT" ? "change" : "input";
    control.dispatchEvent(new Event(kind, { bubbles: true }));
  });
}
const file = (name: string, content: string | Uint8Array) => new File([content as BlobPart], name);
const connection = (id: string) => createConnectorPreferences(localStorage).read(DEMO_WEBID)[id];

describe("dropping a file on Connect", () => {
  it("goes by what is in the file, not its name, and adds nothing until told to", async () => {
    const writes = vi.fn();
    const real = session.fetch;
    session.fetch = (async (input, init) => {
      if (init?.method && !["GET", "HEAD"].includes(init.method)) writes(String(input));
      return real(input, init);
    }) as typeof fetch;
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, file("goodreads_library_export.csv", NETFLIX_CSV));
    await headingBecomes(host, /^This looks like .*Netflix/);
    expect(document.activeElement?.textContent).toBe(heading(host));
    expect(host.querySelector(".hm-connect-facts")?.textContent).toContain("Media");
    expect(writes).not.toHaveBeenCalled();
    await click(button(host, "Add to my pod"));
    expect(push).toHaveBeenCalledWith("/connect/netflix");

    // The service's page carries on without asking again.
    const flow = await mount(h(ConnectFlow, { service: "netflix" }));
    await headingBecomes(flow.host, /^Added \d+ items to Media$/);
    expect(writes).toHaveBeenCalled();
  });

  it("asks which part of a download to add first", async () => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(
      host,
      file("downloads.zip", zipOf({ "netflix.csv": NETFLIX_CSV, "books.csv": GOODREADS_CSV })),
    );
    await headingBecomes(host, "This file has more than one thing in it");
    const options = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(options.length).toBe(2);
    expect(host.textContent).not.toContain("Add to my pod");
    await click(options[0] as Element);
    await click(button(host, "Add to my pod"));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("lets a person name the service, and says so when they are wrong", async () => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, file("notes.txt", "a shopping list\nbread\n"));
    await headingBecomes(host, "Where is this file from?");
    await set(host.querySelector("select"), "goodreads");
    expect(heading(host)).toBe("Add this as Goodreads");
    await click(button(host, "Add to my pod"));
    expect(push).toHaveBeenCalledWith("/connect/goodreads");
    const flow = await mount(h(ConnectFlow, { service: "goodreads" }));
    await headingBecomes(flow.host, "Goodreads sync didn't finish");
    expect(flow.host.textContent).toContain("No importable records were found in that file.");
    expect(connection("goodreads")?.resourceUrls ?? []).toEqual([]);
  });

  it.each([
    ["an empty file", () => [file("a.csv", "")], "This file can't be added", "empty"],
    [
      "a PDF",
      () => [file("statement.csv", "%PDF-1.7\n%âãÏÓ\n1 0 obj")],
      "This file can't be added",
      "PDF",
    ],
    [
      "two files",
      () => [file("a.csv", NETFLIX_CSV), file("b.csv", NETFLIX_CSV)],
      "Add one file at a time",
      "Choose the first file",
    ],
    [
      "a folder",
      () => [
        Object.assign(file("folder", "x"), {
          slice: () => ({ arrayBuffer: () => Promise.reject(new Error("NotReadable")) }),
          stream: () => {
            throw new Error("NotReadable");
          },
        }),
      ],
      "We couldn't open this file",
      "folder",
    ],
  ])("answers %s helpfully, and offers the drop area again", async (_n, files, title, words) => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, ...files());
    await headingBecomes(host, title);
    expect(host.querySelector(".hm-connect-result")?.textContent).toContain(words);
    expect(host.textContent).not.toContain("Add to my pod");
    const close = [...host.querySelectorAll(".hm-connect-result button")].at(-1);
    await click(close as Element);
    expect(host.querySelector(".hm-connect-drop")).not.toBeNull();
  });

  it("points contacts at Contacts", async () => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, file("contacts.vcf", TAKEOUT_VCF));
    await headingBecomes(host, "This looks like contacts");
    expect(host.querySelector(".hm-connect-actions a")?.getAttribute("href")).toBe(
      "/contacts/import",
    );
  });

  it("moves a file added on the wrong service's page to the right one", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "goodreads" }));
    await choose(host, file("export.csv", NETFLIX_CSV));
    await headingBecomes(host, /Netflix/);
    await click(button(host, "Add as Netflix"));
    expect(push).toHaveBeenCalledWith("/connect/netflix");
    expect(connection("goodreads")).toBeUndefined();
  });
});

describe("adding a bank statement", () => {
  it("asks for what the file does not say, then Money has the transactions", async () => {
    const before = (await allTransactions(session)).length;
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file("statement.csv", "Date,Description,Amount\n2026-01-02,Tea,-3.20\n2026-01-03,Pay,10\n"),
    );
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector("form")).not.toBeNull();
    });
    await click(button(host, "Add 2 transactions"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose a currency.");
    expect((await allTransactions(session)).length).toBe(before);
    await set(host.querySelector('select[id$="-currency"]'), "GBP");
    await set(host.querySelector('input[id$="-name"]'), "Tea money");
    await click(button(host, "Add 2 transactions"));
    await headingBecomes(host, "Added 2 items to Money");
    expect((await allTransactions(session)).length).toBe(before + 2);
  });
  it("explains one that cannot be read, and lets the person say which bank", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file("TransactionHistory.csv", '01/07/2026,"Shop","-1.00"\n02/07/2026,Pay,20.00\n'),
    );
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector('select[id$="-bank"]')).not.toBeNull();
    });
    await set(host.querySelector('select[id$="-bank"]'), "hsbc-uk");
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.textContent).toContain("Add 2 transactions");
    });
  });
});

describe("GitHub with an access key", () => {
  const Token = `github_pat_${"a1B2".repeat(10)}`;
  const field = (host: HTMLElement) =>
    host.querySelector<HTMLInputElement>('input[type="password"]') as HTMLInputElement;
  async function submit(host: HTMLElement, value: string) {
    field(host).value = value;
    await act(() =>
      field(host).form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  }
  it("knows a key from anything else a person might paste", () => {
    expect(githubToken(` ${Token}\n`)).toBe(Token);
    expect(githubToken(`ghp_${"a".repeat(36)}`)).toBeDefined();
    for (const other of [
      "",
      "my password",
      "sk-live-abcdefghijklmnop",
      `${Token}\r\nX-Evil: 1`,
      `${Token} ${Token}`,
    ])
      expect(githubToken(other)).toBeUndefined();
  });
  it("links to a key that can only read and that ends", () => {
    const url = new URL(NEW_TOKEN_URL);
    expect(url.origin).toBe("https://github.com");
    expect(url.searchParams.get("expires_in")).toBe("30");
    expect([...url.searchParams.values()]).not.toContain("write");
  });
  it("sends nothing when what was pasted is not a key", async () => {
    service.fetch = vi.fn();
    const { host } = await mount(h(ConnectFlow, { service: "github" }));
    await submit(host, "my password");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("isn't a GitHub");
    expect(document.activeElement).toBe(field(host));
    expect(service.fetch).not.toHaveBeenCalled();
  });
  it("sends the key only to GitHub, and leaves it nowhere", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    service.fetch = (async (input, init) => {
      const request = new Request(input, init);
      calls.push({ url: request.url, auth: request.headers.get("authorization") });
      const { pathname } = new URL(request.url);
      if (pathname === "/user")
        return Response.json({ login: "example", id: 1, html_url: "https://github.com/example" });
      if (pathname === "/user/repos")
        return Response.json(
          [
            {
              id: 5,
              name: "garden",
              full_name: "example/garden",
              html_url: "https://github.com/example/garden",
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-02T00:00:00Z",
              pushed_at: "2026-01-02T00:00:00Z",
              topics: [],
            },
          ],
          // A hostile or compromised answer must not carry the key somewhere else.
          { headers: { link: '<https://evil.example/user/repos?page=2>; rel="next"' } },
        );
      return Response.json([]);
    }) as typeof fetch;
    const bodies: string[] = [];
    const real = session.fetch;
    session.fetch = (async (input, init) => {
      const request = new Request(input, init);
      bodies.push(
        `${request.url} ${JSON.stringify([...request.headers])} ${await request.clone().text()}`,
      );
      return real(input, init);
    }) as typeof fetch;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { host } = await mount(h(ConnectFlow, { service: "github" }));
    await submit(host, Token);
    await headingBecomes(host, /^(Added|GitHub sync)/);
    expect(calls.length).toBeGreaterThan(0);
    for (const { url, auth } of calls) {
      expect(new URL(url).origin).toBe("https://api.github.com");
      expect(auth?.toLowerCase()).toBe(`bearer ${Token}`.toLowerCase());
    }
    const kept = [
      JSON.stringify({ ...localStorage }),
      JSON.stringify({ ...sessionStorage }),
      document.documentElement.outerHTML,
      ...[...host.querySelectorAll("input")].map(({ value }) => value),
      JSON.stringify(log.mock.calls),
      ...bodies,
    ].join("\n");
    expect(kept).not.toContain(Token);
  });
  it("explains a key that GitHub refuses", async () => {
    service.fetch = (async () =>
      Response.json({ message: "Bad credentials" }, { status: 401 })) as typeof fetch;
    const { host } = await mount(h(ConnectFlow, { service: "github" }));
    await submit(host, Token);
    await headingBecomes(host, "GitHub sync didn't finish");
    expect(host.querySelector(".hm-connect-result")?.textContent).toContain("GitHub didn't accept");
    await click(button(host, "Try again"));
    expect(field(host).value).toBe("");
  });
});

describe("sample data", () => {
  it("is never added to a real account by one click", async () => {
    session = { ...session, mode: "solid" };
    const { host } = await mount(h(ConnectFlow, { service: "discord" }));
    expect(button(host, "Add sample data").disabled).toBe(true);
    await click(host.querySelector(".hm-connect-check input") as Element);
    expect(button(host, "Add sample data").disabled).toBe(false);
  });
  it("goes again in one click, except what the person has changed since", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "discord" }));
    await click(button(host, "Add sample data"));
    await headingBecomes(host, /^Added/);
    const record = connection("discord");
    const urls = record ? demoResources(record) : [];
    expect(urls.length).toBeGreaterThan(0);
    const [changed] = urls as [string];
    const current = await session.fetch(changed);
    const edited = await session.fetch(changed, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": current.headers.get("etag") ?? "" },
      body: `${await current.text()}\n<${changed}#mine> a <https://schema.org/Note> .\n`,
    });
    expect(edited.ok).toBe(true);
    await click(button(host, "Sync again"));
    await click(button(host, "Remove sample data"));
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector(".hm-connect-sample")?.textContent).toMatch(/kept, because/);
    });
    expect((await session.fetch(changed)).status).toBe(200);
    for (const url of urls.slice(1)) expect((await session.fetch(url)).status).toBe(404);
  });
  it("says when it could not be removed, and can be tried again", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "discord" }));
    await click(button(host, "Add sample data"));
    await headingBecomes(host, /^Added/);
    await click(button(host, "Sync again"));
    const real = session.fetch;
    session.fetch = (async (input, init) => {
      if (init?.method === "DELETE") throw new TypeError("offline");
      return real(input, init);
    }) as typeof fetch;
    await click(button(host, "Remove sample data"));
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector(".hm-connect-sample")?.textContent).toContain(
        "couldn't be removed",
      );
    });
    session.fetch = real;
    await click(button(host, "Remove sample data"));
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector(".hm-connect-sample")?.textContent).toContain(
        "Sample data removed.",
      );
    });
  });
});
