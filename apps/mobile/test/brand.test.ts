// AUTHORED-BY Claude Opus 5.6
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  brandAssets,
  colors,
  LAUNCH_MARK_POINTS,
  LAUNCHER_SCALE,
  MARK_RADIUS,
  SPLASH_SCALE,
} from "../scripts/brand-assets.ts";
import { decodePng } from "../scripts/raster.ts";

const at = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => readFileSync(at(path), "utf8");
const RES = "android/app/src/main/res";
const ICONS = "ios/App/App/Assets.xcassets/AppIcon.appiconset";
const files = (path: string): string[] =>
  readdirSync(at(path), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.split("/apps/mobile/").pop() as string);

describe("brand assets", () => {
  const assets = brandAssets();

  // Changing icon.svg or a design token without regenerating used to leave the apps on old art.
  test.each([...assets.keys()])("%s is what the generator makes", (path) => {
    const made = assets.get(path) as string | Buffer;
    if (typeof made === "string") return expect(read(path)).toBe(made);
    // Compared as pixels: zlib versions may compress the same image differently.
    const [committed, expected] = [decodePng(readFileSync(at(path))), decodePng(made)];
    expect([committed.size, committed.channels]).toEqual([expected.size, expected.channels]);
    expect(Buffer.compare(Buffer.from(committed.pixels), Buffer.from(expected.pixels))).toBe(0);
  });

  test("no image is left over from the template or an older design", () => {
    const images = [...files(RES), ...files("ios/App/App/Assets.xcassets")].filter((path) =>
      path.endsWith(".png"),
    );
    expect(images.filter((path) => !assets.has(path))).toEqual([]);
    for (const old of ["drawable-v24", "values/ic_launcher_background.xml", "drawable/splash.png"])
      expect(existsSync(at(`${RES}/${old}`))).toBe(false);
  });

  test("the mark stays inside Android's safe circles", () => {
    expect(MARK_RADIUS * LAUNCHER_SCALE).toBeLessThanOrEqual(33);
    expect(MARK_RADIUS * SPLASH_SCALE).toBeLessThanOrEqual(36);
  });

  test("the App Store refuses a light icon with transparency", () => {
    const light = decodePng(readFileSync(at(`${ICONS}/AppIcon.png`)));
    expect([light.size, light.channels]).toEqual([1024, 3]);
    expect(decodePng(readFileSync(at(`${ICONS}/AppIcon-dark.png`))).channels).toBe(4);
    const tinted = decodePng(readFileSync(at(`${ICONS}/AppIcon-tinted.png`)));
    let grey = true;
    for (let i = 0; i < tinted.pixels.length; i += tinted.channels)
      if (tinted.pixels[i] !== tinted.pixels[i + 1] || tinted.pixels[i] !== tinted.pixels[i + 2])
        grey = false;
    expect(grey).toBe(true);
  });
});

describe("launch", () => {
  const styles = read(`${RES}/values/styles.xml`);
  const style = (name: string) =>
    styles.match(new RegExp(`<style name="${name}"[\\s\\S]*?</style>`))?.[0] ?? "";

  test("Android's splash and window share the page background, light and dark", () => {
    const launch = style("AppTheme.NoActionBarLaunch");
    expect(launch).toContain('parent="Theme.SplashScreen"');
    expect(launch).toContain(
      '<item name="windowSplashScreenBackground">@color/suite_background</item>',
    );
    expect(launch).toContain(
      '<item name="windowSplashScreenAnimatedIcon">@drawable/splash_icon</item>',
    );
    expect(launch).toContain(
      '<item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>',
    );
    // A plain colour, not a drawable: Capacitor's SystemBars reads its value.
    expect(style("AppTheme.NoActionBar")).toContain(
      '<item name="android:windowBackground">@color/suite_background</item>',
    );
    for (const [folder, scheme] of [
      ["values", "light"],
      ["values-night", "dark"],
    ] as const) {
      expect(read(`${RES}/${folder}/brand_colors.xml`)).toContain(
        `<color name="suite_background">${colors(scheme).background.toUpperCase()}</color>`,
      );
    }
  });

  // A WebView paints white until its page does: a flash between a dark splash and a dark page.
  test("the web view takes the same background and follows the system theme", () => {
    const activity = read("android/app/src/main/java/org/jeswr/suite/MainActivity.java");
    expect(activity).toContain("setBackgroundColor(getColor(R.color.suite_background))");
    expect(activity).toMatch(/super\.onConfigurationChanged\(newConfig\);\s*paintBackground\(\);/);
    expect(activity).toMatch(/bridge\.getWebView\(\);\s*paintBackground\(\);/);
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toMatch(/android:configChanges="[^"]*uiMode/);
    // BridgeActivity sets the post-splash theme itself before the content view.
    expect(activity).not.toContain("installSplashScreen");
    const controller = read("ios/App/App/MainViewController.swift");
    expect(controller).toContain('webView?.backgroundColor = UIColor(named: "SuiteBackground")');
  });

  test("the iOS launch screen centres the mark on the same background", () => {
    const storyboard = read("ios/App/App/Base.lproj/LaunchScreen.storyboard");
    expect(storyboard).toContain('<color key="backgroundColor" name="SuiteBackground"/>');
    expect(storyboard).toContain('image="LaunchMark"');
    expect(storyboard).toContain(`firstAttribute="width" constant="${LAUNCH_MARK_POINTS}"`);
    expect(read("ios/App/App/Info.plist")).toMatch(
      /<key>UILaunchStoryboardName<\/key>\s*<string>LaunchScreen<\/string>/,
    );
  });
});
