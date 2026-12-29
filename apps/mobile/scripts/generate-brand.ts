// AUTHORED-BY Claude Opus 5.6
// Run: pnpm --filter @jeswr/app-mobile run generate:brand
import { mkdirSync, writeFileSync } from "node:fs";
import { brandAssets } from "./brand-assets.ts";

const root = new URL("../", import.meta.url);
for (const [path, content] of brandAssets()) {
  const target = new URL(path, root);
  mkdirSync(new URL("./", target), { recursive: true });
  writeFileSync(target, content);
}
