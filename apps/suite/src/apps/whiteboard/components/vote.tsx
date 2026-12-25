// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Bounds, elementBounds, type Scene } from "@jeswr/excalidraw-scene";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { Minus, Vote, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { Viewport } from "../lib/viewport";
import {
  type BoardRound,
  choicesOf,
  closeRound,
  giveVote,
  MAX_TOPIC,
  resultOf,
  roundsOf,
  takeVote,
  votesBy,
} from "../lib/votes";
import { nameOfShape } from "./scene-layer";

const EACH = [1, 2, 3, 5, 8, 10];
const countOf = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
/** What a shape is called on a button, which a long note must not fill. */
const shortNameOf = (scene: Scene, id: string) => {
  const e = scene.elements.find((other) => other.id === id);
  const name = e ? nameOfShape(scene, e).replace(/\s+/g, " ") : "shape";
  return name.length > 70 ? `${name.slice(0, 69).trimEnd()}…` : name;
};

export function StartVote({
  scene,
  selected,
  onStart,
  onClose,
}: {
  scene: Scene;
  selected: readonly string[];
  onStart: (vote: { topic: string; each: number; on?: string[] }) => void;
  onClose: () => void;
}) {
  const notes = choicesOf(scene).length;
  const chosen = choicesOf(scene, selected);
  const [topic, setTopic] = useState("");
  const [each, setEach] = useState(3);
  const [onNotes, setOnNotes] = useState(chosen.length < 2);
  const enough = onNotes ? notes > 1 : chosen.length > 1;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby="wb-vote-about">
        <DialogTitle>Start a vote</DialogTitle>
        <form
          className="wb-name-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!enough) return;
            onStart({ topic, each, ...(onNotes ? {} : { on: chosen }) });
          }}
        >
          <p id="wb-vote-about">
            Everyone who can draw on this board can vote. The count is shown to all when the vote
            ends.
          </p>
          <label htmlFor="wb-vote-topic">Question</label>
          <Input
            id="wb-vote-topic"
            value={topic}
            maxLength={MAX_TOPIC}
            placeholder="Which should we do first?"
            autoFocus
            onChange={(event) => setTopic(event.target.value)}
          />
          <label htmlFor="wb-vote-each">Votes for each person</label>
          <select
            id="wb-vote-each"
            className="wb-vote-each"
            value={each}
            onChange={(event) => setEach(Number(event.target.value))}
          >
            {EACH.map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
          <fieldset className="wb-vote-on">
            <legend>Vote on</legend>
            <label>
              <input
                type="radio"
                name="wb-vote-on"
                checked={onNotes}
                onChange={() => setOnNotes(true)}
              />
              All sticky notes ({notes})
            </label>
            <label>
              <input
                type="radio"
                name="wb-vote-on"
                checked={!onNotes}
                disabled={chosen.length < 2}
                onChange={() => setOnNotes(false)}
              />
              What is selected ({chosen.length})
            </label>
          </fieldset>
          {!enough && (
            <p role="status">
              A vote needs at least two things to choose from. Add sticky notes, or select the
              shapes to vote on first.
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!enough}>
              Start the vote
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The vote going on, or the result of one, with a mark on each thing that can be voted for. */
export function BoardVotes({
  scene,
  view,
  size,
  me,
  owner,
  shown,
  onShown,
  onChange,
  onArrange,
  onRemove,
  onGoTo,
}: {
  scene: Scene;
  view: Viewport;
  size: { width: number; height: number };
  /** Who is voting, when they may. */
  me: string | undefined;
  owner: boolean;
  /** The vote whose result is on show. */
  shown: string | null;
  onShown: (id: string | null) => void;
  onChange: (make: (scene: Scene) => Scene) => boolean;
  onArrange: (round: BoardRound) => void;
  onRemove: (round: BoardRound) => void;
  onGoTo: (shape: string) => void;
}) {
  const rounds = roundsOf(scene);
  const open = rounds.find(({ closed }) => !closed);
  const round = open ?? rounds.find(({ id }) => id === shown);
  // Everyone who has the board open sees the result when a vote ends, whoever ended it.
  const going = useRef(open?.id);
  useEffect(() => {
    const ended = going.current;
    going.current = open?.id;
    if (ended && ended !== open?.id && rounds.some(({ id }) => id === ended)) onShown(ended);
  }, [open?.id, rounds, onShown]);
  if (!round) return null;
  const mine = me ? votesBy(round, me) : [];
  const left = round.each - mine.length;
  const voters = new Set(round.votes.map(({ by }) => by)).size;
  const result = resultOf(scene, round);
  const byId = new Map(scene.elements.map((e) => [e.id, e]));
  const placeOf = (box: Bounds) => ({
    left: (box.x + box.width) * view.zoom + view.x,
    top: (box.y + box.height) * view.zoom + view.y,
  });
  const inView = ({ left: x, top: y }: { left: number; top: number }) =>
    x > 0 && y > 0 && x < size.width + 40 && y < size.height + 40;
  const best = result[0]?.votes ?? 0;
  const keys = (event: KeyboardEvent) => {
    // Enter and the letters are for these buttons here, not the board's tools.
    if (event.key !== "Tab") event.stopPropagation();
  };
  const ends = me !== undefined && (owner || me === round.by);
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the board's keys from the buttons in it. */}
      <div className="wb-pins" onKeyDown={keys}>
        {/* In the order of the board while it goes on: most votes first would give the count away. */}
        {(open ? choicesOf(scene, round.on).map((shape) => ({ shape, votes: 0 })) : result).map(
          ({ shape, votes }) => {
            const e = byId.get(shape);
            const place = e && placeOf(elementBounds(e));
            if (!place || !inView(place)) return null;
            const name = shortNameOf(scene, shape);
            const own = mine.filter((vote) => vote.shape === shape).length;
            if (!open)
              return (
                votes > 0 && (
                  <span
                    key={shape}
                    className="wb-votes"
                    style={place}
                    data-best={votes === best ? "" : undefined}
                    aria-hidden="true"
                  >
                    {votes}
                  </span>
                )
              );
            return (
              me && (
                <span
                  key={shape}
                  className="wb-votes"
                  style={place}
                  data-mine={own ? "" : undefined}
                >
                  {own > 0 && (
                    <button
                      type="button"
                      aria-label={`Take back a vote for ${name}`}
                      onClick={({ currentTarget }) => {
                        // This button goes with the last vote for it.
                        if (own === 1) (currentTarget.nextElementSibling as HTMLElement)?.focus();
                        onChange((now) => takeVote(now, round.id, shape, me));
                      }}
                    >
                      <Minus size={14} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Vote for ${name}${own ? `, ${countOf(own, "vote")} from you` : ""}`}
                    // Not `disabled`, which would drop the focus after the last vote.
                    aria-disabled={left < 1}
                    onClick={() =>
                      left > 0 && onChange((now) => giveVote(now, round.id, shape, me))
                    }
                  >
                    {own || <Vote size={15} aria-hidden="true" />}
                  </button>
                </span>
              )
            );
          },
        )}
      </div>
      <section className="wb-vote" aria-label={open ? "Vote" : "Vote result"} onKeyDown={keys}>
        <header>
          <h2>{round.topic || (open ? "Vote" : "Result of the vote")}</h2>
          <span className="wb-space" />
          {open
            ? ends && (
                <Button
                  size="sm"
                  onClick={() => {
                    onChange((now) => closeRound(now, round.id));
                    onShown(round.id);
                  }}
                >
                  End the vote
                </Button>
              )
            : null}
          {!open && (
            <IconButton label="Close the result" variant="ghost" onClick={() => onShown(null)}>
              <X size={17} aria-hidden="true" />
            </IconButton>
          )}
        </header>
        {open ? (
          <p role="status">
            {me
              ? `${left ? `You have ${left} of ${countOf(round.each, "vote")} left.` : "You have used all your votes."} `
              : "People who can draw on this board are voting. "}
            {voters > 0 && `${countOf(voters, "person has", "people have")} voted.`}
          </p>
        ) : (
          <>
            <p role="status">
              {round.votes.length
                ? `${countOf(round.votes.length, "vote")} from ${countOf(voters, "person", "people")}.`
                : "Nobody voted."}
            </p>
            {best > 0 && (
              <ol>
                {result
                  .filter(({ votes }) => votes > 0)
                  .map(({ shape, votes }) => (
                    <li key={shape}>
                      <button type="button" onClick={() => onGoTo(shape)}>
                        <span>{shortNameOf(scene, shape)}</span>
                        <strong>{countOf(votes, "vote")}</strong>
                      </button>
                    </li>
                  ))}
              </ol>
            )}
            {me && (
              <footer>
                {best > 0 && (
                  <Button size="sm" variant="outline" onClick={() => onArrange(round)}>
                    Arrange by votes
                  </Button>
                )}
                {ends && (
                  <Button size="sm" variant="ghost" onClick={() => onRemove(round)}>
                    Delete the vote
                  </Button>
                )}
              </footer>
            )}
          </>
        )}
      </section>
    </>
  );
}
