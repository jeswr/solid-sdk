// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  native: true,
  batches: [] as unknown[],
  platform: "android" as "android" | "ios" | "web",
  pathname: "/home/",
  theme: "dark" as string | undefined,
  accounts: {
    status: "ready" as string,
    active: { id: "https://alice.example/card#me" } as { id: string } | null,
  },
  router: { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() },
  setStyle: vi.fn(async (_: unknown) => {}),
  minimizeApp: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  back: undefined as undefined | ((event: { canGoBack: boolean }) => void),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => fixture.pathname,
  useRouter: () => fixture.router,
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: fixture.theme }) }));
vi.mock("@jeswr/suite-native", () => ({
  isNativeApp: () => fixture.native,
  platform: () => fixture.platform,
}));
vi.mock("@jeswr/suite-native/capacitor", () => ({
  systemBarsPlugin: { setStyle: fixture.setStyle },
  appPlugin: {
    addListener: async (_: string, listener: typeof fixture.back) => {
      fixture.back = listener;
      return { remove: fixture.remove };
    },
    minimizeApp: fixture.minimizeApp,
  },
}));
vi.mock("../src/shell/share/intake", () => ({
  nativeShareIntake: { getSnapshot: () => ({ batches: fixture.batches }) },
}));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => fixture.accounts }));

import { warnBeforeLeaving } from "../src/shell/lib/leave-warning";
import { preferencesKey } from "../src/shell/lib/settings-preferences";
import { backStep, closeTopLayer } from "../src/shell/phone/back";
import { PhoneEntry } from "../src/shell/phone/entry";
import { PhoneChrome } from "../src/shell/phone/phone-chrome";

/** The bindings load on demand: wait until the component has them. */
const settle = (done: () => unknown) => vi.waitFor(() => expect(done()).toBeTruthy());

beforeEach(() => {
  Object.assign(fixture, {
    native: true,
    platform: "android",
    pathname: "/home/",
    theme: "dark",
    accounts: { status: "ready", active: { id: "https://alice.example/card#me" } },
    back: undefined,
  });
  localStorage.clear();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

function layer(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  // jsdom lays nothing out, so say which elements are on the screen.
  for (const element of host.querySelectorAll<HTMLElement>("*"))
    element.getClientRects = () =>
      (element.hidden ? [] : [{}]) as unknown as ReturnType<Element["getClientRects"]>;
  return host.firstElementChild as HTMLElement;
}

it("closes the topmost open layer, and only that one", () => {
  const seen: string[] = [];
  const listen = (element: HTMLElement) =>
    element.addEventListener("keydown", (event) => seen.push(`${element.id}:${event.key}`));
  expect(closeTopLayer()).toBeUndefined();
  listen(layer('<div id="sheet" role="dialog" data-state="open"></div>'));
  listen(layer('<div id="menu" role="menu" data-state="open"></div>'));
  listen(layer('<div id="closing" role="dialog" data-state="closed" aria-modal="true"></div>'));
  listen(layer('<div id="hidden" role="dialog" data-state="open" hidden></div>'));
  expect(closeTopLayer()?.id).toBe("menu");
  expect(seen).toEqual(["menu:Escape"]);
});

it("sends Escape from the focused field, where the layer listens for it", () => {
  const sheet = layer('<div role="dialog" data-state="open"><input></div>');
  const input = sheet.querySelector("input") as HTMLInputElement;
  const seen = vi.fn();
  input.addEventListener("keydown", seen);
  input.focus();
  expect(closeTopLayer()).toBe(sheet);
  expect(seen).toHaveBeenCalledOnce();
});

it("leaves the app only from the first screen", () => {
  const at = (pathname: string, canGoBack: boolean, signedIn = true) =>
    backStep({ pathname, startPage: "/home", canGoBack, signedIn });
  expect(at("/home/", true)).toBe("leave");
  expect(at("/drive/my/", true)).toBe("back");
  // A link or shortcut opened the app here: the first screen is still one step away.
  expect(at("/drive/my/", false)).toBe("start");
  // Drive and Tasks open one of their own pages, which is then the first screen.
  for (const [startPage, pathname] of [
    ["/drive", "/drive/my/"],
    ["/tasks", "/tasks/inbox/"],
  ] as const)
    expect(backStep({ pathname, startPage, canGoBack: false, signedIn: true })).toBe("leave");
  expect(at("/signin/", false, false)).toBe("leave");
  expect(at("/privacy/", true, false)).toBe("back");
});

it("answers the Android back button", async () => {
  const view = await mount(h(PhoneChrome));
  await settle(() => fixture.back);
  await act(() => fixture.back?.({ canGoBack: true }));
  expect(fixture.minimizeApp).toHaveBeenCalledOnce();

  fixture.pathname = "/drive/my/";
  await view.unmount();
  fixture.back = undefined;
  const drive = await mount(h(PhoneChrome));
  await settle(() => fixture.back);
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  await act(() => fixture.back?.({ canGoBack: true }));
  expect(back).toHaveBeenCalledOnce();
  await act(() => fixture.back?.({ canGoBack: false }));
  expect(fixture.router.push).toHaveBeenCalledWith("/home");
  layer('<div role="dialog" data-state="open"></div>');
  await act(() => fixture.back?.({ canGoBack: true }));
  expect(back).toHaveBeenCalledOnce();
  expect(fixture.minimizeApp).toHaveBeenCalledOnce();
  document.querySelector('[role="dialog"]')?.remove();
  // A question that must be answered stays, so back leaves the app instead of doing nothing.
  layer('<div role="alertdialog" data-state="open"></div>');
  await act(() => fixture.back?.({ canGoBack: true }));
  await vi.waitFor(() => expect(fixture.minimizeApp).toHaveBeenCalledTimes(2));
  await drive.unmount();
  expect(fixture.remove).toHaveBeenCalledTimes(2);
});

it("stays in the app when a form's own question is answered quickly", async () => {
  const view = await mount(h(PhoneChrome));
  await settle(() => fixture.back);
  layer('<div id="form" role="dialog" data-state="open"></div>');
  const form = document.getElementById("form");
  form?.addEventListener("keydown", () =>
    layer('<div id="question" role="alertdialog" data-state="open"></div>'),
  );
  vi.useFakeTimers();
  try {
    fixture.back?.({ canGoBack: true });
    expect(document.getElementById("question")).not.toBeNull();
    // "Keep editing" within the time that a layer has to answer.
    await vi.advanceTimersByTimeAsync(150);
    document.getElementById("question")?.remove();
    await vi.advanceTimersByTimeAsync(2000);
    expect(fixture.minimizeApp).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    form?.remove();
    document.getElementById("question")?.remove();
  }
  await view.unmount();
});

it("goes back on iPhone for a swipe from the edge, and for no other touch", async () => {
  fixture.platform = "ios";
  fixture.pathname = "/drive/my/";
  const view = await mount(h(PhoneChrome));
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  window.history.pushState(null, "", window.location.href);
  type Point = readonly [x: number, y: number];
  const touch = (type: string, at: readonly Point[], on: Element = document.body) => {
    const points = at.map(([clientX, clientY]) => ({ clientX, clientY }));
    const event = new Event(type, { bubbles: true });
    on.dispatchEvent(
      Object.assign(event, { touches: type === "touchend" ? [] : points, changedTouches: points }),
    );
  };
  const swipe = (from: Point, to: Point, on?: Element) =>
    act(() => {
      touch("touchstart", [from], on);
      touch("touchend", [to], on);
    });
  await swipe([10, 300], [120, 310]);
  expect(back).toHaveBeenCalledOnce();
  await swipe([60, 300], [200, 300]); // not from the edge
  await swipe([10, 300], [50, 300]); // too short
  await swipe([10, 300], [120, 500]); // a scroll
  await act(() => {
    touch("touchstart", [
      [10, 300],
      [90, 300],
    ]);
    touch("touchend", [[120, 300]]);
    touch("touchstart", [[10, 300]]);
    touch("touchcancel", []);
    touch("touchend", [[120, 300]]);
    touch("touchstart", []);
    touch("touchstart", [[10, 300]]);
    touch("touchend", []);
  });
  // What draws or scrolls sideways keeps the finger.
  const canvas = layer('<div><p style="touch-action: none"></p></div>').firstElementChild;
  await swipe([10, 300], [120, 300], canvas as Element);
  const slides = layer('<div style="touch-action: pan-y pinch-zoom"><p></p></div>');
  await swipe([10, 300], [120, 300], slides.firstElementChild as Element);
  await swipe([10, 300], [120, 300], layer('<input type="range">'));
  // A finger that stays first is dragging a row or a slide.
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  touch("touchstart", [[10, 300]]);
  clock.mockReturnValue(900);
  touch("touchend", [[120, 300]]);
  clock.mockRestore();
  const table = layer("<div></div>");
  Object.defineProperty(table, "scrollLeft", { value: 40 });
  await swipe([10, 300], [120, 300], table);
  expect(back).toHaveBeenCalledOnce();
  // Only pages ahead are left in the history: there is nothing to go back to.
  Object.assign(window, { navigation: { canGoBack: false } });
  await swipe([10, 300], [120, 300]);
  expect(back).toHaveBeenCalledOnce();
  Reflect.deleteProperty(window, "navigation");
  // What is open closes first, and the page behind it stays.
  const sheet = layer('<div role="dialog" data-state="open"></div>');
  await swipe([10, 300], [120, 300]);
  expect(back).toHaveBeenCalledOnce();
  sheet.remove();
  // Text that starts on the right goes back from the right.
  document.documentElement.dir = "rtl";
  await swipe([window.innerWidth - 10, 300], [window.innerWidth - 120, 300]);
  expect(back).toHaveBeenCalledTimes(2);
  document.documentElement.dir = "";
  await view.unmount();
  await swipe([10, 300], [120, 300]);
  expect(back).toHaveBeenCalledTimes(2);
  // On the first page there is nothing to go back to.
  fixture.pathname = "/home/";
  const home = await mount(h(PhoneChrome));
  await swipe([10, 300], [120, 300]);
  expect(back).toHaveBeenCalledTimes(2);
  expect(fixture.minimizeApp).not.toHaveBeenCalled();
  await home.unmount();
});

it("asks before going back would lose unsaved work", async () => {
  fixture.pathname = "/drive/p/note/";
  const view = await mount(h(PhoneChrome));
  await settle(() => fixture.back);
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  const release = warnBeforeLeaving();
  const press = (name: string) =>
    act(() =>
      [...document.querySelectorAll("button")].find((item) => item.textContent === name)?.click(),
    );
  await act(() => fixture.back?.({ canGoBack: true }));
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Leave without");
  await press("Stay");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(back).not.toHaveBeenCalled();
  await act(() => fixture.back?.({ canGoBack: true }));
  await press("Leave");
  expect(back).toHaveBeenCalledOnce();
  // The history then reports the move, which the browser's own question must let through.
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  window.dispatchEvent(new Event("popstate"));
  expect(confirm).not.toHaveBeenCalled();
  confirm.mockRestore();
  release();
  await view.unmount();
});

it("matches the status bar to the app's theme, not the system's", async () => {
  const view = await mount(h(PhoneChrome));
  await settle(() => fixture.setStyle.mock.calls.length);
  expect(fixture.setStyle).toHaveBeenLastCalledWith({ style: "DARK" });
  await view.unmount();
  fixture.theme = "light";
  const light = await mount(h(PhoneChrome));
  await settle(() => fixture.setStyle.mock.calls.length === 2);
  expect(fixture.setStyle).toHaveBeenLastCalledWith({ style: "LIGHT" });
  await light.unmount();
});

it("opens a link inside the running app, and only a page path of this app", async () => {
  const view = await mount(h(PhoneChrome));
  expect(window.suiteOpenPath?.("/tasks/inbox?create=task")).toBe(true);
  expect(fixture.router.push).toHaveBeenCalledWith("/tasks/inbox?create=task");
  for (const path of ["//evil.example/", "/\\evil.example", "https://evil.example/", ""])
    expect(window.suiteOpenPath?.(path)).toBe(false);
  expect(fixture.router.push).toHaveBeenCalledOnce();
  await view.unmount();
  expect(window.suiteOpenPath).toBeUndefined();
});

it("does nothing in a web browser", async () => {
  Object.assign(fixture, { native: false, platform: "web" });
  const view = await mount(h(PhoneChrome));
  await act(() => new Promise((done) => setTimeout(done, 50)));
  expect(fixture.setStyle).not.toHaveBeenCalled();
  expect(fixture.back).toBeUndefined();
  expect(window.suiteOpenPath).toBeUndefined();
  await view.unmount();
});

it("marks the page while the keyboard is up", async () => {
  const view = await mount(h(PhoneChrome));
  const height = window.innerHeight;
  const resize = (value: number) => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value });
    window.dispatchEvent(new Event("resize"));
  };
  const typing = () => document.documentElement.hasAttribute("data-phone-keyboard");
  const host = layer('<div><input><input type="checkbox"></div>');
  const [text, box] = host.querySelectorAll("input");
  text?.focus();
  expect(typing()).toBe(false);
  resize(height - 300);
  expect(typing()).toBe(true);
  box?.focus();
  expect(typing()).toBe(false);
  text?.focus();
  expect(typing()).toBe(true);
  resize(height);
  expect(typing()).toBe(false);

  // Turned while typing: the page is already short at its new width.
  resize(height - 300);
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: height });
  resize(200);
  expect(typing()).toBe(true);
  resize(width - 40);
  expect(typing()).toBe(false);
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  resize(height);
  await view.unmount();
});

it("opens at the account's start page, or at sign-in", async () => {
  fixture.accounts = { status: "loading", active: null };
  const loading = await mount(h(PhoneEntry));
  expect(fixture.router.replace).not.toHaveBeenCalled();
  await loading.unmount();

  fixture.accounts = { status: "signed-out", active: null };
  const out = await mount(h(PhoneEntry));
  expect(fixture.router.replace).toHaveBeenLastCalledWith("/signin");
  await out.unmount();

  const id = "https://alice.example/card#me";
  fixture.accounts = { status: "ready", active: { id } };
  const home = await mount(h(PhoneEntry));
  expect(fixture.router.replace).toHaveBeenLastCalledWith("/home");
  await home.unmount();

  localStorage.setItem(preferencesKey(id), JSON.stringify({ startPage: "/docs" }));
  const chosen = await mount(h(PhoneEntry));
  expect(fixture.router.replace).toHaveBeenLastCalledWith("/docs");
  await chosen.unmount();

  fixture.batches = [{}];
  const shared = await mount(h(PhoneEntry));
  expect(fixture.router.replace).toHaveBeenLastCalledWith("/share");
  await shared.unmount();
  fixture.batches = [];
});
