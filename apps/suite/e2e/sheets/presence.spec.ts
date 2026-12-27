// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { Y_PROTOCOL_V1 } from "@jeswr/y-solid/presence";
import { expect, type Page } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import type { Services } from "../../src/lib/live/services";
import { accessible, chooseFrom, test, waitForEngine } from "./fixtures";

// An advertised, in-memory relay. The fake socket forwards only awareness frames
// to sockets of the same log, and asks existing peers to repeat their state on join.
async function advertise(page: Page) {
  await page.context().addInitScript(
    ({ root, protocol }) => {
      const endpoint = new URL(".sync/tickets", root).href;
      const base = `${root.replace("https:", "wss:")}.sync/rooms/`;
      const detail = { endpoint, protocols: [protocol], roomTemplate: `${base}{room}` };
      window.__sheetsPresence = {
        storage: { features: { realtimeCollab: { state: "available", detail } } },
        fetch: async (url: string, init: RequestInit) => {
          const { room } = JSON.parse(String(init.body)) as { room: string };
          if (
            url !== endpoint ||
            init.method !== "POST" ||
            !room.startsWith(`${root}sheets/`) ||
            !/\/collab\/[^/]+\/$/.test(room)
          )
            return new Response(null, { status: 403 });
          return Response.json({
            url: base + encodeURIComponent(room),
            expires: Date.now() + 60000,
          });
        },
      } as unknown as Services;
      class RelaySocket extends EventTarget {
        readyState = 0;
        readonly room: BroadcastChannel;
        constructor(url: string) {
          super();
          this.room = new BroadcastChannel(`test-relay:${url}`);
          this.room.onmessage = ({ data }) =>
            this.dispatchEvent(new MessageEvent("message", { data }));
          queueMicrotask(() => {
            this.readyState = 1;
            this.dispatchEvent(new Event("open"));
            this.room.postMessage(new Uint8Array([3]));
          });
        }
        send(bytes: Uint8Array) {
          if (bytes[0] !== 1) throw new Error("Expected only awareness");
          this.room.postMessage(bytes);
        }
        close() {
          this.readyState = 3;
          this.room.close();
        }
      }
      // Keep the development server’s own socket intact during local visual checks.
      window.WebSocket = new Proxy(window.WebSocket, {
        construct(target, args) {
          const url = String(args[0]);
          return url.startsWith(base) ? new RelaySocket(url) : Reflect.construct(target, args);
        },
      });
    },
    { root: DEMO_ROOT, protocol: Y_PROTOCOL_V1 },
  );
}

const select = async (page: Page, range: string) => {
  const name = page.locator('[data-u-comp="defined-name"] input');
  await name.click();
  await name.fill(range);
  await name.press("Enter");
};
const marks = (page: Page) => page.locator("[data-person]");

test("shows who else has the spreadsheet open and the cells they are on", async ({
  page,
}, info) => {
  await advertise(page);
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await expect(page).toHaveURL(/workbook=|\/sheets\/(?!new)/);
  const people = page.getByRole("list", { name: /1 person|1 collaborator/i });
  await expect(marks(page)).toHaveCount(0);
  await expect(people).toHaveCount(0);

  const grid = page.getByRole("region", { name: "Spreadsheet grid" });
  const before = await grid.boundingBox();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await waitForEngine(other);
  await expect(marks(page)).toHaveAttribute("data-cells", "A1");
  // Somebody arriving moves nothing: on a phone the header once grew a line for them.
  expect(await grid.boundingBox()).toEqual(before);
  if (info.project.name.startsWith("375")) {
    await page.bringToFront();
    // Both the workbook title and the entire Share button stay clear.
    const avatar = page.locator(".sht-people .suite-presence");
    await expect(avatar).toBeInViewport({ ratio: 1 });
    const initials = avatar.locator(".suite-presence-initials");
    expect(
      await initials.evaluate((el) => {
        const letters = document.createRange();
        letters.selectNodeContents(el);
        return letters.getBoundingClientRect().width <= el.clientWidth;
      }),
    ).toBe(true);
    const bounds = await avatar.boundingBox();
    const share = await page.locator(".sht-share").boundingBox();
    if (!share || !bounds) throw new Error("Expected a collaborator and Share");
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(share.x);
    const title = page.locator(".sht-title .suite-editable");
    expect(await title.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
    const saved = page.locator(".sht-save > span");
    await expect(saved).toHaveText("Saved to your pod");
    expect(await saved.evaluate((text) => text.scrollWidth <= text.clientWidth)).toBe(true);
    await accessible(page, info, "presence");
    return;
  }
  await select(other, "B4:C5");
  await expect(marks(page)).toHaveAttribute("data-cells", "B4:C5");
  await expect(marks(page)).toBeVisible();
  // A row above their cells moves them along, on this screen, at once.
  await select(page, "A1");
  await chooseFrom(page, "Insert", "Row above");
  await expect(marks(page)).toHaveAttribute("data-cells", "B5:C6");
  await accessible(page, info, "presence");
  // On another sheet they are still here, but not on these cells.
  await other.getByRole("button", { name: "Add sheet", exact: true }).click();
  await expect(marks(page)).toHaveCount(0);
  await expect(page.locator(".suite-presence")).toBeVisible();
  await other.close();
  await expect(page.locator(".suite-presence")).toHaveCount(0);
});

test("keeps selections private between tabs when the storage has no relay", async ({ page }) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await waitForEngine(other);
  await select(other, "B4:C5");
  await expect(other.locator('[data-u-comp="defined-name"] input')).toHaveValue("B4:C5");
  for (const tab of [page, other]) {
    await expect(marks(tab)).toHaveCount(0);
    await expect(tab.locator(".suite-presence")).toHaveCount(0);
  }
  await other.close();
});
