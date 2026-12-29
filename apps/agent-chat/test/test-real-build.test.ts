// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { expect, it, vi } from "vitest";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { bundledWorker } from "./helpers/worker.js";

const marker = "Test money only";
const testRealCode =
  /["']test-real["']|api\/catalogue|ANSWERABLE-ORDER|x402:wallet|x402:quote:|errand-worker-csp-probe|Reconcile test payment|Abandon this hold|Record as spent, unverified|Sign in with your pod|errand-auth-callback|This device's saved session|errand-spend-(?:intent|outcome)|testnet money only|Base Sepolia USDC|discarding the old session|test-mode session that this browser|discard the pod's session/;
const policyMeta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/;

function connectSources(html: string) {
  return html
    .match(policyMeta)?.[1]
    ?.match(/(?:^|; )connect-src ([^;]+)/)?.[1]
    ?.split(" ");
}

function workerPolicy(outDir: string) {
  return readFileSync(join(outDir, "_headers"), "utf8").split("\n")[1];
}

it("compiles test-real out of public and artifact builds and scopes its CSP on a real build", async () => {
  const root = mkdtempSync(join(tmpdir(), "errand-test-real-build-"));
  const model = "https://model.example/messages";
  const shop = "https://shop.example";
  const rpc = "https://rpc.example/base-sepolia";
  const pod = "https://pod.example";
  const origin = "https://errand.example";
  const pinnedPayTo = `0x${"ef".repeat(20)}`;
  const pinnedKid = "b".repeat(43);
  const configFile = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("GITHUB_SHA", "real-bundle-test");
  vi.stubEnv("APP_BASE_PATH", "/");
  vi.stubEnv("CLIENT_BASE_PATH", "");
  vi.stubEnv("VITE_ERRAND_REAL", "1");
  vi.stubEnv("VITE_ERRAND_REAL_ORIGIN", origin);
  vi.stubEnv("VITE_ERRAND_MODEL_PROXY", model);
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", shop);
  vi.stubEnv("VITE_ERRAND_RPC_URL", rpc);
  vi.stubEnv("VITE_ERRAND_SHOP_PAYTO", pinnedPayTo);
  vi.stubEnv("VITE_ERRAND_SHOP_RECEIPT_KID", pinnedKid);
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", pod);
  vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", "https://issuer.example");
  try {
    for (const mode of ["production", "artifact", "real"]) {
      const outDir = join(root, mode === "real" ? ".real-deploy/dist" : mode);
      if (mode === "real") {
        mkdirSync(join(root, ".vercel/output"), { recursive: true });
        mkdirSync(join(root, "dist"));
        writeFileSync(join(root, ".vercel/project.json"), "public app link");
        writeFileSync(join(root, ".vercel/output/config.json"), "public app output");
        writeFileSync(join(root, "dist/index.html"), "public app bundle");
        copyFileSync(new URL("../index.html", import.meta.url), join(root, "index.html"));
        symlinkSync(
          fileURLToPath(new URL("../src", import.meta.url)),
          join(root, "src"),
          "junction",
        );
      }
      const base = mode === "real" ? "/test-app/" : undefined;
      await build({
        mode,
        base,
        logLevel: "error",
        ...(mode === "real" ? { root, configFile } : { build: { outDir } }),
      });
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
        expect(assets).toContain("Record as spent, unverified");
        expect(assets).toContain(pinnedPayTo);
        expect(assets).toContain(pinnedKid);
        const document = JSON.parse(readFileSync(join(outDir, "clientid.jsonld"), "utf8"));
        expect(document).toMatchObject({
          client_id: `${origin}${base}clientid.jsonld`,
          redirect_uris: [`${origin}${base}errand-auth-callback.html`],
          token_endpoint_auth_method: "none",
          dpop_bound_access_tokens: true,
        });
        expect(readFileSync(join(outDir, "errand-auth-callback.html"), "utf8")).toContain(
          "no-referrer",
        );
        expect(assets).toContain("Sign in with your pod");
        const realHtml = readFileSync(join(outDir, "test-real.html"), "utf8");
        const real = realHtml.match(policyMeta)?.[1];
        expect(real).toBe(
          demo?.replace(
            "connect-src 'self'",
            "connect-src 'self' https://model.example https://shop.example https://rpc.example https://pod.example https://issuer.example",
          ),
        );
        const workerPath = realHtml.match(/<meta name="errand-worker" content="([^"]+)" \/>/)?.[1];
        if (!base || !workerPath?.startsWith(base))
          throw new Error("The real page has no base-aware worker URL.");
        expect(readFileSync(join(outDir, "_headers"), "utf8")).toBe(
          `${workerPath}\n  Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'none'; connect-src https://shop.example https://rpc.example\n`,
        );
        expect(readdirSync(outDir)).not.toContain("vercel.json");
        const output = join(root, ".real-deploy/.vercel/output");
        expect(readFileSync(join(root, ".vercel/project.json"), "utf8")).toBe("public app link");
        expect(readFileSync(join(root, "dist/index.html"), "utf8")).toBe("public app bundle");
        expect(readFileSync(join(root, ".vercel/output/config.json"), "utf8")).toBe(
          "public app output",
        );
        const vercel = JSON.parse(readFileSync(join(output, "config.json"), "utf8"));
        expect(vercel).toMatchObject({ version: 3 });
        expect(JSON.parse(readFileSync(join(output, "builds.json"), "utf8"))).toEqual({
          target: "preview",
          builds: [],
        });
        expect(vercel.routes).toMatchObject([
          {
            src: `^${workerPath.replaceAll(".", "\\.")}$`,
            headers: {
              "Content-Security-Policy":
                "default-src 'none'; script-src 'self'; worker-src 'none'; connect-src https://shop.example https://rpc.example",
            },
            continue: true,
          },
          { src: `^${base}clientid\\.jsonld$`, headers: { "Content-Type": "application/ld+json" } },
          { handle: "filesystem" },
        ]);
        const loaderPath = join(outDir, workerPath.slice(base.length));
        const loader = readFileSync(loaderPath, "utf8");
        expect(readFileSync(join(output, "static", workerPath), "utf8")).toBe(loader);
        const sharedWorker = loader.match(/^import "(\.\/errand-worker-[^"]+\.js)";\n$/)?.[1];
        if (!sharedWorker) throw new Error("The real worker entry must import the shared bundle.");
        const worker = pathToFileURL(loaderPath);
        const demoWorker = new URL(sharedWorker, worker);
        const workerSource = readFileSync(demoWorker, "utf8");
        expect(workerSource).not.toMatch(
          /errand-test-real-counter|Sign in with your pod|Sampling was aborted/,
        );
        const realHost = await WorkerHost.open(bundledWorker(worker.href, true), {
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
            /Spending is paused until Errand can verify/,
          );
        } finally {
          await realHost.close();
        }
        const demoHost = await WorkerHost.open(bundledWorker(demoWorker.href), {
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
        expect(readdirSync(outDir)).not.toContain("clientid.jsonld");
        expect(readdirSync(outDir)).not.toContain("errand-auth-callback.html");
        expect(assets).not.toContain(origin);
        expect(assets).not.toContain(pinnedPayTo);
        expect(assets).not.toContain(pinnedKid);
        expect(readdirSync(root)).not.toContain(".vercel");
      }
    }
    const realOutDir = join(root, ".real-deploy/dist");
    const pinnedPolicy = workerPolicy(realOutDir);
    vi.stubEnv("VITE_ERRAND_POD_ORIGIN", undefined);
    vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", undefined);
    await build({ mode: "real", root, configFile, logLevel: "error" });
    expect(connectSources(readFileSync(join(realOutDir, "test-real.html"), "utf8"))).toEqual([
      "'self'",
      "https://model.example",
      shop,
      "https://rpc.example",
      "https:",
    ]);
    expect(workerPolicy(realOutDir)).toBe(pinnedPolicy);
    const unpinnedVercel = JSON.parse(
      readFileSync(join(root, ".real-deploy/.vercel/output/config.json"), "utf8"),
    );
    expect(
      `  Content-Security-Policy: ${unpinnedVercel.routes[0].headers["Content-Security-Policy"]}`,
    ).toBe(pinnedPolicy);
    vi.stubEnv("VITE_ERRAND_REAL_ORIGIN", "http://localhost:4173");
    await build({ mode: "real", root, configFile, logLevel: "error" });
    expect(connectSources(readFileSync(join(realOutDir, "test-real.html"), "utf8"))).toEqual([
      "'self'",
      "https://model.example",
      shop,
      "https://rpc.example",
      "https:",
      "http://localhost:*",
      "http://127.0.0.1:*",
      "http://[::1]:*",
    ]);
    expect(workerPolicy(realOutDir)).toBe(pinnedPolicy);
    vi.stubEnv("VITE_ERRAND_REAL_ORIGIN", origin);
    vi.stubEnv("VITE_ERRAND_POD_ORIGIN", "http://localhost:3000");
    await expect(build({ mode: "real", root, configFile, logLevel: "silent" })).rejects.toThrow(
      /^Invalid VITE_ERRAND_POD_ORIGIN\./,
    );
    vi.stubEnv("VITE_ERRAND_POD_ORIGIN", undefined);

    await expect(
      build({ mode: "real", logLevel: "silent", build: { outDir: join(root, "production") } }),
    ).rejects.toThrow(/dedicated \.real-deploy\/dist/);
    const realVercel = join(root, ".real-deploy/.vercel");
    rmSync(realVercel, { recursive: true });
    symlinkSync(join(root, ".vercel"), realVercel, "junction");
    await expect(build({ mode: "real", root, configFile, logLevel: "silent" })).rejects.toThrow(
      /dedicated \.real-deploy\/dist/,
    );
    expect(readFileSync(join(root, ".vercel/output/config.json"), "utf8")).toBe(
      "public app output",
    );
    vi.stubEnv("VITE_ERRAND_REAL_ORIGIN", "https://errand.example/wrong-path");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      /^Invalid VITE_ERRAND_REAL_ORIGIN\./,
    );
    vi.stubEnv("VITE_ERRAND_REAL_ORIGIN", origin);
    vi.stubEnv("VITE_ERRAND_POD_ORIGIN", pod);
    const issuer = "https://issuer.example";
    vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", issuer);
    for (const blocked of [origin, new URL(model).origin, pod, issuer]) {
      vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", blocked);
      await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
        "The test-real worker origins must be separate",
      );
    }
    vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      "Set VITE_ERRAND_SHOP_ORIGIN",
    );
    vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", shop);
    vi.stubEnv("VITE_ERRAND_RPC_URL", "");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      "Set VITE_ERRAND_RPC_URL",
    );
    vi.stubEnv("VITE_ERRAND_RPC_URL", "http://localhost:4193");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      /Base Sepolia HTTPS RPC/,
    );
    vi.stubEnv("VITE_ERRAND_RPC_URL", rpc);
    vi.stubEnv("VITE_ERRAND_MIN_CONFIRMATIONS", "2");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      "VITE_ERRAND_MIN_CONFIRMATIONS",
    );
    vi.stubEnv("VITE_ERRAND_MIN_CONFIRMATIONS", "1");
    vi.stubEnv("VITE_ERRAND_SHOP_PAYTO", "invalid");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      /^Invalid VITE_ERRAND_SHOP_PAYTO\./,
    );
    vi.stubEnv("VITE_ERRAND_SHOP_PAYTO", "");
    vi.stubEnv("VITE_ERRAND_SHOP_RECEIPT_KID", "invalid");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      /^Invalid VITE_ERRAND_SHOP_RECEIPT_KID\./,
    );
    vi.stubEnv("VITE_ERRAND_SHOP_RECEIPT_KID", "");
    vi.stubEnv("VITE_ERRAND_MODEL_PROXY", "https://user:private-value@model.example");
    await expect(build({ mode: "real", logLevel: "silent" })).rejects.toThrow(
      /^Invalid VITE_ERRAND_MODEL_PROXY\./,
    );
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
