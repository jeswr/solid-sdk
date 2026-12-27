// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import type { AppSlug } from "@jeswr/suite-ui";
import { plannedApps } from "../apps/planned/planned";
import { hasApp } from "../lib/left-out-apps";
import { appRegistry } from "../shell/registry";

import { companionDescriptions, companionLabels, descriptions } from "./descriptions";

export { descriptions };

/** Placeholder apps are listed so people see what is coming, but never as something to try yet. */
export function welcomeStatus(
  slug: AppSlug,
  status: "first-cut" | "parity" | "backlog",
): "Coming soon" | "Early" | "Ready to try" {
  if (plannedApps.has(slug)) return "Coming soon";
  return status === "backlog" ? "Early" : "Ready to try";
}

export const welcomeApps = appRegistry.map((app) => ({
  ...app,
  description: descriptions[app.slug],
  statusLabel: welcomeStatus(app.slug, app.status),
}));

export interface CompanionApp {
  id: keyof typeof companionDescriptions;
  name: string;
  labelKey?: keyof typeof companionLabels;
  description: string;
  href: string;
  statusLabel: "Ready to try" | "For developers" | "Now in Permissions";
}

function companion(
  id: CompanionApp["id"],
  label: string | { key: keyof typeof companionLabels },
  pages = false,
): CompanionApp {
  return {
    id,
    ...(typeof label === "string"
      ? { name: label }
      : { name: companionLabels[label.key], labelKey: label.key }),
    description: companionDescriptions[id],
    href: pages
      ? `https://jeswr.github.io/solid-sdk/${id}/`
      : `https://github.com/jeswr/solid-sdk/tree/main/apps/${id}`,
    statusLabel: pages ? "Ready to try" : "For developers",
  };
}

// Pages slugs match scripts/build-pages.mjs, including the standalone pod migrator.
export const companionApps: readonly CompanionApp[] = [
  companion("app-store", "App Store", true),
  companion("pod-drive", "Pod Drive", true),
  companion("pod-docs", "Pod Docs", true),
  ...(hasApp("chat") ? [companion("pod-chat", "Pod Chat", true)] : []),
  companion("pod-mail", "Pod Mail", true),
  companion("pod-photos", "Pod Photos", true),
  companion("pod-music", "Pod Music", true),
  companion("pod-money", "Pod Money", true),
  companion("pod-health", "Pod Health", true),
  companion("extension", { key: "extensionName" }),
  companion("mobile", { key: "mobileName" }),
  companion("pod-migrator", "Pod Migrator", true),
  companion("mcp-server", { key: "mcpName" }),
  // The standalone Access Manager moved into Permissions; its old entry point redirects there.
  {
    ...companion("access-manager", { key: "accessName" }),
    href: "/permissions",
    statusLabel: "Now in Permissions",
  },
  companion("pod-manager", { key: "managerName" }),
  {
    ...companion("issues", { key: "issuesName" }),
    href: "/tasks/issues",
    statusLabel: "Ready to try",
  },
  companion("coeliac", "Coeliac"),
  companion("agent-daemon", { key: "agentName" }),
  companion("notification-relay", { key: "relayName" }),
];
