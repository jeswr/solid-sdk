// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConnectedApp, ConnectedAppsModel } from "@/components/use-permissions";
import { categoryById } from "@/lib/categories";
import { PartialGrantError, type AccessGrant, type PermissionsContext } from "@/lib/permissions";
import ConnectedAppsPage from "./page";
import ConnectedAppPage from "./app/page";
import GrantPage from "./grant/page";

const agentId = "https://tracker.example/client";
const podRoot = "https://pod.example/";
const params = new URLSearchParams({ client: agentId, id: agentId, categories: "health,finance" });
const router = { push: vi.fn() };
const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
const backend = { grant: vi.fn(), revokeGrants: vi.fn(), restoreGrants: vi.fn() };
const reload = vi.fn();
const getFreshModel = vi.fn<() => Promise<ConnectedAppsModel>>();
const podFetch = vi.fn<typeof fetch>();
// Identity documents are read with the credential-free public fetch, never the session's.
const publicFetch = vi.hoisted(() => vi.fn<typeof fetch>());
const ctx: PermissionsContext = {
  ownerWebId: podRoot + "profile/card#me",
  podRoot,
  summaries: ["health", "finance"].map((id) => ({
    category: categoryById(id)!,
    hasData: true,
    locations: [{ forClass: categoryById(id)!.classes[0], instance: podRoot + id + ".ttl" }],
  })),
};
function grant(name: string): AccessGrant {
  const target = podRoot + name + ".ttl";
  return { target, aclUrl: target + ".acl", authorization: target + ".acl#read", modes: ["read"], inherits: false };
}
function tracker(grants: AccessGrant[], kind: ConnectedApp["kind"] = "agent"): ConnectedApp {
  return {
    name: "Tracker", agentId, kind, wholePod: false, modes: ["read"],
    categories: [{ category: categoryById("health")!, modes: ["read"], grants }],
  };
}

let renderedCtx: PermissionsContext;
let apps: ConnectedApp[];
let error: Error | undefined;
const state = () => ({
  data: apps, app: apps[0], ctx: renderedCtx, loading: false, revalidating: false, error, reload, getFreshModel,
});
vi.mock("next/navigation", () => ({ useSearchParams: () => params, useRouter: () => router }));
vi.mock("@jeswr/suite-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/suite-ui")>()),
  toast,
}));
vi.mock("@/components/session-provider", () => ({ useSession: () => ({ podFetch }) }));
vi.mock("@/lib/source-fetch", () => ({ publicFetch, sourceFetch: publicFetch }));
vi.mock("@/components/use-permissions", () => ({
  useConnectedApps: () => state(),
  useConnectedApp: () => state(),
  usePermissionsBackend: () => backend,
}));

let container: HTMLDivElement;
let root: Root;
const fresh = [grant("one"), grant("two")];
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  renderedCtx = ctx;
  apps = [tracker([grant("cached")])];
  error = undefined;
  getFreshModel.mockResolvedValue({ ctx, apps: [tracker(fresh)] });
  backend.restoreGrants.mockResolvedValue(undefined);
  publicFetch.mockImplementation(async () => Response.json({ client_name: "Tracker" }));
  podFetch.mockImplementation(async () => Response.json({ client_name: "Tracker" }));
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});

function button(label: string) {
  const btn = [...container.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
  if (!btn) throw new Error(`Missing "${label}" in ${container.textContent}`);
  return btn;
}
async function click(label: string) {
  expect(button(label).disabled).toBe(false);
  await act(() => button(label).click());
}
const revoke = "Revoke Tracker's access to Health";

it("retries discovery and rolls back a failed revoke before retrying with live grants", async () => {
  error = new Error("Offline");
  await act(() => root.render(<ConnectedAppsPage />));
  await click("Try again");
  expect(reload).toHaveBeenCalledOnce();
  error = undefined;
  await act(() => root.render(<ConnectedAppsPage />));
  backend.revokeGrants.mockRejectedValueOnce(new Error("Failed"));
  await click("Revoke all");
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Couldn't revoke"), {
    description: expect.stringContaining("Some access may already have been removed"),
  });
  expect(reload).toHaveBeenCalledTimes(2);
  const remaining = [grant("two")];
  getFreshModel.mockResolvedValueOnce({ ctx, apps: [tracker(remaining)] });
  await click("Revoke all");
  expect(backend.revokeGrants).toHaveBeenNthCalledWith(1, agentId, fresh, "agent");
  expect(backend.revokeGrants).toHaveBeenNthCalledWith(2, agentId, remaining, "agent");
  expect(container.textContent).toContain("No apps connected yet");
  expect(reload).toHaveBeenCalledTimes(3);
  // A concurrent re-grant in the reloaded model overrides optimistic removal.
  apps = [tracker([grant("new")])];
  await act(() => root.render(<ConnectedAppsPage />));
  expect(container.textContent).toContain("Tracker");
});

it("reports the successful category and partially granted locations separately, then retries", async () => {
  const live = { ...ctx };
  getFreshModel.mockResolvedValue({ ctx: live, apps: [] });
  backend.grant.mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new PartialGrantError("second.acl", ["first.acl"]));
  await act(() => root.render(<GrantPage />));
  await click("Allow selected");
  expect(backend.grant.mock.calls[0][0]).toBe(live);
  expect(backend.grant).toHaveBeenCalledWith(live, agentId, "finance", ["read"]);
  expect(toast.error).toHaveBeenCalledWith("Couldn't grant access to finance fully.", {
    description: expect.stringMatching(/Access to health was granted\. Access to finance was granted at some locations only/),
  });
  expect(router.push).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
  await click("Allow selected");
  expect(getFreshModel).toHaveBeenCalledTimes(2);
  expect(router.push).toHaveBeenCalledWith("/connected-apps");
});

it("does not grant from a cached context when live discovery fails", async () => {
  getFreshModel.mockRejectedValueOnce(new Error("Offline"));
  await act(() => root.render(<GrantPage />));
  await click("Allow selected");
  expect(backend.grant).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
  expect(router.push).not.toHaveBeenCalled();
  await click("Allow selected");
  expect(backend.grant).toHaveBeenCalledTimes(2);
});

it.each(["success", "failure"])("offers Undo for exact fresh grants and reloads after restore %s", async (result) => {
  await act(() => root.render(<ConnectedAppPage />));
  await click(revoke);
  expect(backend.revokeGrants).toHaveBeenCalledWith(agentId, fresh, "agent");
  expect(container.textContent).not.toContain(revoke);
  expect(reload).toHaveBeenCalledOnce();
  const action = toast.success.mock.calls[0][1].action;
  expect(action.label).toBe("Undo");
  const latest = { ...ctx };
  getFreshModel.mockResolvedValueOnce({ ctx: latest, apps: [] });
  if (result === "failure") backend.restoreGrants.mockRejectedValueOnce(new Error("Partial"));
  await act(() => action.onClick());
  expect(backend.restoreGrants).toHaveBeenCalledWith(latest, agentId, fresh);
  expect(backend.restoreGrants.mock.calls[0][0]).toBe(latest);
  expect(reload).toHaveBeenCalledTimes(2);
  if (result === "failure") {
    expect(toast.error).toHaveBeenCalledWith("Couldn't restore access to your health.", {
      description: expect.stringContaining("Some of it may have been restored"),
    });
  } else {
    expect(toast.success).toHaveBeenCalledWith("Tracker can access your health again.");
  }
  apps = [tracker([fresh[0]])];
  await act(() => root.render(<ConnectedAppPage />));
  expect(button(revoke).disabled).toBe(false);
});

it.each(["origin", "unrepresentable"] as const)("never offers an approximate Undo for %s access", async (kind) => {
  const app = kind === "origin" ? tracker(fresh, "origin") : tracker([{ ...fresh[0], modes: ["append"] }]);
  apps = [app];
  getFreshModel.mockResolvedValueOnce({ ctx, apps });
  await act(() => root.render(<ConnectedAppPage />));
  await click(revoke);
  expect(backend.revokeGrants).toHaveBeenCalledWith(agentId, app.categories[0].grants, app.kind);
  expect(toast.success.mock.calls[0][1].action).toBeUndefined();
  expect(reload).toHaveBeenCalledOnce();
});

it.each([revoke, "Remove all access"])("reloads and permits retry after a possible partial %s", async (label) => {
  backend.revokeGrants.mockRejectedValueOnce(new Error("Offline"));
  await act(() => root.render(<ConnectedAppPage />));
  await click(label);
  expect(toast.error.mock.calls[0][1].description).toContain("Some access may already have been removed");
  expect(reload).toHaveBeenCalledOnce();
  expect(router.push).not.toHaveBeenCalled();
  await click(label);
  expect(backend.revokeGrants).toHaveBeenCalledTimes(2);
  if (label === revoke) expect(reload).toHaveBeenCalledTimes(2);
  else expect(router.push).toHaveBeenCalledWith("/connected-apps");
});

it("keeps partial-grant feedback accurate if the user stops instead of retrying", async () => {
  backend.grant.mockRejectedValueOnce(new PartialGrantError("second.acl", ["first.acl"]));
  await act(() => root.render(<GrantPage />));
  await click("Allow selected");
  await click("Stop here");
  expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("Some access was already granted"));
  expect(backend.grant).toHaveBeenCalledTimes(2);
  expect(router.push).toHaveBeenCalledWith("/connected-apps");
});

it("does not count a previously selected category that lost its last location on reload", async () => {
  backend.grant.mockRejectedValueOnce(new Error("Offline"));
  await act(() => root.render(<GrantPage />));
  await act(() => container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')[1].click());
  await click("Allow selected");
  expect(backend.grant).toHaveBeenCalledTimes(1);
  expect(backend.grant).toHaveBeenCalledWith(ctx, agentId, "health", ["read"]);
  renderedCtx = { ...ctx, summaries: [ctx.summaries[1]] };
  await act(() => root.render(<GrantPage />));
  expect(button("Allow selected").disabled).toBe(true);
  expect(toast.success).not.toHaveBeenCalled();
});

it("reads the client= identity without the session credential, even inside the user's pod", async () => {
  // sst-qafo: a link can name an address inside the user's own pod as the client.
  const inPod = podRoot + "private/clientid.jsonld";
  params.set("client", inPod);
  try {
    await act(() => root.render(<GrantPage />));
    expect(publicFetch).toHaveBeenCalledWith(inPod, expect.anything());
    expect(podFetch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Tracker");
  } finally {
    params.set("client", agentId);
  }
});
