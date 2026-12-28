// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GOODREADS_CSV,
  NETFLIX_CSV,
  REDDIT_SAVED_POSTS,
  REDDIT_SUBSCRIBED,
  STRAVA_CSV,
  TAKEOUT_VCF,
  zipOf,
} from "../../../packages/pod-connectors/test/export-samples";
import { demoResources } from "../src/apps/home/lib/connect/connection-state";
import { setPendingFile, takePendingFile } from "../src/apps/home/lib/connect/pending-file";
import { statementAccounts } from "../src/apps/home/lib/connect/statement";
import { createConnectorPreferences } from "../src/apps/home/state/connectors";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { allTransactions } from "../src/apps/money/lib/data/ledger";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { useHandedFile } from "../src/lib/handed-file";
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
const contents = (host: HTMLElement) => host.querySelector(".hm-connect-contents")?.textContent;
const contentsBecome = (host: HTMLElement, text: string | RegExp) =>
  vi.waitFor(async () => {
    await act(() => {});
    expect(contents(host)).toMatch(text);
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
    // A title and a date could be anybody's list, so this one is a question.
    await headingBecomes(host, "Is this your Netflix viewing history?");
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

  it("says what is in the file before any of it is added", async () => {
    const writes = vi.fn();
    const real = session.fetch;
    session.fetch = (async (input, init) => {
      writes(String(input));
      return real(input, init);
    }) as typeof fetch;
    const { host } = await mount(h(ConnectCatalogue));
    writes.mockClear();
    await drop(host, file("viewing.csv", NETFLIX_CSV));
    await contentsBecome(host, /^In this file2 titles you watched \(.*2026\): “Harbour Lights/);
    expect(writes).not.toHaveBeenCalled();
  });

  it("counts again for another choice, and never shows the count of the last one", async () => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(
      host,
      file("downloads.zip", zipOf({ "netflix.csv": NETFLIX_CSV, "books.csv": GOODREADS_CSV })),
    );
    await headingBecomes(host, "This file has more than one thing in it");
    expect(contents(host)).toBe("");
    const option = (value: string) =>
      [...host.querySelectorAll("label")].find(({ textContent }) => textContent === value)
        ?.firstElementChild as Element;
    // A small file may be counted before the click settles, so keep everything that was shown.
    let shown: (string | null | undefined)[] = [];
    const watch = new MutationObserver(() => shown.push(contents(host)));
    watch.observe(host, { childList: true, characterData: true, subtree: true });
    await click(option("Goodreads"));
    await contentsBecome(host, /1 book .*: “The Glass Orchard”/);
    expect(shown[0]).toBe("Counting what is in it…");
    shown = [];
    await click(option("Netflix"));
    await contentsBecome(host, /2 titles you watched/);
    watch.disconnect();
    expect(shown[0]).toBe("Counting what is in it…");
    expect(shown.join()).not.toContain("book");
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
    // Files of the first service come first, guess or not.
    await click(options[0] as Element);
    expect(heading(host)).toMatch(/Goodreads|Netflix/);
    await click(button(host, "Add to my pod"));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("lets a person name the service, and says so when they are wrong", async () => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, file("notes.txt", "a shopping list\nbread\n"));
    await headingBecomes(host, "Where is this file from?");
    await set(host.querySelector("select"), "goodreads");
    expect(heading(host)).toBe("Add this as Goodreads");
    await contentsBecome(host, "We found nothing in this file that can be added.");
    expect(host.textContent).not.toContain("Add to my pod");
    // Another service can be picked in the same list, as arrow keys do on their way down it.
    expect(host.querySelector("select")?.value).toBe("goodreads");
    await set(host.querySelector("select"), "netflix");
    expect(heading(host)).toBe("Add this as Netflix");
    await contentsBecome(host, "We found nothing in this file that can be added.");
  });

  it("ends an import that finds nothing in words, and records nothing", async () => {
    const list = file("notes.txt", "a shopping list\nbread\n");
    setPendingFile({ file: list, match: { adapterId: "goodreads" } });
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
    expect(host.textContent).toContain("It shows you what's inside first");
  });

  it("opens Contacts with the file, but not from a link opened in another tab", async () => {
    const received = vi.fn();
    function Contacts() {
      useHandedFile("contacts", true, received);
      return null;
    }
    const vcf = file("contacts.vcf", TAKEOUT_VCF);
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, vcf);
    await headingBecomes(host, "This looks like contacts");
    const link = host.querySelector(".hm-connect-actions a") as HTMLElement;
    link.addEventListener("click", (event) => event.preventDefault());
    const press = (ctrlKey: boolean) =>
      act(() =>
        link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey })),
      );
    await press(true);
    await (await mount(h(Contacts))).unmount();
    expect(received).not.toHaveBeenCalled();
    await press(false);
    await (await mount(h(Contacts))).unmount();
    expect(received.mock.calls).toEqual([[vcf]]);
  });

  it("says what to do with a file Contacts can't open as it is", async () => {
    const { host } = await mount(h(ConnectCatalogue));
    await drop(host, file("contacts.zip", await zipOf({ "contacts.vcf": TAKEOUT_VCF })));
    await headingBecomes(host, "This looks like contacts");
    expect(host.textContent).toContain("Unzip this file on your device first.");
    await click(button(host, "Cancel"));
    await drop(
      host,
      file("contacts.csv", "First Name,Last Name,E-mail 1 - Value\nA,B,a@b.example\n"),
    );
    await headingBecomes(host, "This looks like contacts");
    expect(host.textContent).toContain("Contacts reads vCard files, not CSV.");
  });

  it("moves a file added on the wrong service's page to the right one", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "goodreads" }));
    await choose(host, file("export.csv", NETFLIX_CSV));
    await headingBecomes(host, /Netflix/);
    expect(host.textContent).toContain("Add it only if it came from Netflix.");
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
    // Money starts at this month, so the link opens the days that were added.
    const link = host.querySelector<HTMLAnchorElement>(".hm-connect-actions a");
    expect(link?.textContent).toBe("Open Money");
    const [pathname, search] = String(link?.getAttribute("href")).split("?");
    expect(pathname).toBe("/money/transactions");
    const account = (await statementAccounts(session, "2026-12-24")).find(
      ({ label }) => label === "Tea money",
    );
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({
      period: "custom",
      from: "2026-01-02",
      to: "2026-01-03",
      account: account?.id,
    });
    // Chosen by mistake: one press takes it all back, and the file can be added again.
    await click(button(host, "Undo this import"));
    await headingBecomes(host, "Import undone");
    expect(host.textContent).toContain("2 transactions removed from Money.");
    expect(document.activeElement?.textContent).toBe("Import undone");
    expect((await allTransactions(session)).length).toBe(before);
  });
  it("shows which category each transaction gets, and which are guesses", async () => {
    await saveCategories(session, (current) => [
      ...current,
      { id: `${session.storageUrl}money/categories.ttl#rent-test`, label: "Tea shops" },
    ]);
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file("s.csv", "Date,Description,Amount\n2026-01-02,Tea shops,-3\n2026-01-03,Trent,1\n"),
    );
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector(".hm-connect-rows")).not.toBeNull();
    });
    expect(
      [...host.querySelectorAll(".hm-connect-rows td:nth-child(3)")].map(
        (cell) => cell.textContent,
      ),
    ).toEqual(["Tea shopsSuggested", "None"]);
    expect(host.textContent).toContain("1 transaction gets a category guessed from its text.");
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
  it("keeps projects a later key cannot see, and refuses another account's key", async () => {
    // GitHub says "not found" for both a deleted project and one the key may not see.
    const repo = (id: number, name: string) => ({
      id,
      name,
      full_name: `example/${name}`,
      html_url: `https://github.com/example/${name}`,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
      pushed_at: "2026-01-02T00:00:00Z",
      topics: [],
    });
    const answers = (login: string, repos: object[]) =>
      (async (input) => {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input));
        if (pathname === "/user")
          return Response.json({ login, id: 1, html_url: `https://github.com/${login}` });
        if (pathname === "/user/repos") return Response.json(repos);
        return Response.json({ message: "Not Found" }, { status: 404 });
      }) as typeof fetch;
    const { host } = await mount(h(ConnectFlow, { service: "github" }));
    const text = async () =>
      (
        await Promise.all(
          (connection("github")?.resourceUrls ?? []).map(async (url) =>
            (await session.fetch(url)).text(),
          ),
        )
      ).join();
    service.fetch = answers("example", [repo(5, "garden"), repo(6, "secret-shed")]);
    await submit(host, Token);
    await headingBecomes(host, /^Added/);
    await click(button(host, "Sync again"));
    service.fetch = answers("example", [repo(5, "garden")]);
    await submit(host, Token);
    await headingBecomes(host, "You already have all of this");
    expect(await text()).toContain("secret-shed");
    const before = await text();
    await click(button(host, "Sync again"));
    service.fetch = answers("somebody-else", [repo(9, "theirs")]);
    await submit(host, Token);
    await headingBecomes(host, "GitHub sync didn't finish");
    expect(host.textContent).toContain("somebody-else");
    expect(await text()).toBe(before);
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
  const put = async (url: string, change: (text: string) => string) => {
    const current = await session.fetch(url);
    const edited = await session.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": current.headers.get("etag") ?? "" },
      body: change(await current.text()),
    });
    expect(edited.ok).toBe(true);
  };
  const removal = (host: HTMLElement, text: RegExp | string) =>
    vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector(".hm-connect-sample")?.textContent).toMatch(text);
    });
  async function withSample(service: string) {
    const { host } = await mount(h(ConnectFlow, { service }));
    await click(button(host, "Add sample data"));
    await headingBecomes(host, /^Added/);
    const record = connection(service);
    const urls = record ? demoResources(record) : [];
    expect(urls.length).toBeGreaterThan(0);
    return { host, urls };
  }
  it("goes again in one click, except a file that holds something of the person's", async () => {
    const { host, urls } = await withSample("discord");
    const [changed] = urls as [string];
    await put(changed, (text) => `${text}\n<${changed}#mine> a <https://schema.org/Note> .\n`);
    await click(button(host, "Sync again"));
    await click(button(host, "Remove sample data"));
    await removal(host, /Everything that isn't an example stays/);
    for (const url of urls.slice(1)) expect((await session.fetch(url)).status).toBe(404);
    await click(button(host, "Remove the examples"));
    await removal(host, "Sample data removed.");
    const left = await session.fetch(changed);
    expect(left.status).toBe(200);
    const text = await left.text();
    expect(text).toContain("#mine");
    expect(text).not.toContain("wasAttributedTo");
  });
  /** A real import into a pod whose example was edited, up to the question about the examples. */
  async function besideEdited() {
    const { host, urls } = await withSample("strava");
    const [edited] = urls as [string];
    await put(edited, (text) => text.replace(/name "[^"]+"/, 'name "My own words"'));
    await click(button(host, "Add another file"));
    await choose(host, file("activities.csv", STRAVA_CSV));
    await headingBecomes(host, "Remove the invented examples first?");
    expect(document.activeElement?.textContent).toBe(heading(host));
    const answers = [...host.querySelectorAll(".hm-connect-result .hm-connect-actions button")];
    expect(answers.map(({ textContent }) => textContent)).toEqual([
      "Remove the examples",
      "Keep the examples",
      "Cancel",
    ]);
    return { host, edited, text: async () => (await session.fetch(edited)).text() };
  }
  it("goes before real data is added when the person says so", async () => {
    const { host, text } = await besideEdited();
    expect(await text()).toContain("My own words");
    await click(button(host, "Remove the examples"));
    await headingBecomes(host, /^Added/);
    expect(await text()).not.toContain("My own words");
    expect(
      demoResources(connection("strava") as NonNullable<ReturnType<typeof connection>>),
    ).toEqual([]);
  });
  it("can be kept beside real data, and removed later without it", async () => {
    // The two used to be mixed without a word, and the examples could then never be removed.
    const { host, edited, text } = await besideEdited();
    await click(button(host, "Keep the examples"));
    await headingBecomes(host, /^Added/);
    const mixed = await text();
    expect(mixed).toContain("My own words");
    expect(connection("strava")).toMatchObject({
      resourceUrls: expect.arrayContaining([edited]),
      demoResourceUrls: expect.arrayContaining([edited]),
    });
    await click(button(host, "Add another file"));
    await click(button(host, "Remove sample data"));
    await removal(host, /Everything that isn't an example stays/);
    await click(button(host, "Remove the examples"));
    await removal(host, "Sample data removed.");
    const left = await text();
    expect(left).not.toContain("My own words");
    expect(left).toContain("strava.com/activities");
    expect(connection("strava")?.demoResourceUrls).toEqual([]);
  });
  it("asks before it removes a sample that the person has edited", async () => {
    // An edit to an example used to vanish with it.
    const { host, urls } = await withSample("strava");
    const [edited] = urls as [string];
    await put(edited, (text) => text.replace(/name "[^"]+"/, 'name "My own words"'));
    expect(await (await session.fetch(edited)).text()).toContain("My own words");
    await click(button(host, "Add another file"));
    await click(button(host, "Remove sample data"));
    await removal(host, /your own changes may be in there/);
    expect((await session.fetch(edited)).status).toBe(200);
    await click(button(host, "Keep it"));
    await removal(host, "Kept 1 file.");
    expect((await session.fetch(edited)).status).toBe(200);
    await click(button(host, "Remove sample data"));
    await removal(host, /your own changes may be in there/);
    await click(button(host, "Remove with the changes"));
    await removal(host, "Sample data removed.");
    expect((await session.fetch(edited)).status).toBe(404);
  });
  it("is known by its version on a pod that gives one only when a file is read", async () => {
    const real = session.fetch;
    session.fetch = (async (input, init) => {
      const response = await real(input, init);
      if (init?.method !== "PUT") return response;
      const headers = new Headers(response.headers);
      headers.delete("etag");
      return new Response(null, { status: response.status, headers });
    }) as typeof fetch;
    const { host, urls } = await withSample("discord");
    expect(Object.keys(connection("discord")?.demoVersions ?? {}).sort()).toEqual([...urls].sort());
    await click(button(host, "Sync again"));
    await click(button(host, "Remove sample data"));
    await removal(host, "Sample data removed.");
    for (const url of urls) expect((await session.fetch(url)).status).toBe(404);
  });
  it("is not offered beside the person's own data, and never replaces it", async () => {
    // Sample data used to replace a real import, and removing it then deleted the file.
    const own = await mount(h(ConnectFlow, { service: "strava" }));
    await choose(own.host, file("activities.csv", STRAVA_CSV));
    await headingBecomes(own.host, /^Added/);
    const urls = connection("strava")?.resourceUrls ?? [];
    expect(urls.length).toBeGreaterThan(0);
    const texts = () => Promise.all(urls.map(async (url) => (await session.fetch(url)).text()));
    const before = await texts();
    await click(button(own.host, "Add another file"));
    expect(own.host.textContent).not.toContain("Add sample data");
    // Another browser has no record of the import, so only the pod itself can tell.
    localStorage.clear();
    const { host } = await mount(h(ConnectFlow, { service: "strava" }));
    await click(button(host, "Add sample data"));
    await headingBecomes(host, "Sample data wasn't added");
    expect(host.textContent).toContain("You already have your own data from this service");
    expect(await texts()).toEqual(before);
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

describe("a second file", () => {
  const letterboxd = (...films: [string, string][]) =>
    file(
      "letterboxd.zip",
      zipOf({
        "watchlist.csv": `Date,Name,Year,Letterboxd URI\n${films
          .map(([name, uri]) => `2026-01-02,${name},2020,https://boxd.it/${uri}`)
          .join("\n")}\n`,
      }),
    );
  const stored = async () => {
    const urls = connection("letterboxd")?.resourceUrls ?? [];
    return (await Promise.all(urls.map(async (url) => (await session.fetch(url)).text()))).join();
  };
  async function twice() {
    const { host } = await mount(h(ConnectFlow, { service: "letterboxd" }));
    await choose(host, letterboxd(["Paper Lanterns", "aaaa"], ["Harbour", "bbbb"]));
    await headingBecomes(host, /^Added/);
    await click(button(host, "Add another file"));
    await choose(host, letterboxd(["Harbour", "bbbb"], ["Orchard", "cccc"]));
    // The first file's films used to go without a word.
    await headingBecomes(host, "Keep what you already have from Letterboxd?");
    expect(document.activeElement?.textContent).toBe(heading(host));
    expect(host.textContent).toContain(
      "Your pod has 1 item from Letterboxd that isn't in what you're adding now: “Paper Lanterns”.",
    );
    expect(await stored()).toContain("Paper Lanterns");
    return host;
  }
  it("is added beside what the first one brought", async () => {
    const host = await twice();
    await click(button(host, "Keep it"));
    await headingBecomes(host, /^Added/);
    const text = await stored();
    for (const film of ["Paper Lanterns", "Harbour", "Orchard"]) expect(text).toContain(film);
  });
  it("replaces it only when the person says so", async () => {
    const host = await twice();
    await click(button(host, "Remove 1 item"));
    await headingBecomes(host, /^Added/);
    const text = await stored();
    expect(text).not.toContain("Paper Lanterns");
    expect(text).toContain("Orchard");
  });
  it("changes nothing when it is cancelled", async () => {
    const host = await twice();
    await click(button(host, "Cancel"));
    await headingBecomes(host, "Last sync incomplete");
    const text = await stored();
    expect(text).toContain("Paper Lanterns");
    expect(text).not.toContain("Orchard");
  });
});

describe("a guess", () => {
  it("is asked about on the service's own page too, before anything is written", async () => {
    const writes = vi.fn();
    const real = session.fetch;
    session.fetch = (async (input, init) => {
      if (init?.method && !["GET", "HEAD"].includes(init.method)) writes(String(input));
      return real(input, init);
    }) as typeof fetch;
    const { host } = await mount(h(ConnectFlow, { service: "netflix" }));
    await choose(host, file("library-loans.csv", NETFLIX_CSV));
    await headingBecomes(host, "Is this your Netflix viewing history?");
    expect(writes).not.toHaveBeenCalled();
    await click(button(host, "Add to my pod"));
    await headingBecomes(host, /^Added \d+ items to Media$/);
  });
  it.each([
    ["links.csv", REDDIT_SAVED_POSTS, "Are these the posts you saved on Reddit?"],
    ["list.csv", REDDIT_SUBSCRIBED, "Are these the Reddit communities you joined?"],
  ])("about Reddit's %s names what else it could be", async (name, content, title) => {
    const { host } = await mount(h(ConnectFlow, { service: "reddit" }));
    await choose(host, file(name, content));
    await headingBecomes(host, title);
    expect(host.textContent).toContain("Reddit uses the same layout for");
  });
});

describe("a ZIP with several files", () => {
  it("adds every file of the service and names what it leaves out", async () => {
    const second = "Title,Date\nA second profile,10/25/2026\n";
    const { host } = await mount(h(ConnectFlow, { service: "netflix" }));
    await choose(
      host,
      file(
        "netflix.zip",
        zipOf({
          "NetflixViewingHistory.csv": NETFLIX_CSV,
          "kids/NetflixViewingHistory.csv": second,
          "cinema.csv": NETFLIX_CSV,
        }),
      ),
    );
    await headingBecomes(host, /^This looks like/);
    const facts = host.querySelector(".hm-connect-facts")?.textContent;
    expect(facts).toContain("NetflixViewingHistory.csv and NetflixViewingHistory.csv");
    expect(facts).toContain("cinema.csv. We can't tell what this list is.");
    await click(button(host, "Add to my pod"));
    await headingBecomes(host, /^Added \d+ items to Media$/);
    const text = await Promise.all(
      (connection("netflix")?.resourceUrls ?? []).map(async (url) =>
        (await session.fetch(url)).text(),
      ),
    );
    expect(text.join()).toContain("A second profile");
    expect(text.join()).toContain("Paper Lanterns");
  });
  it("names the files inside that are damaged or have a password", async () => {
    // They used to be left out without a word.
    const zip = zipOf({
      "NetflixViewingHistory.csv": NETFLIX_CSV,
      "kids/NetflixViewingHistory.csv": NETFLIX_CSV,
      "old/NetflixViewingHistory.csv": NETFLIX_CSV,
    });
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const headers = [...zip.keys()].filter(
      (at) => at + 4 <= zip.length && view.getUint32(at, true) === 0x02014b50,
    );
    const [, locked, damaged] = headers as [number, number, number];
    // The second says it is encrypted, and the third no longer matches its checksum.
    for (const at of [locked + 8, view.getUint32(locked + 42, true) + 6])
      view.setUint16(at, view.getUint16(at, true) | 1, true);
    const local = view.getUint32(damaged + 42, true);
    for (const at of [damaged + 16, local + 14])
      view.setUint32(at, (view.getUint32(at, true) ^ 1) >>> 0, true);
    const { host } = await mount(h(ConnectFlow, { service: "netflix" }));
    await choose(host, file("netflix.zip", zip));
    await headingBecomes(host, /^This looks like/);
    const facts = host.querySelector(".hm-connect-facts");
    expect(facts?.textContent).toContain("Files that are left out");
    expect(facts?.textContent).toContain("It has a password.");
    expect(facts?.textContent).toContain("It is damaged.");
  });
  it("says that it did not look at every file", async () => {
    const files: Record<string, string> = { "NetflixViewingHistory.csv": NETFLIX_CSV };
    for (let i = 0; i < 30; i++) files[`other/${i}.txt`] = "note";
    const { host } = await mount(h(ConnectFlow, { service: "netflix" }));
    await choose(host, file("all.zip", zipOf(files)));
    await headingBecomes(host, /^This looks like/);
    expect(host.textContent).toContain("We left out 7.");
  });
  it("adds the readable ones and names the one that is not", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "goodreads" }));
    const broken = GOODREADS_CSV.split("\n")[0] ?? "";
    await choose(host, file("books.zip", zipOf({ "a.csv": GOODREADS_CSV, "b.csv": broken })));
    await headingBecomes(host, /^Added \d+ items? to Media$/);
    expect(host.textContent).toContain("These files couldn't be added: b.csv.");
  });
  it("reads the statement inside, not the ZIP, and puts every month in one account", async () => {
    const before = (await allTransactions(session)).length;
    const month = (...rows: string[]) => `Date,Description,Amount,Currency\n${rows.join("\n")}\n`;
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file(
        "statements.zip",
        zipOf({
          "2026/january.csv": month("2026-01-13,Tea,-3.20,GBP"),
          "2026/february.csv": month("2026-02-13,Pay,10,GBP", "2026-02-13,Pay,10,GBP"),
          "2026/damaged.csv": "Date,Description,Amount\n",
        }),
      ),
    );
    await headingBecomes(host, "Your bank statements");
    await vi.waitFor(async () => {
      await act(() => {});
      expect(host.textContent).toContain("3 transactions in 2 files");
    });
    expect(host.textContent).toContain("damaged.csv couldn't be read, so it isn't included here.");
    const selects = [...host.querySelectorAll<HTMLSelectElement>('select[id$="-account"]')];
    expect(selects.map((select) => select.selectedOptions[0]?.textContent)).toEqual([
      "New account",
      "Same as february.csv",
    ]);
    await click(button(host, "Add 3 transactions"));
    await headingBecomes(host, "Added 3 items to Money");
    const rows = await allTransactions(session);
    expect(rows).toHaveLength(before + 3);
    const accounts = new Set(
      rows.filter(({ description }) => ["Tea", "Pay"].includes(description)).map((r) => r.account),
    );
    expect(accounts.size).toBe(1);
  });
});

describe("a statement from a bank we don't know", () => {
  it("joins the account of an earlier file once that one can be read", async () => {
    const month = (...rows: string[]) => `Date,Description,Amount,Currency\n${rows.join("\n")}\n`;
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file(
        "s.zip",
        zipOf({
          "a.csv": month("03/02/2026,Rent,-1,GBP"),
          "b.csv": month("13/01/2026,Tea,-1,GBP"),
          "c.csv": month("14/01/2026,Pay,1,GBP"),
        }),
      ),
    );
    const accounts = () =>
      [...host.querySelectorAll<HTMLSelectElement>('select[id$="-account"]')].map(
        (select) => select.selectedOptions[0]?.textContent,
      );
    const settles = (expected: string[]) =>
      vi.waitFor(async () => {
        await act(() => {});
        expect(accounts()).toEqual(expected);
      });
    await settles(["New account", "Same as b.csv"]);
    // What the person chose stays theirs.
    await set(host.querySelectorAll<HTMLSelectElement>('select[id$="-account"]')[1] ?? null, "new");
    await click(host.querySelector('input[type="radio"]') as Element);
    await settles(["New account", "Same as a.csv", "New account"]);
  });

  it("lets two accounts in one file go together", async () => {
    // Only another file's account could be picked, so one account read as two stayed two.
    const before = (await allTransactions(session)).length;
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file(
        "s.csv",
        "Account,Date,Description,Amount,Currency\n111,2026-01-13,Tea,-1,GBP\n222,2026-01-13,Tea,-1,GBP\n",
      ),
    );
    await ready(host);
    const second = host.querySelectorAll<HTMLSelectElement>('select[id$="-account"]')[1];
    const same = [...(second?.options ?? [])].find(({ textContent }) =>
      textContent?.startsWith("Same as"),
    );
    await set(second ?? null, same?.value ?? "missing");
    await click(button(host, "Add 2 transactions"));
    await headingBecomes(host, "Added 2 items to Money");
    const rows = await allTransactions(session);
    expect(rows).toHaveLength(before + 2);
    const tea = rows.filter(({ description }) => description === "Tea");
    expect(new Set(tea.map(({ account }) => account)).size).toBe(1);
  });

  const ready = (host: HTMLElement) =>
    vi.waitFor(async () => {
      await act(() => {});
      expect(host.querySelector("form")).not.toBeNull();
    });
  const cells = (host: HTMLElement) =>
    [...host.querySelectorAll(".hm-connect-rows tbody tr")].map((row) =>
      [...row.children].map(({ textContent }) => textContent),
    );
  const settles = (host: HTMLElement, expected: string[][]) =>
    vi.waitFor(async () => {
      await act(() => {});
      expect(cells(host)).toEqual(expected);
    });
  it("asks which way round the dates are, and shows what it read before saving", async () => {
    const before = (await allTransactions(session)).length;
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(
      host,
      file(
        "s.csv",
        "Date,Description,Amount,Currency\n03/04/2026,Tea,3.20 DR,GBP\n05/04/2026,No,1,GBP\n",
      ),
    );
    await ready(host);
    await click(button(host, "Add transactions"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose which dates are right.");
    expect(await allTransactions(session)).toHaveLength(before);
    const [dayFirst, monthFirst] = host.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    // The question can be far above the button on a phone.
    expect(document.activeElement).toBe(dayFirst);
    expect(dayFirst?.parentElement?.textContent).toBe(
      "03/04/2026 is 3 April 2026 and 05/04/2026 is 5 April 2026",
    );
    await click(monthFirst as Element);
    await settles(host, [
      ["4 March 2026", "Tea", "None", "−£3.20"],
      ["4 May 2026", "No", "None", "+£1.00"],
    ]);
    // The answer can be changed, and the signs turned round.
    await click(host.querySelectorAll('input[type="radio"]')[0] as Element);
    await settles(host, [
      ["3 April 2026", "Tea", "None", "−£3.20"],
      ["5 April 2026", "No", "None", "+£1.00"],
    ]);
    await click(host.querySelector("details .hm-connect-check input") as Element);
    await settles(host, [
      ["3 April 2026", "Tea", "None", "+£3.20"],
      ["5 April 2026", "No", "None", "−£1.00"],
    ]);
    await click(button(host, "Add 2 transactions"));
    await headingBecomes(host, "Added 2 items to Money");
    const saved = (await allTransactions(session)).filter(
      ({ description }) => description === "Tea",
    );
    expect(saved.map(({ postingTime, amount }) => [postingTime, amount])).toEqual([
      ["2026-04-03", "3.2"],
    ]);
  });
  it("asks what a point means, and counts the rows it leaves out", async () => {
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(host, file("s.csv", "Date,Amount\n2026-04-13,1.234\n2026-02-31,5\n"));
    await ready(host);
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((radio) => radio.parentElement?.textContent)).toEqual([
      "“1.234” is 1.234",
      "“1.234” is 1,234.00",
    ]);
    await click(radios[1] as Element);
    await settles(host, [["13 April 2026", "Transaction", "None", "+1,234.00"]]);
    expect(host.textContent).toContain("1 row without a readable date and amount");
  });
  it("says which account already has a statement, and adds it to another when told to", async () => {
    const text = "Date,Description,Amount,Currency\n2026-04-13,Tea,-3.20,GBP\n";
    const first = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(first.host, file("s.csv", text));
    await ready(first.host);
    await set(first.host.querySelector('input[id$="-name"]'), "Joint");
    await click(button(first.host, "Add 1 transaction"));
    await headingBecomes(first.host, "Added 1 item to Money");
    const { host } = await mount(h(ConnectFlow, { service: "bank-statements" }));
    await choose(host, file("again.csv", text));
    await ready(host);
    const account = host.querySelector<HTMLSelectElement>('select[id$="-account"]');
    expect(account?.selectedOptions[0]?.textContent).toBe("Joint (GBP)");
    expect(host.textContent).toContain("This statement is already in Joint. Choose another");
    await set(account, "new");
    expect(host.textContent).toContain("It will be added here as well");
    await click(button(host, "Add 1 transaction"));
    await headingBecomes(host, "Added 1 item to Money");
  });
});
