// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePlaces } from "../../src/shell/search/places";

afterEach(() => vi.unstubAllGlobals());
const ids = (phone: boolean) => {
  vi.stubGlobal("matchMedia", () => ({ matches: phone }));
  return renderHook(() => usePlaces()).result.current.map(({ id }) => id);
};

it("offers the keyboard shortcuts page in search everywhere but on a phone", () => {
  expect(ids(false)).toContain("settings:shortcuts");
  const phone = ids(true);
  expect(phone).not.toContain("settings:shortcuts");
  expect(phone).toContain("settings:offline");
});
