// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { expect, it, vi } from "vitest";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { bundledWorker } from "./helpers/worker.js";

const marker = "Test mode: testnet money only";
const testRealCode =
  /["']test-real["']|api\/catalogue|payment rail not wired yet|model adapter is not wired yet/;
const policyMeta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/;

it("compiles test-real out of public and artifact builds and scopes its CSP on a real build", async () => {
  const root = mkdtempSync(join(tmpdir(), "errand-test-real-build-"));
  const model = "https://model.example/messages";
  const shop = "https://shop.example";
  const rpc = "https://rpc.example/base-sepolia";
  const pod = "https://pod.example";
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("GITHUB_SHA", "real-bundle-test");
  vi.stubEnv("APP_BASE_PATH", "/");
  vi.stubEnv("CLIENT_BASE_PATH", "");
  vi.stubEnv("VITE_ERRAND_REAL", "1");
  vi.stubEnv("VITE_ERRAND_MODEL_PROXY", model);
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", shop);
  vi.stubEnv("VITE_ERRAND_RPC_URL", rpc);
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", pod);
  try {
    for (const mode of ["production", "artifact", "real"]) {
      const outDir = join(root, mode);
      const base = mode === "real" ? "/test-app/" : undefined;
      await build({ mode, base, logLevel: "error", build: { outDir } });
      const assets = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map(({ name, parentPath }) => readFileSync(join(parentPath, name), "utf8"))
        .join("\n");
      const demo = readFileSync(join(outDir, "index.html"), "utf8").match(policyMeta)?.[1];
      expect(demo).toContain("connect-src 'self';");
      expect(demo).not.toMatch(/(?:model|shop|rpc|pod)\.example/);
      if (mode === "real") {
        expect(assets).toContain(marker);
        expect(assets).toMatch(testRealCode);
        const realHtml = readFileSync(join(outDir, "test-real.html"), "utf8");
        const real = realHtml.match(policyMeta)?.[1];
        expect(real).toBe(
          demo
            ?.replace("worker-src 'self'", "worker-src 'self' blob:")
            .replace(
              "connect-src 'self'",
              "connect-src 'self' https://model.example https://shop.example https://rpc.example https://pod.example",
            ),
        );
        const workerPath = realHtml.match(/<meta name="errand-worker" content="([^"]+)" \/>/)?.[1];
        if (!base || !workerPath?.startsWith(base))
          throw new Error("The real page has no base-aware worker URL.");
        const worker = pathToFileURL(join(outDir, workerPath.slice(base.length)));
        const realHost = await WorkerHost.open(bundledWorker(worker.href), {
          commit: "real-bundle-test",
          mode: "test-real",
        });
        try {
          await realHost.setMandate(
            await realHost.mandateDraft(),
            async (_bytes, _kind, challenge) => ({
              status: "verified",
              challenge,
            }),
          );
          await expect(realHost.tools.buyProduct("p:socks")).rejects.toThrow(
            "payment rail not wired yet",
          );
        } finally {
          await realHost.close();
        }
        const demoHost = await WorkerHost.open(bundledWorker(worker.href), {
          commit: "real-bundle-test",
          mode: "demo",
        });
        try {
          await demoHost.setMandate(await demoHost.mandateDraft());
          expect(await demoHost.tools.searchProducts("socks")).toMatchObject([{ id: "p:socks" }]);
        } finally {
          await demoHost.close();
        }
      } else {
        expect(assets).not.toContain(marker);
        expect(assets.match(testRealCode)?.[0]).toBeUndefined();
        expect(assets.match(/(?:model|shop|rpc|pod)\.example/)?.[0]).toBeUndefined();
        expect(readdirSync(outDir)).not.toContain("test-real.html");
      }
    }
    vi.stubEnv("VITE_ERRAND_MODEL_PROXY", "https://user:private-value@model.example");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      /^Invalid VITE_ERRAND_MODEL_PROXY\./,
    );
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
