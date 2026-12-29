// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { assetMarker } from "../src/lib/demo-pod/assets";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { ExportSettings } from "../src/shell/settings/export";

const session = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => session.current }));
const connection = vi.hoisted(() => ({ current: "online" }));
vi.mock("../src/shell/sync/connection-state", () => ({
  useConnectionState: () => connection.current,
}));
const apps = vi.hoisted(() => ({ current: [] as { label: string; urls: string[] }[] }));
vi.mock("../src/shell/settings/export-apps", () => ({
  exportApps: async () => apps.current,
  exportRootFolders: async () => [
    { url: "https://pod.example/alice/docs/", label: "docs/" },
    { url: "https://pod.example/alice/photos/", label: "photos/" },
  ],
}));
const demoPod = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("../src/lib/demo-pod/browser", () => ({ getDemoPod: async () => demoPod.current }));
const root = "https://pod.example/alice/";
let revoke = vi.fn<(url: string) => void>();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const pod = createDemoPod({
    root,
    seed: [
      { path: "docs/hello.txt", body: "hello", contentType: "text/plain" },
      {
        path: "photos/pixel.bin",
        body: new Uint8Array([0, 1]),
        contentType: "application/octet-stream",
      },
    ],
  });
  session.current = {
    active: { id: "alice", storageUrl: root, webId: `${root}profile/card#me` },
    status: "ready",
    fetch: pod.fetch,
    isActiveAccount: () => true,
  };
  revoke = vi.fn<(url: string) => void>();
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = revoke;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("estimates, selects a folder, exports, shows skipped reasons and clears the download on sign-out", async () => {
  const view = render(<ExportSettings />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start export" })).not.toHaveProperty(
      "disabled",
      true,
    ),
  );
  fireEvent.click(screen.getByRole("radio", { name: "Choose apps or folders" }));
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "docs/" })).toBeDefined());
  fireEvent.click(screen.getByRole("checkbox", { name: "docs/" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start export" })).not.toHaveProperty(
      "disabled",
      true,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start export" }));
  await waitFor(() => expect(screen.getByRole("link", { name: "Download ZIP" })).toBeDefined());
  expect(screen.getByRole("link", { name: "Download ZIP" }).getAttribute("download")).toMatch(
    /^pod-export-.*\.zip$/,
  );
  expect(screen.getByText(/Nothing was skipped/)).toBeDefined();
  expect(screen.queryByText(/Skipped or incomplete items/)).toBeNull();
  session.current = { ...session.current, active: null, status: "signed-out" };
  view.rerender(<ExportSettings />);
  expect(screen.queryByRole("link", { name: "Download ZIP" })).toBeNull();
  expect(screen.getByText("Sign in to export your pod.")).toBeDefined();
  expect(revoke).toHaveBeenCalledWith("blob:export");
});
it.each([
  "expired",
  "signed-out",
  "replaced",
])("revokes the ZIP when a session ends despite an unchanged account id (%s)", async (end) => {
  session.current.sessionVersion = 7;
  const view = render(<ExportSettings />);
  await screen.findByText(/Estimate:/);
  fireEvent.click(screen.getByRole("button", { name: "Start export" }));
  await screen.findByRole("link", { name: "Download ZIP" });
  session.current = {
    ...session.current,
    status: end === "replaced" ? "ready" : end,
    sessionVersion: 8,
    isActiveAccount: () => end === "replaced",
  };
  view.rerender(<ExportSettings />);
  expect(screen.queryByRole("link", { name: "Download ZIP" })).toBeNull();
  expect(revoke).toHaveBeenCalledWith("blob:export");
  if (end === "replaced") await screen.findByText(/Estimate:/);
  else expect(screen.getByText("Sign in to export your pod.")).toBeDefined();
});

it("cancels an in-flight export when its login expires with the same account selected", async () => {
  const send = session.current.fetch as typeof globalThis.fetch;
  let waiting: AbortSignal | undefined;
  session.current.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("docs/hello.txt") && init?.method !== "HEAD") {
      waiting = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) =>
        waiting?.addEventListener("abort", () => reject(waiting?.reason)),
      );
    }
    return send(input, init);
  };
  const view = render(<ExportSettings />);
  await screen.findByText(/Estimate:/);
  fireEvent.click(screen.getByRole("button", { name: "Start export" }));
  await waitFor(() => expect(waiting?.aborted).toBe(false));
  session.current = { ...session.current, status: "expired", isActiveAccount: () => false };
  view.rerender(<ExportSettings />);
  expect(waiting?.aborted).toBe(true);
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("leaves the demo's own samples out of the estimate, and says so", async () => {
  const pod = createDemoPod({
    root,
    seed: [
      { path: "docs/hello.txt", body: "hello", contentType: "text/plain" },
      {
        path: "photos/sample.jpg",
        body: assetMarker({ path: "/samples/photos/a.jpg", size: 90_000 }),
        contentType: "image/jpeg",
      },
    ],
  });
  demoPod.current = pod;
  session.current = {
    ...session.current,
    active: { ...(session.current.active as object), kind: "demo" },
    fetch: pod.fetch,
  };
  render(<ExportSettings />);
  await waitFor(() => expect(screen.getByText(/Estimate:/).textContent).toContain("1 files, 5 b"));
  expect(screen.getByText(/sample photos, songs and files are left out/)).toBeDefined();
});
it("allows cancelling a stalled estimate and retrying", async () => {
  session.current.fetch = () => new Promise<Response>(() => {});
  render(<ExportSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.getByText("Export cancelled.")).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
  await waitFor(() => expect(screen.getByText("Estimating your export…")).toBeDefined());
});
it("shows estimate failures and resets private UI immediately on an account switch", async () => {
  session.current.active = { id: "alice", storageUrl: "invalid", webId: "invalid" };
  const view = render(<ExportSettings />);
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("Could not estimate"),
  );
  session.current = {
    ...session.current,
    active: { id: "bob", storageUrl: root, webId: `${root}profile/card#bob` },
    fetch: () => new Promise<Response>(() => {}),
  };
  view.rerender(<ExportSettings />);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Estimating your export…")).toBeDefined();
});

it("keeps the same-account job through status flickers and warns before leaving during export or with a ready download", async () => {
  const original = session.current.fetch as typeof globalThis.fetch;
  let release!: () => void;
  let started!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const cancelled = vi.fn();
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (String(input).endsWith("docs/hello.txt") && init?.method !== "HEAD") {
      started();
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("hello"));
            release = () => controller.close();
          },
          cancel: cancelled,
        }),
      );
    }
    return original(input, init);
  });
  session.current.fetch = fetch;
  const view = render(<ExportSettings />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start export" })).not.toHaveProperty(
      "disabled",
      true,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start export" }));
  await entered;
  const warn = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  };
  warn();
  session.current = {
    ...session.current,
    active: { ...(session.current.active as object) },
    status: "loading",
    isActiveAccount: () => false,
  };
  view.rerender(<ExportSettings />);
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined();
  release();
  await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeDefined());
  session.current = {
    ...session.current,
    active: { ...(session.current.active as object) },
    status: "ready",
    isActiveAccount: () => true,
  };
  view.rerender(<ExportSettings />);
  await screen.findByRole("link", { name: "Download ZIP" });
  expect(cancelled).not.toHaveBeenCalled();
  expect(revoke).not.toHaveBeenCalled();
  warn();
  session.current = { ...session.current, status: "loading" };
  view.rerender(<ExportSettings />);
  expect(screen.getByRole("link", { name: "Download ZIP" })).toBeDefined();
  expect(revoke).not.toHaveBeenCalled();
  warn();
  view.unmount();
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});

it("offers Pod Migrator for moving to another provider", () => {
  render(<ExportSettings />);
  const link = screen.getByRole("link", { name: /Open Pod Migrator/ });
  expect(link.getAttribute("href")).toBe("https://jeswr.github.io/solid-sdk/pod-migrator/");
  expect(link.getAttribute("rel")).toContain("noopener");
  expect(link.textContent).toContain("opens in a new tab");
});

it("announces that Pod Migrator opens outside the installed app", () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  try {
    render(<ExportSettings />);
    const link = screen.getByRole("link", { name: /Open Pod Migrator/ });
    expect(link.textContent).toContain("opens outside Solid Suite");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("explains what a ZIP can restore before a person starts an export", () => {
  render(<ExportSettings />);
  const sections = screen.getAllByRole("region");
  expect(sections[0]?.getAttribute("aria-labelledby")).toBe("move-heading");
  const zip = screen.getByRole("region", { name: "Download your data" });
  expect(zip.textContent).toContain("You can't restore this ZIP in Solid Suite");
  expect(zip.textContent).toContain("Files you can't read are left out");
  expect(zip.textContent).not.toContain("complete copy");
});

it("lists each app once, with the folders behind Show folders", async () => {
  apps.current = [{ label: "Docs", urls: [`${root}docs/`, `${root}letters/`] }];
  render(<ExportSettings />);
  fireEvent.click(screen.getByRole("radio", { name: "Choose apps or folders" }));
  const docs = await screen.findByRole("checkbox", { name: "Docs" });
  const folder = await screen.findByRole("checkbox", { name: "docs/", hidden: true });
  expect(folder.closest("details")?.querySelector("summary")?.textContent).toBe("Show folders");
  fireEvent.click(docs);
  expect(docs.getAttribute("aria-checked")).toBe("true");
  expect(folder.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(docs);
  expect(folder.getAttribute("aria-checked")).toBe("false");
  apps.current = [];
});

it("needs a connection to start, and says when the storage can't be read", async () => {
  connection.current = "offline";
  const view = render(<ExportSettings />);
  await screen.findByText(/Estimate:/);
  expect(screen.getByRole("button", { name: "Start export" })).toHaveProperty("disabled", true);
  view.unmount();
  connection.current = "online";
  session.current.fetch = async () => new Response(null, { status: 401 });
  render(<ExportSettings />);
  expect((await screen.findByRole("alert")).textContent).toContain("nothing was exported");
  expect(screen.queryByText(/Estimate:/)).toBeNull();
  expect(screen.getByRole("button", { name: "Start export" })).toHaveProperty("disabled", true);
});

it("counts an unreadable folder as everything in it, before and after exporting", async () => {
  const original = session.current.fetch as typeof globalThis.fetch;
  session.current.fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith("/photos/")
      ? new Response(null, { status: 403 })
      : original(input, init);
  render(<ExportSettings />);
  expect(
    await screen.findByText(/1 folder and everything in it can't be read and will be left out/),
  ).toBeDefined();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start export" })).toHaveProperty("disabled", false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start export" }));
  expect(
    await screen.findByText(/Skipped or incomplete: 1 folder and everything in it\./),
  ).toBeDefined();
  expect(screen.getByText(/photos\/ and everything in it: HTTP 403/)).toBeDefined();
});

it("points to the apps that save files other programs open", () => {
  render(<ExportSettings />);
  for (const name of ["Docs", "Sheets", "Slides", "Contacts", "Calendar"])
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(`/${name.toLowerCase()}`);
});
