// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { type Deck, newDeck, newSlide, type Slide } from "@jeswr/solid-slides";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { act, h, mount } from "../drive-ui-dom";

const fixtures = vi.hoisted(() => ({
  props: undefined as Record<string, unknown> | undefined,
  load: vi.fn(async (_url: string) => ({
    people: [],
    general: { mode: "restricted" },
    canManage: true,
  })),
  slides: {} as Record<string, unknown>,
}));
vi.mock("../../src/shell/share", () => ({
  ShareDialog: (props: Record<string, unknown>) => {
    fixtures.props = props;
    return null;
  },
  wacShareCapabilities: { publicLinks: true },
}));
vi.mock("../../src/shell/share/verified-wac-adapter", () => ({
  VerifiedWacSharingAdapter: class {
    load = fixtures.load;
    setGeneralAccess = vi.fn();
  },
}));
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => fixtures.slides,
}));

import { ShareDeck } from "../../src/apps/slides/components/share-deck";

const url = "https://pod.example/slides/one.ttl";
const upload = "https://pod.example/slides/3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-one.ttl-plot.png";
const deckWith = (...patches: Partial<Slide>[]): Deck => ({
  ...newDeck("Deck"),
  slides: patches.map((patch, position) => ({ ...newSlide(`${position}`), position, ...patch })),
});
const session = {
  storageUrl: "https://pod.example/",
  webId: "https://pod.example/me",
  fetch: async () => new Response(null, { status: 404 }),
};
async function open(deck: Deck, onClose = vi.fn()) {
  fixtures.slides = {
    session,
    repository: { pictures: async () => [upload] },
  };
  const ui = await mount(h(ShareDeck, { url, deck, onClose }));
  await act(async () => {});
  const { notice } = fixtures.props as { notice?: ReactNode };
  return { ui, notice: notice === undefined ? undefined : renderToStaticMarkup(notice) };
}

it("shares the presentation file under its name, with a link that opens it in Slides", async () => {
  const onClose = vi.fn();
  const { ui, notice } = await open(deckWith({}), onClose);
  expect(fixtures.props).toMatchObject({
    open: true,
    url,
    name: "Deck",
    kind: "document",
    caps: { publicLinks: true },
    groupSession: session,
    groupsRemoveOnly: true,
    suiteHref: `https://suite.example/slides?deck=${encodeURIComponent(url)}`,
  });
  expect(notice).toBeUndefined();
  expect(fixtures.props).not.toHaveProperty("additionalAction");
  const change = fixtures.props?.onOpenChange as (open: boolean) => void;
  change(true);
  expect(onClose).not.toHaveBeenCalled();
  change(false);
  expect(onClose).toHaveBeenCalledTimes(1);
  await ui.unmount();
});
it("shares uploaded pictures along with it, and offers to bring later ones up to date", async () => {
  const { ui, notice } = await open(deckWith({ image: upload }));
  expect(notice).toContain("The picture uploaded to this presentation is shared with it.");
  const action = fixtures.props?.additionalAction as { label: string; run: () => Promise<void> };
  expect(action.label).toBe("Share pictures");
  const adapter = fixtures.props?.adapter as { load: (u: string, s: AbortSignal) => Promise<void> };
  await adapter.load(url, new AbortController().signal);
  await action.run();
  expect(fixtures.load.mock.calls.map(([asked]) => asked)).toContain(upload);
  await ui.unmount();
  const several = await open(deckWith({ image: upload }, { image: upload.replace("plot", "bed") }));
  expect(several.notice).toContain("The 2 pictures uploaded to this presentation are shared");
  await several.ui.unmount();
});
it("names the pictures and drawings kept elsewhere, which are not shared (review M2)", async () => {
  const { ui, notice } = await open(
    deckWith(
      { image: "https://pod.example/photos/my%20plot.png" },
      { drawing: "https://pod.example/whiteboard/board.ttl" },
      { image: "https://elsewhere.example/x.png" },
    ),
  );
  expect(notice).toContain("weren&#x27;t uploaded to this presentation");
  expect(notice).toContain("<li>my plot.png</li>");
  expect(notice).toContain("<li>board.ttl (drawing)</li>");
  expect(notice).not.toContain("elsewhere.example");
  expect(fixtures.props).not.toHaveProperty("additionalAction");
  await ui.unmount();
});
