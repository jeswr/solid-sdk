// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { PageData, StoredPage } from "@jeswr/solid-publish";
import { describe, expect, it, vi } from "vitest";
import {
  addressProblem,
  copyOf,
  draftKey,
  editorDraft,
  editorPage,
  followTitle,
  forgetDraft,
  freshPage,
  keepDraft,
  publishProblem,
  recoverDraft,
  sameDraft,
  savable,
  tagsOf,
  undescribedPictures,
  working,
} from "../src/apps/publish/lib/editor";

const at = new Date("2026-11-10T10:00:00Z");
const page: PageData = {
  title: "Title",
  slug: "title",
  body: "",
  summary: "",
  kind: "page",
  status: "draft",
  position: 0,
  modified: at,
};
const stored = (data: PageData): StoredPage => ({
  url: `https://a.example/${data.slug}`,
  etag: "1",
  data,
});

describe("the form behind the writing screen", () => {
  it("round-trips every field, and clears a picture", () => {
    const form = editorDraft(page);
    expect(form).toEqual({
      title: "Title",
      slug: "title",
      body: "",
      summary: "",
      image: "",
      keywords: "",
      published: "",
    });
    const full: PageData = {
      ...page,
      status: "published",
      published: new Date("2026-10-02T08:30:00Z"),
      image: "https://images.example/a.jpg",
      keywords: ["one", "two"],
    };
    expect(editorPage(full, editorDraft(full), at)).toEqual(full);
    const saved = editorPage(
      full,
      { ...editorDraft(full), image: "", body: "**bold**", keywords: " one, two, ,One " },
      at,
    );
    expect(saved.image).toBeUndefined();
    expect(saved.keywords).toEqual(["one", "two"]);
    expect(saved.body).toBe("**bold**");
    for (const image of ["data:image/png,x", "javascript:x", "/relative.png"])
      expect(() => editorPage(page, { ...form, image }, at)).toThrow(/cover picture/);
    expect(() => editorPage(page, { ...form, slug: "Bad/slug" }, at)).toThrow();
  });
  it("keeps the time of day when the date is not changed, and reads a new date as that day", () => {
    const post = { ...page, published: new Date("2026-10-02T08:30:00Z") };
    const dated = (published: string) =>
      editorPage(post, { ...editorDraft(post), published }, at).published?.toISOString();
    expect(dated("2026-10-02")).toBe("2026-10-02T08:30:00.000Z");
    expect(dated("2026-10-03")).toBe("2026-10-03T12:00:00.000Z");
    expect(dated("")).toBe("2026-10-02T08:30:00.000Z");
    expect(dated("2026-99-99")).toBe("2026-10-02T08:30:00.000Z");
  });
  it("starts a page with an empty title, a free address and the last place in the menu", () => {
    const first = freshPage("page", []);
    expect(first).toMatchObject({ slug: "untitled-page", position: 0, status: "draft" });
    expect(editorDraft(first).title).toBe("");
    expect(editorPage(first, editorDraft(first), at).title).toBe("Untitled page");
    const next = freshPage("post", [stored({ ...page, slug: "untitled-post", position: 4 })]);
    expect(next).toMatchObject({ slug: "untitled-post-2", position: 5 });
  });
  it("follows the title with the address until someone chooses one", () => {
    const taken = ["seeds"];
    const draft = editorDraft(freshPage("post", []));
    const slug = followTitle(draft, "Seeds", "post", taken);
    expect(slug).toBe("seeds-2");
    expect(followTitle({ ...draft, title: "Seeds", slug }, "Seeds in", "post", taken)).toBe(
      "seeds-in",
    );
    expect(followTitle({ ...draft, title: "Seeds", slug: "mine" }, "Other", "post", taken)).toBe(
      "mine",
    );
  });
  it("opens private edits to a published page before the page itself", () => {
    const changed = { ...page, title: "Changed" };
    expect(working(stored(page))).toBe(page);
    expect(working({ ...stored(page), changes: { url: "", etag: "", data: changed } })).toBe(
      changed,
    );
  });
  it("says in plain words why a page can't be published", () => {
    const form = editorDraft(page);
    const problem = (change: object, taken: string[] = []) =>
      publishProblem({ ...form, ...change }, taken, "2026-11-10");
    expect(problem({})).toBeUndefined();
    expect(problem({ title: "  " })).toMatch(/title/);
    expect(problem({ slug: "Two words" })).toMatch(/small letters/);
    expect(problem({}, ["title"])).toMatch(/already/);
    expect(problem({ published: "2026-11-10" })).toBeUndefined();
    expect(problem({ published: "2026-11-11" })).toMatch(/future/);
    expect(addressProblem("fine", [])).toBeUndefined();
  });
  it("saves words even while the address or picture is not usable yet", () => {
    const form = { ...editorDraft(page), body: "Words", slug: "half typed", image: "ima" };
    expect(savable(page, form, [], at)).toMatchObject({ slug: "title", body: "Words" });
    expect(savable(page, form, [], at).image).toBeUndefined();
    const good = { ...form, slug: "new", image: "https://a.example/b.png" };
    expect(savable(page, good, [], at)).toMatchObject({ slug: "new", image: good.image });
    expect(savable(page, good, ["new"], at).slug).toBe("title");
  });
  it("tidies tags and counts pictures without a description", () => {
    expect(tagsOf(" Garden, garden,, Tea ")).toEqual(["Garden", "Tea"]);
    expect(undescribedPictures("![](a) ![ ](b) ![Hens](c)")).toBe(2);
    expect(undescribedPictures("words")).toBe(0);
  });
});
describe("words kept on this device", () => {
  const key = draftKey(
    "https://one.example/#me",
    "demo:https://pod.example/",
    "https://pod.example/p",
  );
  const form = { ...editorDraft(page), title: "2026-01-01", body: "Offline work\n**preserved**" };
  it("belong to one person, storage and page", () => {
    const others = [
      draftKey("https://two.example/#me", "demo:https://pod.example/", "https://pod.example/p"),
      draftKey("https://one.example/#me", "solid:https://pod.example/", "https://pod.example/p"),
      draftKey("https://one.example/#me", "demo:https://pod.example/", "https://pod.example/q"),
    ];
    for (const other of others) expect(other).not.toBe(key);
    const map = new Map<string, string>();
    const storage = {
      getItem: (name: string) => map.get(name) ?? null,
      setItem: (name: string, value: string) => void map.set(name, value),
    };
    expect(keepDraft(storage, key, form, at)).toBe(true);
    const kept = recoverDraft(storage, key);
    expect(kept).toEqual({ draft: form, base: at.toISOString() });
    expect(sameDraft(kept?.draft ?? editorDraft(page), form)).toBe(true);
    expect(sameDraft(form, editorDraft(page))).toBe(false);
    expect(recoverDraft(storage, "another")).toBeUndefined();
    map.set("another", map.get(key) as string);
    expect(recoverDraft(storage, "another")).toBeUndefined();
  });
  it("are read from the older form too", () => {
    const { published: _published, ...older } = form;
    const raw = JSON.stringify({ key, draft: { ...older, extra: 1 } });
    expect(recoverDraft({ getItem: () => raw }, key)).toEqual({ draft: form, base: "" });
  });
  it("are ignored when storage is missing, full, blocked or damaged", () => {
    const denied = () => {
      throw new Error("denied");
    };
    expect(recoverDraft(undefined, key)).toBeUndefined();
    expect(recoverDraft({ getItem: denied }, key)).toBeUndefined();
    expect(keepDraft(undefined, key, form, at)).toBe(false);
    expect(keepDraft({ setItem: denied }, key, form, at)).toBe(false);
    expect(() => forgetDraft(undefined, key)).not.toThrow();
    expect(() => forgetDraft({ removeItem: denied }, key)).not.toThrow();
    const remove = { removeItem: vi.fn() };
    forgetDraft(remove, key);
    expect(remove.removeItem).toHaveBeenCalledWith(key);
    for (const raw of [
      "",
      "{",
      "null",
      "0",
      "[]",
      '{"key":"wrong","draft":{}}',
      '{"key":"key"}',
      '{"key":"key","draft":null}',
      '{"key":"key","draft":{"title":12}}',
    ])
      expect(recoverDraft({ getItem: () => raw }, "key")).toBeUndefined();
  });
});

it("starts a copy as a private draft with an address and a place of its own", () => {
  const original: PageData = {
    ...page,
    title: "Tides",
    slug: "tides",
    body: "High water",
    image: "https://pod.example/a.png",
    keywords: ["Sea"],
    status: "published",
    published: at,
    position: 3,
  };
  const stored = (data: PageData, changes?: PageData): StoredPage => ({
    url: data.slug,
    etag: "1",
    data,
    ...(changes ? { changes: { url: "c", etag: "1", data: changes } } : {}),
  });
  const first = copyOf(original, [stored(original)]);
  expect(first).toMatchObject({
    title: "Copy of Tides",
    slug: "copy-of-tides",
    body: "High water",
    image: original.image,
    keywords: ["Sea"],
    kind: "page",
    status: "draft",
    position: 4,
  });
  expect(first).not.toHaveProperty("published");
  const second = copyOf(original, [stored(original, { ...original, slug: "copy-of-tides" })]);
  expect(second.slug).toBe("copy-of-tides-2");
});
