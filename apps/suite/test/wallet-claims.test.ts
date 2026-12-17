// AUTHORED-BY Claude Opus 5.5
// C-21 (sst-bbsh): raw claim keys and status JSON are not shown to people.
import { expect, it } from "vitest";
import { claimLabel, statusLabel } from "../src/apps/wallet/lib/claims";

it("labels claim keys readably", () => {
  expect(claimLabel("https://schema.org/name")).toBe("Name");
  expect(claimLabel("https://schema.org/birthDate")).toBe("Birth date");
  expect(claimLabel("https://w3id.org/vc#degreeType")).toBe("Degree type");
  expect(claimLabel("https://example.org/a/given%20Name/")).toBe("Given name");
  expect(claimLabel("https://example.org/bad%E0")).toBe("Bad%e0");
  expect(claimLabel("https://example.org/")).toBe("Https://example.org/");
  expect(claimLabel("family_name")).toBe("Family name");
  expect(claimLabel("___")).toBe("___");
});

it("describes a status entry without showing its JSON", () => {
  expect(statusLabel(undefined)).toBe("The issuer supplies no revocation mechanism.");
  expect(statusLabel(null)).toBe("The issuer supplies no revocation mechanism.");
  expect(statusLabel({ type: "BitstringStatusListEntry", id: "https://x/1" })).toBe(
    "The issuer publishes a status for this credential (Bitstring status list entry).",
  );
  expect(statusLabel([{ type: ["A", "A", ""] }, "x", { type: 3 }])).toBe(
    "The issuer publishes a status for this credential (A).",
  );
  expect(statusLabel({})).toBe("The issuer publishes a status for this credential.");
});
