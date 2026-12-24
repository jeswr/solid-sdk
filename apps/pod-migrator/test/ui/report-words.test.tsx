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

it("says when leaving a folder out leaves out everything inside it", () => {
  for (const kind of ["acl-unreadable", "too-complex"] as const)
    expect(optionWords(kind, "skip").effect).toMatch(/nothing in it is copied/);
  expect(optionWords("target-exists", "skip", true).effect).toMatch(/Nothing inside is copied/);
  expect(optionWords("target-exists", "skip").label).toBe("Keep what is already there");
  expect(optionWords("target-exists", "abort").label).toBe("Stop the migration");
});

it("never recommends stopping, and answers a whole question at once", () => {
  const onChange = show([
    ...["a/", "b/", "c/", "d/", "e/"].map((path) =>
      reportItem("target-exists", sourceRoot + path, "Exists.", ["per-resource", "skip", "abort"]),
    ),
    reportItem("resource-unreadable", `${sourceRoot}x`, "HTTP 500", ["abort"]),
  ]);
  expect(screen.getByText("a/, b/, c/ and 2 more")).toBeVisible();
  expect(screen.getAllByText("Suggested")).toHaveLength(1);
  fireEvent.click(screen.getByRole("radio", { name: /Copy into the folder that is there/ }));
  expect(Object.values(onChange.mock.calls[0]?.[0])).toEqual(Array(5).fill("per-resource"));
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

it("asks about each group by name, with today's members", () => {
  const about = (group: string, members?: string[]) => ({
    ...reportItem("group-unsupported", `${sourceRoot}file`, "ACP has no groups.", ["skip"], group),
    group: { url: group, ...(members ? { members } : {}) },
  });
  show([
    about("https://pod.example/groups#a", ["https://bob.example/#me"]),
    about("https://pod.example/groups#b", []),
    about("https://pod.example/groups#c"),
  ]);
  expect(screen.getAllByRole("radio")).toHaveLength(3);
  expect(screen.getByText(/Group: .*#a/)).toHaveTextContent("Members today: https://bob.example/");
  expect(screen.getByText(/Group: .*#b/)).toHaveTextContent("Members today: none");
  expect(screen.getByText(/Group: .*#c/)).toHaveTextContent("could not be read");
});

it("warns about a kept folder more people can open, and a file left empty", () => {
  show([
    {
      ...reportItem("target-exists", `${sourceRoot}notes/`, "Exists.", ["skip", "per-resource"]),
      widerFolder: true,
    },
    reportItem("target-exists", `${sourceRoot}a`, "Exists.", ["overwrite", "skip"]),
  ]);
  expect(screen.getByText(/could see the names of the files/)).toBeVisible();
  expect(screen.getByText(/The file in the new pod is empty/)).toBeVisible();
});

it("blames the unreadable file, not the destination's permission system", () => {
  render(
    <PlanReport
      plan={{
        ...samplePlan,
        targetSystem: "unknown",
        report: [reportItem("resource-unreadable", `${sourceRoot}x`, "HTTP 500", ["abort"])],
      }}
      sourceRoot={sourceRoot}
      resolutions={{}}
      onChange={vi.fn()}
    />,
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText(/The plan stopped here/)).toBeVisible();
});

it("lists every place a pod-wide item is about, by its path", async () => {
  show([
    {
      ...reportItem("source-owner-kept", sourceRoot, "Kept.", ["acknowledge"]),
      affected: [`${sourceRoot}a.txt`, `${sourceRoot}photos/`],
    },
  ]);
  fireEvent.click(screen.getByText("Where (2)"));
  expect(await screen.findByText("a.txt")).toBeInTheDocument();
  expect(screen.getByText("photos/")).toBeInTheDocument();
});
