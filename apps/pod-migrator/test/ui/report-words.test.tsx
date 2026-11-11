// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { type ReportItem, reportItem } from "@jeswr/pod-access";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PlanReport } from "../../src/ui/Report.js";
import { kindWords, optionWords, podPath } from "../../src/ui/report-words.js";
import { samplePlan, sourceRoot } from "./fixtures.js";

afterEach(cleanup);
const show = (report: ReportItem[], onChange = vi.fn()) => {
  render(
    <PlanReport
      plan={{ ...samplePlan, report }}
      sourceRoot={sourceRoot}
      resolutions={{}}
      onChange={onChange}
    />,
  );
  return onChange;
};

it("names places by their path in the pod", () => {
  expect(podPath(sourceRoot, sourceRoot)).toBe("Top folder");
  expect(podPath(`${sourceRoot}my%20notes/caf%C3%A9.txt`, sourceRoot)).toBe("my notes/café.txt");
  expect(podPath(`${sourceRoot}bad%E9name`, sourceRoot)).toBe("bad%E9name");
  expect(podPath("https://elsewhere.example/x", sourceRoot)).toBe("https://elsewhere.example/x");
  expect(podPath("https://elsewhere.example/x", "")).toBe("https://elsewhere.example/x");
});

it("says that keeping an existing folder leaves out everything inside it", () => {
  for (const kind of ["target-exists", "acl-unreadable", "too-complex"] as const)
    expect(optionWords(kind, "skip").effect).toMatch(/nothing inside it is copied/);
  expect(optionWords("target-exists", "abort").label).toBe("Stop the migration");
});

it("never recommends stopping, and answers a whole question at once", () => {
  const onChange = show([
    ...["a/", "b/", "c/", "d/", "e/"].map((path) =>
      reportItem("target-exists", sourceRoot + path, "Exists.", ["skip", "abort"]),
    ),
    reportItem("resource-unreadable", `${sourceRoot}x`, "HTTP 500", ["abort"]),
  ]);
  expect(screen.getByText("a/, b/, c/ and 2 more")).toBeVisible();
  expect(screen.getAllByText("Suggested")).toHaveLength(1);
  fireEvent.click(screen.getByRole("radio", { name: /Keep what is already there/ }));
  expect(Object.values(onChange.mock.calls[0]?.[0])).toEqual(Array(5).fill("skip"));
});

it("lists a large pod's items in steps", async () => {
  show(
    Array.from({ length: 150 }, (_, index) =>
      reportItem("source-owner-kept", `${sourceRoot}${index}.txt`, "Kept.", ["acknowledge"]),
    ),
  );
  expect(screen.queryByText("0.txt")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Where (150)"));
  expect(await screen.findByText("99.txt")).toBeInTheDocument();
  expect(screen.queryByText("100.txt")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show more (50 left)" }));
  expect(screen.getByText("149.txt")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Show more/ })).not.toBeInTheDocument();
  expect(kindWords["source-owner-kept"].title).toMatch(/old account/);
});
