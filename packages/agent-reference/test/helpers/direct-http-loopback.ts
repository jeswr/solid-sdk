// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { once } from "events";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { createServer } from "net";
import type { TestContext } from "vitest";

export async function requireLoopback({ skip }: Pick<TestContext, "skip">): Promise<void> {
  const probe = createServer();
  try {
    await once(probe.listen(0, "127.0.0.1"), "listening");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    skip("The sandbox denies listen on loopback");
  }
  await new Promise<void>((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
}
