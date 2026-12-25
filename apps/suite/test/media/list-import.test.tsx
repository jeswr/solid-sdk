// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { countedPod } from "../open-round-trips";
import { address } from "./address";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  status: "ready",
  saveBlob: vi.fn(async (_blob: Blob, _name: string) => {}),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const { address } = await import("./address");
  const useAddress = () =>
    useSyncExternalStore(
      address.subscribe,
      () => address.current,
      () => address.current,
    );
  return {
    usePathname: () => useAddress().split("?")[0],
    useSearchParams: () => new URLSearchParams(useAddress().split("?")[1]),
    useRouter: () => address,
  };
});
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  Toaster: () => null,
  toast: Object.assign(() => "", { error: mocks.error, success: mocks.success }),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: mocks.status, session: mocks.session }),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  PodSessionGate: ({ children }: { children: (session: unknown) => ReactNode }) =>
    children(mocks.session),
}));
vi.mock("@/lib/native/save-file", () => ({ saveBlob: mocks.saveBlob }));

import { MediaApp } from "../../src/apps/media/components/media-app";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("exports lists as a file of their own, and makes them again from it", async () => {
  mocks.session = (await countedPod()).session();
  address.current = "/media?do=import";
  render(<MediaApp />);
  fireEvent.click(
    await screen.findByRole("button", { name: /^Export \d+ lists?$/ }, { timeout: 15_000 }),
  );
  const [blob, name] = mocks.saveBlob.mock.calls[0] as [Blob, string];
  expect(name).toMatch(/^media-lists-.*\.csv$/);
  const text = await blob.text();
  expect(text).toContain("Before Lisbon.");

  const input = screen.getByLabelText("Export files");
  // With their own names they are there already.
  fireEvent.change(input, { target: { files: [new File([text], name)] } });
  await screen.findByText(/left out, as you have/);
  expect(screen.getByRole("button", { name: "Import items" })).toHaveProperty("disabled", true);
  const renamed = text.replaceAll("To watch with Bob", "Rainy days");
  fireEvent.change(input, { target: { files: [new File([renamed], name)] } });
  const lists = await screen.findByRole("list", { name: "Lists to add" });
  expect(lists.textContent).toBe("Rainy days3 titles");
  fireEvent.click(screen.getByRole("button", { name: "Import 1 list" }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Added 1 list."), {
    timeout: 10_000,
  });
  expect(address.current).toBe("/media/lists");
  address.push(
    (await screen.findByRole("link", { name: /Rainy days/ })).getAttribute("href") as string,
  );
  const list = await screen.findByRole("list", { name: "Rainy days" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  expect(list.textContent).toContain("Before Lisbon.");
  expect(list.textContent).not.toContain("Not on your shelf");
}, 30_000);
it("adds a Letterboxd list together with the films it names", async () => {
  mocks.session = (await countedPod()).session();
  address.current = "/media?do=import";
  render(<MediaApp />);
  const input = await screen.findByLabelText("Export files", {}, { timeout: 15_000 });
  await screen.findByRole("button", { name: /^Export \d+ lists?$/ });
  const watched = "Date,Name,Year,Letterboxd URI\n2024-01-02,Tin Rooftops,2001,https://boxd.it/t1";
  const list = [
    "Letterboxd list export v7",
    "Date,Name,Tags,URL,Description",
    "2024-03-01,Comfort,,https://boxd.it/list,For grey days",
    "",
    "Position,Name,Year,URL,Description",
    "1,Tin Rooftops,2001,https://boxd.it/t1,",
    "2,Paper Lantern,1997,https://boxd.it/t2,Someday",
  ].join("\n");
  fireEvent.change(input, {
    target: { files: [new File([watched], "watched.csv"), new File([list], "comfort.csv")] },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Import 1 item and 1 list" }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Added 1 item. Added 1 list."), {
    timeout: 10_000,
  });
  address.push("/media/lists");
  address.push(
    (await screen.findByRole("link", { name: /Comfort/ })).getAttribute("href") as string,
  );
  const rows = within(await screen.findByRole("list", { name: "Comfort" })).getAllByRole(
    "listitem",
  );
  expect(rows[0]?.textContent).toMatch(/Tin Rooftops.*Finished/);
  // Being on a list doesn't put a film on the shelf.
  expect(rows[1]?.textContent).toMatch(/Paper Lantern \(1997\).*Not on your shelf.*Someday/);
}, 30_000);
