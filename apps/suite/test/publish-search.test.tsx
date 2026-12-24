// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { usePublishSearchItems } from "../src/apps/publish/state/use-search-items";

const state = vi.hoisted(() => ({ snapshot: {} as object, items: undefined as unknown }));
vi.mock("../src/apps/publish/state/publish-context", () => ({
  usePublish: () => ({ session: { webId: "https://a.example/#me" }, snapshot: state.snapshot }),
}));
vi.mock("@/shell/search/search-context", () => ({
  useAppSearchItems: (_webId: string, _app: string, items: unknown) => {
    state.items = items;
  },
}));
afterEach(cleanup);
function Items() {
  usePublishSearchItems();
  return null;
}

it("offers sites, posts and pages to search once they have loaded", () => {
  const site = "https://a.example/publish/garden/site.ttl";
  const post = "https://a.example/publish/garden/pages/sunday.ttl";
  const empty = "https://a.example/publish/garden/pages/new.ttl";
  const made = "https://a.example/publish/just-made/site.ttl";
  state.snapshot = { status: "loading", sites: [], pages: {} };
  render(<Items />);
  expect(state.items).toBeUndefined();
  state.snapshot = {
    status: "ready",
    sites: [
      { url: site, data: { name: "Garden", description: "Slow notes" } },
      { url: made, data: { name: "Just made", description: "" } },
    ],
    pages: {
      [site]: [
        {
          url: post,
          data: { title: "Old title", kind: "post" },
          changes: { data: { title: "A slower Sunday", kind: "post" } },
        },
        { url: empty, data: { title: "", kind: "page" } },
      ],
    },
  };
  render(<Items />);
  expect(state.items).toMatchObject([
    { id: site, title: "Garden", href: "/publish?site=garden" },
    {
      id: post,
      title: "A slower Sunday",
      parent: "Garden",
      href: "/publish?site=garden&page=sunday",
    },
    { id: empty, title: expect.stringMatching(/./) },
    { id: made, title: "Just made" },
  ]);
});
