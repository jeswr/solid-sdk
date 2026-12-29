// AUTHORED-BY Claude Opus 5.6
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// Vitest softens the difference between Node's CommonJS loading and a bundler's. The assistant
// server runs the built package on plain Node, where a named import of rrule fails.
it("expands a series when plain Node loads rrule's UMD build", () => {
  const source = `
    import * as loaded from "rrule";
    const RRule = "RRule" in loaded ? loaded.RRule : loaded.default.RRule;
    console.log(new RRule({ freq: RRule.DAILY, count: 2, dtstart: new Date(0) }).all().length);
  `;
  const output = execFileSync(process.execPath, ["--input-type=module", "--eval", source], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
  });
  expect(output.trim()).toBe("2");
});
