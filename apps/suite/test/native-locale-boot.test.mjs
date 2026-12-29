// AUTHORED-BY Claude Opus 5.5
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { nativeLocaleBootScript, stageLocaleBoot } from "../scripts/stage-native.mjs";
import { LOCALE_BOOT_SCRIPT } from "../src/shell/lib/locale-boot";

const source = new URL("../src/", import.meta.url);

it("evaluates the staged language script and leaves no copy behind", async () => {
  // Inside the app, so the copy resolves @jeswr/suite-i18n like the staged source does.
  const root = await mkdtemp(fileURLToPath(new URL("../.native-boot-", import.meta.url)));
  try {
    const lib = join(root, "shell/lib");
    await cp(new URL("shell/lib/", source), lib, { recursive: true });
    const before = await readdir(lib);
    await expect(nativeLocaleBootScript(root)).resolves.toBe(LOCALE_BOOT_SCRIPT);
    expect(await readdir(lib)).toEqual(before);
    const boot = join(lib, "locale-boot.ts");
    await writeFile(boot, (await readFile(boot, "utf8")).replace('"./storage-keys"', '"./keys"'));
    await expect(nativeLocaleBootScript(root)).rejects.toThrow("storage-keys import");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("serves the root layout's language script from one hashed static file on native", async () => {
  const root = await mkdtemp(join(tmpdir(), "suite-locale-stage-"));
  try {
    await cp(new URL("app/layout.tsx", source), join(root, "app/layout.tsx"));
    const file = await stageLocaleBoot(root, LOCALE_BOOT_SCRIPT);
    expect(file).toMatch(/^_next\/static\/locale-boot-[0-9a-f]{16}\.js$/);
    const layout = await readFile(join(root, "app/layout.tsx"), "utf8");
    expect(layout).toContain(`const LOCALE_BOOT_SRC = "/${file}";`);
    expect(layout).toContain("<script src={LOCALE_BOOT_SRC} />");
    expect(layout).not.toContain("LOCALE_BOOT_SCRIPT");
    expect(layout).not.toContain("dangerouslySetInnerHTML={LOCALE_BOOT}");
    // The install-prompt holder is the only other inline script, and only the web build renders it.
    expect(layout).toContain(
      "{native ? null : (\n          // biome-ignore lint/security/noDangerouslySetInnerHtml",
    );
    // Another script gets another file name, so a cached copy is never reused.
    await cp(new URL("app/layout.tsx", source), join(root, "app/layout.tsx"));
    expect(await stageLocaleBoot(root, `${LOCALE_BOOT_SCRIPT};`)).not.toBe(file);
    // A layout that no longer renders the inline script fails the build instead of shipping it.
    await expect(stageLocaleBoot(root, LOCALE_BOOT_SCRIPT)).rejects.toThrow("inline language");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
