// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  excerptOf,
  fold,
  foldedHasWords,
  marksIn,
  matchesWords,
  queryWords,
} from "../src/apps/drive/lib/find/match";

const marked = (text: string, query: string) =>
  marksIn(text, queryWords(query)).map(([start, end]) => text.slice(start, end));

describe("the words of a search", () => {
  it("splits at spaces, folds case and accents, and drops repeats", () => {
    expect(queryWords("  Budget   RÉSUMÉ budget ")).toEqual(["budget", "resume"]);
  });
  it("keeps the words between quotation marks together, straight or curly", () => {
    expect(queryWords('"lease  Agreement" 2026')).toEqual(["lease agreement", "2026"]);
    expect(queryWords("“final draft”")).toEqual(["final draft"]);
  });
  it("copes with a quotation mark that isn't closed yet, and with nothing to look for", () => {
    expect(queryWords('"final draft')).toEqual(["final", "draft"]);
    for (const query of ["", "   ", '"', '""', '" "', "\u0301"])
      expect(queryWords(query), JSON.stringify(query)).toEqual([]);
  });
});

describe("matching", () => {
  it("finds every word, in any order, whatever the case and accents", () => {
    expect(matchesWords("Harbour budget 2026.xlsx", queryWords("budget harbour"))).toBe(true);
    expect(matchesWords("Résumé.docx", queryWords("resume"))).toBe(true);
    expect(matchesWords("resume.docx", queryWords("RÉSUMÉ"))).toBe(true);
    expect(matchesWords("Harbour budget.xlsx", queryWords("budget lease"))).toBe(false);
  });
  it("knows both forms of the Greek s", () => {
    expect(matchesWords("ΟΔΟΣ ΕΡΜΟΥ", queryWords("οδος"))).toBe(true);
    expect(marked("ΟΔΟΣ ΕΡΜΟΥ", "οδος")).toEqual(["ΟΔΟΣ"]);
  });
  it("needs a phrase in its own order", () => {
    expect(matchesWords("Lease agreement.pdf", queryWords('"lease agreement"'))).toBe(true);
    expect(matchesWords("Agreement on the lease.pdf", queryWords('"lease agreement"'))).toBe(false);
  });
  it("matches nothing without words", () => {
    expect(matchesWords("anything", [])).toBe(false);
    expect(foldedHasWords("anything", [])).toBe(false);
    expect(foldedHasWords(fold("Ångström"), ["angstrom"])).toBe(true);
  });
});

describe("marks", () => {
  it("marks each match in the original text, accents and all", () => {
    expect(marked("Résumé and re\u0301sume\u0301, resume", "resume")).toEqual([
      "Résumé",
      "re\u0301sume\u0301",
      "resume",
    ]);
  });
  it("joins matches that touch or overlap", () => {
    expect(marked("bananas", "anan nas")).toEqual(["ananas"]);
    expect(marked("abcabc", "abc")).toEqual(["abcabc"]);
    expect(marked("banana", "ban banana")).toEqual(["banana"]);
    expect(marked("banana", "ana banana")).toEqual(["banana"]);
  });
  it("marks the whole of a character that stands for several letters", () => {
    expect(marked("the ﬁle", "f")).toEqual(["ﬁ"]);
    expect(marked("the ﬁle", "file")).toEqual(["ﬁle"]);
  });
});

describe("the line shown for a match", () => {
  const words = queryWords("harbour");
  it("shows a short text whole, on one line", () => {
    const excerpt = excerptOf(" The\n old   harbour ", words);
    expect(excerpt.text).toBe("The old harbour");
    expect(excerpt.marks).toEqual([[8, 15]]);
  });
  it("starts and ends at whole words around the first match", () => {
    const text = `${"before ".repeat(50)}the harbour wall ${"after ".repeat(80)}`;
    const { text: shown, marks } = excerptOf(text, words);
    expect(shown).toMatch(/^…before .*the harbour wall after .*after…$/);
    expect(shown.length).toBeLessThanOrEqual(162);
    expect(marks.map(([start, end]) => shown.slice(start, end))).toEqual(["harbour"]);
  });
  it("starts at the match when what is before it has no spaces", () => {
    expect(excerptOf(`${"x".repeat(300)}harbour`, words).text).toBe("…harbour");
  });
  it("cuts a very long word, and never half a character", () => {
    const { text } = excerptOf(`harbour${"😀".repeat(200)}`, words, 160);
    expect(text.isWellFormed()).toBe(true);
    expect(text.startsWith("harbour😀")).toBe(true);
    expect(text.endsWith("…")).toBe(true);
  });
  it("finds the place when folding changes lengths before it", () => {
    const { text } = excerptOf(`${"ﬁ ﬂ ".repeat(200)}harbour`, words);
    expect(text).toContain("harbour");
  });
  it("shows the first of several words, and the start of a text without any", () => {
    expect(
      excerptOf(`${"x ".repeat(100)}wall ${"y ".repeat(100)}harbour`, queryWords("harbour wall"))
        .text,
    ).toContain("wall");
    expect(excerptOf("Nothing here", words)).toEqual({ text: "Nothing here", marks: [] });
  });
});
