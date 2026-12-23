// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { newDeck, newSlide } from "@jeswr/solid-slides";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { act, h, mount } from "../drive-ui-dom";

const fixtures = vi.hoisted(() => ({
  props: undefined as Record<string, unknown> | undefined,
  adapters: [] as unknown[][],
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
    constructor(...args: unknown[]) {
      fixtures.adapters.push(args);
    }
  },
}));
vi.mock("../../src/apps/slides/state/slides-context", () => ({
  useSlides: () => fixtures.slides,
}));

import {
  SHARE_DRAWINGS_NOTICE,
  SHARE_IMAGES_NOTICE,
  SHARE_OPEN_NOTICE,
  ShareDeck,
} from "../../src/apps/slides/components/share-deck";

const url = "https://pod.example/slides/one.ttl";
const session = { storageUrl: "https://pod.example/", webId: "https://pod.example/me" };

it("shares the single deck file and says images are shared separately", async () => {
  const image = "https://pod.example/slides/images/a.png";
  fixtures.slides = {
    session,
    decks: [{ url, etag: '"1"', deck: { ...newDeck("Deck"), slides: [{ ...newSlide(), image }] } }],
  };
  const onClose = vi.fn();
  const ui = await mount(h(ShareDeck, { url, title: "Deck", onClose }));
  await act(async () => {});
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
  expect(fixtures.adapters).toEqual([[session]]);
  const notice = renderToStaticMarkup(fixtures.props?.notice as ReactNode);
  expect(notice).toContain(SHARE_IMAGES_NOTICE.replace("can't", "can&#x27;t"));
  expect(notice).toContain(`<li>${image}</li>`);
  expect(notice).toContain(SHARE_OPEN_NOTICE.replaceAll("'", "&#x27;"));
  const change = fixtures.props?.onOpenChange as (open: boolean) => void;
  change(true);
  expect(onClose).not.toHaveBeenCalled();
  change(false);
  expect(onClose).toHaveBeenCalledTimes(1);
  await ui.unmount();
});
it("leaves out the image notice for a deck without pod images, or one no longer listed", async () => {
  for (const decks of [[{ url, etag: '"1"', deck: newDeck("Deck") }], []]) {
    fixtures.slides = { session, decks };
    const ui = await mount(h(ShareDeck, { url, title: "Deck", onClose: vi.fn() }));
    await act(async () => {});
    const notice = renderToStaticMarkup(fixtures.props?.notice as ReactNode);
    expect(notice).not.toContain("<ul");
    expect(notice).not.toContain("Drawings are separate");
    expect(notice).toContain("another person");
    await ui.unmount();
  }
});
it("lists the deck's pod drawings so the owner knows to share them too (review M2)", async () => {
  const drawing = "https://pod.example/whiteboard/board.ttl";
  fixtures.slides = {
    session,
    decks: [
      { url, etag: '"1"', deck: { ...newDeck("Deck"), slides: [{ ...newSlide(), drawing }] } },
    ],
  };
  const ui = await mount(h(ShareDeck, { url, title: "Deck", onClose: vi.fn() }));
  await act(async () => {});
  const notice = renderToStaticMarkup(fixtures.props?.notice as ReactNode);
  expect(notice).toContain(SHARE_DRAWINGS_NOTICE);
  expect(notice).toContain('aria-label="Drawings to share separately"');
  expect(notice).toContain(`<li>${drawing}</li>`);
  expect(notice).not.toContain("Images to share separately");
  await ui.unmount();
});
