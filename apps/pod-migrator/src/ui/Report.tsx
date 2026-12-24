// AUTHORED-BY Claude Opus 5.6
import { useState } from "react";
import type { MigrationPlan, OptionId, Resolutions } from "../App.js";
import { emptyFile, kindWords, optionWords, podPath, widerFolder } from "./report-words.js";

type Item = MigrationPlan["report"][number];
const PAGE = 100;

const grouped = (items: readonly Item[], key: (item: Item) => string) => [
  ...Map.groupBy(items, key).values(),
];
const isFolder = (item: Item) => item.kind === "target-exists" && item.resourceUrl.endsWith("/");
/** Items about the same thing that offer the same options are one question. */
const questionKey = (item: Item) =>
  JSON.stringify([
    ...[item.kind, item.recommended, item.options.map((option) => option.id), isFolder(item)],
    // Who gets access must never hide behind another group's name.
    ...[item.group?.url, item.group?.members, item.widerFolder],
  ]);

function places(items: readonly Item[], root: string): string {
  const paths = [...new Set(items.map((item) => podPath(item.resourceUrl, root)))];
  const shown = paths.slice(0, 3).join(", ");
  return paths.length > 3 ? `${shown} and ${(paths.length - 3).toLocaleString()} more` : shown;
}

/** The places one item for the whole pod is about. */
function Affected({ urls, root }: { urls: readonly string[]; root: string }) {
  return (
    <ul>
      {urls.slice(0, PAGE).map((url) => (
        <li key={url} className="report-path">
          {podPath(url, root)}
        </li>
      ))}
      {urls.length > PAGE && <li>and {(urls.length - PAGE).toLocaleString()} more</li>}
    </ul>
  );
}

/** Every item of a question. A pod can have thousands, so rows are made when they are asked for. */
function ItemList({
  label,
  items,
  root,
  resolutions,
  onChange,
}: {
  label: string;
  items: readonly Item[];
  root: string;
  resolutions: Resolutions;
  onChange?: (values: Resolutions) => void;
}) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{label}</summary>
      {open && (
        <ul className="report-list">
          {items.slice(0, limit).map((item, index) => {
            const path = podPath(item.resourceUrl, root);
            return (
              <li key={item.id}>
                <span className="report-path">{path}</span>
                <p className="muted">{item.explanation}</p>
                {item.affected && <Affected urls={item.affected} root={root} />}
                {item.sourceRuleTurtle && (
                  <details className="source-rule">
                    <summary>
                      View original permission rule{" "}
                      <span className="muted">(Turtle: a text format for linked data)</span>
                    </summary>
                    <pre>{item.sourceRuleTurtle}</pre>
                  </details>
                )}
                {onChange && (
                  <select
                    aria-label={`Choice ${index + 1}: ${path}`}
                    value={resolutions[item.id] ?? ""}
                    onChange={(event) =>
                      onChange({ ...resolutions, [item.id]: event.target.value as OptionId })
                    }
                  >
                    <option value="" disabled>
                      Choose…
                    </option>
                    {item.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {optionWords(item.kind, option.id, isFolder(item)).label}
                      </option>
                    ))}
                  </select>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open && items.length > limit && (
        <button type="button" className="text-button" onClick={() => setLimit(limit + PAGE)}>
          Show more ({(items.length - limit).toLocaleString()} left)
        </button>
      )}
    </details>
  );
}

function Question({
  items,
  root,
  resolutions,
  onChange,
}: {
  items: readonly [Item, ...Item[]];
  root: string;
  resolutions: Resolutions;
  onChange: (values: Resolutions) => void;
}) {
  const [first] = items;
  const { title } = kindWords[first.kind];
  const waiting = items.filter((item) => !resolutions[item.id]).length;
  const choices = new Set(items.map((item) => resolutions[item.id]));
  const where = places(items, root);
  return (
    <article className="report-item">
      <div className="report-where">
        <span className="report-path">{where}</span>
        {waiting > 0 && <span className="badge attention">Your choice needed</span>}
      </div>
      {first.group && (
        <p className="report-group-members">
          Group: {first.group.url}
          <br />
          {first.group.members
            ? `Members today: ${first.group.members.join(", ") || "none"}`
            : "Its members could not be read."}
        </p>
      )}
      {first.widerFolder && <p className="notice">{widerFolder}</p>}
      {first.kind === "target-exists" && first.recommended === "overwrite" && (
        <p className="notice">{emptyFile}</p>
      )}
      <fieldset className="report-options">
        <legend>
          {title}: {where}
        </legend>
        {first.options.map((option) => {
          const { label, effect } = optionWords(first.kind, option.id, isFolder(first));
          return (
            <label className="radio-option" key={option.id}>
              <input
                type="radio"
                name={`resolution-${first.id}`}
                value={option.id}
                checked={choices.size === 1 && choices.has(option.id)}
                onChange={() =>
                  onChange({
                    ...resolutions,
                    ...Object.fromEntries(items.map((item) => [item.id, option.id])),
                  })
                }
              />
              <span>
                <strong>{label}</strong>
                {option.id === first.recommended && option.id !== "abort" && (
                  <span className="recommended">Suggested</span>
                )}
                <small>{effect}</small>
              </span>
            </label>
          );
        })}
      </fieldset>
      {choices.size > 1 && waiting === 0 && (
        <p className="muted">You made different choices for these, listed below.</p>
      )}
      <ItemList
        label={
          items.length > 1 ? `Choose one by one (${items.length.toLocaleString()})` : "Details"
        }
        items={items}
        root={root}
        resolutions={resolutions}
        {...(items.length > 1 ? { onChange } : {})}
      />
    </article>
  );
}

export function PlanReport({
  plan,
  sourceRoot,
  resolutions,
  onChange,
  people = [],
}: {
  /** People whose access ends with the old service. */
  people?: readonly string[];
  plan: MigrationPlan;
  sourceRoot: string;
  resolutions: Resolutions;
  onChange: (values: Resolutions) => void;
}) {
  const questions = plan.report.filter((item) => item.severity === "needs-decision");
  const notes = plan.report.filter((item) => item.severity === "info");
  return (
    <div className="report-groups">
      {plan.targetSystem === "unknown" &&
        !plan.report.some((item) => item.kind === "resource-unreadable") && (
          <p className="notice" role="alert">
            The destination’s permission system or server type could not be confirmed, so this
            migration cannot run safely. Go back to options to reconnect or choose another target.
            For an ACP pod, ask your provider to expose the X-Powered-By response header through
            CORS.
          </p>
        )}
      {grouped(questions, (item) => item.kind).map((ofKind) => {
        const { kind } = ofKind[0] as Item;
        const { title, about } = kindWords[kind];
        return (
          <section key={kind} aria-label={title} className="report-group">
            <div className="group-heading">
              <h3>{title}</h3>
            </div>
            <p className="muted">{about}</p>
            {grouped(ofKind, questionKey).map((items) => (
              <Question
                key={(items[0] as Item).id}
                items={items as [Item, ...Item[]]}
                root={sourceRoot}
                resolutions={resolutions}
                onChange={onChange}
              />
            ))}
          </section>
        );
      })}
      {(notes.length > 0 || people.length > 0) && (
        <section aria-label="Good to know" className="report-group">
          <div className="group-heading">
            <h3>Good to know</h3>
          </div>
          {people.length > 0 && (
            <article className="report-item">
              <strong>Some people have accounts with your old service too</strong>
              <p className="muted">
                Their access is copied. It ends when their own accounts close, so share with their
                new accounts when they have them.
              </p>
              <details>
                <summary>People ({people.length.toLocaleString()})</summary>
                <ul>
                  {people.map((person) => (
                    <li key={person} className="report-path">
                      {person}
                    </li>
                  ))}
                </ul>
              </details>
            </article>
          )}
          {grouped(notes, (item) => item.kind).map((items) => {
            const { kind } = items[0] as Item;
            return (
              <article key={kind} className="report-item">
                <strong>{kindWords[kind].title}</strong>
                <p className="muted">{kindWords[kind].about}</p>
                <ItemList
                  label={`Where (${items
                    .reduce((sum, item) => sum + (item.affected?.length ?? 1), 0)
                    .toLocaleString()})`}
                  items={items}
                  root={sourceRoot}
                  resolutions={resolutions}
                />
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
