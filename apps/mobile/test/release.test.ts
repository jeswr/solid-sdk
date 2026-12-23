// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { buildPhases, groupedFiles, type PbxObject, parsePbxproj } from "./pbxproj.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const IOS = "ios/App";
const without = (source: string, comment: RegExp) => source.replace(comment, "");

describe("Android release build", () => {
  const gradle = without(read("android/app/build.gradle"), /^\s*\/\/.*$/gm);

  test("signs only from the environment, and stays unsigned without a keystore", () => {
    expect(gradle).toContain("def suiteKeystore = suiteEnv('SUITE_KEYSTORE_FILE')");
    expect(gradle).toContain(
      "signingConfig = suiteKeystore != null ? signingConfigs.release : null",
    );
    // A partly configured key must fail rather than fall back to an unsigned build.
    expect(gradle).toContain(
      "['SUITE_KEYSTORE_PASSWORD', 'SUITE_KEY_ALIAS', 'SUITE_KEY_PASSWORD'].each",
    );
    expect(gradle).not.toMatch(/(?:store|key)Password\s*=?\s*['"]|signingConfigs\.debug/);
    expect(read("android/.gitignore")).toMatch(/^\*\.keystore$/m);
  });

  test("takes its version from the environment", () => {
    expect(gradle).toContain("versionCode = suiteVersionCode.toInteger()");
    expect(gradle).toContain("suiteEnv('SUITE_VERSION_CODE') ?: '1'");
    expect(gradle).toContain("versionName = suiteEnv('SUITE_VERSION_NAME') ?: '1.0'");
  });

  test("shrinks with R8 and keeps what Capacitor reads by reflection", () => {
    expect(gradle).toContain("minifyEnabled true");
    expect(gradle).toContain("proguard-android-optimize.txt");
    const rules = without(read("android/app/proguard-rules.pro"), /^#.*$/gm);
    // Without the annotation types R8 drops their default values, and SystemBars relies on one.
    expect(rules).toContain("-keepattributes RuntimeVisibleAnnotations,AnnotationDefault");
    expect(rules).toContain("-keep @interface com.getcapacitor.annotation.** { *; }");
    expect(rules).toContain("@android.webkit.JavascriptInterface <methods>;");
    // Capacitor's own rules keep every plugin; they reach the app as consumer rules.
    const capacitor = read("node_modules/@capacitor/android/capacitor/proguard-rules.pro");
    expect(capacitor).toMatch(/-keep public class \* extends com\.getcapacitor\.Plugin/);
    expect(read("node_modules/@capacitor/android/capacitor/build.gradle")).toMatch(
      /consumerProguardFiles 'proguard-rules\.pro'/,
    );
  });

  test("asks for no permission beyond those it uses", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(
      [...manifest.matchAll(/<uses-permission android:name="android\.permission\.(\w+)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["INTERNET", "USE_BIOMETRIC", "POST_NOTIFICATIONS", "RECEIVE_BOOT_COMPLETED"]);
  });
});

describe("iOS release build", () => {
  const project = parsePbxproj(read(`${IOS}/App.xcodeproj/project.pbxproj`));
  const phases = buildPhases(project);
  const plist = read(`${IOS}/App/Info.plist`);
  const manifests = ["App", "ShareExtension", "NotificationService"] as const;

  test("the project file is well formed and its parser is strict", () => {
    expect(Object.keys(phases)).toEqual(expect.arrayContaining([...manifests, "AppTests"]));
    for (const broken of ["{ a = 1 }", "{ a = (1 2); }", "{ a = 1; a = 2; }", "{} x"])
      expect(() => parsePbxproj(broken)).toThrow("project.pbxproj line");
    const dangling: PbxObject = {
      objects: { T: { isa: "PBXNativeTarget", name: "A", buildPhases: ["GONE"] } },
    };
    expect(() => buildPhases(dangling)).toThrow("missing object GONE");
  });

  test("each new file is built into the target that needs it", () => {
    for (const target of manifests) {
      const resources = phases[target]?.PBXResourcesBuildPhase ?? [];
      expect(resources.filter((path) => path.endsWith("PrivacyInfo.xcprivacy"))).toHaveLength(1);
      expect(groupedFiles(project)).toContain(`${target}/PrivacyInfo.xcprivacy`);
    }
    expect(phases.App?.PBXSourcesBuildPhase).toContain("HomeShortcut.swift");
    expect(phases.AppTests?.PBXSourcesBuildPhase).toContain("HomeShortcutTests.swift");
    expect(phases.App?.PBXResourcesBuildPhase).toEqual(
      expect.arrayContaining(["Assets.xcassets", "Base.lproj/LaunchScreen.storyboard"]),
    );
  });

  test("declares what the stores and the system ask for", () => {
    expect(plist).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
    expect(plist).toMatch(
      /<key>UIRequiredDeviceCapabilities<\/key>\s*<array>\s*<string>arm64<\/string>\s*<\/array>/,
    );
    // The system file picker offers the camera, and the share sheet offers Save Image; without a
    // purpose string iOS ends the app when either is chosen.
    for (const key of ["NSCamera", "NSMicrophone", "NSPhotoLibraryAdd", "NSFaceID"])
      expect(plist).toMatch(
        new RegExp(`<key>${key}UsageDescription</key>\\s*<string>[^<]{20,}</string>`),
      );
  });

  // Capacitor's delegate grants camera and microphone to any frame that asks. With the purpose
  // strings above, iOS would act on that.
  test("only the suite's own page can ask for the camera or microphone", () => {
    const guard = read(`${IOS}/App/BridgeOriginGuard.swift`);
    expect(guard).toContain("requestMediaCapturePermissionFor origin: WKSecurityOrigin");
    expect(guard).not.toContain(".grant");
    expect(guard).toContain(".deny");
  });

  test("the privacy manifests match the code and declare no tracking", () => {
    const manifest = (target: string) => read(`${IOS}/${target}/PrivacyInfo.xcprivacy`);
    for (const target of manifests) {
      expect(manifest(target)).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
      expect(manifest(target)).not.toMatch(
        /<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<true\/>/,
      );
    }
    const reasons = (target: string) =>
      [...manifest(target).matchAll(/<string>([0-9A-F]{4}\.1)<\/string>/g)].map((m) => m[1]);
    expect(reasons("App")).toEqual(["CA92.1", "C617.1", "35F9.1"]);
    const extensions = ["ShareExtension", "NotificationService"] as const;
    for (const target of extensions) {
      expect(reasons(target)).toEqual([]);
      for (const file of phases[target]?.PBXSourcesBuildPhase ?? []) {
        const source = [`${target}/${file}`, `Shared/${file}`]
          .map((path) => {
            try {
              return read(`${IOS}/${path}`);
            } catch {
              return "";
            }
          })
          .join("");
        expect(source, file).not.toBe("");
        expect(source, file).not.toMatch(
          /UserDefaults|creationDate|modificationDate|systemUptime|volumeAvailableCapacity|activeInputModes/,
        );
      }
    }
  });
});

describe("release workflows", () => {
  const release = without(read("../../.github/workflows/mobile-release.yml"), /^\s*#.*$/gm);
  const ci = read("../../.github/workflows/mobile.yml");

  test("signed builds start only by hand, from main, in the protected environment", () => {
    const on = release.match(/^on:\n([\s\S]*?)(?=^\w)/m)?.[1] ?? "";
    expect([...on.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1])).toEqual([
      "workflow_dispatch",
    ]);
    expect(release).not.toMatch(/pull_request|workflow_run|repository_dispatch|schedule:/);
    expect(release).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(release.match(/environment: mobile-release/g)).toHaveLength(2);
    expect(release.match(/"\$GITHUB_REF" = "refs\/heads\/main"/g)).toHaveLength(2);
    const actions = [...release.matchAll(/\buses:\s*([^\s#]+)/g)].map((match) => match[1]);
    for (const action of actions) expect(action).toMatch(/^(actions\/[\w-]+|pnpm\/action-setup)@/);
  });

  test("a missing secret stops the job before anything is built, and says which", () => {
    for (const job of release.split(/^ {2}(?=android:|ios:)/m).slice(1)) {
      const steps = job.split(/^ {6}- /m).slice(1);
      expect(steps[0]).toContain("name: Check the request and the signing secrets");
      expect(steps[0]).toContain("Missing secrets:$missing");
      const used = [...job.matchAll(/secrets\.(\w+)/g)].map((match) => match[1]);
      const optional = ["ANDROID_GOOGLE_SERVICES_JSON"];
      for (const name of used.filter((secret) => !optional.includes(secret as string)))
        expect(steps[0]).toContain(`missing="$missing ${name}"`);
      const documented = read("store/RELEASING.md");
      for (const name of used) expect(documented).toContain(`\`${name}\``);
    }
  });

  test("inputs and secrets reach scripts only as environment variables", () => {
    for (const [, script] of release.matchAll(/^ {8}run: \|\n((?: {10}.*\n|\n)+)/gm))
      expect(script).not.toContain("$" + "{{");
  });

  test("every change builds the unsigned release and checks R8 kept the plugins", () => {
    const android = ci.match(/^ {2}android:\n[\s\S]*?(?=^ {2}android-e2e:)/m)?.[0] ?? "";
    expect(android).toMatch(/\.\/gradlew [^\n]*\bassembleRelease\b/);
    expect(android).toContain("app-release-unsigned.apk");
    const activity = read("android/app/src/main/java/org/jeswr/suite/MainActivity.java");
    const plugins = [...activity.matchAll(/registerPlugin\((\w+)\.class\)/g)].map((m) => m[1]);
    expect(plugins.length).toBeGreaterThan(0);
    for (const plugin of plugins) expect(android).toContain(`org/jeswr/suite/${plugin}`);
  });
});

describe("store listing", () => {
  const blocks = [
    ...read("store/listing.md").matchAll(/^```text (\w+) max=(\d+)\n([\s\S]*?)\n```$/gm),
  ];

  test("every field is there and fits the store's limit", () => {
    expect(blocks.map((block) => block[1])).toEqual([
      "name",
      "short",
      "subtitle",
      "full",
      "keywords",
      "whatsnew",
      "review",
    ]);
    for (const [, name, max, text] of blocks)
      expect([...(text ?? "")].length, name).toBeLessThanOrEqual(Number(max));
  });
});
