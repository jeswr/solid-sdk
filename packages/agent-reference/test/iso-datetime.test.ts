// AUTHORED-BY Claude Opus 5.5
// zod 4.6 requires seconds in a zoned ISO datetime (RFC 3339); zod 4.4 did not. The
// reference's datetime fields keep zod 4.4's grammar so minute-precision instants that
// signed approvals, receipts and stored state already carry still validate.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isoDateTime } from "../src/core/schema.js";
import { domainProfileSchema } from "../src/engine/schema.js";
import { receiptSchema } from "../src/settlement/mpp/objects.js";

// The pattern zod 4.4.3 emitted for `z.iso.datetime()`, as exported in schemas/*.json.
const DATE =
  "(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))";
const TIME = "(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?";

describe("isoDateTime", () => {
  it.each([
    "2026-11-13T10:00:00Z",
    "2026-11-13T10:00:00.123Z",
    "2026-11-13T10:00:00.123456789Z",
    "2026-11-13T10:00Z",
  ])("accepts %s in UTC", (value) => {
    expect(isoDateTime().safeParse(value).success).toBe(true);
    expect(isoDateTime({ offset: true }).safeParse(value).success).toBe(true);
  });

  it.each([
    "2026-11-13T11:00:00+01:00",
    "2026-11-13T11:00+01:00",
  ])("accepts %s only when offsets are allowed", (value) => {
    expect(isoDateTime().safeParse(value).success).toBe(false);
    expect(isoDateTime({ offset: true }).safeParse(value).success).toBe(true);
  });

  it.each([
    "2026-11-13T10:00",
    "2026-11-13T10:00:00",
    "2026-11-13T10Z",
    "2026-11-13T10:00:0Z",
    "2026-02-30T10:00Z",
    "2026-11-13T24:00Z",
    "2026-11-13T10:00+24:00",
    "2026-11-13 10:00Z",
  ])("refuses %s", (value) => {
    expect(isoDateTime({ offset: true }).safeParse(value).success).toBe(false);
  });

  it("reports a datetime format issue", () => {
    const result = isoDateTime().safeParse("2026-11-13T10:00");
    expect(result.error?.issues[0]).toMatchObject({ code: "invalid_format", format: "datetime" });
  });

  it("exports zod 4.4's JSON Schema for the field", () => {
    expect(z.toJSONSchema(isoDateTime())).toMatchObject({
      type: "string",
      format: "date-time",
      pattern: `^${DATE}T(?:${TIME}(?:Z))$`,
    });
    expect(z.toJSONSchema(isoDateTime({ offset: true })).pattern).toBe(
      `^${DATE}T(?:${TIME}(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$`,
    );
  });

  it("keeps the stricter built-in zod grammar out of the reference schemas", () => {
    // zod 4.6 itself refuses the minute-precision form this module accepts.
    expect(z.iso.datetime().safeParse("2026-11-13T10:00Z").success).toBe(false);
    const json = JSON.stringify(z.toJSONSchema(domainProfileSchema, { target: "draft-2020-12" }));
    expect(json).toContain(JSON.stringify(`^${DATE}T(?:${TIME}(?:Z))$`).slice(1, -1));
  });
});

describe("minute-precision instants in reference schemas", () => {
  it("parses an MPP receipt timestamp with and without seconds", () => {
    const receipt = (timestamp: string) => ({
      status: "success",
      method: "evm",
      timestamp,
      reference: "0xabc",
      challengeId: "challenge",
      chainId: "8453",
    });
    for (const timestamp of ["2026-11-13T10:00:00Z", "2026-11-13T10:00Z", "2026-11-13T11:00+01:00"])
      expect(receiptSchema.safeParse(receipt(timestamp)).success).toBe(true);
    expect(receiptSchema.safeParse(receipt("2026-11-13T10:00")).success).toBe(false);
  });
});
