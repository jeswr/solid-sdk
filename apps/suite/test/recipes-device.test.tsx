// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deviceKey,
  forgetDevice,
  noteKey,
  readDevice,
  useDevice,
  writeDevice,
} from "../src/apps/recipes/state/device";
import { createPictures } from "../src/apps/recipes/state/pictures";
import { allowDeviceWrites, discardUnsavedKeys } from "../src/lib/session/device-storage";
import { act, h, mount } from "./drive-ui-dom";

const ME = "https://pod.example/profile#me";
const parse = (stored: unknown): string[] => (Array.isArray(stored) ? stored : []);

afterEach(() => localStorage.clear());

describe("what this device remembers", () => {
  async function open(name = "ticks") {
    let value: string[] = [];
    let change: (next: (current: string[]) => string[]) => void = () => {};
    function Consumer() {
      [value, change] = useDevice(ME, name, parse);
      return null;
    }
    const view = await mount(h("div", { children: [h(Consumer, { key: 1 })] }));
    return {
      view,
      value: () => value,
      add: (item: string) => act(async () => change((current) => [...current, item])),
    };
  }
  it("shares changes between components and tabs, and counts two quick ticks", async () => {
    const one = await open();
    const two = await open();
    await act(async () => {
      void one.add("carrots");
      void one.add("onions");
    });
    expect(two.value()).toEqual(["carrots", "onions"]);
    localStorage.setItem(deviceKey(ME, "ticks"), "not JSON");
    await act(async () => {
      window.dispatchEvent(new Event("storage"));
    });
    expect(one.value()).toEqual([]);
    await two.view.unmount();
    await one.add("salt");
    expect(one.value()).toEqual(["salt"]);
  });
  it("forgets one account and leaves the others", async () => {
    const mine = await open();
    await mine.add("carrots");
    const other = deviceKey("https://pod.example/profile#other", "ticks");
    localStorage.setItem(other, '["milk"]');
    await act(async () => forgetDevice(ME));
    expect(mine.value()).toEqual([]);
    expect(localStorage.getItem(deviceKey(ME, "ticks"))).toBeNull();
    expect(localStorage.getItem(other)).toBe('["milk"]');
  });
  it("goes on with what is newest when the browser has no more room", async () => {
    const list = await open();
    await list.add("carrots");
    const refuse = vi
      .spyOn(Object.getPrototypeOf(localStorage), "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    try {
      await list.add("onions");
      expect(list.value()).toEqual(["carrots", "onions"]);
    } finally {
      refuse.mockRestore();
    }
    await list.add("salt");
    expect(JSON.parse(localStorage.getItem(deviceKey(ME, "ticks")) as string)).toEqual([
      "carrots",
      "onions",
      "salt",
    ]);
  });
  it("forgets unsaved notes only when they are given up", async () => {
    const [mine, other] = [noteKey(ME, "soup"), noteKey("https://pod.example/other#me", "soup")];
    const refuse = vi
      .spyOn(Object.getPrototypeOf(localStorage), "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    for (const key of [mine, other]) writeDevice(key, { text: "Less salt" });
    refuse.mockRestore();
    forgetDevice(ME);
    expect(readDevice(mine)).toEqual({ text: "Less salt" });
    discardUnsavedKeys(ME);
    expect(readDevice(mine)).toBeUndefined();
    expect(readDevice(other)).toEqual({ text: "Less salt" });
    allowDeviceWrites({ webId: ME });
  });
  it("still works until a reload when the browser blocks storage", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal(
      "localStorage",
      new Proxy({ getItem: blocked, setItem: blocked, clear: () => {} }, { ownKeys: blocked }),
    );
    try {
      const list = await open("blocked");
      expect(list.value()).toEqual([]);
      await list.add("carrots");
      expect(list.value()).toEqual(["carrots"]);
      await act(async () => forgetDevice("https://pod.example/profile#other"));
      expect(list.value()).toEqual(["carrots"]);
      await act(async () => forgetDevice(ME));
      expect(list.value()).toEqual([]);
    } finally {
      vi.stubGlobal("localStorage", window.localStorage);
    }
  });
});

describe("recipe pictures", () => {
  const mine = "https://pod.example/recipes/pictures/a.webp";
  const web = "https://93.184.216.34/soup.png";
  const png = () => new Response(new Uint8Array(4), { headers: { "content-type": "image/png" } });
  function setup() {
    const store = {
      ownsPicture: (url: string) => url.startsWith("https://pod.example/"),
      readPicture: vi.fn(async () => new Blob(["x"], { type: "image/png" })),
    };
    const transport = vi.fn(async () => png());
    return { store, transport, pictures: createPictures(store, transport) };
  }
  it("reads the person's own pictures from the pod, once each, and frees them at the end", async () => {
    const { store, transport, pictures } = setup();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    expect(pictures.owned(mine)).toBe(true);
    const shown = await pictures.show(mine);
    expect(shown).toMatch(/^blob:/);
    expect(await pictures.show(mine)).toBe(shown);
    expect(store.readPicture).toHaveBeenCalledOnce();
    expect(transport).not.toHaveBeenCalled();
    pictures.dispose();
    expect(revoke).toHaveBeenCalledExactlyOnceWith(shown);
    await expect(pictures.show(`${mine}2`)).rejects.toThrow("closed");
  });
  it("tells another website nothing about the person, and tries again after a failure", async () => {
    const { transport, pictures } = setup();
    transport.mockResolvedValueOnce(new Response("gone", { status: 404 }));
    await expect(pictures.show(web)).rejects.toThrow("Couldn't load");
    transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(pictures.fetchWeb(web)).rejects.toThrow("Couldn't load");
    expect(await pictures.show(web)).toMatch(/^blob:/);
    expect(transport).toHaveBeenLastCalledWith(
      web,
      expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer" }),
    );
  });
  it("shows only pictures, whatever a file in the pod says it is", async () => {
    const { store, pictures } = setup();
    store.readPicture.mockResolvedValueOnce(new Blob(["<p>"], { type: "text/html" }));
    await expect(pictures.show(mine)).rejects.toThrow("Not a pixel image");
  });
  it("never contacts an address on the local network", async () => {
    const { transport, pictures } = setup();
    await expect(pictures.show("https://127.0.0.1/soup.png")).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
  it("uses the browser's fetch unless given another", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => png());
    try {
      const { store } = setup();
      expect((await createPictures(store).fetchWeb(web)).type).toBe("image/png");
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      fetch.mockRestore();
    }
  });
});
