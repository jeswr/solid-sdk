// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { emptyScene } from "@jeswr/excalidraw-scene";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { newDeck } from "@jeswr/solid-slides";
import { createPodClient } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContactsController } from "../src/apps/contacts/state/controller";
import { createDocsStore } from "../src/apps/docs/lib/model/store";
import { MailClient, mailErrorMessage } from "../src/apps/mail/lib/client";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook/service";
import { connectSlides } from "../src/apps/slides/lib/data/connect";
import { openWhiteboards } from "../src/apps/whiteboard/lib/repository";
import { appFolder, appFolderFetch, type FolderApp } from "../src/lib/app-folder";
import { sealPending } from "../src/lib/private-container";
import { PrivateContainerError } from "../src/lib/private-container-error";
import { privateSettingsFetch } from "../src/lib/private-settings";
import type { PodSession } from "../src/lib/session/types";
import { pod as acpPod, alice, bob, giving, rootAcr, storage } from "./chat-acp-pod";
import { aclBody, OWNER, ROOT, wacPod } from "./drive-wac-pod";

vi.setConfig({ testTimeout: 60_000 });

/** When any test's pod was last asked something. */
let lastAsked = 0;
type Pod = Awaited<ReturnType<typeof wacPod>>;
/**
 * The pod as Community Solid Server answers for it: short ETags on access documents and, with
 * `evidence`, the headers that say it enforces them and where the storage is.
 */
function asServer(pod: Pod, evidence = true): typeof globalThis.fetch {
  const versions: string[] = [];
  return async (input, init) => {
    lastAsked = performance.now();
    const url = String(input);
    const request = new Headers(init?.headers);
    const match = /^"v(\d+)"$/.exec(request.get("if-match") ?? "");
    if (url.endsWith(".policy") && match) request.set("if-match", versions[Number(match[1])] ?? "");
    const response = await pod.fetch(input, { ...init, headers: request });
    const headers = new Headers(response.headers);
    if (url.endsWith(".policy")) {
      const version = headers.get("etag") ?? "";
      if (!versions.includes(version)) versions.push(version);
      headers.set("etag", `"v${versions.indexOf(version)}"`);
    } else if (evidence) {
      headers.set("wac-allow", 'user="read write append control"');
      headers.append(
        "link",
        `<${ROOT}.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
      );
      if (url === ROOT)
        headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
    }
    return new Response(response.body, { status: response.status, headers });
  };
}
/** A pod whose new folders are readable by everyone, unless something says otherwise. */
async function publicPod(evidence = true) {
  const pod = await wacPod();
  const card = `<${OWNER}> a <http://xmlns.com/foaf/0.1/Person>.`;
  await pod.pod.fetch(`${ROOT}profile`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: card,
  });
  const first = new Set([...pod.pod.snapshot().resources].map(([url]) => url));
  const server = asServer(pod, evidence);
  const session: PodSession = {
    mode: "solid",
    webId: OWNER,
    displayName: "Owner",
    storageUrl: ROOT,
    fetch: privateSettingsFetch({ webId: OWNER, storageUrl: ROOT }, server, server),
    publicFetch: server,
    subscribe: () => () => {},
  };
  return {
    ...pod,
    session,
    async folder(path: string, reader: boolean | string = true) {
      await pod.pod.fetch(ROOT + path, {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
      });
      pod.policies.set(`${ROOT + path}.policy`, await aclBody(ROOT + path, reader));
    },
    /** Every document saved since the pod opened, and which of it anyone can read. */
    async saved() {
      const urls = [...pod.pod.snapshot().resources]
        .map(([url]) => url)
        .filter((url) => !first.has(url));
      const open: string[] = [];
      for (const url of urls) if ((await pod.anonymous(url)).status === 200) open.push(url);
      return { urls, open };
    },
  };
}
const mbox = () =>
  (async function* () {
    yield new TextEncoder().encode(
      "From a\nMessage-ID: <x1@t>\nFrom: a@example.org\nTo: me@example.org\nSubject: Results\n\nBody\n\nFrom a\nMessage-ID: <x2@t>\nFrom: a@example.org\nSubject: More\n\nBody\n",
    );
  })();
const mail = (session: PodSession) =>
  new MailClient(appFolderFetch(session, "mail"), ROOT, OWNER, "solid");
const contacts = (session: PodSession, onError = vi.fn()) =>
  new ContactsController(
    appFolderFetch(session, "contacts"),
    ROOT,
    OWNER,
    onError,
    undefined,
    undefined,
    null,
    null,
    (folder) => appFolder(session, "contacts", folder).prepare(),
  );
const notes = (session: PodSession) =>
  createNotesStore({ fetch: appFolderFetch(session, "notes"), podRoot: ROOT, webId: OWNER });
/** Save something in each app through its own store. */
const SAVE: Record<Exclude<FolderApp, "chat">, (session: PodSession) => Promise<unknown>> = {
  mail: (session) => mail(session).importMailbox("me", mbox()),
  contacts: async (session) => {
    const controller = contacts(session);
    await controller.refresh();
    await controller.createBook();
  },
  notes: (session) => notes(session).create({ title: "PIN", body: "<p>1234</p>" }),
  docs: (session) =>
    createDocsStore({
      podRoot: ROOT,
      webId: OWNER,
      fetchImpl: appFolderFetch(session, "docs"),
    }).create({ title: "Will", body: "<p>x</p>", format: "text/html" }),
  sheets: (session) =>
    createWorkbookService({
      podRoot: ROOT,
      webId: OWNER,
      fetch: appFolderFetch(session, "sheets"),
    }).create({ title: "Salaries" }),
  slides: async (session) => {
    const decks = await connectSlides(session);
    await decks.initialise();
    await decks.uploadImage(new Blob(["x"], { type: "image/png" }), "a.png");
  },
  whiteboard: async (session) => {
    const boards = await openWhiteboards(session);
    await boards.create("Plan", emptyScene());
  },
};
const FOLDER: Record<string, string> = { whiteboard: "whiteboards/" };
const warning = vi.spyOn(toast, "warning");
const success = vi.spyOn(toast, "success");
/** Press a notice's button. */
const press = (button: unknown) => (button as { onClick(): void }).onClick();
const FOLDERS = [
  ...["mail/", "contacts/", "notes/", "docs/", "sheets/", "slides/", "whiteboards/", "chat/"],
  "settings/",
];
beforeEach(async () => {
  // The last test's app may still be checking its own pod, which had this same address.
  await vi.waitUntil(() => performance.now() - lastAsked > 100, { timeout: 10_000 });
  // Every test's pod has the same address, so what one left unsealed must not carry over.
  for (const folder of FOLDERS) sealPending(OWNER).clear(ROOT + folder);
  localStorage.clear();
  warning.mockClear();
  success.mockClear();
});

describe("an app's first save in a pod whose new folders are public", () => {
  it.each(Object.entries(SAVE))("%s creates its folder for the owner alone", async (app, save) => {
    const pod = await publicPod();
    await save(pod.session);
    const { urls, open } = await pod.saved();
    expect(urls.some((url) => url.startsWith(ROOT + (FOLDER[app] ?? `${app}/`)))).toBe(true);
    expect(open).toEqual([]);
    expect(warning).not.toHaveBeenCalled();
  });
  it.each([
    "mail",
    "contacts",
  ] as const)("%s saves nothing in a new folder that can't be confirmed as private", async (app) => {
    const pod = await publicPod(false);
    await expect(SAVE[app](pod.session)).rejects.toThrow(/could not confirm that your .* private/);
    expect((await pod.saved()).urls).toEqual([]);
  });
  // A presentation in someone else's pod is theirs: the person's own folder has no say in it.
  it("Slides saves to another person's presentation without looking at the own folder", async () => {
    const pod = await publicPod();
    await pod.folder("slides/");
    const own = await connectSlides(pod.session);
    await own.initialise();
    const mine = await own.create(newDeck("Shared plan"));
    let body = await (await pod.session.fetch(mine.url)).text();
    warning.mockClear();
    const theirs = mine.url.replace(ROOT, "https://bob.example/");
    body = body.replaceAll(mine.url, theirs);
    const requests: string[] = [];
    let version = 1;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? "GET";
      requests.push(`${method} ${url}`);
      if (!url.startsWith("https://bob.example/")) return pod.session.fetch(input, init);
      if (method === "PUT") {
        body = String(init?.body);
        version += 1;
      }
      return new Response(method === "GET" ? body : null, {
        headers: { "content-type": "text/turtle", etag: `"${version}"` },
      });
    };
    const decks = await connectSlides({ ...pod.session, fetch });
    const shared = await decks.read(theirs);
    requests.length = 0;
    await decks.save(shared, { ...shared.deck, name: "Bob's plan" });
    expect(requests).toContain(`PUT ${theirs}`);
    expect(requests.filter((request) => request.includes(ROOT))).toEqual([]);
    expect(warning).not.toHaveBeenCalled();
    // The person's own next save does look, and says that the folder is shared.
    await decks.save(await decks.read(mine.url), newDeck("Mine"));
    await vi.waitFor(() => expect(warning).toHaveBeenCalled());
  });
  it("Notes saves a note in a new folder that can't be confirmed as private, and says so", async () => {
    const pod = await publicPod(false);
    await SAVE.notes(pod.session);
    await SAVE.notes(pod.session);
    expect((await pod.saved()).open).toEqual([]);
    expect(warning).toHaveBeenCalledOnce();
    expect(warning.mock.calls[0]?.[0]).toMatch(/couldn't check who can read your Notes folder/);
  });
  it("seals a folder next time when the page closed before its access was set", async () => {
    const pod = await publicPod();
    let refuse = true;
    pod.intercept(async (url, init) =>
      refuse && url === `${ROOT}notes/.policy` && init?.method === "PUT"
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await expect(notes(pod.session).create({ title: "One" })).rejects.toThrow(
      PrivateContainerError,
    );
    refuse = false;
    await vi.waitFor(() =>
      expect(warning.mock.calls[0]?.[0]).toMatch(/so Notes won't save anything there/),
    );
    // A new visit: the folder exists now, but this browser knows it was never sealed.
    const session = { ...pod.session, fetch: asServer(pod) };
    await notes(session).create({ title: "Two" });
    expect((await pod.saved()).open).toEqual([]);
  });
});

it("keeps sharing the person added to a new folder whose access couldn't be set at first", async () => {
  const pod = await publicPod();
  let refuse = true;
  pod.intercept(async (url, init) =>
    refuse && url === `${ROOT}notes/.policy` && init?.method === "PUT"
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await expect(notes(pod.session).create({ title: "One" })).rejects.toThrow(PrivateContainerError);
  await vi.waitFor(() => expect(warning).toHaveBeenCalledOnce());
  refuse = false;
  pod.policies.set(
    `${ROOT}notes/.policy`,
    await aclBody(`${ROOT}notes/`, "https://friend.test/#a"),
  );
  const session = { ...pod.session, fetch: asServer(pod) };
  await notes(session).create({ title: "Two" });
  expect(pod.policies.get(`${ROOT}notes/.policy`)).toContain("https://friend.test/#a");
  await vi.waitFor(() =>
    expect(warning.mock.calls.at(-1)?.[0]).toMatch(/^Other people can read your Notes folder, and/),
  );
});

describe("a folder that others can already read", () => {
  it("Mail skips a duplicate but refuses a new message after an earlier private import", async () => {
    const pod = await publicPod();
    async function* mailbox(id: string) {
      yield new TextEncoder().encode(
        `From a@example.org Tue Dec 01 09:00:00 2026\r\nFrom: a@example.org\r\nTo: robin@example.com\r\nSubject: Results\r\nMessage-ID: <${id}@example.org>\r\n\r\nBody\r\n`,
      );
    }
    const initial = mail(pod.session);
    expect(await initial.importMailbox("imported", mailbox("results"))).toMatchObject({
      messages: 1,
    });
    pod.policies.set(`${ROOT}mail/.policy`, await aclBody(`${ROOT}mail/`, true));
    const client = mail({ ...pod.session, fetch: asServer(pod) });
    const before = pod.pod.snapshot();
    expect(await client.importMailbox("imported", mailbox("results"))).toMatchObject({
      messages: 0,
      already: 1,
      failed: 0,
    });
    expect(pod.pod.snapshot()).toEqual(before);
    await expect(client.importMailbox("imported", mailbox("followup"))).rejects.toThrow(
      /your Mail folder, so nothing was saved/,
    );
    expect(pod.pod.snapshot()).toEqual(before);
    await vi.waitFor(() => expect(warning).toHaveBeenCalled());
  });

  it("Mail saves nothing, says why, and imports once the folder is made private", async () => {
    const pod = await publicPod();
    await pod.folder("mail/");
    const failure = await SAVE.mail(pod.session).catch((error: unknown) => error);
    expect(mailErrorMessage(failure)).toBe(
      "Anyone on the web can read your Mail folder, so nothing was saved. Make it private, then try again.",
    );
    expect((await pod.saved()).urls).toEqual([]);
    // After Mail's own message, which would otherwise cover the button.
    expect(warning).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(warning).toHaveBeenCalledOnce());
    const [message, options] = warning.mock.calls[0] ?? [];
    expect(message).toMatch(/^Anyone on the web can read your Mail folder, so Mail won't save/);
    expect(options?.cancel).toBeUndefined();
    press(options?.action);
    await vi.waitFor(() => expect(success).toHaveBeenCalled());
    expect(await SAVE.mail(pod.session)).toMatchObject({ messages: 2, failed: 0 });
    expect((await pod.saved()).open).toEqual([]);
  });
  it("Contacts keeps its list open, saves nothing and leaves nothing half done", async () => {
    const pod = await publicPod();
    await SAVE.contacts(pod.session);
    pod.policies.set(
      `${ROOT}contacts/.policy`,
      await aclBody(`${ROOT}contacts/`, "https://x.test/#a"),
    );
    const session = { ...pod.session, fetch: asServer(pod) };
    const before = (await pod.saved()).urls;
    const onError = vi.fn();
    const controller = contacts(session, onError);
    await controller.refresh();
    await expect(controller.create({ name: "Hazel" } as never)).rejects.toThrow(
      PrivateContainerError,
    );
    expect(onError).toHaveBeenCalledWith(
      "Other people can read your Contacts folder, so nothing was saved. Make it private, then try again.",
    );
    expect((await pod.saved()).urls).toEqual(before);
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", saving: false });
  });
  it.each([
    "notes",
    "docs",
    "sheets",
    "slides",
    "whiteboard",
  ] as const)("%s says who can read it, once, and still saves", async (app) => {
    const pod = await publicPod();
    await pod.folder(FOLDER[app] ?? `${app}/`);
    await pod.folder("settings/", false);
    await SAVE[app](pod.session);
    await SAVE[app](pod.session);
    expect((await pod.saved()).open.length).toBeGreaterThan(1);
    expect(warning).toHaveBeenCalledOnce();
    expect(warning.mock.calls[0]?.[0]).toMatch(
      /^Anyone on the web can read your \w+ folder, and what you save there\.$/,
    );
  });
  it("asks again only when the readers change", async () => {
    const pod = await publicPod();
    await pod.folder("notes/");
    await appFolder(pod.session, "notes").inspect();
    press(warning.mock.calls[0]?.[1]?.cancel);
    warning.mockClear();
    await appFolder({ ...pod.session, fetch: asServer(pod) }, "notes").inspect();
    expect(warning).not.toHaveBeenCalled();
    pod.policies.set(`${ROOT}notes/.policy`, await aclBody(`${ROOT}notes/`, "https://x.test/#a"));
    await appFolder({ ...pod.session, fetch: asServer(pod) }, "notes").inspect();
    expect(warning.mock.calls[0]?.[0]).toMatch(/^Other people can read your Notes folder/);
  });
});

/** Save one file through the app's transport. */
const put1 = (session: PodSession, app: FolderApp) => (name: string, signal?: AbortSignal) =>
  appFolderFetch(session, app)(`${ROOT}${app}/${name}`, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "x",
    ...(signal ? { signal } : {}),
  });

describe("a check that fails", () => {
  it.each([
    "mail",
    "contacts",
  ] as const)("stops %s from saving, and is made again before the next save", async (app) => {
    const pod = await publicPod();
    await pod.folder(`${app}/`);
    let failing = true;
    pod.intercept(async (url) =>
      failing && url === `${ROOT}${app}/.policy` ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(put1(pod.session, app)("1")).rejects.toThrow(
      /^Couldn't check who can read your \w+ folder, so nothing was saved\. Try again\.$/,
    );
    failing = false;
    await expect(put1(pod.session, app)("2")).rejects.toThrow(/Anyone on the web can read/);
    expect((await pod.saved()).urls).toEqual([]);
    await vi.waitFor(() => expect(warning).toHaveBeenCalledOnce());
  });
  it("is made again before Notes saves again, and its answer is not kept", async () => {
    const pod = await publicPod();
    await pod.folder("notes/");
    let failing = true;
    pod.intercept(async (url) =>
      failing && url === `${ROOT}notes/.policy` ? new Response(null, { status: 503 }) : undefined,
    );
    const put = put1(pod.session, "notes");
    expect((await put("1")).status).toBe(201);
    expect(warning.mock.calls[0]?.[0]).toMatch(/couldn't check who can read your Notes folder/);
    press(warning.mock.calls[0]?.[1]?.cancel);
    expect(Object.values(localStorage).join()).not.toContain("notes/");
    failing = false;
    await put("2");
    expect(warning.mock.calls[1]?.[0]).toMatch(/^Anyone on the web can read your Notes folder/);
  });
  it("ends when the save is cancelled, or after a time", async () => {
    const pod = await publicPod();
    await pod.folder("notes/", false);
    pod.intercept((url) =>
      url === `${ROOT}notes/` ? new Promise(() => {}) : Promise.resolve(undefined),
    );
    const cancel = new AbortController();
    const save = put1(pod.session, "notes")("1", cancel.signal);
    cancel.abort();
    await expect(save).rejects.toMatchObject({ name: "AbortError" });
    vi.useFakeTimers();
    try {
      // Another session, which does not share the check above.
      const session = { ...pod.session, fetch: asServer(pod) };
      const failure = expect(put1(session, "notes")("2")).rejects.toThrow(TypeError);
      await vi.advanceTimersByTimeAsync(60_000);
      await failure;
    } finally {
      vi.useRealTimers();
    }
  });
  it("ends every save that waits for it at the same time", async () => {
    const pod = await publicPod();
    await pod.folder("notes/", false);
    pod.intercept((url) =>
      url === `${ROOT}notes/` ? new Promise(() => {}) : Promise.resolve(undefined),
    );
    vi.useFakeTimers();
    try {
      const put = put1(pod.session, "notes");
      const saves = Promise.allSettled(["1", "2", "3"].map((name) => put(name)));
      await vi.advanceTimersByTimeAsync(46_000);
      expect((await saves).map(({ status }) => status)).toEqual(Array(3).fill("rejected"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a folder that only its owner can read", () => {
  it("is checked once per session, without a word", async () => {
    const pod = await publicPod();
    await pod.folder("notes/", false);
    const store = notes(pod.session);
    await Promise.all([
      appFolder(pod.session, "notes").inspect(),
      store.create({ title: "One" }),
      store.create({ title: "Two" }),
    ]);
    const checks = () => pod.calls.filter(({ url }) => url === `${ROOT}notes/.policy`).length;
    const once = checks();
    expect(once).toBeGreaterThan(0);
    await store.create({ title: "Three" });
    await appFolder(pod.session, "notes").inspect();
    expect(checks()).toBe(once);
    expect(warning).not.toHaveBeenCalled();
  });
  it("is checked again once it is opened up, five minutes on or after this app changed its access", async () => {
    for (const app of ["mail", "notes"] as const) {
      const pod = await publicPod();
      await pod.folder(`${app}/`, false);
      const put = put1(pod.session, app);
      expect((await put("1")).status).toBe(201);
      const now = vi.spyOn(Date, "now");
      try {
        // Another app shared it: found out at the next save after the answer ran out.
        pod.policies.set(`${ROOT}${app}/.policy`, await aclBody(`${ROOT}${app}/`, true));
        const start = Date.now();
        now.mockImplementation(() => start + 5 * 60_000);
        if (app === "mail") await expect(put("2")).rejects.toThrow(/Anyone on the web can read/);
        else expect((await put("2")).status).toBe(201);
      } finally {
        now.mockRestore();
      }
      await vi.waitFor(() => expect(warning).toHaveBeenCalled());
      warning.mockClear();
    }
    // The person shared it here, through Drive's transport: found out at once.
    const pod = await publicPod();
    await pod.folder("mail/", false);
    const put = put1(pod.session, "mail");
    await put("1");
    await pod.session.fetch(`${ROOT}mail/.policy`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await aclBody(`${ROOT}mail/`, true),
    });
    await expect(put("2")).rejects.toThrow(/Anyone on the web can read/);
    await vi.waitFor(() => expect(warning).toHaveBeenCalled());
  });
  it("is not checked again because something inside it, or beside it, changed its access", async () => {
    const pod = await publicPod();
    await pod.folder("notes/", false);
    await pod.folder("notes/a/", false);
    await pod.folder("docs/", false);
    const put = put1(pod.session, "notes");
    await put("1");
    for (const path of ["notes/a/", "docs/"])
      await pod.session.fetch(`${ROOT}${path}.policy`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await aclBody(ROOT + path),
      });
    const checks = () => pod.calls.filter(({ url }) => url === `${ROOT}notes/.policy`).length;
    const before = checks();
    await put("2");
    expect(checks()).toBe(before);
  });
  it.each([
    "mail/",
    "settings/",
  ])("%s is made private again after it was deleted elsewhere in the Suite", async (path) => {
    const pod = await publicPod();
    const save = () =>
      path === "mail/"
        ? put1(pod.session, "mail")("a")
        : pod.session.fetch(`${ROOT}settings/prefs.ttl`, {
            method: "PUT",
            headers: { "content-type": "text/turtle", "if-none-match": "*" },
            body: "",
          });
    await save();
    for (const url of [...(await pod.saved()).urls, ROOT + path])
      await pod.session.fetch(url, { method: "DELETE" });
    pod.policies.delete(`${ROOT}${path}.policy`);
    expect((await save()).status).toBe(201);
    const { urls, open } = await pod.saved();
    expect(urls).toHaveLength(1);
    expect(open).toEqual([]);
  });
  it("is not created by looking at it", async () => {
    const pod = await publicPod();
    await appFolder(pod.session, "notes").inspect();
    expect((await pod.saved()).urls).toEqual([]);
  });
});

it("passes the pod's own failure on instead of saving into an unchecked folder", async () => {
  const pod = await publicPod();
  pod.intercept(async (url) =>
    url === `${ROOT}notes/` ? new Response(null, { status: 503 }) : undefined,
  );
  const response = await appFolderFetch(pod.session, "notes")(`${ROOT}notes/a.ttl`, {
    method: "PUT",
    body: "",
  });
  expect(response.status).toBe(503);
  expect((await pod.saved()).urls).toEqual([]);
});

describe("the pod's settings folder", () => {
  const register = async (session: PodSession) => {
    const { storage, features } = await createPodClient({ fetch: session.fetch, storage: ROOT });
    await createTypeIndex({ storage, features, profile: OWNER }).register("https://x.test/Will", {
      container: `${ROOT}docs/`,
    });
  };
  it("is created for the owner alone when the first app registers", async () => {
    const pod = await publicPod();
    await register(pod.session);
    const { urls, open } = await pod.saved();
    expect(urls).toContain(`${ROOT}settings/privateTypeIndex.ttl`);
    expect(open).toEqual([]);
  });
  it("gets no list of the owner's apps while others can read it", async () => {
    const pod = await publicPod();
    await pod.folder("settings/");
    await expect(register(pod.session)).rejects.toMatchObject({ code: "forbidden" });
    expect((await pod.saved()).urls).toEqual([]);
    // Contacts works all the same, and offers to register later.
    const controller = contacts(pod.session);
    await controller.refresh();
    await controller.createBook();
    expect(controller.getSnapshot().data).toMatchObject({ registrationPending: true });
    expect((await pod.saved()).open).toEqual([]);
  });
  it("still takes a registration in an index that is private by its own rules", async () => {
    const pod = await publicPod();
    await register(pod.session);
    pod.policies.set(`${ROOT}settings/.policy`, await aclBody(`${ROOT}settings/`, true));
    for (const name of ["privateTypeIndex.ttl", "prefs.ttl"])
      pod.policies.set(`${ROOT}settings/${name}.policy`, await aclBody(`${ROOT}settings/${name}`));
    const { storage, features } = await createPodClient({
      fetch: pod.session.fetch,
      storage: ROOT,
    });
    const index = createTypeIndex({ storage, features, profile: OWNER });
    await index.register("https://x.test/Note", { container: `${ROOT}notes/` });
    expect(await index.find("https://x.test/Note")).toEqual([`${ROOT}notes/`]);
  });
});

it("notes a change to one document's own access without touching its folder's answer", async () => {
  const { lastAccessChange, noteAccessChange } = await import("../src/lib/access-changes");
  const folder = `${ROOT}noted/`;
  const before = lastAccessChange(folder);
  noteAccessChange("PUT", `${folder}prefs.ttl.acl`);
  expect(lastAccessChange(`${folder}prefs.ttl`)).toBeGreaterThan(before);
  expect(lastAccessChange(folder)).toBe(before);
  expect(lastAccessChange(`${folder}other.ttl`)).toBe(before);
});

describe("the Chat folder of an ACP pod, whose rules reach everything in it", () => {
  /** The pod with the headers that say what it is, as Community Solid Server sends them. */
  const session = (p: ReturnType<typeof acpPod>) => {
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (String(input).endsWith("/.well-known/solid"))
        return new Response(`<${storage}> a <http://www.w3.org/ns/pim/space#Storage>.`, {
          headers: { "content-type": "text/turtle" },
        });
      const response = await p.fetch(input, init);
      const headers = new Headers(response.headers);
      headers.set("wac-allow", 'user="read write append control"');
      headers.append(
        "link",
        `<${storage}.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
      );
      if (String(input) === storage)
        headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
      return new Response(response.body, { status: response.status, headers });
    };
    return { mode: "solid", webId: alice, storageUrl: storage, fetch } as unknown as PodSession;
  };
  /** Shares the folder and what is in it, as Permissions does. */
  const share = (p: ReturnType<typeof acpPod>, folder: string, agent: string) =>
    p.add(
      folder,
      giving(folder, agent) +
        giving(folder, agent, "accessControl").replaceAll(".acr#", ".acr#own-"),
    );
  // The check asks as a stranger too, who is told nothing here.
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  });
  afterEach(() => vi.unstubAllGlobals());
  it("says that the conversations are open too, and asks again after an answer about the list", async () => {
    const folder = `${storage}chat/`;
    // On a WAC pod it is about the list of rooms alone.
    const wac = await publicPod();
    await wac.folder("chat/");
    await appFolder(wac.session, "chat").inspect();
    expect(warning.mock.calls[0]?.[0]).toBe(
      "Anyone on the web can read your Chat folder, including the list of rooms you're in.",
    );
    warning.mockClear();
    const p = acpPod(rootAcr());
    p.files.set(folder, { body: "", etag: '"chat"' });
    await share(p, folder, "http://www.w3.org/ns/solid/acp#PublicAgent");
    await appFolder(session(p), "chat").inspect();
    expect(warning.mock.calls[0]?.[0]).toBe(
      "Anyone on the web can read your Chat folder, including the conversations in it.",
    );
    press(warning.mock.calls[0]?.[1]?.cancel);
    warning.mockClear();
    const again = () => appFolder(session(p), "chat");
    await again().inspect();
    expect(warning).not.toHaveBeenCalled();
    // An answer given about the list of rooms alone is not one about the conversations.
    for (const key of Object.keys(localStorage))
      localStorage.setItem(key, (localStorage.getItem(key) as string).replaceAll(" inside", ""));
    await again().inspect();
    expect(warning).toHaveBeenCalledOnce();
  });
  it("makes a folder the owner's alone when Chat has asked", async () => {
    const p = acpPod(rootAcr());
    const folder = `${storage}chat/`;
    p.files.set(folder, { body: "", etag: '"chat"' });
    await share(p, folder, bob);
    expect(Object.keys(await p.access(folder))).toContain(bob);
    await appFolder(session(p), "chat").seal([folder]);
    expect(Object.keys(await p.access(folder))).toEqual([alice]);
  });
});
