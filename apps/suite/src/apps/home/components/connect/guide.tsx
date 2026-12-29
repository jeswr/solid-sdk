// AUTHORED-BY Claude Opus 5.6
import { type ExportGuide, exportGuideFor } from "@jeswr/pod-connectors";
import type { ConnectorEntry } from "../../lib/connect/catalogue";

const isLink = (guide: ExportGuide) => guide.requestUrl !== undefined;

/** How to get the file from the service, before the place to add it. */
export function GuideSteps({ entry }: { entry: ConnectorEntry }) {
  const guide = exportGuideFor(entry.id);
  if (!guide) return null;
  return (
    <div className="hm-connect-guide">
      <ol>
        {guide.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {isLink(guide) && (
        <a
          className="hm-connect-button hm-connect-secondary"
          href={guide.requestUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open {entry.name}
          <span className="hm-connect-sr-only"> in a new tab</span>
        </a>
      )}
      <p>{guide.wait}</p>
      {guide.note && <p>{guide.note}</p>}
      {guide.later && <p>{guide.later}</p>}
      {guide.variants?.map((variant) => (
        <details key={variant.name}>
          <summary>Steps for {variant.name}</summary>
          <ol>
            {variant.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </details>
      ))}
    </div>
  );
}
export const chooseFileHint = (id: string): string | undefined => exportGuideFor(id)?.chooseFile;
