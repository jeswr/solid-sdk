// AUTHORED-BY Claude Opus 5.6
"use client";
import { type BuiltinTemplate, builtinsForApp } from "@jeswr/suite-templates";
import { Button } from "@jeswr/suite-ui";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { toastFailure } from "@/lib/load-failure";
import type { PodSession } from "@/lib/session/pod-session";

const KEY = "suite.docs.templates";
/** Shown until somebody folds them away, except on a phone, where the documents come first. */
function shownAtFirst(): boolean {
  try {
    const kept = localStorage.getItem(KEY);
    if (kept) return kept === "shown";
  } catch {
    /* Without storage the choice lasts as long as the page. */
  }
  return !window.matchMedia?.("(max-width: 767px)").matches;
}

/** The top of the page a template makes, drawn small. */
function Sheet({ markdown }: { markdown: string }) {
  const lines = markdown
    .split("\n")
    .filter((line) => line && !/^\|[ |-]+\|$/.test(line))
    .slice(0, 22);
  return (
    <span className="docs-template-sheet" aria-hidden="true">
      {lines.map((line, index) => {
        const key = `${index}-${line}`;
        const words = line.replaceAll("**", "");
        const heading = /^(#+) (.*)/.exec(words);
        if (heading)
          return (
            <b key={key} data-level={heading[1]?.length}>
              {heading[2]}
            </b>
          );
        if (words.startsWith("|"))
          return (
            <span key={key} className="docs-template-cells">
              {words
                .slice(1, -1)
                .split("|")
                .map((cell, column) => (
                  <i key={`${column.toString()}-${cell}`}>{cell.trim()}</i>
                ))}
            </span>
          );
        return (
          <span key={key} data-item={/^(- |\d+\. )/.test(words) || undefined}>
            {words.replace(/^- \[ \] /, "☐ ").replace(/^- /, "• ")}
          </span>
        );
      })}
    </span>
  );
}

export function TemplateRow({ session }: { session: PodSession }) {
  const id = useId();
  const router = useRouter();
  const [shown, setShown] = useState(shownAtFirst);
  const [making, setMaking] = useState<string>();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const make = async (template: BuiltinTemplate) => {
    if (making) return;
    setMaking(template.name);
    try {
      // The document editor comes with it, so it loads only when it is used.
      const { createFromTemplate } = await import("@/lib/templates/create");
      const href = await createFromTemplate(session, template);
      if (here.current) router.push(href);
    } catch (error) {
      if (!here.current) return;
      toastFailure(error, `We couldn't make the ${template.name} document. Please try again.`);
      setMaking(undefined);
    }
  };
  const fold = () => {
    setShown(!shown);
    try {
      localStorage.setItem(KEY, shown ? "hidden" : "shown");
    } catch {
      /* As above. */
    }
  };
  const Chevron = shown ? ChevronDown : ChevronRight;
  return (
    <section className="docs-templates" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        <Button variant="ghost" size="sm" aria-expanded={shown} onClick={fold}>
          <Chevron className="suite-rtl-mirror" aria-hidden="true" />
          Start from a template
        </Button>
      </h2>
      <span role="status" className="su-sr-only">
        {making && `Making a ${making} document…`}
      </span>
      {shown && (
        <ul>
          <li>
            <Link href="/docs/new">
              <span className="docs-template-sheet docs-template-blank" aria-hidden="true">
                <Plus />
              </span>
              Blank document
            </Link>
          </li>
          {builtinsForApp("docs").map((template) => (
            <li key={template.id}>
              <button
                type="button"
                title={template.description}
                aria-disabled={!!making}
                aria-busy={making === template.name}
                onClick={() => void make(template)}
              >
                <Sheet
                  markdown={template.content.format === "markdown" ? template.content.markdown : ""}
                />
                {template.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
