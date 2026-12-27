// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { reportItem } from "@jeswr/pod-access";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReportItem } from "../../src/engine/types.js";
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
  expect(optionWords("target-exists", "skip").label).toBe("Keep only what is already there");
  expect(optionWords("target-exists", "abort").label).toBe("Stop the move");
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
  expect(screen.getByText(/can look into the new pod’s folder.*: notes\//)).toBeVisible();
  expect(screen.getByText(/can see the names of the files/)).toBeVisible();
  expect(screen.getByText(/The file in the new pod is empty/)).toBeVisible();
  // Filling it also shares it, unlike replacing a file that has something in it.
  expect(screen.getByRole("radio", { name: /^Replace it/ })).toHaveAccessibleName(
    /also gets the sharing it had/,
  );
});

it("distinguishes finishing an empty creation from keeping an existing folder’s rules", () => {
  const choices = ["per-resource", "skip", "abort"] as const;
  const first = reportItem("target-exists", `${sourceRoot}new/`, "Empty.", [...choices], "finish");
  const second = reportItem("target-exists", `${sourceRoot}old/`, "Kept.", [...choices]);
  const onChange = show([{ ...first, kind: "finish" }, second]);
  expect(screen.getByText(/An earlier move may have left this empty/)).toBeVisible();
  const finish = screen.getByRole("radio", { name: /^Finish the move here/ });
  expect(finish).toHaveAccessibleName(/sharing you choose/);
  expect(
    screen.getByRole("radio", { name: /Copy into the folder that is there/ }),
  ).toHaveAccessibleName(/keeps its own sharing/);
  fireEvent.click(finish);
  expect(onChange).toHaveBeenCalledWith({ [first.id]: "per-resource" });
});

it("shows how to continue an unfinished folder while suggesting that an uncertain one be left alone", () => {
  const item = reportItem(
    "target-exists",
    `${sourceRoot}photos/`,
    "Empty.",
    ["skip", "per-resource", "abort"],
    "finish",
  );
  const onChange = show([{ ...item, kind: "finish" }]);
  const skip = screen.getByRole("radio", { name: /^Leave it as it is/ });
  expect(skip).toHaveAccessibleName(/Suggested.*inside this folder stays behind/);
  fireEvent.click(screen.getByRole("button", { name: "Use all suggestions" }));
  expect(onChange).toHaveBeenLastCalledWith({ [item.id]: "skip" });
  expect(
    screen.getByText(/If you’re sure.*choose “Finish the move here” to continue/),
  ).toBeVisible();
  const finish = screen.getByRole("radio", { name: /^Finish the move here/ });
  expect(finish).toHaveAccessibleName(/Copy.*sharing you choose/);
  fireEvent.click(finish);
  expect(onChange).toHaveBeenLastCalledWith({ [item.id]: "per-resource" });
});

it("asks once whether copies that only the person can open are shared again", () => {
  const onChange = show([
    {
      ...reportItem("target-exists", sourceRoot, "Owner-only.", ["owner-only", "per-resource"]),
      id: "ask",
      kind: "not-shared",
      affected: [`${sourceRoot}a.txt`, `${sourceRoot}photos/b.jpg`],
    },
  ]);
  const about = screen.getByRole("region", { name: "Files that only you can open now" });
  expect(about).toHaveTextContent("a.txt, photos/b.jpg");
  expect(about).toHaveTextContent("on another device, or you made them private yourself");
  expect(screen.getByRole("radio", { name: /Keep them private.*Suggested/ })).toBeVisible();
  fireEvent.click(screen.getByRole("radio", { name: /Share them again as in the old pod/ }));
  expect(onChange).toHaveBeenCalledWith({ ask: "per-resource" });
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

it("answers every open question with its suggestion, and says what stays behind", () => {
  const onChange = show([
    reportItem("target-exists", `${sourceRoot}a/`, "Exists.", ["per-resource", "skip", "abort"]),
    reportItem("target-exists", `${sourceRoot}b/`, "Exists.", ["per-resource", "skip", "abort"]),
    reportItem("name-conflict", `${sourceRoot}notes.txt`, "Taken.", ["skip", "abort"]),
  ]);
  const suggested = screen.getByRole("region", { name: "Suggested answers" });
  expect(suggested).toHaveTextContent("1 file will not be copied: notes.txt.");
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use all suggestions" }));
  expect(Object.values(onChange.mock.calls[0]?.[0])).toEqual([
    "per-resource",
    "per-resource",
    "skip",
  ]);
});

it("promises everything only when the suggestions copy everything", () => {
  show([
    reportItem("target-exists", `${sourceRoot}a/`, "Exists.", ["per-resource", "skip", "abort"]),
  ]);
  expect(screen.getByRole("region", { name: "Suggested answers" })).toHaveTextContent(
    "all your files are in the new pod",
  );
});

it("asks once about all folders that are there, open to others or not", () => {
  const folder = (path: string) =>
    reportItem("target-exists", sourceRoot + path, "Exists.", ["per-resource", "skip", "abort"]);
  show([folder("notes/"), { ...folder("public/"), widerFolder: true }]);
  expect(screen.getAllByRole("radio", { name: /Copy into the folder/ })).toHaveLength(1);
  expect(screen.getByText(/than into the old one: public\/\./)).toBeVisible();
});

it("names the copy when both files are kept or a folder gets a new one", async () => {
  const at = (path: string, targetUrl: string, extra = {}) => ({
    sourceUrl: sourceRoot + path,
    targetUrl: `https://new.example/${targetUrl}`,
    kind: path.endsWith("/") ? ("container" as const) : ("resource" as const),
    ...extra,
  });
  render(
    <PlanReport
      plan={{
        ...samplePlan,
        resources: [
          at("my%20list.txt", "my%20list.txt", {
            besideUrl: "https://new.example/my%20list-from-old-pod.txt",
          }),
          at("public/", "public-from-old-pod/"),
          at("same.txt", "same.txt", { already: true }),
        ],
        report: [
          reportItem("target-exists", `${sourceRoot}my%20list.txt`, "Different.", [
            "per-resource",
            "skip",
            "overwrite",
            "abort",
          ]),
          reportItem("target-exists", `${sourceRoot}public/`, "Moved.", ["acknowledge"], "moved"),
          reportItem("target-exists", `${sourceRoot}same.txt`, "Same.", ["acknowledge"], "already"),
        ],
      }}
      sourceRoot={sourceRoot}
      resolutions={{}}
      onChange={vi.fn()}
    />,
  );
  expect(screen.getByRole("radio", { name: /Keep both.*Suggested/ })).toBeVisible();
  expect(screen.getByText("Copied to a new folder of their own")).toBeVisible();
  fireEvent.click(screen.getByText("More about it"));
  expect(await screen.findByText(/Name of the copy: my list-from-old-pod\.txt/)).toBeVisible();
  for (const where of screen.getAllByText("Where (1)")) fireEvent.click(where);
  expect(await screen.findByText(/Name of the copy: public-from-old-pod\//)).toBeInTheDocument();
  expect(screen.getAllByText(/Name of the copy/)).toHaveLength(2);
});

it("distinguishes replacing an unchanged copy from filling an empty file and names the newer version", () => {
  show([
    {
      ...reportItem("target-exists", `${sourceRoot}photo.jpg`, "Previous copy.", [
        "overwrite",
        "per-resource",
        "skip",
      ]),
      unchangedCopy: true,
      dates: { source: "2026-12-14T10:00:00.000Z", target: "2026-12-25T10:00:00.000Z" },
    },
  ]);
  expect(screen.getByText(/hasn’t changed since your last move/)).toBeVisible();
  expect(screen.getByText(/new pod’s version is newer/)).toBeVisible();
  expect(screen.queryByText(/file in the new pod is empty/)).not.toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /Replace it/ })).toHaveAccessibleName(
    /stay as they are/,
  );
  expect(screen.getByText(/replace 1 file/i)).toBeVisible();
  expect([...document.querySelectorAll("time")].map((t) => t.dateTime)).toEqual([
    "2026-12-14T10:00:00.000Z",
    "2026-12-25T10:00:00.000Z",
  ]);
});
