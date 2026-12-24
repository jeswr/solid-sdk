// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../src/lib/session/capabilities-cache", () => ({
  sessionCapabilitiesCache: async () => undefined,
}));
vi.mock("@jeswr/storage-client", () => ({ createPodClient: async () => ({ storage: {} }) }));
vi.mock("@jeswr/pod-access", () => ({
  checkOwnerOnlyAuto: async ({ publicFetch }: { publicFetch: typeof fetch }) => {
    const answer = await publicFetch("https://pod.example/alice/none").catch(() => undefined);
    return answer?.status === 401
      ? { private: true }
      : { private: false, reasons: [{ reason: "unknown" }] };
  },
}));
const { readAudience } = await import("../src/lib/folder-access");
afterEach(() => vi.unstubAllGlobals());

const session = vi.fn<typeof fetch>();
const owner = {
  fetch: session,
  webId: "https://pod.example/alice/card#me",
  storageUrl: "https://pod.example/alice/",
};
const asked = (answer: () => Promise<Response>) => {
  vi.stubGlobal("fetch", vi.fn(answer));
  return readAudience(owner as never, "https://pod.example/alice/mail/");
};

// On an ACP pod part of the check is asked as a stranger. When that got no answer it was taken as
// the pod's last word, kept, and private apps went on saving.
it("counts a stranger's question without an answer as a failed check", async () => {
  expect(await asked(async () => new Response(null, { status: 503 }))).toEqual({
    state: "unknown",
    failed: true,
  });
  expect(await asked(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual({
    state: "unknown",
    failed: true,
  });
  expect(await asked(async () => new Response(null, { status: 302 }))).toEqual({
    state: "unknown",
  });
  expect(await asked(async () => new Response(null, { status: 401 }))).toEqual({
    state: "private",
  });
  // Never with the person's own sign-in.
  expect(session).not.toHaveBeenCalled();
});
