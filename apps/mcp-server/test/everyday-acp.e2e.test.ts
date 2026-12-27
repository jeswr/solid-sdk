// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * The everyday tools on a pod whose access is managed by ACP, over a real Community Solid Server:
 * private things are saved, and the person is asked first where somebody else could see them.
 */
import { randomUUID } from "node:crypto";
import {
  createFetchPodPort,
  readSharedContext,
  setupSharedContext,
  sharedContextUrl,
} from "@jeswr/solid-mcp";
import { DataFactory, Store, Writer } from "n3";
import { afterEach, describe, expect, it } from "vitest";
import { type Account, anonymous, assistant, notesApp, tasksApp } from "./apps.js";
import { cssAccount, startCss } from "./css.js";

let stopCss: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stopCss?.();
  stopCss = undefined;
});

const ACP = "http://www.w3.org/ns/solid/acp#";
const { namedNode } = DataFactory;

/** Let `who` read a folder and everything in it, beside what its rules above already allow. */
async function share(account: Account, folder: string, who: string) {
  const url = `${account.podRoot}${folder}`;
  const node = (name: string) => namedNode(`${url}.acr#${name}`);
  const store = new Store();
  const add = (subject: string, predicate: string, object: ReturnType<typeof namedNode>) =>
    store.addQuad(node(subject), namedNode(predicate), object);
  add("root", `${ACP}resource`, namedNode(url));
  add("root", `${ACP}accessControl`, node("reader"));
  add("root", `${ACP}memberAccessControl`, node("reader"));
  add("reader", `${ACP}apply`, node("read"));
  add("read", `${ACP}allow`, namedNode("http://www.w3.org/ns/auth/acl#Read"));
  add("read", `${ACP}anyOf`, node("who"));
  add("who", `${ACP}agent`, namedNode(who));
  const body = await new Promise<string>((resolve, reject) => {
    const writer = new Writer();
    writer.addQuads([...store]);
    writer.end((error, text) => (error ? reject(error) : resolve(text)));
  });
  const response = await account.fetcher(`${url}.acr`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body,
  });
  expect(response.ok, `sharing ${folder}: ${response.status}`).toBe(true);
}

const day = { date: "2027-07-01", timeZone: "Europe/London" };

describe("on a pod with ACP", () => {
  it("sets up private shared context once, without changing the pod's access rules", async () => {
    stopCss = (await startCss("acp")).stop;
    const account = await cssAccount();
    // CSS gives the pod's front page a public reader. The Tasks app creates the
    // private index, so setup can use it without assuming control of the root.
    await tasksApp(account).bootstrapInbox();
    const { podRoot, webId } = account;
    const writes: string[] = [];
    const port = createFetchPodPort({
      podRoot,
      webId,
      readOnly: false,
      fetch: (input, init) => {
        const request = new Request(input, init);
        if (!["HEAD", "GET"].includes(request.method)) writes.push(request.url);
        return account.fetcher(request);
      },
      publicFetch: (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).origin !== new URL(podRoot).origin)
          throw new Error("Anonymous check escaped local CSS");
        return fetch(request, { redirect: "manual" });
      },
    });
    const url = sharedContextUrl(podRoot);
    const initialText = "Use short dates.";
    expect(await setupSharedContext(port, { webId, initialText })).toEqual({
      status: "created",
      url,
      registered: true,
    });
    await anonymous(account, url);
    expect(await readSharedContext(port)).toMatchObject({
      status: "ok",
      url,
      text: initialText,
      aclVerified: true,
    });
    expect(writes).toContain(url);
    expect(writes.filter((path) => path.endsWith(".acr") || path.endsWith(".acl"))).toEqual([]);
    writes.length = 0;
    expect(await setupSharedContext(port, { webId })).toMatchObject({ status: "already_exists" });
    expect(writes).toEqual([]);
  });

  it("adds, changes, moves and removes what is private, and asks before a shared place", async () => {
    stopCss = (await startCss("acp")).stop;
    const account = await cssAccount();
    const friend = await cssAccount();
    const { call, refuse } = await assistant(account);

    const { added: event } = await call("calendar_add", { title: "Lunch", ...day });
    const { added: task } = await call("tasks_add", { title: "Call Sam", due: "2027-02-01" });
    const { added: note } = await call("notes_add", { title: "Packing", text: "Map" });
    const { bookmark } = await call("bookmarks_add", { url: "https://example.org/a" });
    const { added: contact } = await call("contacts_add", { name: "Carol Example" });
    for (const { id } of [event, task, note, bookmark, contact]) await anonymous(account, id);

    const [stored] = await notesApp(account).list("active");
    expect(stored).toMatchObject({ title: "Packing" });
    expect((await tasksApp(account).listProjects()).length).toBe(1);

    await call("tasks_update", { id: task.id, done: true });
    await call("notes_update", { id: note.id, append: "Socks" });
    expect((await call("notes_read", { id: note.id })).text).toContain("Socks");
    await call("item_remove", { type: "note", id: note.id, title: "Packing" });
    expect((await call("notes_search", { query: "packing" })).results).toEqual([]);

    await share(account, "notes/", friend.webId);
    const secret = { title: `Surprise ${randomUUID()}`, text: "Do not tell" };
    expect(await refuse("notes_add", secret)).toMatch(/Other people can see .*nothing was saved/);
    expect((await call("notes_search", { query: secret.title })).results).toEqual([]);
    await call("notes_add", { title: "For us both", allowShared: true });
    expect((await call("notes_search", { query: "both" })).results).toHaveLength(1);
  });

  it("asks first while the server's own front page passes everybody's access down", async () => {
    stopCss = (await startCss("acp-open")).stop;
    const account = await cssAccount();
    const { refuse } = await assistant(account);
    expect(await refuse("notes_add", { title: "Mine" })).toMatch(
      /Other people can see .*nothing was saved/,
    );
    expect((await account.fetcher(`${account.podRoot}notes/`)).status).toBe(404);
  });
});
