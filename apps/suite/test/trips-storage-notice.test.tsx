// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// sst-tyyj: the Suite shows Trips' shared folders and a failed Type Index registration.
import type { TripsRegistration } from "@jeswr/solid-trips";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { StorageNotice } from "../src/apps/trips/components/storage-notice";

vi.mock("@jeswr/suite-ui", () => ({
  Button: (props: React.ComponentProps<"button"> & { size?: string; variant?: string }) => {
    const { size: _size, variant: _variant, ...rest } = props;
    return <button type="button" {...rest} />;
  },
}));
const host = document.createElement("div");
document.body.append(host);
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  if (root) await act(() => root?.unmount());
  root = undefined;
});
async function show(store: Parameters<typeof StorageNotice>[0]["store"]) {
  root = createRoot(host);
  await act(() => root?.render(<StorageNotice store={store} />));
}
const failed: TripsRegistration = { status: "failed", message: "Not registered yet.", cause: 1 };

it("renders nothing when folders are private and registration succeeded", async () => {
  await show({
    registration: { status: "registered" },
    sharedFolders: [],
    retryRegistration: vi.fn(),
  });
  expect(host.textContent).toBe("");
});

it("says a shared folder refuses private writes and that Trips did not change it", async () => {
  await show({
    registration: { status: "registered" },
    sharedFolders: ["https://pod.example/trips/reservations/"],
    retryRegistration: vi.fn(),
  });
  expect(host.textContent).toContain("A Trips folder is shared");
  expect(host.textContent).toContain("Trips hasn't changed its sharing");
  expect(host.querySelector("button")).toBeNull();
});

it("shows a failed registration and retries it, then reports a failed retry", async () => {
  const retryRegistration = vi
    .fn()
    .mockResolvedValueOnce({ status: "failed", message: "Still not registered.", cause: 2 })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ status: "registered" });
  await show({
    registration: failed,
    sharedFolders: ["https://pod.example/trips/", "https://pod.example/trips/reservations/"],
    retryRegistration,
  });
  expect(host.textContent).toContain("Some Trips folders are shared");
  expect(host.textContent).toContain("Not registered yet.");
  const button = () => host.querySelector("button") as HTMLButtonElement;
  await act(async () => button().click());
  expect(host.textContent).toContain("Still not registered.");
  await act(async () => button().click());
  expect(host.textContent).toContain("Trips still couldn't reach your Type Index");
  await act(async () => button().click());
  expect(retryRegistration).toHaveBeenCalledTimes(3);
  expect(host.textContent).not.toContain("Still not registered.");
  expect(host.querySelector("button")).toBeNull();
});
