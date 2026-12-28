// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { useState } from "react";
import type { MigrationPlan, OptionId, Resolutions } from "../App.js";
import { groupBy } from "../group-by.js";
import { files, staysBehind } from "./leaving.js";
import {
  copyName,
  emptyFile,
  fillEmpty,
  kindWords,
  noteWords,
  optionWords,
  podPath,
  widerFolder,
  widerTop,
} from "./report-words.js";

type Item = MigrationPlan["report"][number] & { prior?: OptionId };
const PAGE = 100;

const grouped = (items: readonly Item[], key: (item: Item) => string) => [
  ...groupBy(items, key).values(),
];
const isFolder = (item: Item) => item.kind === "target-exists" && item.resourceUrl.endsWith("/");
/** Items about the same thing that offer the same options are one question. */
const questionKey = (item: Item) =>
  JSON.stringify([
    ...[item.kind, item.recommended, item.options.map((option) => option.id), isFolder(item)],
    // Who gets access must never hide behind another group's name.
    ...[item.group?.url, item.group?.members],
    item.unchangedCopy,
    item.prior,
  ]);

function Dates({ item }: { item: Item }) {
  if (!item.dates) return null;
  const { source, target } = item.dates;
  const when = (date?: string) =>
    date ? <time dateTime={date}>{new Date(date).toLocaleString()}</time> : "date unknown";
  return (
    <p className="muted">
      Old pod · {when(source)}
      <br />
      New pod · {when(target)}
      {source && target && source !== target && (
        <>
          <br />
          The {source > target ? "old" : "new"} pod’s version is newer.
        </>
      )}
    </p>
  );
}

function places(items: readonly Item[], root: string): string {
  const urls = items.flatMap((item) => item.affected ?? [item.resourceUrl]);
  const paths = [...new Set(urls.map((url) => podPath(url, root)))];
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

/** The name an item gets in the new pod when it is not the one it has in the old pod. */
function newName({ resources }: MigrationPlan, item: Item): string | undefined {
  if (item.resourceUrl.endsWith("/") && !/:(?:moved|renamed)$/.test(item.id)) return undefined;
  const found = resources.find((resource) => resource.sourceUrl === item.resourceUrl);
  return found && copyName(found.sourceUrl, found.besideUrl ?? found.targetUrl);
}

/** Every item of a question. A pod can have thousands, so rows are made when they are asked for. */
function ItemList({
  label,
  items,
  plan,
  root,
  resolutions,
  onChange,
}: {
  label: string;
  plan: MigrationPlan;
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
            const renamed = ["target-exists", "name-conflict"].includes(item.kind)
              ? newName(plan, item)
              : undefined;
            return (
              <li key={item.id}>
                {!item.affected && <span className="report-path">{path}</span>}
                {items.length > 1 && <Dates item={item} />}
                {renamed && <p className="muted">Name of the copy: {renamed}</p>}
                {item.affected && <Affected urls={item.affected} root={root} />}
                <details className="source-rule">
                  <summary>Details</summary>
                  <p className="muted">{item.explanation}</p>
                  {item.sourceRuleTurtle && <pre>{item.sourceRuleTurtle}</pre>}
                </details>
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
  plan,
  root,
  resolutions,
  onChange,
}: {
  items: readonly [Item, ...Item[]];
  plan: MigrationPlan;
  root: string;
  resolutions: Resolutions;
  onChange: (values: Resolutions) => void;
}) {
  const [first] = items;
  const { title } = kindWords[first.kind];
  const waiting = items.filter((item) => !resolutions[item.id]).length;
  const choices = new Set(items.map((item) => resolutions[item.id]));
  const where = places(items, root);
  const wider = items.filter((item) => item.widerFolder);
  return (
    <article className="report-item">
      <div className="report-where">
        <span className="report-path">{where}</span>
        {waiting > 0 && <span className="badge attention">Your choice needed</span>}
      </div>
      {first.prior && (
        <p className="muted">
          Last time you chose “{optionWords(first.kind, first.prior, isFolder(first)).label}”. Check
          this choice again.
        </p>
      )}
      {first.group && (
        <p className="report-group-members">
          Group: {first.group.url}
          <br />
          {first.group.members
            ? `Members today: ${first.group.members.join(", ") || "none"}`
            : "Its members could not be read."}
        </p>
      )}
      {wider.length > 0 && (
        <p className="notice">
          {first.kind === "protected-target" ? widerTop : widerFolder(places(wider, root))}
        </p>
      )}
      {first.kind === "target-exists" && first.recommended === "overwrite" && (
        <p className="notice">
          {first.unchangedCopy
            ? items.length === 1
              ? "This copy hasn’t changed since your last move."
              : "These copies haven’t changed since your last move."
            : emptyFile}
        </p>
      )}
      {items.length === 1 ? (
        <Dates item={first} />
      ) : (
        first.dates && (
          <p className="muted">See the dates for each file under “Choose one by one”.</p>
        )
      )}
      <fieldset className="report-options">
        <legend>
          {title}: {where}
        </legend>
        {first.options.map((option) => {
          const { label, effect } = optionWords(first.kind, option.id, isFolder(first));
          const fills =
            option.id === "overwrite" && option.id === first.recommended && !first.unchangedCopy;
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
                <small>{fills ? fillEmpty : effect}</small>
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
          items.length > 1
            ? `Choose one by one (${items.length.toLocaleString()})`
            : "More about it"
        }
        items={items}
        plan={plan}
        root={root}
        resolutions={resolutions}
        {...(items.length > 1 ? { onChange } : {})}
      />
    </article>
  );
}

/** One click for whoever trusts the suggestions, with what following them means. */
function Suggestions({
  plan,
  open,
  root,
  resolutions,
  onChange,
  leftOut,
  targetRoot,
}: {
  plan: MigrationPlan;
  /** Questions without an answer that have a suggestion. */
  open: readonly Item[];
  root: string;
  resolutions: Resolutions;
  onChange: (values: Resolutions) => void;
  leftOut: readonly string[];
  targetRoot: string;
}) {
  const followed = {
    ...resolutions,
    ...Object.fromEntries(open.map((item) => [item.id, item.recommended])),
  };
  const behind = staysBehind(plan, followed, leftOut, targetRoot);
  const replacements = open.filter((item) => item.recommended === "overwrite");
  return (
    <section className="notice suggestions" aria-label="Suggested answers">
      <p>
        <strong>We suggest an answer for each question below.</strong>{" "}
        {behind.length === 0
          ? "With them, all your files are in the new pod, and no file is open to more people than it was."
          : `With them, ${files(behind.length)} will not be copied: ${behind
              .slice(0, 3)
              .map((url) => podPath(url, root))
              .join(
                ", ",
              )}${behind.length > 3 ? ` and ${(behind.length - 3).toLocaleString()} more` : ""}. No file is open to more people than it was.`}{" "}
        You can still change each answer.
      </p>
      {replacements.length > 0 && (
        <p>
          <strong>These suggestions replace {files(replacements.length)} in your new pod.</strong>{" "}
          {places(replacements, root)}
        </p>
      )}
      <button type="button" className="primary" onClick={() => onChange(followed)}>
        Use all suggestions
      </button>
    </section>
  );
}

export function PlanReport({
  plan,
  priorAnswers,
  sourceRoot,
  targetRoot = "",
  leftOut = [],
  resolutions,
  onChange,
  people = [],
}: {
  priorAnswers?: Resolutions;
  targetRoot?: string;
  /** What the person left out before the questions. */
  leftOut?: readonly string[];
  /** People whose access ends with the old service. */
  people?: readonly string[];
  plan: MigrationPlan;
  sourceRoot: string;
  resolutions: Resolutions;
  onChange: (values: Resolutions) => void;
}) {
  const questions = plan.report
    .filter((item) => item.severity === "needs-decision")
    .map((item) => ({ ...item, prior: priorAnswers?.[item.id] }));
  const notes = plan.report.filter((item) => item.severity === "info");
  const open = questions.filter((item) => !resolutions[item.id] && item.recommended !== "abort");
  return (
    <div className="report-groups">
      {plan.targetSystem === "unknown" &&
        !plan.report.some((item) => item.kind === "resource-unreadable") && (
          <p className="notice" role="alert">
            This app could not find out how the new pod protects its files, so it can’t move
            anything there safely. Go back and choose another pod.
          </p>
        )}
      {open.length > 0 && !questions.some((item) => item.recommended === "abort") && (
        <Suggestions
          {...{ plan, open, resolutions, onChange, leftOut, targetRoot }}
          root={sourceRoot}
        />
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
                plan={plan}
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
                Their access is copied. It ends if their own accounts close, so share with their new
                accounts when they have them.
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
          {grouped(notes, (item) => noteWords(item).title).map((items) => {
            const { title, about } = noteWords(items[0] as Item);
            return (
              <article key={title} className="report-item">
                <strong>{title}</strong>
                <p className="muted">{about}</p>
                <ItemList
                  label={`Where (${items
                    .reduce((sum, item) => sum + (item.affected?.length ?? 1), 0)
                    .toLocaleString()})`}
                  items={items}
                  plan={plan}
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
