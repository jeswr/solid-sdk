// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// Access narrowed in Drive's separate folder and contents controls follows on items inside.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { DriveShareDialog } from "../src/apps/drive/components/drive-share";
import { loadSharing } from "../src/apps/drive/lib/sharing/adapter";
import { clearInside } from "../src/shell/share/inside-access";

const { partial } = vi.hoisted(() => ({ partial: new Error("different sharing") }));
vi.mock("../src/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/sharing/adapter")>()),
  loadSharing: vi.fn(),
  isPartialScope: (error: unknown) => error === partial,
}));
vi.mock("../src/shell/share/inside-access", async (original) => ({
  ...(await original<typeof import("../src/shell/share/inside-access")>()),
  clearInside: vi.fn(),
}));
const BOB = "https://pod.example/bob/profile/card#me";
vi.mock("../src/apps/drive/components/share-scoped", () => ({
  ScopedSharing: ({ onNarrowed }: { onNarrowed(changes: unknown[]): void }) => (
    <button
      type="button"
      onClick={() =>
        onNarrowed([
          { agent: { type: "webid", id: BOB }, reduced: false },
          { agent: { type: "public" }, reduced: false },
        ])
      }
    >
      Narrow fixture
    </button>
  ),
}));
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
});
afterEach(cleanup);

it("walks the folder for each person or link narrowed, and goes on when asked", async () => {
  const folder = "https://pod.example/alice/drive/Work/";
  const session = {
    fetch: vi.fn(),
    webId: "https://pod.example/alice/profile/card#me",
    storageUrl: "https://pod.example/alice/",
  };
  vi.mocked(loadSharing).mockRejectedValue(partial);
  const next = { folder, cursor: {} } as never;
  const file = `${folder}plan.txt`;
  vi.mocked(clearInside).mockImplementation(async (_folders, agent, _session, options) =>
    agent.type === "public"
      ? { changed: [], remaining: [file], unchecked: [] }
      : { changed: [file], remaining: [], unchecked: [], ...(options?.from ? {} : { next }) },
  );
  render(
    <DriveShareDialog
      item={{ name: "Work", url: folder }}
      session={session}
      link="/drive/work"
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Narrow fixture" }));
  await screen.findByText(
    `Access for ${BOB} was also removed from 1 item inside. There are more items inside to check for ${BOB}.`,
  );
  expect(screen.getByText(/^Anyone with the link still has access to 1 item inside/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check more items" }));
  await screen.findByText(`Access for ${BOB} was also removed from 1 item inside.`);
  expect(clearInside).toHaveBeenLastCalledWith(
    [folder],
    { type: "webid", id: BOB },
    session,
    expect.objectContaining({ from: next }),
  );
});
