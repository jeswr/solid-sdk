// AUTHORED-BY Codex GPT-6.1-Sol
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createInstallPromptStore,
  EARLY_INSTALL_PROMPT_KEY,
  INSTALL_PROMPT_BOOT_SCRIPT,
  useInstallPrompt,
} from "./pwa.js";

let store: ReturnType<typeof createInstallPromptStore>;
let stop: () => void;
let media: EventTarget & { matches: boolean };
const disposers: (() => void)[] = [];

function promptEvent(outcome: "accepted" | "dismissed" = "accepted") {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  const prompt = vi.fn(async () => {});
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) });
  window.dispatchEvent(event);
  return { event, prompt };
}

beforeEach(() => {
  media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => media),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  store = createInstallPromptStore();
  stop = store.start(window);
});
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("install prompt store", () => {
  it("starts unavailable with stable server and client snapshots", async () => {
    expect(store.getSnapshot().status).toBe("unavailable");
    expect(store.getSnapshot()).toBe(store.getSnapshot());
    expect(store.getServerSnapshot().status).toBe("unavailable");
    expect(await store.install()).toBeNull();
  });

  it.each([
    "accepted",
    "dismissed",
  ] as const)("captures one prompt and handles %s", async (outcome) => {
    const changed = vi.fn();
    const unsubscribe = store.subscribe(changed);
    const { event, prompt } = promptEvent(outcome);
    expect(event.defaultPrevented).toBe(true);
    expect(store.getSnapshot().status).toBe("available");
    expect(await store.install()).toBe(outcome);
    expect(prompt).toHaveBeenCalledOnce();
    expect(store.getSnapshot().status).toBe(outcome === "accepted" ? "installed" : "unavailable");
    expect(await store.install()).toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
    unsubscribe();
    promptEvent();
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("keeps a prompt that arrives while another is showing", async () => {
    const first = promptEvent("dismissed");
    let release = () => {};
    first.prompt.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = store.install();
    expect(store.getSnapshot().status).toBe("prompting");
    const second = promptEvent("accepted");
    release();
    expect(await pending).toBe("dismissed");
    expect(store.getSnapshot().status).toBe("available");
    expect(await store.install()).toBe("accepted");
    expect(second.prompt).toHaveBeenCalledOnce();
  });

  it("consumes a prompt before awaiting it and accepts a later prompt after dismissal", async () => {
    const { prompt } = promptEvent("dismissed");
    const pending = store.install();
    expect(store.getSnapshot().status).toBe("prompting");
    expect(await store.install()).toBeNull();
    expect(await pending).toBe("dismissed");
    expect(prompt).toHaveBeenCalledOnce();
    promptEvent();
    expect(store.getSnapshot().status).toBe("available");
  });

  it("clears rejected prompts and permits a fresh browser event", async () => {
    const { prompt } = promptEvent();
    prompt.mockRejectedValueOnce(new Error("blocked"));
    await expect(store.install()).rejects.toThrow("blocked");
    expect(store.getSnapshot().status).toBe("unavailable");
    promptEvent();
    expect(await store.install()).toBe("accepted");
  });

  it("keeps a fresh prompt when the showing one is rejected", async () => {
    const first = promptEvent();
    let reject = (_error: Error) => {};
    first.prompt.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    );
    const pending = store.install();
    promptEvent();
    reject(new Error("blocked"));
    await expect(pending).rejects.toThrow("blocked");
    expect(store.getSnapshot().status).toBe("available");
  });

  it("handles installation through the browser menu", () => {
    promptEvent();
    window.dispatchEvent(new Event("appinstalled"));
    expect(store.getSnapshot().status).toBe("installed");
  });

  it("hides and discards prompts when display mode becomes standalone", async () => {
    promptEvent();
    media.matches = true;
    media.dispatchEvent(new Event("change"));
    expect(store.getSnapshot().status).toBe("installed");
    expect(await store.install()).toBeNull();
    promptEvent();
    expect(store.getSnapshot().status).toBe("installed");
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    expect(store.getSnapshot().status).toBe("unavailable");
  });

  it("falls back to addListener on browsers without MediaQueryList.addEventListener", () => {
    stop();
    const listeners = new Set<() => void>();
    const legacy = {
      matches: false,
      addListener: vi.fn((listener: () => void) => listeners.add(listener)),
      removeListener: vi.fn((listener: () => void) => listeners.delete(listener)),
    };
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => legacy),
    );
    store = createInstallPromptStore();
    stop = store.start(window);
    expect(legacy.addListener).toHaveBeenCalledOnce();
    legacy.matches = true;
    for (const listener of listeners) listener();
    expect(store.getSnapshot().status).toBe("installed");
    stop();
    expect(legacy.removeListener).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
    stop = () => {};
  });

  it("does not restore a prompt dismissed after installation", async () => {
    const { prompt } = promptEvent("dismissed");
    prompt.mockImplementationOnce(async () => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    await store.install();
    expect(store.getSnapshot().status).toBe("installed");
  });

  it.each([
    ["iPhone Safari", "iPhone AppleWebKit Safari", "iPhone", 0, "ios"],
    ["iPad Safari desktop mode", "Macintosh AppleWebKit Safari", "MacIntel", 5, "ios"],
    ["Mac Safari", "Macintosh AppleWebKit Safari", "MacIntel", 0, "unavailable"],
    ["iOS Chrome", "iPhone AppleWebKit CriOS Safari", "iPhone", 0, "ios"],
    ["iOS Edge", "iPhone AppleWebKit EdgiOS Safari", "iPhone", 0, "ios"],
    ["iOS Google app", "iPhone AppleWebKit GSA/300.0 Safari", "iPhone", 0, "unavailable"],
    ["iOS Firefox", "iPhone AppleWebKit FxiOS Safari", "iPhone", 0, "unavailable"],
    ["other iOS browser", "iPhone AppleWebKit", "iPhone", 0, "unavailable"],
  ])("detects %s", (_name, userAgent, platform, maxTouchPoints, expected) => {
    stop();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent as string);
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform as string);
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: maxTouchPoints,
    });
    stop = store.start(window);
    expect(store.getSnapshot().status).toBe(expected);
  });

  it("recognizes iOS standalone and initial standalone display mode", () => {
    stop();
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    stop = store.start(window);
    expect(store.getSnapshot().status).toBe("installed");
    stop();
    Reflect.deleteProperty(navigator, "standalone");
    media.matches = true;
    stop = store.start(window);
    expect(store.getSnapshot().status).toBe("installed");
  });

  it("shares listeners across roots and removes them only after the final cleanup", () => {
    const stopSecond = store.start(window);
    stop();
    stop();
    promptEvent();
    expect(store.getSnapshot().status).toBe("available");
    stopSecond();
    window.dispatchEvent(new Event("appinstalled"));
    expect(store.getSnapshot().status).toBe("available");
    stop = store.start(window);
    expect(store.getSnapshot().status).toBe("available");
  });

  it("exposes changes through the React adapter", async () => {
    const element = document.createElement("div");
    const root = createRoot(element);
    function Probe() {
      return createElement("span", null, useInstallPrompt(store).status);
    }
    await act(async () => root.render(createElement(Probe)));
    disposers.push(() => act(() => root.unmount()));
    expect(element.textContent).toBe("unavailable");
    await act(async () => {
      promptEvent();
    });
    expect(element.textContent).toBe("available");
  });

  describe("prompts that fire before hydration", () => {
    const holder = () => window as unknown as Record<string, unknown>;
    const boot = () => new Function(INSTALL_PROMPT_BOOT_SCRIPT)();
    beforeEach(() => stop());
    afterEach(() => {
      delete holder()[EARLY_INSTALL_PROMPT_KEY];
    });

    it("keeps the head script importable from a server layout", () => {
      const source = readFileSync(join(process.cwd(), "src", "pwa-boot.ts"), "utf8");
      expect(source).not.toMatch(/"use client"|from "react"/);
    });

    it("hands an early prompt to the store, which then owns every later event", async () => {
      boot();
      const { event, prompt } = promptEvent("accepted");
      expect(event.defaultPrevented).toBe(true);
      const early = createInstallPromptStore();
      expect(early.getSnapshot().status).toBe("unavailable");
      const stopEarly = early.start(window);
      expect(holder()[EARLY_INSTALL_PROMPT_KEY]).toBeUndefined();
      expect(early.getSnapshot().status).toBe("available");
      expect(await early.install()).toBe("accepted");
      expect(prompt).toHaveBeenCalledOnce();
      stopEarly();
      // The head script stopped listening once the store took over.
      const later = createInstallPromptStore();
      const stopLater = later.start(window);
      expect(later.getSnapshot().status).toBe("unavailable");
      stopLater();
    });

    it("drops a held prompt when the app is installed before hydration", () => {
      boot();
      promptEvent();
      window.dispatchEvent(new Event("appinstalled"));
      const early = createInstallPromptStore();
      const stopEarly = early.start(window);
      expect(early.getSnapshot().status).toBe("unavailable");
      stopEarly();
    });

    it("starts normally with no early event or a foreign holder value", () => {
      boot();
      const empty = createInstallPromptStore();
      const stopEmpty = empty.start(window);
      expect(empty.getSnapshot().status).toBe("unavailable");
      stopEmpty();
      holder()[EARLY_INSTALL_PROMPT_KEY] = { take: "not a function" };
      const foreign = createInstallPromptStore();
      const stopForeign = foreign.start(window);
      expect(foreign.getSnapshot().status).toBe("unavailable");
      expect(holder()[EARLY_INSTALL_PROMPT_KEY]).toBeUndefined();
      stopForeign();
    });
  });
});
