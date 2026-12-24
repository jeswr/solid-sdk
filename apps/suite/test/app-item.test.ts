// AUTHORED-BY Claude Opus 5.6
import { suiteApps } from "@jeswr/suite-ui";
import { expect, it } from "vitest";
import { APPS } from "@/lib/app-item";

it("knows every app of the suite", () => {
  expect([...APPS].sort()).toEqual(suiteApps.map(({ slug }) => slug).sort());
});
