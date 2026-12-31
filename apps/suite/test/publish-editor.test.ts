// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { PageData, StoredPage } from "@jeswr/solid-publish";
import { describe, expect, it, vi } from "vitest";
import {
  addressProblem,
  copyOf,
  draftKey,
  draftSource,
  editorDraft,
  editorPage,
  followTitle,
  forgetDraft,
  freshPage,
  keepDraft,
  openPageDraft,
  publishProblem,
  recoverDraft,
  sameDraft,
  savable,
  tagsOf,
  undescribedPictures,
  working,
} from "../src/apps/publish/lib/editor";
import { combineDrafts, sameRevision } from "../src/apps/publish/lib/compare";
import { allowDeviceWrites, discardUnsavedKeys } from "../src/lib/session/device-storage";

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
  it("compares the two saved records and the page kind independently of wall time",()=>{
    const first = stored(page);
    const source=draftSource(first);
    expect(sameRevision(source,first)).toBe(true);
    expect(sameRevision(source,undefined)).toBe(false);
    expect(sameRevision(undefined,undefined)).toBe(true);
    expect(sameRevision(undefined,first)).toBe(false);
    const changed={...first,etag:"2"};
    expect(sameRevision(source,changed)).toBe(false);
    const edited={...first,changes:{...first,etag:"new draft"}};
    expect(sameRevision(source,edited)).toBe(false);
    expect(sameRevision(draftSource(edited),edited)).toBe(true);
    expect(sameRevision(draftSource(edited),{...edited,changes:first})).toBe(false);
    const mine={...source.draft,body:"Here"};
    expect(combineDrafts(undefined,mine,first)).toBeUndefined();
    expect(combineDrafts(source,mine,{...first,etag:""})).toBeUndefined();
    expect(combineDrafts(source,mine,stored({...page,kind:"post"}))).toBeUndefined();
    expect(combineDrafts(source,mine,stored({...page,status:"published"}))).toBeUndefined();
    const live = stored({...page,status:"published" });
    expect(combineDrafts(draftSource(live),mine,{...live,etag:"2"})).toBeUndefined();
    const privateEdits={...live,changes:stored({...page,summary:"Saved"})};
    expect(combineDrafts(draftSource(live),mine,privateEdits)).toEqual({...mine,summary:"Saved"});
    expect(combineDrafts(draftSource(privateEdits),mine,live)).toBeUndefined();
    expect(combineDrafts(draftSource(privateEdits),mine,{...privateEdits,changes:{...first,etag:""}})).toBeUndefined();
    expect(combineDrafts(draftSource(privateEdits),{...mine,summary:"Saved"},{...privateEdits,changes:stored({...page,summary:"Again"})})).toEqual({...mine,summary:"Again"});
  });
  it("keeps saved metadata alongside local work and asks about competing values",()=>{
    const source=draftSource(stored(page));
    const mine={...source.draft,body:"New",summary:"Same",title:"Caption",slug:"caption"};
    expect(combineDrafts(source,mine,stored({...page,summary:"Same",keywords:["Notes"],image:"https://example.org/a.png"}))).toEqual({...mine,keywords:"Notes",image:"https://example.org/a.png"});
    for(const fields of [{title:"Another"},{slug:"other"},{summary:"Different"},{body:"Saved"}]){
      expect(combineDrafts(source,mine,stored({...page,...fields}))).toBeUndefined();
    }
    expect(combineDrafts(source,mine,stored({...page,body:"New"}))).toEqual(mine);
    expect(combineDrafts(source,source.draft,stored({...page,body:"New"}))?.body).toBe("New");
  });
  it("combines edits to distinct paragraphs without rewriting any unchanged Markdown",()=>{
    const separate=(body:string)=>body.split("|").join("\n\n");
    const start=separate("## At sea|First day|*Second* day|Third day\n");
    const source=draftSource(stored({...page,body:start}));
    const here=start.replace("First","Early");
    const there=start.replace("Third","Last");
    const merged = combineDrafts(source,{...source.draft,body:here},stored({...page,body:there}));
    expect(merged?.body).toBe(there.replace("First","Early"));
    const common = combineDrafts(source,{...source.draft,body:here.replace("sea","home")},stored({...page,body:there.replace("sea","home")}));
    expect(common?.body).toBe(merged?.body.replace("sea","home"));
  });
  it.each([
    ["A","B","C"],
    ["A|B","C|B","D|B"],
    ["A|B","C|B","A|B|D"],
    ["A|B","A|C|B","A|D"],
    ["A|B","B|A","A|C"],
    ["A|B|A","X|B|A","A|B|Y"],
    ["A|B","B|B","A|C"],
    ["A|B","C|B","A|C"],
    ["A|B","## Changed|B","A|C"],
    ["A|B","## Changed|B","A|### New"],
    ["A|B","X|B","A|### New"],
    ["A|B","X|B","A|C\n"],
    ["A|B","X\n\n\nB","A|C"],
    ["\nA|B","\nX|B","\nA|C"],
    ["A|[one]: https://example.org/|B","X|[one]: https://example.org/|B","A|[one]: https://example.org/|C"],
    ["> A|B","> C|B","> A|D"],
  ])("leaves ambiguous edits to the author in case %#",(base,local,other)=>{
    const words=(value:string)=>value.replaceAll("|","\n\n");
    const source=draftSource(stored({...page,body:words(base)}));
    expect(combineDrafts(source,{...source.draft,body:words(local)},stored({...page,body:words(other)}))).toBeUndefined();
  });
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

describe("copies kept while several tabs are writing", () => {
  const id = [
    "https://one.example/#me",
    "solid:https://pod.example/",
    "https://pod.example/p",
  ] as const;
  const saved = editorDraft(page);
  const first = { ...saved, body: "Morning" };
  const second = { ...saved, body: "Evening" };
  function device() {
    const data = new Map<string, string>();
    return {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (name: string) => data.get(name) ?? null,
      setItem: (name: string, value: string) => {
        data.set(name, value);
      },
      removeItem: (name: string) => {
        data.delete(name);
      },
      clear: () => data.clear(),
    };
  }
  it("recovers each saved copy separately within the right page and account", () => {
    const storage = device();
    const a = openPageDraft(storage, ...id, saved, "a");
    const b = openPageDraft(storage, ...id, saved, "b");
    expect(a.keep(first, at)).toBe(true);
    expect(b.keep(second, at)).toBe(true);
    expect(openPageDraft(storage, ...id, saved, "b").recovered?.draft).toEqual(second);
    expect(openPageDraft(storage, ...id, second, "b").recovered?.draft).toEqual(first);
    expect(openPageDraft(storage, id[0], id[1], `${id[2]}2`, saved).recovered).toBeUndefined();
    expect(openPageDraft(storage, "other", id[1], id[2], saved).recovered).toBeUndefined();
    const reopened = openPageDraft(storage, ...id, saved, "c");
    expect(reopened.recovered?.draft).toEqual(first);
    reopened.forget();
    const last = openPageDraft(storage, ...id, saved);
    expect(last.recovered?.draft).toEqual(second);
    last.forget();
    expect(storage.length).toBe(0);
  });
  it("recognises the starting version on another device and keeps the words even when space is short",()=>{
    const storage=device();
    const source=draftSource(stored(page));
    const current=openPageDraft(storage,...id,saved);
    expect(current.keep(first,at,source)).toBe(true);
    expect(openPageDraft(storage,...id,saved).recovered?.source).toEqual(source);
    const name=draftKey(...id);
    const write=storage.setItem;
    storage.setItem=(key,raw)=>{
      if(raw.includes('"source"'))throw new Error("Full");
      write(key,raw);
    };
    expect(current.keep(second,at,source)).toBe(true);
    expect(recoverDraft(storage,name)).toEqual({draft:second,base:at.toISOString()});
    for(const damaged of [null,"",false,{}, {...source,etag:0},{...source,change:42},{...source,kind:"unknown"},{...source,status:"unknown"},{...source,draft:null},{...source,draft:{...first,body:42}}]){
      write(name,JSON.stringify({key:name,draft:first,source:damaged}));
      expect(recoverDraft(storage,name)).toEqual({draft:first,base:""});
    }
  });
  it("retires a shared copy only if its contents still match, including after later typing", () => {
    const storage = device();
    const legacy = `publish:editor:1:${JSON.stringify(id)}`;
    keepDraft(storage, legacy, first, at);
    const editor = openPageDraft(storage, ...id, saved);
    expect(editor.recovered?.draft).toEqual(first);
    keepDraft(storage, legacy, second, at);
    keepDraft(storage, draftKey(...id), second, at);
    expect(editor.keep({ ...first, title: "After lunch" }, at)).toBe(true);
    expect(storage.length).toBe(3);
    editor.forget();
    expect(recoverDraft(storage, legacy)?.draft).toEqual(second);
    expect(recoverDraft(storage, draftKey(...id))?.draft).toEqual(second);
    expect(storage.length).toBe(2);
  });
  it("leaves unreadable copies alone and reports when the device cannot keep the words", () => {
    const missing = openPageDraft(undefined, ...id, saved);
    expect(missing.keep(first, at)).toBe(false);
    missing.forget();
    const storage = device();
    storage.setItem(draftKey(...id), "{");
    const editor = openPageDraft(storage, ...id, saved);
    expect(editor.recovered).toBeUndefined();
    expect(editor.keep(first, at)).toBe(true);
    expect(storage.getItem(draftKey(...id))).toBe("{");
    storage.getItem = () => {
      throw new Error("Blocked");
    };
    expect(openPageDraft(storage, ...id, saved).recovered).toBeUndefined();
    expect(editor.keep(second, at)).toBe(false);
    editor.forget();
    expect(storage.length).toBe(2);
  });
  it("discards every tab's copy on request at sign-out and stops late writes", () => {
    const storage = device();
    const a = openPageDraft(storage, ...id, saved, "a");
    const b = openPageDraft(storage, ...id, saved, "b");
    a.keep(first, at);
    b.keep(second, at);
    keepDraft(storage, draftKey("other", id[1], id[2]), second, at);
    try {
      discardUnsavedKeys(id[0], storage);
      expect(storage.length).toBe(1);
      expect(a.keep(first, at)).toBe(false);
      expect(b.keep(second, at)).toBe(false);
      expect(openPageDraft(storage, "other", id[1], id[2], saved).recovered?.draft).toEqual(second);
    } finally {
      allowDeviceWrites({ webId: id[0] });
    }
  });
});
