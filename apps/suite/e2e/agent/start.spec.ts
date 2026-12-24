// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { AGENT_COMMANDS } from "../../src/apps/agent/lib/setup-steps";
import { DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";
import { agentScreenshot, hideSidebar, showSidebar } from "./helpers";

type Agent = "never" | "old" | "on";
declare global {
  interface Window {
    agentSeen?: Agent;
  }
}
/**
 * The demo's own agent checks in as soon as the app opens. Hold that back at the pod, so the
 * screens see what a person sees before their agent has ever run, or after it has gone quiet.
 */
async function openWith(page: Page, agent: Agent, route: string) {
  await seedDemoSession(page);
  await page.addInitScript((state) => {
    window.agentSeen = state;
    let pod: Window["__suiteDemoPod"];
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set(value: NonNullable<Window["__suiteDemoPod"]>) {
        pod = value;
        const original = value.fetch.bind(value);
        (value as { fetch: typeof fetch }).fetch = async (
          input: RequestInfo | URL,
          init?: RequestInit,
        ) => {
          const url = input instanceof Request ? input.url : String(input);
          // Requests or permissions would show that an agent has been here before.
          if (window.agentSeen === "never" && /\/agent\/(?:proposals|mandates)\/$/.test(url))
            return new Response(null, { status: 404 });
          if (!url.endsWith("control/heartbeat.ttl") || window.agentSeen === "on")
            return original(input, init);
          if (!["GET", "HEAD"].includes(init?.method ?? "GET"))
            return new Response(null, { status: 503 });
          if (window.agentSeen === "never") return new Response(null, { status: 404 });
          const response = await original(input, init);
          if (!response.ok) return response;
          const old = new Date(Date.now() - 3 * 3_600_000).toISOString();
          const body = (await response.text()).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, old);
          return new Response(body, { status: 200, headers: response.headers });
        };
      },
    });
  }, agent);
  await page.goto(`/agent/${route}`);
}

test("before an agent has ever checked in, every screen explains how to start one and moves on by itself", async ({
  page,
  context,
}, info) => {
  await openWith(page, "never", "approvals");
  await expect(page.getByRole("heading", { level: 1, name: "Meet your agent" })).toBeVisible();
  for (const name of ["What it can do for you", "What it never does without you", "Where it runs"])
    await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  await expect(page.locator("code")).toHaveText([
    AGENT_COMMANDS.setup,
    DEMO_WEBID,
    AGENT_COMMANDS.run,
  ]);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: `Copy ${AGENT_COMMANDS.setup}`, exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(AGENT_COMMANDS.setup);
  await agentScreenshot(page, info, "start");
  await page.evaluate(() => {
    window.agentSeen = "on";
  });
  await expect(page.getByText(/^Your agent is here\./)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Approvals" })).toBeVisible();
});

test("someone can look around first, and Settings works without an agent", async ({ page }) => {
  await openWith(page, "never", "settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await page.goto("/agent/permissions");
  await page.getByRole("button", { name: "Look around first", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Permissions" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Permissions" })).toBeVisible();
});

test("an agent that has gone quiet is called offline, with the steps to start it again", async ({
  page,
}, info) => {
  await openWith(page, "old", "approvals");
  await expect(page.getByText("Your agent isn't running.", { exact: true })).toBeVisible();
  await showSidebar(page);
  await expect(
    page.getByRole("button", { name: "Agent status: Offline seen 3 hours ago" }),
  ).toBeVisible();
  await hideSidebar(page);
  await page.getByRole("button", { name: "How to start it", exact: true }).click();
  const help = page.getByRole("dialog", { name: "How to start your agent" });
  await expect(help.locator("code")).toHaveText([AGENT_COMMANDS.run, AGENT_COMMANDS.check]);
  await agentScreenshot(page, info, "offline-help");
});
