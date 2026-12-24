// AUTHORED-BY Claude Opus 5.6
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { shortcutGlyphs } from "../scripts/brand-assets.ts";

const at = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => readFileSync(at(path), "utf8");
const ANDROID = "android/app/src/main";
const ROUTES = {
  document: "/docs/new",
  task: "/tasks/inbox?create=task",
  search: "/search",
  calendar: "/calendar",
};

describe("home screen shortcuts", () => {
  const strings = read(`${ANDROID}/res/values/strings.xml`);
  const plist = read("ios/App/App/Info.plist");
  const label = (name: string) =>
    strings.match(new RegExp(`<string name="${name}">([^<]*)</string>`))?.[1];

  test("Android and iOS offer the same four pages under the same names", () => {
    const xml = read(`${ANDROID}/res/xml/shortcuts.xml`);
    const android = [...xml.matchAll(/<shortcut\s[\s\S]*?<\/shortcut>/g)].map(([entry]) => {
      const id = entry.match(/android:shortcutId="([^"]+)"/)?.[1] as keyof typeof ROUTES;
      expect(entry).toContain(`android:icon="@drawable/ic_shortcut_${id}"`);
      expect(entry).toContain(`android:shortcutShortLabel="@string/shortcut_${id}"`);
      expect(entry).toContain(`android:shortcutLongLabel="@string/shortcut_${id}_long"`);
      expect(entry).toContain('android:targetClass="org.jeswr.suite.ShortcutActivity"');
      const [, path] = entry.match(/android:data="org\.jeswr\.suite\.link:\/\/open([^"]+)"/) ?? [];
      return [id, path, label(`shortcut_${id}`)];
    });
    const swift = read("ios/App/App/HomeShortcut.swift");
    const paths = new Map(
      [...swift.matchAll(/"org\.jeswr\.suite\.shortcut\.(\w+)": "([^"]+)"/g)].map((m) => [
        m[1],
        m[2],
      ]),
    );
    const items = plist.match(/<key>UIApplicationShortcutItems<\/key>\s*<array>[\s\S]*?<\/array>/);
    const field = (entry: string, key: string) =>
      entry.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1];
    const ios = [...(items?.[0] ?? "").matchAll(/<dict>[\s\S]*?<\/dict>/g)].map(([entry]) => {
      const id = field(entry, "UIApplicationShortcutItemType")?.split(".").pop() as string;
      expect(field(entry, "UIApplicationShortcutItemIconSymbolName")).toBeTruthy();
      return [id, paths.get(id), field(entry, "UIApplicationShortcutItemTitle")];
    });
    expect(android.map(([id, path]) => [id, path])).toEqual(Object.entries(ROUTES));
    expect(ios).toEqual(android);
    expect(paths.size).toBe(android.length);
    expect(Object.keys(shortcutGlyphs)).toEqual(Object.keys(ROUTES));
  });

  test("labels fit the launchers' limits", () => {
    for (const id of Object.keys(ROUTES)) {
      expect(label(`shortcut_${id}`)?.length).toBeLessThanOrEqual(12);
      expect(label(`shortcut_${id}_long`)?.length).toBeLessThanOrEqual(25);
    }
  });

  // A renamed suite route would otherwise leave a shortcut on the not-found page.
  test("every shortcut opens a page the suite has", () => {
    for (const route of Object.values(ROUTES)) {
      const page = `../suite/src/app/(suite)${route.split("?")[0]}`;
      expect(
        ["page.tsx", "[view]/page.tsx"].some((name) => existsSync(at(`${page}/${name}`))),
      ).toBe(true);
    }
    expect(read("../suite/src/apps/tasks/components/tasks-app.tsx")).toContain("?create=task");
  });

  test("Android goes through an unexported activity that DeepLink still guards", () => {
    const manifest = read(`${ANDROID}/AndroidManifest.xml`);
    const activity = manifest.match(/<activity\s[^>]*\.ShortcutActivity"[^>]*>/)?.[0] ?? "";
    expect(activity).toContain('android:exported="false"');
    expect(activity).toContain('android:taskAffinity=""');
    expect(manifest).toMatch(
      /android:name="android\.app\.shortcuts"\s+android:resource="@xml\/shortcuts"/,
    );
    const java = read(`${ANDROID}/java/org/jeswr/suite/ShortcutActivity.java`);
    expect(java).toContain("if (DeepLink.path(link) != null) {");
    expect(java).not.toMatch(/CLEAR_TASK\)|putExtras|getExtras/);
  });

  test("iOS answers a quick action at launch and while running, by its type alone", () => {
    const scene = read("ios/App/App/SceneDelegate.swift");
    expect(scene).toContain("connectionOptions.shortcutItem");
    expect(scene).toMatch(/performActionFor shortcutItem: UIApplicationShortcutItem/);
    expect(scene).not.toContain("userInfo");
    const controller = read("ios/App/App/MainViewController.swift");
    expect(controller).toContain("guard let path = HomeShortcut.paths[type] else { return false }");
    expect(controller).toContain(".startURL = HomeShortcut.target(");
    // While running, the page moves itself: the path crosses as an argument, never as script.
    expect(controller).toContain("window.suiteOpenPath(path) === true;");
    expect(controller).toContain('arguments: ["path": path], in: nil, in: .page)');
    expect(read("ios/App/App/HomeShortcut.swift")).toContain("SuiteOrigin.of(url) == allowed");
  });
});
