// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AppSettings,
  type DeviceSettings,
  hasUnsavedSettings,
  mergeSettings,
  parseSettings,
  SettingsPrivacyError,
  sameSettings,
  settingsDocument,
  settingsFolder,
  syncAppSettings,
} from "../src/lib/app-settings";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { Audience } from "../src/lib/folder-access";
import type { ContainerOwner } from "../src/lib/private-container";

const access = vi.hoisted(() => ({
  audience: { state: "private" } as Audience,
  sealed: { state: "private" } as Audience,
  asked: [] as string[],
}));
vi.mock("../src/lib/folder-access", () => ({
  readAudience: async (_: unknown, url: string) => {
    access.asked.push(url);
    return access.audience;
  },
  sealCreated: async (_: unknown, url: string) => {
    access.asked.push(`seal ${url}`);
    return access.sealed;
  },
}));

const KEY = "base";
const DOCUMENT = settingsDocument(DEMO_ROOT, "calendar");
let owner: ContainerOwner;
let intercept: ((url: string, init?: RequestInit) => Promise<Response | undefined>) | undefined;
let sent: string[];

/** A device: the settings chosen there, and what it last agreed on with the pod. */
function device(initial: AppSettings = {}, known: readonly string[] = []) {
  let settings = initial;
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const adapter: DeviceSettings = {
    read: () => settings,
    write: (next) => {
      settings = known.length
        ? Object.fromEntries(Object.entries(next).filter(([key]) => known.includes(key)))
        : next;
    },
  };
  return {
    adapter,
    store,
    get settings() {
      return settings;
    },
    choose: (next: AppSettings) => {
      settings = next;
    },
    sync: () => syncAppSettings(owner, "calendar", adapter, store, KEY),
    unsaved: () => hasUnsavedSettings(adapter, store, KEY),
  };
}
const stored = async () => (await owner.fetch(DOCUMENT)).json() as Promise<AppSettings>;
async function store(settings: unknown) {
  const response = await owner.fetch(DOCUMENT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
  expect(response.ok).toBe(true);
}

beforeEach(async () => {
  intercept = undefined;
  sent = [];
  access.audience = { state: "private" };
  access.sealed = { state: "private" };
  access.asked = [];
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: (await buildDemoSeed(0)).filter(({ path }) => !path.startsWith("settings/suite/")),
  });
  owner = {
    mode: "solid",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      sent.push(`${init?.method ?? "GET"} ${url.slice(DEMO_ROOT.length)}`);
      return (await intercept?.(url, init)) ?? pod.fetch(input, init);
    },
  } as ContainerOwner;
});

describe("merging settings", () => {
  it("keeps what each side changed since they last agreed", () => {
    const base = { view: "week", zone: "Asia/Tokyo", hiddenA: true };
    const mine = { view: "month", hiddenA: true };
    const theirs = { view: "week", zone: "Asia/Tokyo", hiddenB: true };
    // This side chose a view and dropped the zone; the other hid B and showed A.
    expect(mergeSettings(base, mine, theirs)).toEqual({ view: "month", hiddenB: true });
  });
  it("lets the account win where a device and the account have never met", () => {
    expect(mergeSettings(undefined, { view: "day", reminder: "-PT5M" }, { view: "month" })).toEqual(
      { view: "month", reminder: "-PT5M" },
    );
  });
  it("reads anything but an object of settings as none, and bounds how many it takes", () => {
    for (const text of [null, "", "[1]", "null", "3", "{"]) expect(parseSettings(text)).toEqual({});
    const many = Object.fromEntries(Array.from({ length: 1_200 }, (_, i) => [`k${i}`, i]));
    expect(Object.keys(parseSettings(JSON.stringify(many)))).toHaveLength(1_000);
  });
  it("compares settings whatever their order", () => {
    expect(sameSettings({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameSettings({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
});

describe("keeping an app's settings in the pod", () => {
  it("gives a second device what the first one chose, and keeps unrelated changes of both", async () => {
    const laptop = device({ view: "month" });
    const phone = device();
    expect(laptop.unsaved()).toBe(true);
    await laptop.sync();
    expect(laptop.unsaved()).toBe(false);
    await phone.sync();
    expect(phone.settings).toEqual({ view: "month" });
    // Both change something while apart.
    laptop.choose({ view: "month", weekStart: 0 });
    phone.choose({ view: "month", "hidden:a": true });
    await laptop.sync();
    await phone.sync();
    await laptop.sync();
    const both = { view: "month", weekStart: 0, "hidden:a": true };
    expect(await stored()).toEqual(both);
    expect(laptop.settings).toEqual(both);
    expect(phone.settings).toEqual(both);
    // A setting taken back goes back everywhere.
    phone.choose({ weekStart: 0, "hidden:a": true });
    await phone.sync();
    await laptop.sync();
    expect(laptop.settings).toEqual({ weekStart: 0, "hidden:a": true });
  });
  it("gives a document that is gone this device's settings again, and forgets none", async () => {
    const laptop = device({ view: "month", "hidden:a": true });
    await laptop.sync();
    for (const empty of [false, true]) {
      if (empty) await owner.fetch(DOCUMENT, { method: "PUT", body: " " });
      else await owner.fetch(DOCUMENT, { method: "DELETE" });
      await laptop.sync();
      expect(laptop.settings).toEqual({ view: "month", "hidden:a": true });
      expect(await stored()).toEqual({ view: "month", "hidden:a": true });
    }
  });
  it.each([
    "{",
    "[1]",
    "null",
    "<html>Sign in</html>",
  ])("leaves the device and the document alone when it says %s", async (body) => {
    const laptop = device({ view: "month" });
    await laptop.sync();
    await owner.fetch(DOCUMENT, { method: "PUT", body });
    sent = [];
    await expect(laptop.sync()).rejects.toThrow("could not be understood");
    expect(laptop.settings).toEqual({ view: "month" });
    expect(await (await owner.fetch(DOCUMENT)).text()).toBe(body);
    expect(sent.filter((line) => line.startsWith("PUT"))).toEqual([]);
  });
  it("writes nothing when nothing changed", async () => {
    const laptop = device({ view: "month" });
    await laptop.sync();
    sent = [];
    await laptop.sync();
    expect(sent).toEqual(["GET settings/suite/calendar.json"]);
    const empty = device();
    await store({});
    sent = [];
    await empty.sync();
    expect(sent).toEqual(["GET settings/suite/calendar.json"]);
  });
  it("reads again and merges when another device wrote in between", async () => {
    const laptop = device({ view: "month" });
    await laptop.sync();
    laptop.choose({ view: "day" });
    let raced = false;
    intercept = async (url, init) => {
      if (raced || url !== DOCUMENT || init?.method !== "PUT") return undefined;
      raced = true;
      await store({ view: "month", weekStart: 6 });
      return undefined;
    };
    await laptop.sync();
    expect(await stored()).toEqual({ view: "day", weekStart: 6 });
    expect(laptop.settings).toEqual({ view: "day", weekStart: 6 });
  });
  it("gives up, changing nothing here, when the document never stops changing", async () => {
    const laptop = device({ view: "month" });
    intercept = async (url, init) =>
      url === DOCUMENT && init?.method === "PUT" ? new Response(null, { status: 412 }) : undefined;
    await expect(laptop.sync()).rejects.toThrow("keep changing");
    expect(laptop.settings).toEqual({ view: "month" });
    expect(laptop.unsaved()).toBe(true);
  });
  it("keeps what was chosen while a sync was under way, and sends it with the next one", async () => {
    const laptop = device({ view: "month", zone: "Asia/Tokyo" });
    intercept = async (url, init) => {
      if (url === DOCUMENT && init?.method === "PUT") {
        intercept = undefined;
        laptop.choose({ view: "day", weekStart: 0 });
      }
      return undefined;
    };
    await laptop.sync();
    expect(laptop.settings).toEqual({ view: "day", weekStart: 0 });
    expect(laptop.unsaved()).toBe(true);
    await laptop.sync();
    expect(await stored()).toEqual({ view: "day", weekStart: 0 });
  });
  it("leaves the settings of a newer version of the app where they are", async () => {
    await store({ view: "month", later: { a: 1 } });
    const laptop = device({}, ["view"]);
    await laptop.sync();
    laptop.choose({ view: "day" });
    await laptop.sync();
    expect(await stored()).toEqual({ view: "day", later: { a: 1 } });
  });
  it("sends a condition only where the server names a strong version", async () => {
    const seen: (string | null)[] = [];
    for (const etag of [null, 'W/"1"']) {
      intercept = async (url, init) => {
        if (url !== DOCUMENT) return undefined;
        if (init?.method !== "PUT") return new Response("{}", etag ? { headers: { etag } } : {});
        seen.push(new Headers(init.headers).get("if-match"));
        return new Response(null, { status: 204 });
      };
      await device({ view: "month" }).sync();
    }
    expect(seen).toEqual([null, null]);
  });
  it.each([
    [500, "could not be read"],
    [403, "could not be read"],
  ])("changes nothing here when reading answers %s", async (status, message) => {
    const laptop = device({ view: "month" });
    intercept = async (url) => (url === DOCUMENT ? new Response(null, { status }) : undefined);
    await expect(laptop.sync()).rejects.toThrow(message);
    expect(laptop.settings).toEqual({ view: "month" });
    expect(laptop.unsaved()).toBe(true);
  });
  it("refuses a document that is too large and reports a refused save", async () => {
    intercept = async (url) =>
      url === DOCUMENT ? new Response(`{"a":"${"x".repeat(70_000)}"}`) : undefined;
    await expect(device().sync()).rejects.toThrow("too large");
    intercept = async (url, init) =>
      url === DOCUMENT && init?.method === "PUT" ? new Response(null, { status: 507 }) : undefined;
    await expect(device({ a: 1 }).sync()).rejects.toThrow("could not be saved (507)");
  });
});

describe("only where nobody else can read them", () => {
  const written = () => sent.filter((line) => line === "PUT settings/suite/calendar.json");
  it("seals a settings folder it makes, before anything is written into it", async () => {
    await device({ view: "month" }).sync();
    expect(access.asked).toEqual([`seal ${settingsFolder(DEMO_ROOT)}`]);
    expect(written()).toHaveLength(1);
  });
  it("asks who can read the folder that is there, and later the document itself", async () => {
    await device({ view: "month" }).sync();
    access.asked = [];
    await owner.fetch(DOCUMENT, { method: "DELETE" });
    await device({ view: "month" }).sync();
    await device({ weekStart: 0 }).sync();
    expect(access.asked).toEqual([settingsFolder(DEMO_ROOT), DOCUMENT]);
  });
  it.each<Audience>([
    { state: "wider", readers: "anyone" },
    { state: "wider", readers: "others" },
    { state: "unknown" },
    { state: "unknown", failed: true },
  ])("keeps them on the device where the answer is %o", async (audience) => {
    access.audience = audience;
    access.sealed = audience;
    const fresh = device({ view: "month" });
    await expect(fresh.sync()).rejects.toThrow(SettingsPrivacyError);
    // The folder is there now, and still not shown to be private.
    await expect(fresh.sync()).rejects.toThrow(SettingsPrivacyError);
    await store({ weekStart: 0 });
    sent = [];
    await expect(fresh.sync()).rejects.toThrow(SettingsPrivacyError);
    expect(written()).toHaveLength(0);
    expect(fresh.settings).toEqual({ view: "month" });
  });
  it("checks a folder that another device made at the same moment, and reports a refusal", async () => {
    const folder = settingsFolder(DEMO_ROOT);
    let status = 412;
    intercept = async (url, init) =>
      url === folder && init?.method === "PUT" ? new Response(null, { status }) : undefined;
    await device({ view: "month" }).sync();
    expect(access.asked).toEqual([folder]);
    await owner.fetch(DOCUMENT, { method: "DELETE" });
    await owner.fetch(folder, { method: "DELETE" });
    status = 500;
    await expect(device({ view: "month" }).sync()).rejects.toThrow("500");
  });
  it("proves it in the demo from the demo's own access rules", async () => {
    owner = { ...owner, mode: "demo" } as ContainerOwner;
    await device({ view: "month" }).sync();
    expect(await stored()).toEqual({ view: "month" });
    expect(access.asked).toEqual([]);
    intercept = async (url, init) =>
      init?.method === "HEAD" ? new Response(null, { status: 403 }) : undefined;
    await expect(device({ weekStart: 0 }).sync()).rejects.toThrow(SettingsPrivacyError);
  });
});
