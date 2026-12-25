// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  share: vi.fn(),
  error: vi.fn(),
}));
vi.mock("../src/apps/notes/lib/live-note", async (original) => ({
  ...(await original<object>()),
  listenToNote: mocks.listen,
}));
vi.mock("../src/apps/notes/lib/sharing", async (original) => ({
  ...(await original<object>()),
  shareAddedPictures: mocks.share,
}));
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: mocks.error } }));
vi.mock("../src/lib/profile/use-display-names", () => ({
  useDisplayNames: () => (webId: string) => webId.replace(/^.*\/(\w+)#me$/, "$1"),
}));
const { LOOK_WITHIN, useLiveNote } = await import("../src/apps/notes/state/use-live-note");
const { NEWS_SHOWN, NoteNews, NotePeople } = await import("../src/apps/notes/components/note-news");
const { notePicturesChanged, picturesShared, sharePictureOnceSaved } = await import(
  "../src/apps/notes/state/share-pictures"
);
const { getPendingDrafts } = await import("../src/apps/notes/state/draft-registry");

const url = "https://pod.example/notes/a.ttl";
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
let visibility = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  for (const mocked of Object.values(mocks)) mocked.mockReset();
  mocks.listen.mockResolvedValue(undefined);
});
afterEach(() => void vi.useRealTimers());

function following(
  look: (signal: AbortSignal) => Promise<boolean>,
  props: { notices?: typeof fetch } = {},
) {
  function Probe({ enabled = true }: { enabled?: boolean }) {
    useLiveNote({ url, enabled, look, ...props });
    return null;
  }
  return Probe;
}

it("looks at an open note every few seconds, more often while somebody works in it", async () => {
  const look = vi.fn(async () => false);
  const ui = await mount(h(following(look)));
  await pass(4900);
  expect(look).not.toHaveBeenCalled();
  await pass(200);
  expect(look).toHaveBeenCalledOnce();
  look.mockResolvedValueOnce(true);
  await pass(5000);
  expect(look).toHaveBeenCalledTimes(2);
  await pass(10_000);
  expect(look).toHaveBeenCalledTimes(7);
  // Nobody has changed it for a minute.
  await pass(60_000);
  look.mockClear();
  await pass(10_000);
  expect(look).toHaveBeenCalledTimes(2);
  // A failed look doesn't end them.
  look.mockRejectedValueOnce(new Error("offline"));
  await pass(10_000);
  expect(look).toHaveBeenCalledTimes(4);
  await ui.unmount();
  await pass(60_000);
  expect(look).toHaveBeenCalledTimes(4);
  expect(mocks.listen).not.toHaveBeenCalled();
});

it("goes on looking when one look never gets an answer", async () => {
  // One stalled request used to end live changes until the note was opened again.
  const look = vi.fn((_signal: AbortSignal) => new Promise<boolean>(() => {}));
  await mount(h(following(look)));
  await pass(5000);
  expect(look).toHaveBeenCalledOnce();
  expect(look.mock.calls[0]?.[0].aborted).toBe(false);
  await pass(LOOK_WITHIN + 5000);
  expect(look).toHaveBeenCalledTimes(2);
  expect(look.mock.calls[0]?.[0].aborted).toBe(true);
});

it("asks nothing while the window is hidden, and at once when it is looked at again", async () => {
  const look = vi.fn(async () => false);
  await mount(h(following(look)));
  visibility = "hidden";
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  await pass(60_000);
  expect(look).not.toHaveBeenCalled();
  visibility = "visible";
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  expect(look).toHaveBeenCalledOnce();
});

it("looks when the pod says so, and hardly by itself while the pod does", async () => {
  let finish: (value: boolean) => void = () => {};
  const look = vi.fn(async () => false);
  const ui = await mount(h(following(look, { notices: fetch })));
  expect(mocks.listen).not.toHaveBeenCalled();
  await pass(1000);
  // One subscription, for this note.
  expect(mocks.listen).toHaveBeenCalledOnce();
  const { url: listened, live, changed, signal } = mocks.listen.mock.lastCall?.[0] ?? {};
  expect(listened).toBe(url);
  live(true);
  changed();
  changed();
  await pass(200);
  expect(look).toHaveBeenCalledOnce();
  await pass(30_000);
  expect(look).toHaveBeenCalledOnce();
  // A notice during a look is answered by one more look after it.
  look.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  changed();
  await pass(200);
  changed();
  changed();
  await pass(5000);
  expect(look).toHaveBeenCalledTimes(2);
  finish(false);
  await pass(200);
  expect(look).toHaveBeenCalledTimes(3);
  live(false);
  await pass(5000);
  expect(look).toHaveBeenCalledTimes(4);
  await ui.unmount();
  expect(signal.aborted).toBe(true);
});

it("listens to nothing for a note that isn't shared", async () => {
  const look = vi.fn(async () => false);
  await mount(h(following(look, { notices: fetch }), { enabled: false }));
  await pass(120_000);
  expect(look).not.toHaveBeenCalled();
  expect(mocks.listen).not.toHaveBeenCalled();
});

const session = {
  webId: "https://pod.example/me#me",
  storageUrl: "https://pod.example/",
} as unknown as PodSession;
const person = (name: string) => `https://people.example/${name}#me`;
it("says once that somebody is at work, and stops saying it when they do", async () => {
  const news = () => document.querySelector(".notes-news")?.textContent;
  const at = (count: number, by?: string) => h(NoteNews, { arrival: { count, by }, session });
  const ui = await mount(at(0));
  expect(news()).toBe("");
  await ui.render(at(1, person("Bob")));
  expect(news()).toBe("Bob changed this note");
  await pass(NEWS_SHOWN - 1000);
  // More of them, a sentence that names nobody: the first one stays, and isn't read out again.
  await ui.render(at(2));
  expect(news()).toBe("Bob changed this note");
  await pass(NEWS_SHOWN - 1000);
  expect(news()).toBe("Bob changed this note");
  await pass(1000);
  expect(news()).toBe("");
  await ui.render(at(3));
  expect(news()).toBe("New changes came in");
  await pass(NEWS_SHOWN);
  await ui.render(at(4, session.webId));
  expect(news()).toBe("You changed this note somewhere else");
});

it("names the people who have a note, and counts the rest", async () => {
  const people = (...names: string[]) => h(NotePeople, { webIds: names.map(person), session });
  const ui = await mount(people());
  const text = () => ui.host.textContent;
  expect(text()).toBe("Shared");
  await ui.render(people("Bob"));
  expect(text()).toBe("Shared with Bob");
  await ui.render(people("Bob", "Cat", "Dan"));
  expect(text()).toBe("Shared with Bob, Cat and Dan");
  await ui.render(people("Bob", "Cat", "Dan", "Eve", "Fay"));
  expect(text()).toBe("Shared with Bob, Cat, Dan and 2 more");
});

it("shares a picture once the note is saved with it, and offers to try again", async () => {
  const image = "https://pod.example/notes/media/a.png";
  const note = { url, title: "A", body: "", labels: [], revisions: [] } as unknown as StoredNote;
  const pending = getPendingDrafts(session.webId);
  const save = async (body: string, title = "A", as = session) => {
    const store = async (stored: StoredNote, input: { body?: string }) => {
      const saved = { ...stored, ...input };
      const work = { session: as, read: async () => saved, notes: () => [] };
      notePicturesChanged(work, stored, saved, input.body);
      return saved;
    };
    pending.change(note, { title, body, labels: [] }, store);
    await pending.flush(note, store);
  };
  let fail: (error: Error) => void = () => {};
  mocks.share.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
  mocks.share.mockResolvedValue(true);
  sharePictureOnceSaved(url, image, session);
  await save("<p>Not in it yet</p>");
  expect(mocks.share).not.toHaveBeenCalled();
  await save(`<img src="${image}">`);
  await pass(0);
  expect(mocks.share).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ body: `<img src="${image}">` }),
    [image],
    session,
  );
  const settled = vi.fn();
  void picturesShared(url).then(settled);
  await pass(0);
  expect(settled).not.toHaveBeenCalled();
  fail(new Error("offline"));
  await pass(0);
  expect(settled).toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledOnce();
  await act(async () => mocks.error.mock.calls[0]?.[1].action.onClick());
  expect(mocks.share).toHaveBeenCalledTimes(2);
  expect(mocks.error).toHaveBeenCalledOnce();
  // Later saves have nothing more to share.
  await save(`<img src="${image}">`, "B");
  expect(mocks.share).toHaveBeenCalledTimes(2);
  // Signed out meanwhile: there is nobody left to tell.
  mocks.share.mockRejectedValueOnce(new Error("signed out"));
  const ended = { ...session, active: () => false } as unknown as PodSession;
  sharePictureOnceSaved(url, image, ended);
  await save(`<img src="${image}">`, "C", ended);
  await pass(0);
  expect(mocks.error).toHaveBeenCalledOnce();
});
