// AUTHORED-BY Claude Opus 5.6
"use client";
import type { PodAnswer, PodItem } from "@jeswr/pod-ask";
import { AppGlyph, Button, IconButton, suiteApps, toast } from "@jeswr/suite-ui";
import { Bot, Copy, CornerDownRight, SearchX } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { answerBlocks } from "../lib/answer-blocks";
import { driveHref } from "../lib/items/source";
import { type Clock, sourceLine } from "../lib/source-line";
import type { AskState } from "../state/controller";

/** Display names come from the suite registry; CSS capitalisation is invisible to assistive tech. */
export const appOf = (slug: string) => suiteApps.find((app) => app.slug === slug);
const appName = (slug: string) => appOf(slug)?.name ?? slug;
const FEW = 5;
/** An answer that was not looked up: other words may get one. "You have no trips in May" stands. */
const UNREAD = /^(?:I couldn't find an answer|I didn't understand|Nothing in your pod mentions)/u;

function Source({
  item,
  clock,
  number,
  times,
}: {
  item: PodItem;
  clock: Clock;
  number?: number;
  times: PodAnswer["times"];
}) {
  const app = appOf(item.app);
  const line = sourceLine(item, clock, times?.[item.url]);
  return (
    <li>
      <Link className="ask-source" href={item.href ?? driveHref(item.url)} prefetch={false}>
        {app && <AppGlyph app={app.slug} />}
        <span className="ask-source-words">
          <span className="ask-source-title">
            {number !== undefined && <span className="ask-number">{number}</span>}
            {item.title}
          </span>
          {line && <span className="ask-source-line">{line}</span>}
        </span>
        <span className="ask-source-app">{appName(item.app)}</span>
      </Link>
    </li>
  );
}

function Sources({
  items,
  clock,
  numbered,
  times,
}: {
  items: readonly PodItem[];
  clock: Clock;
  times: PodAnswer["times"];
  numbered: boolean;
}) {
  const [all, setAll] = useState(false);
  const heading = useId();
  const shown = all || items.length <= FEW + 1 ? items : items.slice(0, FEW);
  return (
    <section className="ask-sources" aria-labelledby={heading}>
      <h2 id={heading}>
        {items.length === 1 ? "From this item" : `From these ${items.length} items`}
      </h2>
      <ol>
        {shown.map((item, index) => (
          <Source
            key={item.url}
            item={item}
            clock={clock}
            times={times}
            {...(numbered ? { number: index + 1 } : {})}
          />
        ))}
      </ol>
      {shown.length < items.length && (
        <Button variant="ghost" onClick={() => setAll(true)}>
          Show all {items.length}
        </Button>
      )}
    </section>
  );
}

/** Limits an answer to one app, when it came from several and there is something to narrow. */
function AppFilter({ state, onScope }: { state: AskState; onScope: (app?: string) => void }) {
  const { apps, scope, answer } = state;
  if (!scope && (apps.length < 2 || (answer?.sources.length ?? 0) < 4)) return null;
  return (
    <fieldset className="ask-scopes">
      <legend className="ask-sr">Answer from</legend>
      <Button
        size="sm"
        variant={scope ? "ghost" : "secondary"}
        aria-pressed={!scope}
        onClick={() => onScope()}
      >
        All apps
      </Button>
      {apps.map((slug) => {
        const app = appOf(slug);
        return (
          <Button
            key={slug}
            size="sm"
            variant={scope === slug ? "secondary" : "ghost"}
            aria-pressed={scope === slug}
            onClick={() => onScope(slug)}
          >
            {app && <AppGlyph app={app.slug} />}
            {appName(slug)}
          </Button>
        );
      })}
    </fieldset>
  );
}

function Written({ state }: { state: AskState }) {
  return (
    <div className="ask-text">
      {state.written?.sentences.map((sentence, index) => (
        <p
          // biome-ignore lint/suspicious/noArrayIndexKey: an answer never reorders, and its sentences can repeat
          key={`${index}:${sentence.text}`}
          className={sentence.unsupported ? "ask-unsupported" : undefined}
        >
          {sentence.text}
          {sentence.citations.map(({ number }) => (
            <sup key={number} className="ask-citation">
              <span className="ask-sr">Source </span>
              {number}
            </sup>
          ))}
          {(sentence.unsupported || sentence.invalidCitations.length > 0) && (
            <span className="ask-warning">No source for this</span>
          )}
        </p>
      ))}
    </div>
  );
}

export function AskAnswer({
  state,
  clock,
  repeated,
  onAsk,
  onScope,
}: {
  state: AskState;
  clock: Clock;
  /** The question box still says what was asked, so only a screen reader needs it again. */
  repeated: boolean;
  onAsk: (question: string) => void;
  onScope: (app?: string) => void;
}) {
  const { answer, written, question, scope, sent } = state;
  if (!answer) return null;
  const byModel = written !== null && !written.notFound;
  const missing = answer.kind === "not-found" && !byModel;
  // "Add milk to my list": the app that does it, when the answer names one.
  const doer = byModel || !answer.open ? undefined : appOf(answer.open);
  const sources = byModel ? sent : answer.sources;
  const next = answer.followUps?.length
    ? answer.followUps
    : missing
      ? state.examples.slice(0, 3)
      : [];
  return (
    <>
      <section className="ask-answer" aria-label="Answer">
        <p className={repeated && !answer.asked ? "ask-asked ask-sr" : "ask-asked"}>
          {answer.asked ?? question}
        </p>
        {byModel ? (
          <Written state={state} />
        ) : (
          <div className="ask-text" data-long={answer.text.length > 180 || undefined}>
            {answerBlocks(answer.text).map((block, index) =>
              "items" in block ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: an answer never reorders, and its parts can repeat
                <div key={index} className="ask-list">
                  <p>{block.lead}</p>
                  <ul>
                    {block.items.map((item, at) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: as above
                      <li key={at}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: as above
                <p key={index}>
                  {index === 0 && missing && !doer && <SearchX size={22} aria-hidden="true" />}
                  {block.text}
                </p>
              ),
            )}
          </div>
        )}
        {doer && (
          <Button asChild variant="outline" className="ask-open">
            <Link href={doer.basePath} prefetch={false}>
              <AppGlyph app={doer.slug} />
              Open {doer.name}
            </Link>
          </Button>
        )}
        {missing && !doer && (scope || UNREAD.test(answer.text)) && (
          <p className="ask-muted">
            {scope
              ? `Only ${appName(scope)} was searched. Try all apps, or other words.`
              : "Try a name, a date or a different word. Files that Ask can't read, such as PDFs and pictures, are not searched."}
          </p>
        )}
        {state.reading?.limited && (
          <p className="ask-muted">
            Some of your files couldn't be read, so this may not be complete.
          </p>
        )}
        {byModel && (
          <p className="ask-muted">Written by an AI model. Check it against the sources.</p>
        )}
        {written?.notFound && (
          <p className="ask-muted">The AI model found no better answer in your pod.</p>
        )}
        <div className="ask-about">
          {!byModel && answer.understood && (
            <p className="ask-understood">
              Understood as: <span>{answer.understood}</span>
            </p>
          )}
          {!missing && (
            <IconButton
              variant="ghost"
              label="Copy the answer"
              onClick={() =>
                void navigator.clipboard
                  .writeText(
                    byModel
                      ? (written?.sentences.map(({ text }) => text).join(" ") ?? "")
                      : answer.text,
                  )
                  .then(
                    () => toast.success("Answer copied"),
                    () => toast.error("The answer couldn't be copied. Select it and copy it."),
                  )
              }
            >
              <Copy size={16} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </section>
      <AppFilter state={state} onScope={onScope} />
      {sources.length > 0 && (
        <Sources
          key={`${question}\n${scope ?? ""}`}
          items={sources}
          clock={clock}
          times={answer.times}
          numbered={byModel}
        />
      )}
      <section className="ask-next" aria-label="Ask next">
        {next.map((option) => (
          <Button key={option} variant="outline" onClick={() => onAsk(option)}>
            <CornerDownRight size={16} aria-hidden="true" />
            {option}
          </Button>
        ))}
        {/* After the #, so that the question is in the page's address and never in a request. */}
        <a
          className="ask-agent"
          href={`/agent/chat#q=${encodeURIComponent(answer.asked ?? question)}`}
        >
          <Bot size={16} aria-hidden="true" />
          Ask your agent instead
        </a>
        <p className="ask-agent-note">
          Only your question opens in Chat. You choose whether to send it.
        </p>
      </section>
    </>
  );
}
