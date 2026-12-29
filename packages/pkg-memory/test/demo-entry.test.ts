// AUTHORED-BY Claude Opus 5.5
// sst-21o7: shipped demos import the fictional fixtures from `./demo`; `./testing` re-exports
// the very same functions for consumer tests.
import { expect, it } from "vitest";
import * as demo from "../src/demo.js";
import * as testing from "../src/testing.js";

it("re-exports the demo fixtures unchanged from the testing entry point", () => {
  expect(Object.keys(testing).sort()).toEqual(["createMemoryPodPort", "exampleBuildOptions"]);
  expect(testing.createMemoryPodPort).toBe(demo.createMemoryPodPort);
  expect(testing.exampleBuildOptions).toBe(demo.exampleBuildOptions);
  expect(demo.exampleBuildOptions().owner).toMatch(/^https:\/\/example\.org\//);
});
