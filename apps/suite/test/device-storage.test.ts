// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarCacheKey } from "../src/apps/calendar/state/offline-cache";
import { contactsCacheKey } from "../src/apps/contacts/state/offline-cache";
import { readTodayCopy, saveTodayCopy } from "../src/apps/home/state/today-copy";
import { HOME_TODAY_PREFIX } from "../src/apps/home/state/today-copy-key";
import { CACHE_PREFIX as TASKS_CACHE_PREFIX } from "../src/apps/tasks/state/offline-cache-key";
import { tripChangesKey } from "../src/apps/trips/lib/data/offline-key";
import { walletArchiveKey, walletCacheKey } from "../src/apps/wallet/state/offline-cache-key";
import {
  DEVICE_DATABASES,
  discardCopies,
  KEPT_DATABASES,
  SHARED_DATABASES,
  settleCopies,
} from "../src/lib/session/device-databases";
import {
  clearCopiedKeys,
  clearOfflineCopies,
  countUnsavedKeys,
  DEVICE_KEYS,
  discardUnsavedKeys,
  entryFor,
  onDiscardUnsaved,
  purgeDeviceKeys,
} from "../src/lib/session/device-storage";
import { editNamespace } from "../src/lib/session/edit-scope";
import { closeOpenCopies, registerOpenCopy, signedOutHere } from "../src/lib/session/open-copies";
import { ACCOUNTS_KEY, serializeAccounts } from "../src/shell/lib/accounts-store";
import { clearSavedCopies } from "../src/shell/lib/settings-offline";

const todayKey = (webId: string, storageUrl: string) =>
  `${HOME_TODAY_PREFIX}${webId}\u0000${storageUrl}`;
const alice = {
  id: "solid:alice",
  kind: "solid" as const,
  webId: "https://alice.example/profile#me",
  storageUrl: "https://alice.example/",
};
const bob = {
  id: "solid:bob",
  kind: "solid" as const,
  webId: "https://alice.example/profile#me2",
  storageUrl: "https://bob.example/",
};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

it("forgets presentation stars for just the departing account and storage", () => {
  const key = (account: typeof alice, address: string) =>
    `solid-slides:starred:${JSON.stringify([account.webId, `${account.kind}:${account.storageUrl}`, address])}`;
  const other = { ...alice, storageUrl: "https://other.example/" };
  const saved = [key(alice, "one"), key(alice, "two"), key(bob, "one"), key(other, "one")];
  for (const name of saved) localStorage.setItem(name, "1");
  purgeDeviceKeys(alice, [bob, other]);
  expect(saved.map((name) => localStorage.getItem(name))).toEqual([null, null, "1", "1"]);
  purgeDeviceKeys();
  expect(localStorage.length).toBe(0);
});

describe("the list of per-account storage", () => {
  /**
   * Names built from an account that are not storage: Web Locks, which hold nothing. Anything
   * else belongs in `DEVICE_KEYS` or `DEVICE_DATABASES`.
   */
  const Locks = [
    "solid-suite:chat-migrate:",
    "suite.notes.capture-drain\u0000",
    "suite.notes.change-drain\u0000",
    "tasks.reminder-delivery.",
  ];
  const listed = [
    ...DEVICE_KEYS.map(({ prefix }) => prefix),
    ...DEVICE_DATABASES.map(({ prefix }) => prefix),
    ...Object.keys(KEPT_DATABASES),
    ...Locks,
  ];
  const constant = /const ([A-Za-z_]\w*)(?:: string)? =\s*"([^"\n]*)"/g;
  /** `some.name.${…webId…}` and the like, as the text before the account. */
  function accountNames(source: string): string[] {
    const constants = new Map(
      [...source.matchAll(constant)].map(([, name, value]) => [name, value]),
    );
    return [...source.matchAll(/`([^`]*)`/g)].flatMap(([, template = ""]) => {
      const text = template.replace(
        /\$\{([A-Za-z_]\w*)\}/g,
        (whole, name) => constants.get(name) ?? whole,
      );
      const at = text.indexOf("${");
      const head = text.slice(0, at).replaceAll("\\u0000", "\u0000");
      const named = /webId|accountId|account|owner|identity|scope/i.test(
        text.slice(at, text.indexOf("}", at)),
      );
      // Two separators or more, as every storage name has, and no spaces: not prose or a URL.
      return at > 0 && named && /^[a-z][\w-]*[.:][\w.:-]*[.:-]$/i.test(head.replace("\u0000", ":"))
        ? [head]
        : [];
    });
  }
  function sources(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    });
  }

  it("covers every storage name the source builds from an account", () => {
    const missing = sources("src").flatMap((path) =>
      accountNames(readFileSync(path, "utf8"))
        .filter((head) => !listed.some((prefix) => head.startsWith(prefix)))
        .map((head) => `${path}: ${head}`),
    );
    expect(
      missing,
      "Add the name to DEVICE_KEYS (device-storage.ts) or DEVICE_DATABASES (device-databases.ts) and choose what signing out does with it.",
    ).toEqual([]);
  });

  it("covers every database with one name for all accounts", () => {
    const opened = sources("src").flatMap((path) => {
      const source = readFileSync(path, "utf8");
      const constants = new Map(
        [...source.matchAll(constant)].map(([, name, value]) => [name, value]),
      );
      return [
        ...source.matchAll(/\b(?:indexedDB|factory)\.open\(\s*(?:"([^"]+)"|([A-Z_]+)\b)/g),
      ].map(([, text, name = ""]) => text ?? constants.get(name) ?? `${path}: ${name}`);
    });
    expect([...new Set(opened)].sort()).toEqual(Object.keys(SHARED_DATABASES).sort());
  });

  it("recognises a new name, one behind a constant and a lock", () => {
    expect(accountNames("`suite.new.v1.${account.id}`")).toEqual(["suite.new.v1."]);
    expect(accountNames('const KEY = "suite.other.v1.";\n`${KEY}${webId}`')).toEqual([
      "suite.other.v1.",
    ]);
    expect(accountNames("`Signed in as ${webId}` `https://x.example/${owner}`")).toEqual([]);
  });

  it("names what every kept record is for, and lists no prefix that another one hides", () => {
    for (const entry of DEVICE_KEYS) {
      if (entry.atSignOut === "kept") expect(entry.why, entry.prefix).not.toBe("");
      expect(entryFor(`${entry.prefix}x`), entry.prefix).toBe(entry);
    }
  });
});

describe("purging and counting", () => {
  it("removes one account's records and leaves one whose WebID only starts the same", () => {
    const keys = ({ webId }: typeof alice) => [
      `suite.notes.labels.${webId}`,
      `events:reply:${webId}:https://host.example/e.ttl`,
      `recipes:opened:${webId}`,
    ];
    // The only copy of unsaved boards stays.
    const board = `whiteboard.drafts.v1:${encodeURIComponent(alice.webId)}:x`;
    localStorage.setItem(board, "{}");
    for (const key of [...keys(alice), ...keys(bob)]) localStorage.setItem(key, "[]");
    localStorage.setItem("whiteboard.drafts.owner", alice.webId);
    const upload = `suite.drive.upload-job.${JSON.stringify([alice.storageUrl, alice.webId])}.x`;
    sessionStorage.setItem(upload, "{}");
    purgeDeviceKeys(alice);
    expect(Object.keys(localStorage).sort()).toEqual(
      [...keys(bob), board, "whiteboard.drafts.owner"].sort(),
    );
    expect(localStorage.getItem("whiteboard.drafts.owner")).toBe("");
    expect(sessionStorage.getItem(upload)).toBeNull();
  });

  it("lists everything Chat keeps, and removes the people and rooms it names", () => {
    const kinds = /type Kind =([^;]+);/.exec(
      readFileSync(join("src/apps/chat/state/local-state.ts"), "utf8"),
    )?.[1];
    const names = [...(kinds ?? "").matchAll(/"([^"]+)"/g)].map(([, name]) => name as string);
    expect(names).toContain("blocked-here");
    const key = (kind: string) =>
      `solid-suite:chat:v1:${kind}:${JSON.stringify([alice.webId, "https://carol.example/"])}`;
    for (const name of names) {
      expect(entryFor(key(name)), name).toBeDefined();
      localStorage.setItem(key(name), "{}");
    }
    purgeDeviceKeys(alice, [bob]);
    // A block that only this device knows of still holds at the next sign-in.
    expect(names.filter((name) => localStorage.getItem(key(name)) !== null).sort()).toEqual([
      "access",
      "blocked-here",
      "draft",
      "outbox",
    ]);
  });

  it("removes Journal's drafts and what was being typed in Tasks", () => {
    const journal = `journal:draft:1:${JSON.stringify([alice.webId, alice.storageUrl, "new"])}`;
    // From before the account moved to another storage: a diary must not outlive the session.
    const earlier = `journal:draft:1:${JSON.stringify([alice.webId, "https://other.example/", "new"])}`;
    const elsewhere = [
      `journal:draft:1:${JSON.stringify([bob.webId, bob.storageUrl, "new"])}`,
      "journal:draft:1:not json",
    ];
    for (const key of [journal, earlier, ...elsewhere]) localStorage.setItem(key, "{}");
    const typing = ({ webId }: typeof alice) => `suite.tasks.draft.v1:${webId}:composer`;
    for (const account of [alice, bob]) sessionStorage.setItem(typing(account), "{}");
    const link = ({ webId, storageUrl }: typeof alice) =>
      `suite.bookmarks.unsent.v1:${webId}\u0000${storageUrl}`;
    sessionStorage.setItem(link(alice), "[]");
    const draft = ({ webId, storageUrl }: typeof alice) =>
      `suite.bookmarks.quick.v1:${webId}\u0000${storageUrl}`;
    for (const account of [alice, bob]) sessionStorage.setItem(draft(account), "[]");
    purgeDeviceKeys(alice);
    expect(Object.keys(localStorage).sort()).toEqual([...elsewhere].sort());
    expect(Object.keys(sessionStorage)).toEqual([typing(bob), draft(bob)]);
  });

  it("removes the event an account was writing", () => {
    const writing = ({ webId }: typeof alice) => `events:form:${webId}`;
    for (const account of [alice, bob]) sessionStorage.setItem(writing(account), "{}");
    purgeDeviceKeys(alice);
    expect(Object.keys(sessionStorage)).toEqual([writing(bob)]);
  });

  it("counts an unsaved board once, however many tabs kept a copy", () => {
    const shared = `whiteboard.drafts.v1:${encodeURIComponent(alice.webId)}:x`;
    const board = (id: string) => JSON.stringify({ boards: [{ id }] });
    localStorage.setItem(shared, board("one"));
    localStorage.setItem(`${shared}:one`, board("one"));
    localStorage.setItem(`${shared}:one:tab`, board("one"));
    localStorage.setItem(`${shared}:two`, board("two"));
    localStorage.setItem(`${shared}:bad`, "not json");
    expect(countUnsavedKeys([alice.webId], localStorage)).toEqual({ boards: 2 });
  });

  it("keeps what another signed-in account of the same WebID uses", () => {
    localStorage.setItem(`suite.notes.labels.${alice.webId}`, "[]");
    localStorage.setItem(`suite.recentSearches.v1.${alice.id}`, "[]");
    purgeDeviceKeys(alice, [{ webId: alice.webId, storageUrl: alice.storageUrl }]);
    expect(Object.keys(localStorage)).toEqual([`suite.notes.labels.${alice.webId}`]);
  });

  it("clears the Wallet archive only for the signed-out account and storage", () => {
    const now = walletArchiveKey(alice.webId, alice.storageUrl);
    const other = walletArchiveKey(alice.webId, "https://other.example/");
    const theirs = walletArchiveKey(bob.webId, alice.storageUrl);
    for (const id of [now, other, theirs]) localStorage.setItem(id, "[]");
    purgeDeviceKeys(alice, [{ webId: alice.webId, storageUrl: "https://other.example/" }]);
    expect(Object.keys(localStorage).sort()).toEqual([other, theirs].sort());
  });

  // One person's two storages: signing out of one used to leave its cards for the other's sake.
  it("removes the copies of the storage that is signed out of, not of the person's other one", () => {
    const second = "https://second.example/";
    const copies = (storageUrl: string) =>
      [walletCacheKey, contactsCacheKey, calendarCacheKey, todayKey].map((key) =>
        key(alice.webId, storageUrl),
      );
    for (const key of [...copies(alice.storageUrl), ...copies(second)])
      localStorage.setItem(key, "{}");
    purgeDeviceKeys(alice, [{ webId: alice.webId, storageUrl: second }]);
    expect(Object.keys(localStorage).sort()).toEqual(copies(second).sort());
    // The same storage through another account is still in use.
    const same = { webId: alice.webId, storageUrl: second };
    purgeDeviceKeys({ ...alice, ...same }, [same, bob]);
    expect(Object.keys(localStorage).sort()).toEqual(copies(second).sort());
    purgeDeviceKeys(alice, [bob]);
    expect(localStorage.length).toBe(0);
  });

  it("clears every storage's copy of a person, and one storage's when Offline is turned off", () => {
    const second = "https://second.example/";
    const [wallet, other] = [alice.storageUrl, second].map((url) =>
      walletCacheKey(alice.webId, url),
    ) as [string, string];
    // Tasks doesn't follow that setting.
    const tasks = `${TASKS_CACHE_PREFIX}${alice.webId}\u0000${alice.storageUrl}`;
    for (const key of [wallet, other, tasks, walletCacheKey(bob.webId, bob.storageUrl)])
      localStorage.setItem(key, "{}");
    const today = todayKey(alice.webId, alice.storageUrl);
    localStorage.setItem(today, "{}");
    clearOfflineCopies(alice, localStorage);
    expect(Object.keys(localStorage)).not.toContain(wallet);
    expect(Object.keys(localStorage)).not.toContain(today);
    expect(localStorage.length).toBe(3);
    localStorage.setItem(wallet, "{}");
    clearCopiedKeys([alice.webId], localStorage);
    expect(Object.keys(localStorage)).toEqual([walletCacheKey(bob.webId, bob.storageUrl)]);
  });

  it("without an account removes everyone's, but not settings, unsaved work or guests' replies", () => {
    const kept = [
      `suite.prefs.v1.${alice.id}`,
      `suite:calendar:outbox:${bob.webId}`,
      "events:reply:anonymous:https://host.example/e.ttl",
      "recipes:device:anonymous:kitchen",
      "unrelated",
    ];
    for (const key of [
      ...kept,
      `suite.recentSearches.v1.${alice.id}`,
      `suite.notes.labels.${bob.webId}`,
    ])
      localStorage.setItem(key, "[]");
    purgeDeviceKeys();
    expect(Object.keys(localStorage).sort()).toEqual([...kept].sort());
  });

  // The picture stayed on the device after sign-out without a word.
  it("counts a new note that has only a picture", () => {
    const draft = (images: object[]) =>
      localStorage.setItem(
        "notes-capture-draft:tab1",
        JSON.stringify({ webId: alice.webId, title: "", body: "", images }),
      );
    draft([{ src: "", alt: "", picture: "p" }]);
    expect(countUnsavedKeys([alice.webId], localStorage)).toEqual({ noteDrafts: 1 });
    draft([]);
    expect(countUnsavedKeys([alice.webId], localStorage)).toEqual({});
  });

  it("clears Recipes' copies, and keeps its choices and the notes that aren't saved", () => {
    const note = `recipes:note-drafts:${alice.webId}:https://alice.example/recipes/soup`;
    const timers = `recipes:device:${alice.webId}:kitchen`;
    for (const key of [
      `recipes:copy:${alice.webId}:box:${alice.storageUrl}`,
      `recipes:copy:${alice.webId}:list:${alice.storageUrl}`,
      timers,
      note,
    ])
      localStorage.setItem(key, "{}");
    clearCopiedKeys([alice.webId], localStorage);
    expect(Object.keys(localStorage).sort()).toEqual([timers, note].sort());
    purgeDeviceKeys(alice, [], [localStorage]);
    expect(Object.keys(localStorage)).toEqual([note]);
    expect(countUnsavedKeys([alice.webId], localStorage)).toEqual({ noteDrafts: 1 });
    discardUnsavedKeys(alice.webId, localStorage);
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("counts each piece of unsaved work once and discards it with the apps told", () => {
    const note = (url: string) => JSON.stringify({ snapshot: { note: { url } } });
    const drafts = `suite.notes.pending-drafts.${alice.webId}`;
    localStorage.setItem(`${drafts}:https://alice.example/n:tab1`, note("https://alice.example/n"));
    localStorage.setItem(`${drafts}:https://alice.example/n:tab2`, note("https://alice.example/n"));
    localStorage.setItem(
      "notes-capture-draft:tab1",
      JSON.stringify({ webId: alice.webId, title: " " }),
    );
    localStorage.setItem(
      `solid-suite:contacts:intent:${encodeURIComponent(alice.webId)}:${encodeURIComponent(alice.storageUrl)}:1`,
      "{}",
    );
    localStorage.setItem(`suite.home.pending-deletes:${alice.webId}`, JSON.stringify([1, 2]));
    localStorage.setItem(`suite:calendar:outbox:${alice.webId}`, "not json");
    expect(countUnsavedKeys([alice.webId, alice.webId], localStorage)).toEqual({
      noteDrafts: 1,
      contacts: 1,
      deletions: 2,
    });
    expect(countUnsavedKeys([bob.webId], localStorage)).toEqual({});
    const slides = `solid-slides:drafts:solid:${alice.webId}:${alice.storageUrl}`;
    const deck = (url: string) => ({ url });
    const entry = (value: object) => ({ at: 1, value: JSON.stringify(value) });
    localStorage.setItem(
      slides,
      JSON.stringify({
        version: 2,
        windows: {
          a: entry({ drafts: [deck("1"), deck("2")], conflicts: [deck("1")], trash: [] }),
          b: entry({ drafts: [deck("2")], conflict: deck("3") }),
          c: { at: 1, value: "not json" },
        },
      }),
    );
    expect(countUnsavedKeys([alice.webId], localStorage).presentations).toBe(3);
    localStorage.setItem(slides, JSON.stringify([deck("1")]));
    expect(countUnsavedKeys([alice.webId], localStorage).presentations).toBe(1);
    // Other people's presentations are a list of addresses, not work that could be lost.
    localStorage.setItem(slides.replace("drafts", "shared"), JSON.stringify([deck("4")]));
    expect(countUnsavedKeys([alice.webId], localStorage).presentations).toBe(1);
    purgeDeviceKeys(alice, [], [localStorage]);
    expect(localStorage.getItem(slides.replace("drafts", "shared"))).toBeNull();
    expect(localStorage.getItem(slides)).not.toBeNull();
    // Answers to a form wait like other unsaved work; a visitor's belong to no account.
    const answers = (who: string) => `forms:answers:${who}:https://host.example/f.ttl#form`;
    for (const who of [alice.webId, "visitor"])
      localStorage.setItem(answers(who), JSON.stringify({ id: "1", inputs: { a: "", b: "Hi" } }));
    localStorage.setItem(
      `${answers(alice.webId)}2`,
      JSON.stringify({ id: "2", inputs: { a: "" } }),
    );
    localStorage.setItem(`${answers(alice.webId)}3`, "{}");
    expect(countUnsavedKeys([alice.webId], localStorage).formAnswers).toBe(1);
    purgeDeviceKeys(alice, [], [localStorage]);
    expect(localStorage.getItem(answers(alice.webId))).not.toBeNull();
    // Changes to trips made offline wait too, and go only when they are discarded.
    const trips = tripChangesKey(alice.webId, alice.storageUrl);
    localStorage.setItem(trips, JSON.stringify({ waiting: ["a", "b"] }));
    expect(countUnsavedKeys([alice.webId], localStorage).trips).toBe(2);
    purgeDeviceKeys(alice, [], [localStorage]);
    expect(localStorage.getItem(trips)).not.toBeNull();
    // The names of other people's spreadsheets go with the unsent edits they were kept for.
    localStorage.setItem(`suite.sheets.opened.v1:${alice.webId}`, "[]");
    discardUnsavedKeys(alice.webId, localStorage);
    expect(Object.keys(localStorage)).toEqual([answers("visitor")]);
    localStorage.clear();
    localStorage.setItem(slides, JSON.stringify([deck("1")]));
    const told = vi.fn();
    const stop = onDiscardUnsaved(told);
    discardUnsavedKeys(alice.webId, localStorage);
    stop();
    expect(told).toHaveBeenCalledExactlyOnceWith(alice.webId);
    expect(localStorage.length).toBe(0);
  });

  it("keeps photos' unfinished access changes, without the people of photos in the trash", () => {
    const key = `suite.photos.access.v1:${JSON.stringify([alice.kind, alice.webId, alice.storageUrl])}`;
    const who = { type: "webid", id: "https://friend.example/#me" };
    const job = {
      id: "1",
      op: "close",
      target: "https://alice.example/a.ttl",
      refs: [],
      who: [who],
    };
    localStorage.setItem(
      key,
      JSON.stringify({
        jobs: [job],
        sealed: { a: [{ who, direct: false }], b: [{ who, direct: true }] },
      }),
    );
    purgeDeviceKeys(bob, [], [localStorage]);
    expect(JSON.parse(localStorage.getItem(key) ?? "").sealed.a).toHaveLength(1);
    purgeDeviceKeys(alice, [], [localStorage]);
    discardUnsavedKeys(alice.webId, localStorage);
    expect(JSON.parse(localStorage.getItem(key) ?? "")).toEqual({ jobs: [job], sealed: { b: [] } });
    localStorage.setItem(key, JSON.stringify({ sealed: { a: [{ who, direct: false }] } }));
    purgeDeviceKeys(alice, [], [localStorage]);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("deletes Home's saved day at sign-out and with Clear saved copies", () => {
    const lists = { events: [], tasks: [], partial: false, savedAt: 1 };
    saveTodayCopy(alice, lists);
    saveTodayCopy(bob, lists);
    purgeDeviceKeys(alice, [bob], [localStorage]);
    expect(readTodayCopy(alice)).toBeUndefined();
    expect(readTodayCopy(bob)).toEqual(lists);
    clearCopiedKeys([bob.webId], localStorage);
    expect(readTodayCopy(bob)).toBeUndefined();
  });

  it("clears saved copies only of the given WebIDs, and no drafts", () => {
    const copies = [`suite.notes.labels.${alice.webId}`, `events:reply:${alice.webId}:x`];
    for (const key of copies) localStorage.setItem(key, "[]");
    clearCopiedKeys([alice.webId], localStorage);
    expect(Object.keys(localStorage).sort()).toEqual([...copies].sort());
  });
});

describe("database copies", () => {
  const { IDBFactory } = createRequire(
    `${process.cwd()}/../../packages/solid-offline/package.json`,
  )("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
  let factory: IDBFactory;
  beforeEach(() => {
    factory = new IDBFactory();
  });
  const create = (
    name: string,
    stores: Record<string, [IDBValidKey, unknown][]> = {},
  ): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const request = factory.open(name);
      request.onupgradeneeded = () => {
        for (const [store, rows] of Object.entries(stores)) {
          const target = request.result.createObjectStore(store);
          for (const [key, value] of rows) target.put(value, key);
        }
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  const add = async (name: string, stores?: Record<string, [IDBValidKey, unknown][]>) =>
    (await create(name, stores)).close();
  const left = async () => (await factory.databases()).map(({ name }) => name).sort();
  const docs = (webId: string, name: string) =>
    `suite.docs.root:${JSON.stringify([webId, `https://alice.example/docs/${name}`])}`;
  const empty = { updates: [], custom: [] } as Record<string, [IDBValidKey, unknown][]>;
  const pending = { updates: [], custom: [["pending", 1]] } as Record<
    string,
    [IDBValidKey, unknown][]
  >;

  it("limits the number of documents read at once when clearing saved copies", async () => {
    for (let i = 0; i < 64; i++) await add(docs(alice.webId, `many-${i}`), empty);
    const open = factory.open.bind(factory);
    let active = 0;
    let high = 0;
    vi.spyOn(factory, "open").mockImplementation((name, version) => {
      const request = open(name, version);
      high = Math.max(high, ++active);
      const done = () => {
        active--;
      };
      request.addEventListener("success", done);
      request.addEventListener("error", done);
      return request;
    });
    const result = await settleCopies([alice], { remove: true, factory });
    expect(result.failed).toBeUndefined();
    expect(await left()).toEqual([]);
    expect(high).toBeGreaterThan(0);
    expect(high).toBeLessThanOrEqual(8);
    expect(active).toBe(0);
  });

  it("keeps same-id drafts separate when counting and discarding only one pod's edits", async () => {
    const draft = (pod: string) =>
      `suite.docs.draft:${JSON.stringify([alice.webId, "one", editNamespace(pod)])}`;
    const first = draft(alice.storageUrl);
    const second = draft("https://elsewhere.example/");
    await add(first, pending);
    await add(second, pending);
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({ documents: 1 });
    expect(await settleCopies(undefined, { remove: false, factory })).toMatchObject({
      documents: 2,
    });
    expect(await discardCopies([alice], factory)).toBe(true);
    expect(await left()).toEqual([second]);
  });

  it.each([
    "draftStorage",
    "creating",
    "promoted",
  ])("counts and discards an older draft only for its %s pod", async (key) => {
    const name = `suite.docs.draft:${JSON.stringify([alice.webId, "older"])}`;
    const url = `${alice.storageUrl}docs/one.ttl`;
    const value =
      key === "draftStorage"
        ? editNamespace(alice.storageUrl)
        : key === "creating"
          ? JSON.stringify({ url })
          : url;
    await add(name, {
      updates: [],
      custom: [
        ["pending", 1],
        [key, value],
      ],
    });
    const second = { ...alice, storageUrl: `${alice.storageUrl}other/` };
    expect
      .soft(await settleCopies([second], { remove: true, factory }))
      .toMatchObject({ documents: 0 });
    expect
      .soft(await settleCopies([], { pods: [alice], remove: false, factory }))
      .toMatchObject({ documents: 1 });
    expect(await discardCopies([second], factory)).toBe(true);
    expect(await left()).toEqual([name]);
    expect(await discardCopies([], factory, () => true, [alice])).toBe(true);
    expect(await left()).toEqual([]);
  });

  it("keeps a draft with conflicting pod assignments and reports incomplete cleanup", async () => {
    const name = `suite.docs.draft:${JSON.stringify([alice.webId, "mixed"])}`;
    await add(name, {
      custom: [
        ["pending", 1],
        ["draftStorage", editNamespace(alice.storageUrl)],
        ["creating", JSON.stringify({ url: `${alice.storageUrl}second/docs/a.ttl` })],
      ],
    });
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({ failed: true });
    expect(await discardCopies([alice], factory)).toBe(false);
    expect(await left()).toEqual([name]);
  });

  it("checks the destination again after waiting for another tab to claim a draft", async () => {
    const name = `suite.docs.draft:${JSON.stringify([alice.webId, "claimed"])}`;
    await add(name, pending);
    const request = async (key: string, work: () => Promise<boolean>) => {
      expect(key).toBe(name);
      const db = await create(name);
      const tx = db.transaction("custom", "readwrite");
      tx.objectStore("custom").put(editNamespace(`${alice.storageUrl}other/`), "draftStorage");
      db.close();
      return work();
    };
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      expect(await discardCopies([alice], factory)).toBe(true);
      expect(await left()).toEqual([name]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("signs out only the chosen Photos pod, including uploads left on this device", async () => {
    const other = { ...alice, storageUrl: `${alice.storageUrl}other/` };
    const library = (root: string) => `suite.photos.library:${JSON.stringify([alice.webId, root])}`;
    const uploads = (root: string) => `suite.photos.uploads:${JSON.stringify([alice.webId, root])}`;
    for (const { storageUrl } of [alice, other]) {
      await add(library(storageUrl));
      await add(uploads(storageUrl), { files: [["photo", "file"]] });
    }
    expect
      .soft(await settleCopies([], { remove: true, pods: [alice], factory }))
      .toMatchObject({ photos: 1 });
    expect
      .soft(await left())
      .toEqual(
        [library(other.storageUrl), uploads(alice.storageUrl), uploads(other.storageUrl)].sort(),
      );
    expect(await discardCopies([alice], factory)).toBe(true);
    expect(await left()).toEqual([library(other.storageUrl), uploads(other.storageUrl)].sort());
  });

  it("keeps edits through sign-out and discards only the selected person's pod", async () => {
    const queue = (webId: string, pod: string) =>
      `solid-offline-outbox:${editNamespace(pod)}:${encodeURIComponent(webId)}`;
    const current = queue(alice.webId, alice.storageUrl);
    const otherPod = queue(alice.webId, "https://elsewhere.example/");
    const otherPerson = queue(bob.webId, alice.storageUrl);
    const chat = `solid-offline-outbox:chat-x:${encodeURIComponent(alice.webId)}`;
    for (const name of [current, otherPod, otherPerson, chat])
      await add(name, { items: [[1, "local"]] });
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({ queued: 1 });
    expect(await settleCopies(undefined, { remove: false, factory })).toMatchObject({ queued: 3 });
    expect(await left()).toContain(current);
    expect(await discardCopies([alice], factory)).toBe(true);
    expect(await left()).toEqual([otherPod, otherPerson, chat].sort());
  });

  it("checks the account again inside both queue locks before discarding", async () => {
    const name = `solid-offline-outbox:${editNamespace(alice.storageUrl)}:${encodeURIComponent(alice.webId)}`;
    await add(name, { items: [[1, "local"]] });
    const entered: string[] = [];
    let leftDevice = true;
    const request = async (key: string, work: () => Promise<boolean>) => {
      entered.push(key);
      if (entered.length === 2) leftDevice = false;
      return work();
    };
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      expect(await discardCopies([alice], factory, () => leftDevice)).toBe(false);
      expect(entered[0]).toBe(name);
      expect(entered).toHaveLength(2);
      expect(await left()).toEqual([name]);
      expect(await discardCopies([alice], factory)).toBe(true);
      expect(await left()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps an unreadable edit queue and reports failure if explicit deletion fails", async () => {
    const name = `solid-offline-outbox:${editNamespace(alice.storageUrl)}:${encodeURIComponent(alice.webId)}`;
    await add(name, { items: [[1, "local"]] });
    const read = vi.spyOn(factory, "open").mockImplementationOnce(() => {
      throw new Error("Blocked");
    });
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({ queued: 1 });
    read.mockRestore();
    const remove = vi.spyOn(factory, "deleteDatabase").mockImplementationOnce(() => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.(new Event("error")));
      return request;
    });
    expect(await discardCopies([alice], factory)).toBe(false);
    remove.mockRestore();
    expect(await left()).toEqual([name]);
  });

  it("deletes copies with nothing unsaved and counts a document with edits once", async () => {
    const document = "https://alice.example/docs/b";
    const kept = [
      docs(alice.webId, "b"),
      `suite.docs:${JSON.stringify([document, "i", "log", alice.webId])}`,
      docs(alice.webId, "unreadable"),
      docs(bob.webId, "c"),
      "someone-elses",
    ];
    await add(docs(alice.webId, "a"), empty);
    await add(`suite-sheets-offline:${JSON.stringify([alice.webId, "https://x.example/"])}`);
    await add(kept[0] as string, empty);
    await add(kept[1] as string, pending);
    // Bytes that are no document cannot be judged, so they count as unsaved.
    await add(kept[2] as string, { updates: [[1, new Uint8Array([255, 255, 255])]], custom: [] });
    await add(kept[3] as string, empty);
    await add(kept[4] as string);
    expect(await settleCopies([alice], { remove: true, factory })).toEqual({
      documents: 2,
      spreadsheets: 0,
      queued: 0,
    });
    expect(await left()).toEqual([...kept].sort());
    expect(await discardCopies([alice], factory)).toBe(true);
    expect(await left()).toEqual([kept[3], kept[4]].sort());
  });

  it("keeps a workbook that uses a newer storage format", async () => {
    const name = (id: string) =>
      `suite.sheets.workbook:${JSON.stringify([alice.webId, `https://pod.example/sheets/${id}/`, id])}`;
    await add(name("columns"), {
      updates: [[1, new Uint8Array([0, 0])]],
      custom: [["new-columns", []]],
    });
    await add(name("rows"), { updates: [["future", new Uint8Array([0, 0])]], custom: [] });
    await add(name("notes"), { ...empty, notes: [[1, "Draft"]] });
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({
      spreadsheets: 3,
    });
    expect(await left()).toEqual(["columns", "rows", "notes"].map(name).sort());
  });

  it("keeps the workbook index with a pending copy created since the count", async () => {
    const key = [alice.webId, "https://pod.example/sheets/work/"];
    const index = `suite.sheets.workbook:${JSON.stringify(key)}`;
    const instance = `suite.sheets.workbook:${JSON.stringify([...key, "next"])}`;
    await add(index, empty);
    await add(instance, pending);
    vi.spyOn(factory, "databases").mockResolvedValueOnce([{ name: index }]);
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({
      spreadsheets: 1,
    });
    expect(await left()).toEqual([index, instance].sort());
  });

  it("leaves the workbook together if its current copies cannot be listed", async () => {
    const index = `suite.sheets.workbook:${JSON.stringify([alice.webId, "https://pod.example/sheets/work/"])}`;
    await add(index, empty);
    vi.spyOn(factory, "databases")
      .mockResolvedValueOnce([{ name: index }])
      .mockRejectedValueOnce(new Error("No listing"));
    expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({ failed: true });
    expect(await left()).toEqual([index]);
  });

  it("keeps a workbook with an edit made after the first count", async () => {
    const name = `suite.sheets.workbook:${JSON.stringify([alice.webId, "https://pod.example/sheets/work/", "a"])}`;
    const db = await create(name, empty);
    const result = await settleCopies([alice], {
      remove: true,
      factory,
      counted: () => {
        const write = db.transaction("custom", "readwrite");
        write.objectStore("custom").put(1, "pending");
        db.close();
      },
    });
    expect(await left()).toEqual([name]);
    expect(result).toEqual({ documents: 0, spreadsheets: 1, queued: 0 });
  });

  it("defers clearing a workbook while another window holds its copy", async () => {
    const { holdCopy } = await import("../src/apps/sheets/lib/collaboration/copy-guard");
    const name = `suite.sheets.workbook:${JSON.stringify([alice.webId, "https://pod.example/sheets/work/"])}`;
    await add(name, empty);
    const release = await holdCopy(name);
    try {
      expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({
        failed: true,
      });
      expect(await left()).toEqual([name]);
    } finally {
      release();
    }
    expect(await settleCopies([alice], { remove: true, factory })).not.toHaveProperty("failed");
    expect(await left()).toEqual([]);
  });

  it("counts queued changes, and keeps the copies of an account that came back", async () => {
    await add(`solid-offline-outbox:${encodeURIComponent(alice.webId)}`, {
      items: [
        ["1", {}],
        ["2", {}],
      ],
    });
    await add(docs(alice.webId, "a"), empty);
    expect(await settleCopies([alice], { remove: true, wanted: () => true, factory })).toEqual({
      documents: 0,
      spreadsheets: 0,
      queued: 2,
    });
    expect(await left()).toHaveLength(2);
  });

  it.each([
    "document",
    "upload",
  ])("keeps a %s saved by another tab after counting", async (kind) => {
    const upload = kind === "upload";
    const name = upload
      ? `suite.photos.uploads:${JSON.stringify([alice.webId, alice.storageUrl])}`
      : docs(alice.webId, "late");
    const held = await create(name, upload ? { files: [] } : empty);
    held.onversionchange = () => held.close();
    await settleCopies([alice], {
      remove: true,
      factory,
      counted() {
        const store = upload ? "files" : "custom";
        held
          .transaction(store, "readwrite")
          .objectStore(store)
          .put(1, upload ? "photo" : "pending");
      },
    });
    held.close();
    expect(await left()).toEqual([name]);
    expect(await settleCopies([alice], { remove: false, factory })).toMatchObject(
      upload ? { photos: 1 } : { documents: 1 },
    );
  });

  // The copy used to stay for good: one glance at it from another tab was taken for an open editor.
  it.each([
    ["document", docs(alice.webId, "read")],
    [
      "spreadsheet",
      `suite.sheets.workbook:${JSON.stringify([alice.webId, "https://pod.example/sheets/read/"])}`,
    ],
  ])("removes a %s that another tab is only reading for a moment", async (_, name) => {
    const reader = await create(name, empty);
    reader.onversionchange = () => setTimeout(() => reader.close(), 100);
    expect(await settleCopies([alice], { remove: true, factory })).not.toHaveProperty("failed");
    expect(await left()).toEqual([]);
  });

  it("does not leave a destructive request behind when a draft stays open", async () => {
    const name = docs(alice.webId, "held");
    const held = await create(name, empty);
    try {
      expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({
        failed: true,
      });
      held.transaction("custom", "readwrite").objectStore("custom").put(1, "pending");
    } finally {
      held.close();
    }
    // An open request queues behind any outstanding deletion.
    const reopened = await create(name);
    reopened.close();
    expect(await settleCopies([alice], { remove: false, factory })).toMatchObject({ documents: 1 });
  });

  it("leaves a saved mirror if another pod claimed it while signing out", async () => {
    const name = `suite.docs.draft:${JSON.stringify([alice.webId, "moved"])}`;
    const held = await create(name, empty);
    held.onversionchange = () => held.close();
    await settleCopies([alice], {
      remove: true,
      factory,
      counted() {
        held
          .transaction("custom", "readwrite")
          .objectStore("custom")
          .put(editNamespace("https://elsewhere.example/"), "draftStorage");
      },
    });
    held.close();
    expect(await left()).toEqual([name]);
  });

  it("cannot discard a draft once the returning account has taken it up again", async () => {
    const name = docs(alice.webId, "back");
    const held = await create(name, pending);
    let away = true;
    held.onversionchange = () => {
      away = false;
      held.close();
    };
    expect(await discardCopies([alice], factory, () => away)).toBe(false);
    expect(await left()).toEqual([name]);
  });

  it("reports a browser that cannot list databases, and a copy that stays open", async () => {
    expect(
      await settleCopies([alice], {
        remove: true,
        factory: { open: factory.open, deleteDatabase: factory.deleteDatabase } as never,
      }),
    ).toMatchObject({ unlisted: true });
    const held = await create(docs(alice.webId, "a"), empty);
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 500 });
    try {
      expect(await settleCopies([alice], { remove: true, factory })).toMatchObject({
        failed: true,
      });
    } finally {
      vi.useRealTimers();
      held.close();
    }
  });

  it("Clear saved copies deletes saved documents of every account and keeps unsaved ones", async () => {
    await add(docs(alice.webId, "a"), empty);
    await add(docs(bob.webId, "b"), empty);
    await add(docs(bob.webId, "c"), pending);
    await clearSavedCopies({ databaseFactory: factory, storage: localStorage, webIds: [] });
    expect(await left()).toEqual([docs(bob.webId, "c")]);
  });
});

it("closes an account's open documents, waiting for a slow one only so long", async () => {
  const closed = vi.fn(async () => {});
  const stop = registerOpenCopy(alice.webId, closed);
  registerOpenCopy(alice.webId, () => new Promise(() => {}));
  registerOpenCopy(alice.webId, async () => {
    throw new Error("Couldn't close");
  });
  const other = vi.fn(async () => {});
  registerOpenCopy(bob.webId, other);
  await closeOpenCopies(alice.webId, 10);
  expect(closed).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
  stop();
  await closeOpenCopies(alice.webId, 10);
  expect(closed).toHaveBeenCalledOnce();
});

it("can count Trips and Places changes without loading either app's model", async () => {
  vi.resetModules();
  const model = vi.fn(() => ({}));
  vi.doMock("@jeswr/solid-trips", model);
  vi.doMock("@jeswr/solid-places", model);
  try {
    const { countUnsavedKeys } = await import("../src/lib/session/device-storage");
    await import("../src/lib/session/device-databases");
    const account = "https://example.com/profile#me";
    const root = "https://example.com/";
    localStorage.setItem(tripChangesKey(account, root), JSON.stringify({ waiting: ["a"] }));
    localStorage.setItem(`places:changes:${account}\u0000${root}\u0000short-walk`, "{}");
    expect(countUnsavedKeys([account], localStorage)).toMatchObject({ trips: 1, places: 1 });
    expect(model).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock("@jeswr/solid-places");
    vi.doUnmock("@jeswr/solid-trips");
    vi.resetModules();
    localStorage.clear();
  }
});

it.each([
  "sign out",
  "clear copies",
])("compacts old trip edits on %s, even with no saved copy", (how) => {
  const trip = { id: "it", name: "Faro", notes: "Private directions", reservations: [] };
  const base = { trips: [trip], reservations: [{ id: "other", reservationNumber: "PRIVATE42" }] };
  const now = { ...base, trips: [{ ...trip, name: "New name" }] };
  const key = tripChangesKey(alice.webId, alice.storageUrl);
  const theirs = tripChangesKey(bob.webId, bob.storageUrl);
  const raw = JSON.stringify({ base, now, waiting: ["field it name"], at: 32 });
  for (const name of [key, key + "\u0000shared", theirs]) localStorage.setItem(name, raw);
  if (how === "sign out") purgeDeviceKeys(alice);
  else clearCopiedKeys([alice.webId]);
  for (const name of [key, key + "\u0000shared"]) {
    const kept = localStorage.getItem(name) as string;
    expect(kept).not.toMatch(/PRIVATE42|directions/);
    expect(JSON.parse(kept)).toEqual({
      at: 32,
      waiting: [{ kind: "field", id: trip.id, field: "name", from: "Faro", to: "New name" }],
    });
  }
  expect(localStorage.getItem(theirs)).toBe(raw);
  expect(countUnsavedKeys([alice.webId]).trips).toBe(2);
});

it("knows an account is signed out only from the list this device keeps", () => {
  localStorage.removeItem(ACCOUNTS_KEY);
  expect(signedOutHere(alice.webId)).toBe(false);
  const account = { ...bob, name: "Bob", kind: "solid" as const };
  localStorage.setItem(ACCOUNTS_KEY, serializeAccounts({ accounts: [account], activeId: null }));
  expect(signedOutHere(alice.webId)).toBe(true);
  expect(signedOutHere(bob.webId)).toBe(false);
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("Blocked");
    },
  });
  expect(signedOutHere(alice.webId)).toBe(false);
  vi.unstubAllGlobals();
  localStorage.removeItem(ACCOUNTS_KEY);
});
