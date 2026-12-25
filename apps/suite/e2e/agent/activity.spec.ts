// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { expect, type Page, test } from "@playwright/test";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { AclResource, type Authorization } from "@solid/object";
import { DataFactory } from "n3";
import {
  auditFromTurtle,
  auditHeadToTurtle,
  auditToTurtle,
  sealAudit,
} from "../../src/apps/agent/lib/audit";
import { daemonDouble } from "./daemon-double";
import { agentScreenshot, openAgent } from "./helpers";

test.use({ trace: "on" });
/** The quieter actions live in a menu beside the filter. */
const fromMenu = async (page: Page, name: string) => {
  await page.locator(".agent-page").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const INTACT = /^Everything shown here checks out\./;
const ACL = "http://www.w3.org/ns/auth/acl#";

test("10: the history checks out, then fails after an entry is altered", async ({ page }, info) => {
  await openAgent(page, "activity");
  await expect(page.locator('.agent-timeline-row[data-seq="12"]')).toBeVisible();
  await fromMenu(page, "Check these are complete");
  await expect(page.getByText(INTACT)).toBeVisible();
  await expect(
    page.getByText(
      "This only covers what is shown here. It can't tell whether something was never written down.",
      { exact: true },
    ),
  ).toBeVisible();
  await agentScreenshot(page, info, "activity-intact");
  const daemon = daemonDouble(page);
  const url = `${daemon.client.paths.audit}10.ttl`;
  const doc = await daemon.client.graph(url);
  const entry = await auditFromTurtle(doc.text, url);
  const changed = { ...entry, at: "2026-11-01T00:00:00.000Z" };
  await daemon.client.replace(url, await auditToTurtle(url, changed), doc.etag as string);
  // Wait for the reloaded snapshot before checking it; a previous verdict is invalidated.
  await expect(page.getByText(INTACT)).toHaveCount(0);
  await fromMenu(page, "Check these are complete");
  await expect(
    page.getByRole("status").filter({ hasText: "Entry 10 doesn't match what your agent wrote" }),
  ).toBeVisible();
  await agentScreenshot(page, info, "activity-tampered");
});
test("the history never checks out once its index is deleted", async ({ page }) => {
  await openAgent(page, "activity");
  await expect(page.locator('.agent-timeline-row[data-seq="12"]')).toBeVisible();
  const daemon = daemonDouble(page);
  expect((await daemon.fetch(daemon.client.paths.auditChain, { method: "DELETE" })).ok).toBe(true);
  const verdict = page.getByRole("status").filter({
    hasText: "This can't be checked, because your agent's index of its history is missing.",
  });
  // The deletion's notification reloads the range, which invalidates an earlier verdict.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await fromMenu(page, "Check these are complete");
    await expect(verdict).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page.getByText(INTACT)).toHaveCount(0);
});
test("activity days and sentences, filters, JSON-LD export and how an entry came about", async ({
  page,
}, info) => {
  await openAgent(page, "activity");
  await expect(page.locator('.agent-timeline-row[data-seq="12"]')).toBeVisible();
  const timeline = page.getByRole("region", { name: "Activity timeline" });
  await expect(timeline.getByRole("heading").first()).toHaveText(/^Yesterday/);
  await expect(
    timeline.getByRole("link", { name: /^Sent an email to Bob .*, which you approved/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  const filter = page.getByRole("dialog", { name: "Filter activity" });
  await filter.getByLabel("Things it did", { exact: true }).check();
  await expect(page.locator(".agent-timeline-row")).toHaveCount(2);
  await expect(page.getByText("Showing 2 of 12", { exact: true })).toBeVisible();
  await agentScreenshot(page, info, "activity-filter");
  await filter.getByLabel("From", { exact: true }).fill("2099-01-01");
  await expect(page.getByText("Nothing matches this filter", { exact: true })).toBeVisible();
  await filter.getByRole("button", { name: "Clear filter", exact: true }).click();
  await expect(page.locator(".agent-timeline-row")).toHaveCount(12);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeFocused();
  const download = page.waitForEvent("download");
  await fromMenu(page, "Export");
  expect((await download).suggestedFilename()).toBe("agent-audit.jsonld");
  await page.locator('.agent-timeline-row[data-seq="12"]').click();
  await expect(page.getByRole("dialog").locator("ol.agent-prov li")).toHaveCount(6);
  // A key's name says nothing to most people, so it waits with the other technical details.
  const key = page.getByRole("dialog").getByText("Approved with key", { exact: true });
  await expect(key).toBeHidden();
  await page.getByRole("dialog").getByText("Technical details", { exact: true }).click();
  await expect(key).toBeVisible();
  await agentScreenshot(page, info, "activity-detail");
  // The first Escape may only dismiss the focused close button's tooltip.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await expect(page.locator('.agent-timeline-row[data-seq="12"]')).toBeFocused();
});
// AUTHORED-BY Claude Opus 5.5
test("share with an auditor grants view access on the four audit containers, and revokes it", async ({
  page,
}, info) => {
  const auditor = "https://auditor.example/profile#me";
  await openAgent(page, "activity");
  await expect(page.locator('.agent-timeline-row[data-seq="12"]')).toBeVisible();
  const daemon = daemonDouble(page);
  const { audit, mandates, proposals, approvals } = daemon.client.paths;
  const containers = [audit, mandates, proposals, approvals];
  /** The auditor's authorizations in a container's own ACL: modes and scopes. */
  const auditorRules = async (container: string) => {
    const response = await daemon.fetch(`${container}.acl`);
    if (response.status === 404) return [];
    const dataset = await parseRdf(await response.text(), "text/turtle", {
      baseIRI: `${container}.acl`,
    });
    const iris = (auth: Authorization, predicate: string) =>
      [
        ...SetFrom.subjectPredicate(
          auth,
          ACL + predicate,
          NamedNodeAs.string,
          NamedNodeFrom.string,
        ),
      ].sort();
    return [...new AclResource(dataset, DataFactory).authorizations]
      .filter((auth) => auth.agent.has(auditor))
      .map((auth) => ({
        modes: [...auth.mode].sort(),
        accessTo: iris(auth, "accessTo"),
        default: iris(auth, "default"),
        agents: [...auth.agent],
      }));
  };
  await fromMenu(page, "Share with an auditor");
  const dialog = page.getByRole("dialog", { name: "Share your agent's records with an auditor" });
  await expect(dialog).toContainText(
    "An auditor you add here can read your agent's activity records, its permissions, the proposals it prepared and your approvals.",
  );
  await expect(dialog).toContainText(
    "This includes the full text of every message your agent proposed and who each was for, and every approval and denial you gave, including ones made after you share.",
  );
  await expect(dialog).toContainText("Removing an auditor removes all of this access.");
  await expect(dialog).not.toContainText(/WebID|ODRL|RDF/);
  const bounds = await dialog.boundingBox();
  expect(bounds?.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 1280);
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await expect(picker).toBeEnabled();
  await picker.fill(auditor);
  await picker.press("Enter");
  // View access is the only role on offer.
  await expect(
    dialog.getByRole("radiogroup", { name: "New person's role" }).getByRole("radio"),
  ).toHaveCount(1);
  await expect(dialog.getByRole("radio", { name: "Viewer", exact: true })).toBeChecked();
  await dialog.getByRole("button", { name: "Share anyway", exact: true }).click();
  const row = dialog.getByRole("listitem", { name: auditor, exact: true });
  await expect(row.getByRole("combobox")).toContainText("Viewer");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  for (const container of containers)
    expect(await auditorRules(container)).toEqual([
      { modes: [`${ACL}Read`], accessTo: [container], default: [container], agents: [auditor] },
    ]);
  // Nothing else in the agent's storage was shared.
  expect((await daemon.fetch(`${daemon.client.paths.inbox}.acl`)).status).toBe(404);
  await agentScreenshot(page, info, "activity-sharing");
  await row.getByRole("combobox").click();
  await page.getByRole("option", { name: "Remove access", exact: true }).click();
  await expect(row).toHaveCount(0);
  for (const container of containers) expect(await auditorRules(container)).toEqual([]);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator(".agent-page").getByRole("button", { name: "More", exact: true }),
  ).toBeFocused();
});
test("5000 records scroll for two seconds without long tasks", async ({ page }, info) => {
  await page.goto("/dev/agent-activity");
  const timeline = page.getByRole("region", { name: "Activity timeline", exact: true });
  await expect(timeline.locator("li")).toHaveCount(29);
  await expect(timeline.locator("li").first()).toHaveAttribute("aria-setsize", "5000");
  // Complete hydration and font loading before measuring the scroll itself.
  await page.evaluate(() => document.fonts.ready);
  await timeline.focus();
  await page.keyboard.press("End");
  await expect(timeline.locator("li").first()).not.toHaveAttribute("aria-posinset", "1");
  const tasks = await timeline.evaluate(async (node) => {
    const durations: number[] = [];
    if (!PerformanceObserver.supportedEntryTypes.includes("longtask"))
      throw new Error("Long task observation unavailable");
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) durations.push(entry.duration);
    });
    observer.observe({ type: "longtask" });
    const start = performance.now();
    await new Promise<void>((resolve) => {
      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / 2000);
        node.scrollTop = progress * (node.scrollHeight - node.clientHeight);
        if (progress < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    // Flush records queued by the final animation frame.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    for (const entry of observer.takeRecords()) durations.push(entry.duration);
    observer.disconnect();
    return durations;
  });
  expect(tasks.filter((duration) => duration > 50)).toEqual([]);
  await expect(timeline.locator("li")).toHaveCount(20);
  await expect(timeline.locator('.agent-timeline-row[data-seq="1"]')).toBeVisible();
  await agentScreenshot(page, info, "activity-5000");
});

test("shared verifier displays and checks current tool-call records", async ({ page }) => {
  await openAgent(page, "activity");
  await expect(page.locator('.agent-timeline-row[data-seq="12"]')).toBeVisible();
  const daemon = daemonDouble(page);
  const latestUrl = `${daemon.client.paths.audit}12.ttl`;
  const latestDoc = await daemon.client.graph(latestUrl);
  const latest = await auditFromTurtle(latestDoc.text, latestUrl);
  const entry = sealAudit(13, new Date().toISOString(), latest.hash, {
    type: "tool-call",
    id: "urn:fixture:tool-call",
    agent: "urn:fixture:agent",
    owner: "urn:fixture:owner",
    taskId: "browser-check",
    conversation: "urn:fixture:conversation",
    modelCall: "urn:fixture:model-call",
    tool: "pod_read",
  });
  const url = `${daemon.client.paths.audit}13.ttl`;
  await daemon.client.create(url, await auditToTurtle(url, entry));
  const head = await daemon.client.graph(daemon.client.paths.auditChain);
  await daemon.client.replace(
    daemon.client.paths.auditChain,
    await auditHeadToTurtle(daemon.client.paths.auditChain, entry),
    head.etag as string,
  );
  await expect(page.locator('.agent-timeline-row[data-seq="13"]')).toContainText(
    "Used one of its tools",
  );
  // The record and the index change in two writes; each reload invalidates an earlier verdict.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await fromMenu(page, "Check these are complete");
    await expect(page.getByText(INTACT)).toBeVisible({ timeout: 1000 });
  }).toPass();
});
