// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { resolveItemOwner } from "../src/apps/drive/lib/client/ownership";
import { useForeignOwner } from "../src/apps/drive/state/foreign-owner";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("../src/apps/drive/lib/client/ownership", () => ({ resolveItemOwner: vi.fn() }));
vi.mock("../src/apps/drive/lib/preview/foreign", () => ({ foreignSecondaryFetch: () => fetch }));
afterEach(cleanup);
const session = {
  webId: "https://pod.example/card#me",
  storageUrl: "https://pod.example/",
} as PodSession;
const named = (label: string) => {
  vi.mocked(resolveItemOwner).mockResolvedValue({ label } as Awaited<
    ReturnType<typeof resolveItemOwner>
  >);
  return renderHook(() => useForeignOwner(session, "https://maya.example/sheets/1/", true));
};

it("gives a name that can't hide or reorder the host shown after it", async () => {
  const { result } = named(`Maya\u202e\n${"a".repeat(500)}`);
  await waitFor(() => expect(result.current).toMatch(/^Maya a+…$/));
  expect(result.current).toHaveLength(80);
});
it("gives no name when nothing of it can be seen", async () => {
  const { result } = named("\u202e\u200b");
  await waitFor(() => expect(resolveItemOwner).toHaveBeenCalled());
  await Promise.resolve();
  expect(result.current).toBeUndefined();
});
