// AUTHORED-BY GPT-6.3 Astra
import type { ShareStagingPlugin } from "@jeswr/suite-native";
import { onTestFinished, vi } from "vitest";

/** Keep the real native file preparation and substitute the two device plug-ins. */
export function nativeSheet() {
  const stagingId = crypto.randomUUID();
  const staging = {
    begin: vi.fn<ShareStagingPlugin["begin"]>().mockResolvedValue({ stagingId }),
    writeChunk: vi.fn<ShareStagingPlugin["writeChunk"]>().mockResolvedValue(undefined),
    commit: vi.fn(async () => ({ uri: `file:///tmp/share-out/${stagingId}/note` })),
    abort: vi.fn(async () => {}),
  };
  const native = {
    canShare: vi.fn(async () => ({ value: true })),
    share: vi.fn(async () => ({})),
  };
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  vi.doMock("@jeswr/suite-native/capacitor", () => ({
    shareStagingPlugin: staging,
    sharePlugin: native,
  }));
  onTestFinished(() => {
    vi.doUnmock("@jeswr/suite-native/capacitor");
    vi.unstubAllEnvs();
  });
  const bytes = () =>
    Buffer.concat(staging.writeChunk.mock.calls.map(([{ data }]) => Buffer.from(data, "base64")));
  return { ...staging, ...native, click, bytes };
}
