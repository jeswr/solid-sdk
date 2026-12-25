// AUTHORED-BY GPT-6.3 Astra
import { newDeck } from "@jeswr/solid-slides";
import { afterEach, expect, it, vi } from "vitest";
import {
  type SlideComments,
  useSlideComments,
} from "../../src/apps/slides/components/use-slide-comments";
import { act, h, mount } from "../drive-ui-dom";

const pod = vi.hoisted(() => ({
  session: { subscribe: vi.fn(), fetch: vi.fn() },
  repository: { isOwn: () => true },
  list: vi.fn(),
}));
vi.mock("../../src/apps/slides/state/slides-context", () => ({ useSlides: () => pod }));
vi.mock("../../src/apps/docs/lib/model/comments", () => ({
  DocumentCommentStore: class {
    list = pod.list;
  },
}));
vi.mock("../../src/apps/slides/lib/data/comment-access", () => ({
  commentsFolder: () => "https://pod.example/slides/comments/one/",
  CommentAccess: class {},
}));
const deck = newDeck("Talk");
const url = "https://pod.example/slides/one.ttl";
const comment = "https://pod.example/slides/comments/one/comment.ttl";
const loaded = [
  { root: { url: comment, kind: "root", text: "A thought", target: url }, replies: [] },
];
afterEach(() => {
  vi.useRealTimers();
  pod.list.mockReset();
  pod.session.subscribe.mockReset();
});
async function watch() {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let current!: SlideComments;
  let notify!: (url: string) => void;
  pod.session.subscribe.mockImplementation((fn) => {
    notify = fn;
    return vi.fn();
  });
  const Look = ({ consent, open }: { consent: number; open: boolean }) => {
    current = useSlideComments(url, deck, true, consent, open);
    return null;
  };
  const view = await mount(h(Look, { consent: 0, open: true }));
  const ready = async () => {
    await act(async () => {
      await current.store;
    });
  };
  await ready();
  return {
    now: () => current,
    refresh: () => act(() => current.refresh()),
    focus: () => act(() => window.dispatchEvent(new Event("focus"))),
    notice: () => act(() => notify(comment)),
    wait: () => act(() => vi.advanceTimersByTimeAsync(120000)),
    render: async (consent: number, open = true) => {
      await view.render(h(Look, { consent, open }));
      await ready();
    },
  };
}
it.each([
  401, 403,
])("holds automatic checks after a %s until a person asks again", async (status) => {
  pod.list
    .mockRejectedValueOnce(Object.assign(new Error("private"), { status }))
    .mockResolvedValue(loaded);
  const view = await watch();
  expect(view.now().refused).toBe(status);
  await view.focus();
  await view.notice();
  await view.wait();
  await view.render(0, false);
  await view.render(0);
  expect(pod.list).toHaveBeenCalledOnce();
  await view.refresh();
  expect(view.now().refused).toBeUndefined();
  expect(view.now().open).toBe(1);
  await view.focus();
  expect(pod.list).toHaveBeenCalledTimes(3);
});
it("asks again after consent and keeps checking through connection errors", async () => {
  pod.list
    .mockRejectedValueOnce({ status: 403 })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(loaded);
  const view = await watch();
  expect(view.now().refused).toBe(403);
  await view.render(1);
  expect(view.now().refused).toBe(0);
  await view.wait();
  expect(view.now().open).toBe(1);
  expect(view.now().refused).toBeUndefined();
});
it("keeps the last read thread available while a reply is being written", async () => {
  pod.list
    .mockResolvedValueOnce(loaded)
    .mockRejectedValueOnce(Object.assign(new Error("permission"), { status: 403 }))
    .mockResolvedValue([]);
  const view = await watch();
  await view.focus();
  expect(view.now().refused).toBe(403);
  expect(view.now().threads[0]?.root.text).toBe("A thought");
  expect(view.now().may).toEqual({ add: false, change: false });
  await view.notice();
  expect(view.now().threads[0]?.root.text).toBe("A thought");
});
