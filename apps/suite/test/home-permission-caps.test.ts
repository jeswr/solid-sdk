// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import type { PermissionLine } from "../src/apps/home/lib/permissions";
import {
  DURATION_CHANGE_UNAVAILABLE,
  durationChangeBlocked,
  EXPIRY_UNAVAILABLE,
  homeCaps,
} from "../src/apps/home/lib/permissions/caps";
import {
  consequenceText,
  durationLabel,
  featureLabel,
  shownExpiry,
} from "../src/apps/home/lib/permissions/view";

const line: PermissionLine = {
  key: "activity",
  dataType: { id: "activity", label: "Activity" },
  domainId: "body-health",
  resources: [],
  role: "viewer",
  modes: ["read"],
  expiresAt: "2027-01-02T00:00:00.000Z",
  purpose: { label: "Training plans" },
  inherited: false,
};

it("lets explicit overrides win over derived flags and leaves unknown grant flags unset", () => {
  expect(homeCaps(undefined)).toEqual({ serverSearch: false });
  expect(homeCaps({ serverSearch: true, grantExpiry: false, grantPurpose: true })).toEqual({
    serverSearch: true,
    grantExpiry: false,
    grantPurpose: true,
  });
  expect(
    homeCaps(
      { serverSearch: true, grantExpiry: false, grantPurpose: false },
      { serverSearch: false, grantExpiry: true, grantPurpose: undefined },
    ),
  ).toEqual({ serverSearch: false, grantExpiry: true, grantPurpose: false });
});

it("keeps the grant record's labels while the storage's support is unknown", () => {
  expect(featureLabel(line, "MaraCoach")).toBe("Training plans");
  expect(featureLabel(line, "MaraCoach", {})).toBe("Training plans");
  expect(durationLabel(line)).toBe("Until Jan 2, 2027");
  expect(shownExpiry(line, { grantExpiry: true })).toBe(line.expiresAt);
  expect(consequenceText(line, "MaraCoach", "https://pod.test/")).toBe(
    "Training plans will stop working in MaraCoach",
  );
});

it("falls back to plain labels when the storage can't carry a purpose or an expiry (§6)", () => {
  const caps = { grantExpiry: false, grantPurpose: false };
  expect(featureLabel(line, "MaraCoach", caps)).toBe("Used by MaraCoach");
  expect(durationLabel(line, caps)).toBe("Until revoked");
  expect(shownExpiry(line, caps)).toBeUndefined();
  expect(consequenceText(line, "MaraCoach", "https://pod.test/", caps)).toBe(
    "MaraCoach will lose access to your Activity",
  );
  const { purpose: _purpose, expiresAt: _expires, ...plain } = line;
  expect(featureLabel(plain, "MaraCoach", { grantPurpose: true })).toBe("Used by MaraCoach");
  expect(durationLabel(plain, { grantExpiry: true })).toBe("Until revoked");
});

it("says why Change duration can't be used, and hides it while support is unknown", () => {
  expect(durationChangeBlocked(undefined, true)).toBeUndefined();
  expect(durationChangeBlocked({}, true)).toBeUndefined();
  expect(durationChangeBlocked({ grantExpiry: false }, true)).toBe(EXPIRY_UNAVAILABLE);
  expect(durationChangeBlocked({ grantExpiry: true }, false)).toBe(DURATION_CHANGE_UNAVAILABLE);
  expect(durationChangeBlocked({ grantExpiry: true }, true)).toBe("");
});
