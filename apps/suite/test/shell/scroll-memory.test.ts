// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

let memory: typeof import("../../src/shell/scroll-memory");
let main: HTMLElement;
let height = 0;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** A page's main area, 500px tall with `content` px in it. */
function draw(content: number) {
  height = content;
  document.body.innerHTML = `
    <nav><a id="tab" href="#tab">Inbox</a></nav>
    <main class="suite-main"><a id="link" href="#link">Back to Inbox</a></main>`;
  main = document.querySelector("main") as HTMLElement;
  Object.defineProperty(main, "clientHeight", { value: 500 });
  Object.defineProperty(main, "scrollHeight", { get: () => height });
}
function scroll(top: number) {
  main.scrollTop = top;
  main.dispatchEvent(new Event("scroll"));
}
/** The router: the address first, then the page. */
function open(path: string, content = 3_000) {
  history.pushState(null, "", path);
  draw(content);
  memory.pageShown(location.pathname);
}
async function goBack(content: number, delta = -1) {
  const popped = new Promise((resolve) =>
    window.addEventListener("popstate", resolve, { once: true }),
  );
  history.go(delta);
  await popped;
  draw(content);
  memory.pageShown(location.pathname);
}
function press(id: string) {
  document.getElementById(id)?.addEventListener("click", (event) => event.preventDefault());
  document.getElementById(id)?.click();
}

beforeEach(async () => {
  vi.resetModules();
  memory = await import("../../src/shell/scroll-memory");
  memory.watchScroll();
  open(`/start-${Math.random()}`);
});

it("returns a list to where it was once its content is there", async () => {
  open("/mail/inbox");
  scroll(1_200);
  open("/mail/inbox/1");
  expect(main.scrollTop).toBe(0);
  // First the page's placeholder, too short to scroll that far.
  await goBack(600);
  await wait(60);
  expect(main.scrollTop).toBe(100);
  height = 3_000;
  await wait(60);
  expect(main.scrollTop).toBe(1_200);
});

it("holds the place while a tall placeholder makes way for the list", async () => {
  open("/tasks/today");
  scroll(900);
  open("/tasks/t/1");
  await goBack(3_000);
  await wait(100);
  height = 500;
  main.scrollTop = 0;
  await wait(60);
  height = 3_000;
  await wait(60);
  expect(main.scrollTop).toBe(900);
  // Meanwhile what appears above the place must not push it down.
  expect(main.style.overflowAnchor).toBe("none");
  await wait(1_100);
  expect(main.style.overflowAnchor).toBe("");
});

it("lets go when the person scrolls, or the app finds the place itself", async () => {
  open("/docs");
  scroll(1_000);
  open("/docs/d/1");
  await goBack(700);
  main.dispatchEvent(new Event("wheel", { bubbles: true }));
  height = 3_000;
  await wait(60);
  expect(main.scrollTop).toBe(200);
  scroll(50);
  open("/docs/d/2");
  await goBack(3_000);
  await wait(30);
  expect(main.scrollTop).toBe(50);
  scroll(777);
  await wait(60);
  expect(main.scrollTop).toBe(777);
});

it("opens a page at its top when it is opened anew", async () => {
  open("/events");
  scroll(800);
  open("/events/1");
  scroll(300);
  press("tab");
  open("/events");
  await wait(60);
  expect(main.scrollTop).toBe(0);
});

it("treats the page's own link back as Back, once", async () => {
  open("/mail/inbox");
  scroll(1_100);
  press("link");
  open("/mail/inbox/7");
  scroll(400);
  press("link");
  open("/mail/inbox");
  await wait(60);
  expect(main.scrollTop).toBe(1_100);
  // The same message again is a new visit.
  press("link");
  open("/mail/inbox/7");
  await wait(60);
  expect(main.scrollTop).toBe(0);
});

it("does not take the old page's last scroll for the next page's", async () => {
  open("/money");
  scroll(600);
  history.pushState(null, "", "/money/transactions");
  scroll(0);
  draw(3_000);
  memory.pageShown("/money/transactions");
  await goBack(3_000);
  await wait(30);
  expect(main.scrollTop).toBe(600);
});

it("returns to the place in another view of the same page", async () => {
  open("/tasks/inbox?view=list");
  scroll(700);
  history.pushState(null, "", "/tasks/inbox?view=board");
  scroll(20);
  history.back();
  await wait(80);
  expect(main.scrollTop).toBe(700);
});

it("shows a view that was never scrolled from its top again", async () => {
  open("/forms");
  history.pushState(null, "", "/forms?form=1");
  scroll(400);
  history.back();
  await wait(80);
  expect(main.scrollTop).toBe(0);
});

/** The browser's Navigation API, as far as an entry is announced. */
async function withNavigation() {
  const navigation = new EventTarget();
  vi.stubGlobal("navigation", navigation);
  vi.resetModules();
  memory = await import("../../src/shell/scroll-memory");
  memory.watchScroll();
  return (path: string) => {
    history.pushState(null, "", path);
    navigation.dispatchEvent(
      Object.assign(new Event("currententrychange"), { navigationType: "push" }),
    );
  };
}

it.each([
  true,
  false,
])("keeps a list where it is on Back to a message beside it (announced: %s)", async (announced) => {
  const push = announced
    ? await withNavigation()
    : (path: string) => history.pushState(null, "", path);
  open("/mail/inbox");
  scroll(900);
  push("/mail/inbox?message=1");
  push("/mail/inbox?message=2");
  history.back();
  await wait(80);
  expect(main.scrollTop).toBe(900);
  if (!announced) return;
  // Scrolled on in the next one, the first is still where it was.
  push("/mail/inbox?message=3");
  scroll(1_500);
  history.back();
  await wait(80);
  expect(main.scrollTop).toBe(900);
  vi.unstubAllGlobals();
});

it("leaves a link to a heading on the page alone", async () => {
  open("/docs/help");
  scroll(500);
  location.hash = "#later";
  main.scrollTop = 1_300;
  await wait(80);
  expect(main.scrollTop).toBe(1_300);
});

it("remembers a place that a link brought back", async () => {
  open("/mail/sent?a");
  scroll(1_100);
  open("/mail/sent/7");
  press("link");
  open("/mail/sent?a");
  await wait(60);
  open("/mail/sent/8");
  await goBack(3_000);
  await wait(60);
  expect(main.scrollTop).toBe(1_100);
});

it("waits for the page of a second Back pressed meanwhile", async () => {
  open("/health");
  scroll(650);
  open("/health/a");
  open("/health/b");
  history.go(-2);
  await wait(30);
  memory.pageShown("/health/a");
  draw(3_000);
  memory.pageShown("/health");
  await wait(30);
  expect(main.scrollTop).toBe(650);
});

it("gives up when the content does not come back", async () => {
  open("/forms");
  scroll(1_500);
  open("/forms/1");
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  await goBack(600);
  now.mockReturnValue(memory.WAIT_MS + 1);
  await wait(60);
  now.mockRestore();
  height = 3_000;
  await wait(60);
  expect(main.scrollTop).toBe(100);
});
