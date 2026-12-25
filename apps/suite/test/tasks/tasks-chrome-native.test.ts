// AUTHORED-BY Claude Opus 5.6
import { afterAll, vi } from "vitest";

// The native build reads its route from the address, so the frame's tests run for it too.
vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native"));
afterAll(() => vi.unstubAllEnvs());
await import("./tasks-chrome.test");
