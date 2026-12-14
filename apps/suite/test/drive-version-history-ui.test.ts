// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveItem } from "../src/apps/drive/lib/client/client";
import type { FileVersion, VersionSource } from "../src/apps/drive/lib/versions";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  state: { source: undefined as VersionSource | undefined, checking: false },
  invalidate: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("../src/apps/drive/state/version-source", () => ({
  useVersionSource: () => mocks.state,
}));
vi.mock("../src/apps/drive/state/drive-context", () => ({
  useDrive: () => ({
    session: { webId: "https://alice.example/profile#me" },
    invalidate: mocks.invalidate,
  }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: Object.assign(vi.fn(), { success: mocks.success, error: mocks.error }),
}));

const { VersionHistory } = await import("../src/apps/drive/components/version-history");

const FILE: DriveItem = {
  url: "https://pod.example/drive/plan.txt",
  name: "plan.txt",
  kind: "file",
};
const versions: FileVersion[] = [
  {
    url: "https://pod.example/drive/.versions/a/2",
    createdAt: new Date("2026-10-26T12:00:00Z"),
    size: 2048,
    author: "https://alice.example/profile#me",
  },
  {
    url: "https://pod.example/drive/.versions/a/1",
    createdAt: new Date("2026-10-26T11:00:00Z"),
    author: "https://bob.example/profile#me",
  },
  { url: "https://pod.example/drive/.versions/a/0", createdAt: new Date("2026-10-26T10:00:00Z") },
];

function button(host: HTMLElement, name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((entry) =>
    entry.textContent?.includes(name),
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

afterEach(() => {
  mocks.state = { source: undefined, checking: false };
  vi.clearAllMocks();
});

describe("VersionHistory", () => {
  it("renders nothing for folders", async () => {
    const { host } = await mount(h(VersionHistory, { item: { ...FILE, kind: "folder" } }));
    expect(host.textContent).toBe("");
  });

  it("disables the action when neither the storage nor Drive keeps versions", async () => {
    const { host } = await mount(h(VersionHistory, { item: FILE }));
    expect(button(host, "Version history").disabled).toBe(true);
    expect(host.querySelector('[aria-label="Not available on this storage"]')).not.toBeNull();
  });

  it("waits for capability discovery", async () => {
    mocks.state = { source: undefined, checking: true };
    const { host } = await mount(h(VersionHistory, { item: FILE }));
    expect(button(host, "Version history").disabled).toBe(true);
    expect(host.querySelector('[aria-label="Not available on this storage"]')).toBeNull();
  });

  it("lists versions, restores one and reloads", async () => {
    const source: VersionSource = {
      kind: "server",
      list: vi.fn(async () => versions),
      restore: vi.fn(async () => undefined),
    };
    mocks.state = { source, checking: false };
    const { host } = await mount(h(VersionHistory, { item: FILE }));
    await click(button(host, "Version history"));
    expect(host.textContent).toContain("2 kB");
    expect(host.textContent).toContain("You");
    expect(host.textContent).toContain("https://bob.example/profile#me");
    expect(host.textContent).toContain("Unknown author");
    await click(button(host, "2 kB"));
    await click(button(host, "Restore this version"));
    expect(source.restore).toHaveBeenCalledWith(FILE.url, versions[0]?.url);
    expect(mocks.success).toHaveBeenCalledWith("Version restored");
    expect(mocks.invalidate).toHaveBeenCalledWith(FILE.url);
    expect(source.list).toHaveBeenCalledTimes(2);
    await click(button(host, "Close version history"));
    expect(button(host, "Version history").disabled).toBe(false);
  });

  it("reports load and restore failures", async () => {
    let fail = true;
    const source: VersionSource = {
      kind: "app",
      list: vi.fn(async () => {
        if (fail) throw new Error("boom");
        return [];
      }),
      restore: vi.fn(async () => {
        throw new Error("nope");
      }),
    };
    mocks.state = { source, checking: false };
    const { host } = await mount(h(VersionHistory, { item: FILE }));
    await click(button(host, "Version history"));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    fail = false;
    await click(button(host, "Close version history"));
    await click(button(host, "Version history"));
    expect(host.textContent).toContain("Drive keeps a version when you replace this file.");

    source.list = vi.fn(async () => versions);
    await click(button(host, "Close version history"));
    await click(button(host, "Version history"));
    await click(button(host, "Unknown author"));
    await click(button(host, "Restore this version"));
    expect(mocks.error).toHaveBeenCalled();
  });

  it("ignores a list that settles after it closed", async () => {
    let settle!: (value: FileVersion[]) => void;
    let reject!: (error: Error) => void;
    const source: VersionSource = {
      kind: "server",
      list: vi
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)))
        .mockImplementationOnce(() => new Promise((_, no) => (reject = no))),
      restore: vi.fn(),
    };
    mocks.state = { source, checking: false };
    const { host } = await mount(h(VersionHistory, { item: FILE }));
    await click(button(host, "Version history"));
    await click(button(host, "Close version history"));
    await act(() => settle(versions));
    await click(button(host, "Version history"));
    await click(button(host, "Close version history"));
    await act(() => reject(new Error("late")));
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});
