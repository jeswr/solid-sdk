// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toValues } from "../src/apps/forms/lib/answers";
import { sendAnswer } from "../src/apps/forms/lib/data/fill";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { writeAnswer } from "../src/apps/forms/lib/data/store";
import { answersFolder } from "../src/apps/forms/lib/form-url";
import { countNew, markSeen, signalAnswers } from "../src/apps/forms/lib/seen";
import { buildForm } from "../src/apps/forms/lib/templates";
import { immediateDesktopNotification } from "../src/shell/notifications/digest";
import { createFormNotificationSource } from "../src/shell/notifications/form-source";
import { ALICE, BOB, createWacPod, ROOT } from "./forms-pod";

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  localStorage.clear();
});
const signal = () => new AbortController().signal;
async function fixture({ sizes = true } = {}) {
  const wac = createWacPod();
  await wac.ready;
  const own = wac.session();
  const session = sizes
    ? own
    : {
        ...own,
        fetch: (async (...args) => {
          const res = await own.fetch(...args);
          if (!res.headers.get("content-type")?.startsWith("text/turtle")) return res;
          const body = (await res.text()).replace(
            /<http:\/\/www\.w3\.org\/ns\/posix\/stat#size>|\b\w*:size\b/g,
            "<https://example.org/none>",
          );
          const plain = new Response(res.status === 204 ? null : body, res);
          Object.defineProperty(plain, "url", { value: res.url });
          return plain;
        }) as typeof fetch,
      };
  const source = createFormNotificationSource(session);
  const library = await openForms(session);
  const form = await library.store.create(
    buildForm("https://example.org/new.ttl#form", { label: "Meetup" }, [
      ["text", "What would you like?"],
    ]),
    "ideas",
  );
  const { shape } = form.model;
  await library.access.open(shape, { kind: "anyone" });
  const folder = answersFolder(shape);
  const receive = async (name: string) => {
    const res = await wac.pod.fetch(folder + name, {
      method: "PUT",
      body: "Content that must stay private",
      headers: { "content-type": "text/plain" },
    });
    expect(res.ok).toBe(true);
  };
  return { ...wac, session, source, library, form, receive, folder };
}
it("starts quietly, reads only arrival times and takes the author straight to Answers", async () => {
  const { source, form, requests, receive, folder, library } = await fixture();
  await receive("first.ttl");
  requests.length = 0;
  expect(await source.list(signal())).toEqual([]);
  expect(requests).toEqual([]);
  markSeen(ALICE, form.url, []);
  await receive("second.ttl");
  await receive("second-file-00000000-0000-0000-0000-000000000001");
  requests.length = 0;
  const [alert] = await source.list(signal());
  expect(alert).toMatchObject({
    app: "forms",
    title: "2 new answers to “Meetup”",
    href: "/forms?form=ideas.ttl&view=answers",
    read: false,
  });
  expect(JSON.stringify(alert)).not.toContain("Content that");
  expect(requests.filter(({ url }) => url.startsWith(folder) && url !== folder)).toEqual([]);
  expect(requests.filter(({ method }) => !["GET", "HEAD", "OPTIONS"].includes(method))).toEqual([]);
  expect(requests.filter(({ url }) => url.includes("/marks/"))).toEqual([]);
  if (!alert) throw new Error("Expected one notice");
  expect(immediateDesktopNotification(alert)).toMatchObject({
    title: "You have new answers in Forms",
  });
  expect(await source.list(signal())).toEqual([alert]);
  await receive("third.ttl");
  const [next] = await source.list(signal());
  expect(next?.id).not.toEqual(alert?.id);
  expect(next?.title).toBe("3 new answers to “Meetup”");
  markSeen(ALICE, form.url, await library.store.arrivals(form.model));
  expect(await source.list(signal())).toEqual([]);
});
it("shows new answers even after closing and removes the notice when the form goes to Trash", async () => {
  const { source, form, receive, library } = await fixture();
  markSeen(ALICE, form.url, []);
  await receive("one.ttl");
  await library.access.close(form.model.shape);
  expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
  await library.store.save(form, { ...form.model, deleted: new Date().toISOString() });
  expect(await source.list(signal())).toEqual([]);
});
it("ignores other accounts and untrusted stored addresses and stops on sign-out", async () => {
  const { source, requests, form, receive } = await fixture();
  markSeen(BOB, form.url, []);
  markSeen(ALICE, "https://bad.example/elsewhere.ttl", []);
  markSeen(ALICE, `${ROOT}forms/../../elsewhere.ttl`, []);
  requests.length = 0;
  expect(await source.list(signal())).toEqual([]);
  expect(requests).toEqual([]);
  await receive("answer.ttl");
  markSeen(ALICE, form.url, []);
  const controller = new AbortController();
  controller.abort();
  await expect(source.list(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(requests).toEqual([]);
});
it("refreshes on this device and in other tabs and stops listening when closed", async () => {
  const { source, form } = await fixture();
  const refresh = vi.fn();
  if (!source.subscribe) throw new Error("Expected a subscription");
  const stop = source.subscribe(refresh);
  signalAnswers();
  expect(refresh).toHaveBeenCalledTimes(1);
  markSeen(ALICE, form.url, []);
  markSeen(ALICE, form.url, [new Date()]);
  expect(refresh).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new StorageEvent("storage", { key: `forms:seen:1:${BOB}` }));
  expect(refresh).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new StorageEvent("storage", { key: `forms:seen:1:${ALICE}` }));
  expect(refresh).toHaveBeenCalledTimes(3);
  stop();
  signalAnswers();
  expect(refresh).toHaveBeenCalledTimes(3);
});

it("counts a second answer that arrives in the same storage clock tick", async () => {
  const { form, source, library, receive } = await fixture();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await receive("one.ttl");
    const arrived = () => library.store.arrivals(form.model);
    const initial = await arrived();
    markSeen(ALICE, form.url, initial);
    await receive("two.ttl");
    const next = await arrived();
    expect(next).toEqual([initial[0], initial[0]]);
    expect(countNew(ALICE, form.url, next)).toBe(1);
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
    markSeen(ALICE, form.url, next);
    expect(await source.list(signal())).toEqual([]);
    const all = await library.store.answers(form.model);
    expect(all).toMatchObject({ newest: initial[0], newestCount: 2 });
    await receive("three.ttl");
    expect(countNew(ALICE, form.url, await arrived())).toBe(1);
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the seen times saved by an earlier tab and counts only later arrivals", () => {
  const form = `${ROOT}forms/old.ttl`;
  localStorage.setItem(`forms:seen:1:${ALICE}`, JSON.stringify({ [form]: 1 }));
  expect(countNew(ALICE, form, [new Date(2), new Date(1), new Date(1)])).toBe(1);
  markSeen(ALICE, form, [new Date(3), new Date(3)]);
  markSeen(ALICE, form, [new Date(3)]);
  expect(countNew(ALICE, form, [new Date(4), new Date(3), new Date(3)])).toBe(1);
});

it("keeps an empty access check out of arrival notifications", async () => {
  const { form, source, pod, folder, receive } = await fixture();
  markSeen(ALICE, form.url, []);
  const name = `check-${crypto.randomUUID()}.ttl`;
  await pod.fetch(folder + name, {
    method: "PUT",
    body: "",
    headers: { "content-type": "text/turtle" },
  });
  expect(await source.list(signal())).toEqual([]);
  await receive(name);
  expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
});

it("retains the count of copies when a tab only knows about the first arrivals", () => {
  const url = `${ROOT}forms/counts.ttl`;
  const time = new Date(5_000);
  markSeen(ALICE, url, [time], 0, 1);
  markSeen(ALICE, url, [time], 0, 2);
  markSeen(ALICE, url, [time], 0);
  expect(countNew(ALICE, url, [time], [time, time])).toBe(0);
  expect(countNew(ALICE, url, [time], [time, time, time])).toBe(1);
  markSeen(ALICE, url, [new Date(6_000)]);
  expect(localStorage.getItem(`forms:seen:1:${ALICE}`)).not.toContain("#5000");
});

it("updates just the current form when a device has unreadable counts", () => {
  const url = `${ROOT}forms/counts.ttl`;
  const key = `forms:seen:1:${ALICE}`;
  const kept = { toString: null };
  localStorage.setItem(
    key,
    JSON.stringify({
      [url]: 3000,
      [`${url}#3000`]: kept,
      [`${url}#3000#files`]: kept,
      other: kept,
    }),
  );
  const at = new Date(3000);
  markSeen(ALICE, url, [at], 1, 2);
  expect(countNew(ALICE, url, [at, at], [at, at, at])).toBe(1);
  expect(JSON.parse(localStorage.getItem(key) as string).other).toEqual(kept);
});

it("counts a retried answer once in the tray, the forms list and Answers", async () => {
  const { source, form, session, library, requests } = await fixture();
  const { model, url } = form;
  const { store } = library;
  const id = crypto.randomUUID();
  const send = (text: string, sender?: string) =>
    sendAnswer(model, toValues(model, { [model.fields[0]?.key as string]: text }), {
      id,
      session,
      route: "own",
      sender,
    });
  markSeen(ALICE, url, []);
  await send("Green");
  const [first] = await source.list(signal());
  expect(first?.title).toBe("1 new answer to “Meetup”");
  await send("Green");
  const received = await store.answers(model);
  expect(received.answers).toHaveLength(1);
  expect(received.answers[0]?.urls).toHaveLength(2);
  requests.length = 0;
  expect(await source.list(signal())).toEqual([first]);
  expect(await store.count(model)).toBe(1);
  expect(await store.arrivals(model)).toEqual([first?.createdAt]);
  expect(requests.some(({ url }) => url.includes("/marks/"))).toBe(false);
  markSeen(ALICE, url, [received.newest], received.newestCount);
  await send("Green");
  expect(await source.list(signal())).toEqual([]);
  await send("Sunny");
  await send("Sunny", BOB);
  const alerts = await source.list(signal());
  expect(alerts[0]?.title).toBe("2 new answers to “Meetup”");
  expect(JSON.stringify(alerts)).not.toMatch(/Sunny|Green|bob\.example/);
  expect((await store.answers(model)).answers).toHaveLength(3);
  expect(await store.count(model)).toBe(3);
});

it("counts a distinct answer in the same storage tick as a retried answer", async () => {
  const { source, form, session, library } = await fixture();
  const { model, url } = form;
  const { store } = library;
  const values = toValues(model, { [model.fields[0]?.key as string]: "Green" });
  const send = (id: string) => sendAnswer(model, values, { id, session, route: "own" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const id = crypto.randomUUID();
    await send(id);
    await send(id);
    const page = await store.answers(model);
    expect(page.newestCount).toBe(1);
    markSeen(ALICE, url, [page.newest], page.newestCount);
    await send(crypto.randomUUID());
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
    expect(countNew(ALICE, url, await store.arrivals(model))).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("clears the notice about a copy on a server that lists no sizes", async () => {
  // The notice opened nothing there and counted the copy; reading the answers never cleared it.
  const { source, form, session, library } = await fixture({ sizes: false });
  const { model, url } = form;
  const values = toValues(model, { [model.fields[0]?.key as string]: "Green" });
  const send = () => sendAnswer(model, values, { id: "survey-1", session, route: "own" });
  const look = async () => {
    const page = await library.store.answers(model);
    markSeen(ALICE, url, [page.newest], page.newestCount);
    expect(page.answers).toHaveLength(1);
  };
  await send();
  await look();
  expect(await source.list(signal())).toEqual([]);
  await send();
  expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
  await look();
  expect(await source.list(signal())).toEqual([]);
  expect(countNew(ALICE, url, await library.store.arrivals(model))).toBe(0);
});

it("recognises a retry when storage assigns an unrelated document name", async () => {
  const { source, form, session, library, folder, pod } = await fixture();
  const { model, url } = form;
  markSeen(ALICE, url, []);
  const values = toValues(model, { [model.fields[0]?.key as string]: "Original" });
  await sendAnswer(model, values, { id: "survey-1", session, route: "own" });
  const copy = await (await pod.fetch(`${folder}survey-1.ttl`)).text();
  const posted = await pod.fetch(folder, {
    method: "POST",
    headers: { "content-type": "text/turtle", slug: "fresh.ttl" },
    body: copy,
  });
  expect(posted.ok).toBe(true);
  expect((await library.store.answers(model)).answers).toHaveLength(1);
  expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
  expect(await library.store.count(model)).toBe(1);
  // A copy that arrives after the first was seen is no news.
  markSeen(ALICE, url, await library.store.arrivals(model));
  await pod.fetch(folder, {
    method: "POST",
    headers: { "content-type": "text/turtle", slug: "later.ttl" },
    body: copy,
  });
  expect(await source.list(signal())).toEqual([]);
});

it.each([
  "same tick",
  "later",
])("counts a reformatted copy of a seen answer once (%s)", async (arrival) => {
  const { source, form, session, library, folder, pod } = await fixture();
  const { model, url } = form;
  const { store } = library;
  const values = toValues(model, { [model.fields[0]?.key as string]: "Green" });
  const send = (id: string) => sendAnswer(model, values, { id, session, route: "own" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await send("survey-1");
    const times = await store.arrivals(model);
    expect((await store.answers(model)).answers).toHaveLength(1);
    markSeen(ALICE, url, times);
    if (arrival === "later") vi.setSystemTime(Date.now() + 60_000);
    const contents = await (await pod.fetch(`${folder}survey-1.ttl`)).text();
    const posted = await pod.fetch(folder, {
      method: "POST",
      headers: { "content-type": "text/turtle", slug: "reformatted.ttl" },
      body: `\n  ${contents}\n`,
    });
    expect(posted.ok).toBe(true);
    expect(await source.list(signal())).toEqual([]);
    expect(await store.count(model)).toBe(1);
    const received = await store.answers(model);
    expect(received.answers).toHaveLength(1);
    expect(received.answers[0]?.urls).toHaveLength(2);
    markSeen(ALICE, url, [received.newest], received.newestCount);
    expect(await source.list(signal())).toEqual([]);
    expect(await store.arrivals(model)).toEqual(times);
    expect(await store.count(model)).toBe(1);
    await send("survey-2");
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
    expect(countNew(ALICE, url, await store.arrivals(model))).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a seen copy read when the original is reformatted later", async () => {
  const { source, form, session, library, folder, pod } = await fixture();
  const { model, url } = form;
  const { store } = library;
  const values = toValues(model, { [model.fields[0]?.key as string]: "Green" });
  const send = (id: string) => sendAnswer(model, values, { id, session, route: "own" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await send("survey-1");
    vi.setSystemTime(Date.now() + 60_000);
    await send("survey-1");
    const page = await store.answers(model);
    expect(page.answers).toHaveLength(1);
    markSeen(ALICE, url, [page.newest], page.newestCount, page.newestFiles);
    expect(await source.list(signal())).toEqual([]);
    vi.setSystemTime(Date.now() + 60_000);
    const original = `${folder}survey-1.ttl`;
    const contents = await (await pod.fetch(original)).text();
    const changed = await pod.fetch(original, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `\n  ${contents}\n`,
    });
    expect(changed.ok).toBe(true);
    expect(await source.list(signal())).toEqual([]);
    expect(countNew(ALICE, url, await store.arrivals(model))).toBe(0);
    await send("survey-2");
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
  } finally {
    vi.useRealTimers();
  }
});

it("counts a new submission in the same second as a seen copy of an earlier answer", async () => {
  const { source, form, session, library, folder, pod } = await fixture();
  const { model, url } = form;
  const { store } = library;
  const values = toValues(model, { [model.fields[0]?.key as string]: "Green" });
  const send = (id: string) => sendAnswer(model, values, { id, session, route: "own" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await send("survey-1");
    vi.setSystemTime(Date.now() + 60_000);
    await send("survey-1");
    const page = await store.answers(model);
    expect(page.newestCount).toBe(0);
    expect(page.newestFiles).toBe(1);
    markSeen(ALICE, url, [page.newest], page.newestCount, page.newestFiles);
    await send("survey-2");
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
    const { times, listed } = await store.arrivalSummary(model);
    expect(times).toHaveLength(2);
    expect(listed).toHaveLength(3);
    expect(countNew(ALICE, url, times, listed)).toBe(1);

    // Moving only the retry to a later clock tick leaves the earlier tick
    // with its original file count, but the file there now is the new answer.
    vi.setSystemTime(Date.now() + 60_000);
    const retry = page.answers[0]?.urls.find((address) => address !== `${folder}survey-1.ttl`);
    if (!retry) throw new Error("Expected a retry beside the original");
    const body = await (await pod.fetch(retry)).text();
    const changed = await pod.fetch(retry, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `\n  ${body}\n`,
    });
    expect(changed.ok).toBe(true);
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
    const after = await store.arrivalSummary(model);
    expect(countNew(ALICE, url, after.times, after.listed)).toBe(1);
    expect((await store.answers(model)).total).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

it("does not reopen sixty unchanged answers for a single new notification", async () => {
  const { source, form, library, requests, folder, pod, as, session } = await fixture();
  const { model, url } = form;
  const send = async (n: number) => {
    const address = `${folder}reply-${String(n).padStart(2, "0")}.ttl`;
    const values = toValues(model, { [model.fields[0]?.key as string]: "x".repeat(n) });
    const { body } = await writeAnswer(model, `${address}#response`, values);
    const result = await pod.fetch(address, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
    expect(result.ok).toBe(true);
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (let n = 1; n <= 60; n++) await send(n);
    const page = await library.store.answers(model);
    expect(page.total).toBe(60);
    markSeen(ALICE, url, [page.newest], page.newestDistinct ?? page.newestCount, page.newestFiles);
    vi.setSystemTime(Date.now() + 60_000);
    await send(61);
    requests.length = 0;
    const notices = await source.list(signal());
    expect(notices[0]?.title).toBe("1 new answer to “Meetup”");
    expect(JSON.stringify(notices)).not.toContain("xxxxx");
    const opened = () =>
      requests.filter(
        ({ method, url }) => method === "GET" && url.startsWith(folder) && url !== folder,
      );
    expect(opened().filter(({ url }) => url !== `${folder}reply-61.ttl`)).toHaveLength(0);
    expect(opened().length).toBeLessThanOrEqual(1);

    // A new session still has the device's receipt, but must build its own
    // comparison cache. Each refresh must fit within the notification deadline.
    const fresh = createFormNotificationSource({ ...session, fetch: as(ALICE) });
    const compared = new Set<string>();
    let latest: string | undefined;
    for (let n = 0; n < 6; n++) {
      requests.length = 0;
      latest = (await fresh.list(signal()))[0]?.title;
      expect(opened().length).toBeLessThanOrEqual(12);
      for (const { url } of opened()) {
        expect(compared.has(url)).toBe(false);
        compared.add(url);
      }
    }
    expect(compared.size).toBe(61);
    expect(latest).toBe("1 new answer to “Meetup”");
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the list and tray in step when an unsized copy and a new reply share a time", async () => {
  const { source, form, session, library } = await fixture({ sizes: false });
  const { model, url } = form;
  const { store } = library;
  const values = toValues(model, { [model.fields[0]?.key as string]: "Green" });
  const send = (id: string) => sendAnswer(model, values, { id, session, route: "own" });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    await send("survey-1");
    await send("survey-1");
    const page = await store.answers(model);
    markSeen(ALICE, url, [page.newest], page.newestDistinct ?? page.newestCount, page.newestFiles);
    expect(await source.list(signal())).toEqual([]);
    await send("survey-2");
    expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Meetup”");
    const { times, listed } = await store.arrivalSummary(model);
    expect(countNew(ALICE, url, times, listed)).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("compares the choices in an answer independently of the order of its statements", async () => {
  const { session, library, source, pod } = await fixture();
  const { store } = library;
  const { model, url } = await store.create(
    buildForm("https://example.org/new.ttl#form", { label: "Picnic" }, [
      [
        "choices",
        "When?",
        {
          options: [
            { value: "Morning", termType: "Literal" },
            { value: "Evening", termType: "Literal" },
          ],
        },
      ],
    ]),
    "picnic",
  );
  await library.access.open(model.shape, { kind: "anyone" });
  const folder = answersFolder(model.shape);
  const key = model.fields[0]?.key as string;
  const id = "response-1";
  await sendAnswer(model, toValues(model, { [key]: ["Morning", "Evening"] }), {
    id,
    session,
    route: "own",
  });
  const seen = await store.arrivals(model);
  markSeen(ALICE, url, seen);
  const { body } = await writeAnswer(model, `${folder}${id}.ttl#response`, {
    [key]: ["Evening", "Morning"],
  });
  expect(
    (
      await pod.fetch(folder, {
        method: "POST",
        headers: { "content-type": "text/turtle", slug: "copy.ttl" },
        body: `\n  ${body}\n`,
      })
    ).ok,
  ).toBe(true);
  const received = await store.answers(model);
  expect(received.answers).toHaveLength(1);
  expect(received.answers[0]?.urls).toHaveLength(2);
  expect(await store.arrivals(model)).toEqual(seen);
  expect(await source.list(signal())).toEqual([]);
  await sendAnswer(model, toValues(model, { [key]: ["Morning"] }), { id, session, route: "own" });
  expect((await source.list(signal()))[0]?.title).toBe("1 new answer to “Picnic”");
  expect((await store.answers(model)).answers).toHaveLength(2);
});

it("never opens answers of different sizes to count them", async () => {
  // Counting copies used to open every answer, however many there were.
  const { source, form, session, requests, folder, library } = await fixture();
  const { model, url } = form;
  markSeen(ALICE, url, []);
  for (const words of ["Garlic", "Leeks and onions"])
    await sendAnswer(model, toValues(model, { [model.fields[0]?.key as string]: words }), {
      id: words.slice(0, 5),
      session,
      route: "own",
    });
  requests.length = 0;
  expect((await source.list(signal()))[0]?.title).toBe("2 new answers to “Meetup”");
  expect(await library.store.count(model)).toBe(2);
  expect(requests.filter(({ url }) => url.startsWith(folder) && url !== folder)).toEqual([]);
});

it("keeps equally sized unreadable arrivals separate and out of the notice text", async () => {
  const { source, form, library, folder, pod } = await fixture();
  markSeen(ALICE, form.url, []);
  for (const name of ["one.ttl", "two.ttl"]) {
    const response = await pod.fetch(folder + name, {
      method: "PUT",
      body: "Unreadable private content",
      headers: { "content-type": "text/turtle" },
    });
    expect(response.ok).toBe(true);
  }
  const notices = await source.list(signal());
  expect(notices[0]?.title).toBe("2 new answers to “Meetup”");
  expect(JSON.stringify(notices)).not.toContain("private content");
  expect(await library.store.count(form.model)).toBe(2);
  expect((await library.store.answers(form.model)).unreadable).toHaveLength(2);
});
