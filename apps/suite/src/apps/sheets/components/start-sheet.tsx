// AUTHORED-BY Claude Opus 5.6
"use client";
import { BUILTIN_TEMPLATES, type BuiltinTemplate } from "@jeswr/suite-templates";
import { toast } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import "./start-sheet.css";

const TEMPLATES = BUILTIN_TEMPLATES.filter(({ app }) => app === "sheets");

/** A blank spreadsheet or a ready-made one, at the top of the list. */
export function StartSheet({ onApproach }: { onApproach: () => void }) {
  const router = useRouter();
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const [making, setMaking] = useState<string>();
  const start = async (template: BuiltinTemplate) => {
    if (!session || making) return;
    setMaking(template.id);
    try {
      const { createFromTemplate } = await import("@/lib/templates/create");
      router.push(await createFromTemplate(session, template));
      // The tile stays busy until the spreadsheet replaces this page.
    } catch {
      setMaking(undefined);
      toast.error("Couldn't make this spreadsheet. Check your connection and try again.");
    }
  };
  return (
    <section
      className="sht-start"
      aria-labelledby="sht-start-title"
      onPointerEnter={onApproach}
      onFocus={onApproach}
    >
      <h2 id="sht-start-title">Start a new spreadsheet</h2>
      <ul>
        <li>
          <Link href="/sheets/new">
            <span className="sht-start-picture" data-blank aria-hidden="true">
              <Plus size={32} />
            </span>
            Blank spreadsheet
          </Link>
        </li>
        {TEMPLATES.map((template) => (
          <li key={template.id}>
            <button
              type="button"
              title={template.description}
              aria-disabled={!session || making !== undefined || undefined}
              aria-busy={making === template.id || undefined}
              onClick={() => void start(template)}
            >
              <span className="sht-start-picture" aria-hidden="true">
                <Picture template={template} />
              </span>
              {template.name}
            </button>
          </li>
        ))}
      </ul>
      <p role="status" className="sr-only">
        {making && "Making your spreadsheet…"}
      </p>
    </section>
  );
}

/** The first cells of a template, drawn small. */
function Picture({ template }: { template: BuiltinTemplate }) {
  const rows = template.previewText.split("\n").map((line) => line.split(" · "));
  const head = rows.findIndex((row) => row.length === Math.max(...rows.map((r) => r.length)));
  return (
    <span className="sht-start-sheet">
      <b>{template.name}</b>
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed picture
        <span key={index} data-head={index === head || undefined}>
          {row.slice(0, 3).map((cell, column) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed picture
            <i key={column}>{cell}</i>
          ))}
        </span>
      ))}
    </span>
  );
}
