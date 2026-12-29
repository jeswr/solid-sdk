// AUTHORED-BY Claude Opus 5.6
// The journeys against a hosted service instead of this machine's server: two accounts that exist
// for nothing else, read from the environment (playwright.hosted.config.ts lists the variables).
// Nothing here creates an account. Every document a run creates is deleted when it ends, and
// nothing else is: folders, the profile and the settings the suite keeps stay for the next run.
import type { BrowserContext, Page, Response } from "@playwright/test";
import type { Person } from "./people";

const { env } = process;
const must = (name: string) => {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

export interface HostedPerson extends Person {
  client: { id: string; secret: string };
}

/** The service under test, or undefined for the journeys on this machine's own server. */
export const HOST = env.SUITE_HOST_ISSUER
  ? {
      issuer: env.SUITE_HOST_ISSUER,
      name: must("SUITE_HOST_NAME"),
      suite: env.SUITE_HOST_SUITE || "https://solid-suite.vercel.app",
      storages: [must("SUITE_HOST_OWNER_STORAGE"), must("SUITE_HOST_GUEST_STORAGE")],
    }
  : undefined;

/** The owner starts every journey; "Bob", whom things are shared with, is the guest. */
export function hostedPerson(label?: string): HostedPerson {
  const role = `SUITE_HOST_${label === "Bob" ? "GUEST" : "OWNER"}`;
  return {
    name: must(`${role}_NAME`),
    email: must(`${role}_USERNAME`),
    password: must(`${role}_PASSWORD`),
    webId: must(`${role}_WEBID`),
    storage: must(`${role}_STORAGE`),
    client: { id: must(`${role}_CLIENT_ID`), secret: must(`${role}_CLIENT_SECRET`) },
  };
}

/**
 * Whether a run may delete this address. The type indexes and the suite's settings are linked
 * from documents that stay, so deleting them would leave the account broken for the next run.
 */
export function disposable(url: string, storage: string): boolean {
  if (!url.startsWith(storage) || /[?#]/.test(url) || url.endsWith("/")) return false;
  const path = decodeURIComponent(url.slice(storage.length));
  return !/^(profile|settings)\//.test(path) && !/\.(acl|acr|meta)$/.test(path);
}

const created = new Set<string>();
/** Notes each document the server says this browser created (201), in whichever pod. */
export function recordCreated(context: BrowserContext) {
  context.on("response", (response) => {
    if (response.status() !== 201) return;
    created.add(new URL(response.headers().location ?? "", response.url()).href);
  });
}

/** Deletes the ones in this person's pod as that person, from a page on the identity provider's own origin. */
export async function deleteCreated(
  page: Page,
  { client, storage }: HostedPerson,
  requestAs: typeof import("./people").requestAs,
) {
  const urls = [...created].filter((url) => disposable(url, storage));
  if (urls.length === 0) return;
  const configuration = await page.goto(
    new URL(".well-known/openid-configuration", HOST?.issuer).href,
  );
  const { token_endpoint: endpoint } = await (configuration as Response).json();
  const requests = urls.map((url) => ({ method: "DELETE", url }));
  const left = await page.evaluate(requestAs, { ...client, endpoint, requests });
  if (left.length > 0) throw new Error(`Left behind:\n${left.join("\n")}`);
}
