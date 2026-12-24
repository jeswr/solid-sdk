// AUTHORED-BY Codex GPT-6.1-Sol
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { createReactiveAuthController } from "@jeswr/solid-elements/auth";
import { flushOutbox } from "@/lib/diary/sync";
import { ensureDiaryReady } from "@/lib/pod/pod-fs";
import { createSessionStorage } from "@/lib/pod/client";
import { resolveStorageRoot } from "@/lib/pod/storage";
import { registerDiaryTypes } from "@/lib/pod/type-index";
import { DiaryStore } from "@/lib/cache/diary-store";
import { MemoryKv } from "@/lib/cache/kv";
import { suiteDiaryUrl } from "@/lib/suite-url";
import { LeaveForSuite } from "../leave-for-suite";
import { SessionProvider } from "./session-provider";

const cache = vi.hoisted(() => ({ kv: undefined as unknown }));
vi.mock("@/lib/cache/kv", async (original) => ({
  ...await original<typeof import("@/lib/cache/kv")>(), defaultKv: () => cache.kv,
}));

vi.mock("@jeswr/solid-elements/auth", () => ({ createReactiveAuthController: vi.fn() }));
vi.mock("@solid/reactive-authentication/registerElements", () => ({}));
vi.mock("@/lib/pod/client", () => ({ createSessionStorage: vi.fn() }));
vi.mock("@/lib/pod/storage", () => ({ resolveStorageRoot: vi.fn() }));
vi.mock("@/lib/pod/pod-fs", async (original) => ({
  ...await original<typeof import("@/lib/pod/pod-fs")>(), ensureDiaryReady: vi.fn(),
}));
vi.mock("@/lib/pod/type-index", () => ({ registerDiaryTypes: vi.fn() }));
vi.mock("@/lib/diary/sync", () => ({ flushOutbox: vi.fn() }));
vi.mock("./login-area", () => ({ LoginArea: () => <div>Sign in</div> }));

beforeEach(() => {
  vi.clearAllMocks();
  cache.kv = new MemoryKv();
});

it("shows registration failure while keeping logging and outbox flush available", async () => {
  const fetch = vi.fn();
  const storage = vi.fn();
  vi.mocked(createReactiveAuthController).mockReturnValue({
    webId: "https://id.inrupt.com/alice#me",
    authenticatedFetch: fetch, publicFetch: vi.fn(),
    restore: vi.fn(async () => ({ outcome: "restored" })),
  } as unknown as ReturnType<typeof createReactiveAuthController>);
  vi.mocked(resolveStorageRoot).mockResolvedValue("https://storage.inrupt.com/alice/");
  vi.mocked(createSessionStorage).mockReturnValue(storage);
  vi.mocked(ensureDiaryReady).mockResolvedValue();
  vi.mocked(registerDiaryTypes).mockRejectedValue(new Error("Permission denied"));
  vi.mocked(flushOutbox).mockResolvedValue({ synced: 0, failed: 0 });
  render(<SessionProvider><div>Meal logging</div></SessionProvider>);
  expect(await screen.findByText("Meal logging")).toBeInTheDocument();
  expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't register.*diary/i);
  await waitFor(() => expect(flushOutbox).toHaveBeenCalled());
  expect(registerDiaryTypes).toHaveBeenCalledWith(storage, expect.objectContaining({ fetch }));
});

// AUTHORED-BY Claude Opus 5.6
const webId = "https://id.example/alice#me";
function signedIn(outcome: "restored" | "login" = "restored") {
  vi.mocked(createReactiveAuthController).mockReturnValue({
    webId, authenticatedFetch: vi.fn(), publicFetch: vi.fn(),
    restore: vi.fn(async () => ({ outcome })),
  } as unknown as ReturnType<typeof createReactiveAuthController>);
  vi.mocked(resolveStorageRoot).mockResolvedValue("https://storage.example/alice/");
  vi.mocked(createSessionStorage).mockReturnValue(
    vi.fn() as unknown as ReturnType<typeof createSessionStorage>,
  );
  vi.mocked(ensureDiaryReady).mockResolvedValue();
  vi.mocked(registerDiaryTypes).mockResolvedValue(undefined as never);
}
const waitingSymptom = () =>
  new DiaryStore(cache.kv as MemoryKv, webId).putSymptom({
    kind: "symptom", ulid: "s1", url: "https://storage.example/alice/health/s1.ttl",
    symptomType: "bloating", onset: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-12-01T10:00:00.000Z", sync: "pending",
  });

it("sends the waiting writes, one pass at a time, before the root page leaves", async () => {
  signedIn();
  await waitingSymptom();
  let running = 0;
  let most = 0;
  let sent = 0;
  vi.mocked(flushOutbox).mockImplementation(async (_ctx, store) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.markSymptomSync("s1", "synced");
    running--;
    sent++;
    return { synced: 1, failed: 0 };
  });
  const go = vi.fn(() => expect(sent).toBeGreaterThan(0));
  render(<SessionProvider gated={false}><LeaveForSuite go={go} /></SessionProvider>);
  await waitFor(() => expect(go).toHaveBeenCalledWith(suiteDiaryUrl()));
  await waitFor(() => expect(sent).toBe(2));
  expect(most).toBe(1);
  expect(go).toHaveBeenCalledOnce();
});

it("shows no sign-in form on the root page: it goes on when the session has ended", async () => {
  signedIn("login");
  await waitingSymptom();
  const go = vi.fn();
  render(<SessionProvider gated={false}><LeaveForSuite go={go} /></SessionProvider>);
  await waitFor(() => expect(go).toHaveBeenCalledOnce());
  expect(screen.queryByText("Sign in")).toBeNull();
  expect(flushOutbox).not.toHaveBeenCalled();
});
