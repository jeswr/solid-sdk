// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import {
  appendMessage,
  appendVote,
  ChatNode,
  checkedPoll,
  closePoll,
  countVotes,
  dayUrl,
  editMessage,
  memberDocument,
  messageSubject,
  NS,
  type Poll,
  type PollInput,
  parseChat,
  pollText,
  readMessages,
  readPoll,
  readReactions,
  readVotes,
  serializeChat,
  tombstoneMessage,
  type VoteInput,
} from "../../src/apps/chat/lib/model";

const room = "https://alice.example/pod/chat/rooms/team/";
const alice = "https://alice.example/profile#me";
const bob = "https://bob.example/profile#me";
const at = new Date("2026-11-01T11:00:00Z");
const later = (seconds: number) => new Date(at.getTime() + seconds * 1000);
const message = messageSubject(room, at, "m1");
const day = dayUrl(room, at);
const lunch: PollInput = {
  question: "Lunch?",
  answers: ["Pizza", "Soup", "Rice"],
  multiple: false,
};
const answer = (index: number) => `${message}-answer-${index}`;
const asked = (poll: PollInput = lunch) =>
  appendMessage(new Store(), room, { id: "m1", author: alice, content: pollText(poll), at, poll });
const pollOf = (dataset: Store) => readPoll(dataset, message) as Poll;
const polls = (dataset: Store) => new Map([[message, pollOf(dataset)]]);
const vote = (dataset: Store, id: string, answers: string[], more: Partial<VoteInput> = {}) => {
  const delta = appendVote(dataset, room, { id, message, actor: bob, answers, at, ...more });
  return delta ? new Store([...dataset, ...delta]) : dataset;
};
const counted = (dataset: Store) =>
  countVotes(readVotes(dataset, day, polls(dataset)), polls(dataset)).get(message) ?? [];
const node = (dataset: Store, id: string) => new ChatNode(id, dataset, DataFactory);
/** A vote as another program may have written it. */
function foreign(
  dataset: Store,
  id: string,
  objects: string[],
  { type = "Like", actors = [bob], when = at as Date | null } = {},
) {
  const event = node(dataset, id);
  event.types.add(`${NS.AS}${type}`);
  for (const object of objects) event.refs(`${NS.AS}object`).add(object);
  for (const actor of actors) event.refs(`${NS.AS}attributedTo`).add(actor);
  if (when) event.setDate(`${NS.AS}published`, when);
}

it("keeps a poll beside the words of its message, through a write and a read", async () => {
  const stored = await parseChat(await serializeChat(asked()), day);
  const [read] = readMessages(stored);
  expect(read?.content).toBe("📊 Lunch?\n- Pizza\n- Soup\n- Rice");
  expect(read?.poll).toEqual({
    question: "Lunch?",
    multiple: false,
    answers: ["Pizza", "Soup", "Rice"].map((text, index) => ({ id: answer(index + 1), text })),
  });
  const ten = Array.from({ length: 10 }, (_, index) => `Answer ${index + 1}`);
  const many = asked({ question: "Many?", answers: ten, multiple: true });
  expect(pollOf(many).answers.map(({ text }) => text)).toEqual(ten);
  expect(pollOf(many).multiple).toBe(true);
  // The answers are no messages, and the poll survives the reading of a member's own folder.
  expect(readMessages(many)).toHaveLength(1);
  expect(readMessages(memberDocument(many, day, alice).dataset)[0]?.poll).toEqual(pollOf(many));
});

it("takes 2 to 10 different answers of one line each, and a question", () => {
  expect(checkedPoll({ question: " A \n b ", answers: [" x\ty ", "z"], multiple: true })).toEqual({
    question: "A b",
    answers: ["x y", "z"],
    multiple: true,
  });
  for (const wrong of [
    { question: " " },
    { question: "q".repeat(301) },
    { answers: ["one"] },
    { answers: Array.from({ length: 11 }, (_, index) => `${index}`) },
    { answers: ["same", " same "] },
    { answers: ["", "b"] },
    { answers: ["a".repeat(101), "b"] },
  ])
    expect(() => checkedPoll({ ...lunch, ...wrong })).toThrow();
});

it("shows a poll it cannot use as its words", () => {
  const spoil = (change: (dataset: Store) => void) => {
    const dataset = asked();
    change(dataset);
    const [read] = readMessages(dataset);
    expect(read?.content).toContain("Lunch?");
    return read?.poll;
  };
  const list = (dataset: Store, kind = "oneOf") => node(dataset, message).refs(`${NS.AS}${kind}`);
  expect(
    spoil((dataset) => node(dataset, message).types.delete(`${NS.AS}Question`)),
  ).toBeUndefined();
  expect(spoil((dataset) => list(dataset, "anyOf").add(answer(1)))).toBeUndefined();
  expect(spoil((dataset) => list(dataset).add("https://evil.example/#a"))).toBeUndefined();
  expect(spoil((dataset) => list(dataset).add(answer(4)))).toBeUndefined();
  expect(spoil((dataset) => list(dataset).add(`${message}-answer-01`))).toBeUndefined();
  expect(
    spoil((dataset) => {
      for (let index = 4; index < 12; index++) list(dataset).add(answer(index));
    }),
  ).toBeUndefined();
  expect(
    spoil((dataset) => node(dataset, message).setText(`${NS.AS}name`, "q".repeat(400))),
  ).toBeUndefined();
  expect(
    spoil(
      (dataset) =>
        void dataset.deleteMatches(
          DataFactory.namedNode(message),
          DataFactory.namedNode(`${NS.AS}name`),
        ),
    ),
  ).toBeUndefined();
});

it("counts the newest vote of each person, and takes one back", () => {
  let dataset = vote(asked(), "v1", [answer(1)]);
  dataset = vote(dataset, "v2", [answer(2)], { actor: alice, at: later(1) });
  expect(counted(dataset)).toEqual([
    { voter: bob, answers: [answer(1)] },
    { voter: alice, answers: [answer(2)] },
  ]);
  // The same again writes nothing; another choice wins, also from a clock that runs behind.
  expect(vote(dataset, "v3", [answer(1), answer(1)])).toBe(dataset);
  dataset = vote(dataset, "v3", [answer(3)], { at: later(-60) });
  expect(counted(dataset)).toContainEqual({ voter: bob, answers: [answer(3)] });
  dataset = vote(dataset, "v4", [], { at: later(5) });
  expect(counted(dataset)).toEqual([{ voter: alice, answers: [answer(2)] }]);
  expect(vote(dataset, "v5", [])).toBe(dataset);
  expect(() => vote(dataset, "v3", [answer(1)])).toThrow(
    expect.objectContaining({ code: "duplicate" }),
  );
  dataset = vote(dataset, "v6", [answer(1)], { at: later(9) });
  expect(counted(dataset)).toContainEqual({ voter: bob, answers: [answer(1)] });
  // For a Chat without polls these are neither messages nor reactions.
  expect(readMessages(dataset)).toHaveLength(1);
  expect(readReactions(dataset, day)).toEqual(new Map());
});

it("orders votes of one moment the same everywhere", () => {
  const dataset = asked();
  foreign(dataset, `${day}#vote-a`, [answer(1)]);
  foreign(dataset, `${day}#vote-b`, [answer(2)]);
  foreign(dataset, `${day}#vote-c`, [answer(3)], { actors: [alice] });
  expect(counted(dataset)).toEqual([
    { voter: alice, answers: [answer(3)] },
    { voter: bob, answers: [answer(2)] },
  ]);
  const records = readVotes(dataset, day, polls(dataset));
  expect(countVotes([...records].reverse(), polls(dataset)).get(message)).toEqual(counted(dataset));
});

it("takes back the newest vote, whatever order they are kept in", () => {
  const dataset = asked();
  foreign(dataset, `${day}#vote-b`, [answer(2)], { when: later(3) });
  foreign(dataset, `${day}#vote-a`, [answer(1)]);
  expect(vote(dataset, "same", [answer(2)])).toBe(dataset);
  expect(counted(vote(dataset, "back", []))).toEqual([]);
});

it("takes several answers only where the poll allows them", () => {
  const several = asked({ ...lunch, multiple: true });
  expect(counted(vote(several, "v1", [answer(2), answer(1)]))[0]?.answers).toHaveLength(2);
  const invalid = expect.objectContaining({ code: "invalid-input" });
  expect(() => vote(asked(), "v1", [answer(1), answer(2)])).toThrow(invalid);
  expect(() => vote(asked(), "v1", [answer(9)])).toThrow(invalid);
  const plain = appendMessage(new Store(), room, { id: "m1", author: alice, content: "Hi", at });
  expect(() => vote(plain, "v1", [answer(1)])).toThrow(
    expect.objectContaining({ code: "missing-message" }),
  );
});

it("passes over votes that are not one person's proper choice", () => {
  const dataset = asked();
  foreign(dataset, `${day}#two-people`, [answer(1)], { actors: [alice, bob] });
  foreign(dataset, `${day}#nobody`, [answer(1)], { actors: [] });
  foreign(dataset, `${day}#two-answers`, [answer(1), answer(2)]);
  foreign(dataset, `${day}#unknown`, [answer(9)]);
  foreign(dataset, `${day}#nothing`, []);
  foreign(dataset, `${day}#never`, [answer(1)], { when: null });
  foreign(dataset, "https://evil.example/day.ttl#vote", [answer(1)]);
  expect(counted(dataset)).toEqual([]);
  // Answers of two polls in one.
  const other = messageSubject(room, at, "m2");
  const both = appendMessage(asked({ ...lunch, multiple: true }), room, {
    id: "m2",
    author: alice,
    content: "x",
    at,
    poll: { ...lunch, multiple: true },
  });
  foreign(both, `${day}#mixed`, [answer(1), `${other}-answer-1`]);
  const known = new Map([message, other].map((id) => [id, readPoll(both, id) as Poll]));
  expect(readVotes(both, day, known)).toEqual([]);
  expect(readVotes(both, day, new Map())).toEqual([]);
});

it("lets nobody take back another person's vote", () => {
  const dataset = vote(asked(), "v1", [answer(1)]);
  foreign(dataset, `${day}#undo-x`, [`${day}#vote-v1`], { type: "Undo", actors: [alice] });
  foreign(dataset, `${day}#undo-y`, [`${day}#vote-v1`], { type: "Undo", actors: [alice, bob] });
  foreign(dataset, `${day}#undo-z`, [`${day}#vote-gone`], { type: "Undo" });
  expect(counted(dataset)).toHaveLength(1);
});

it("counts a person's votes only from their own folder, on the day of the poll", () => {
  const folder = { url: `${room}members/bob/`, owner: bob };
  const from = (document: string, actor = bob, containers = [folder]) => {
    const dataset = new Store();
    foreign(dataset, `${document}#vote-1`, [answer(1)], { actors: [actor] });
    return readVotes(dataset, document, polls(asked()), containers).length;
  };
  expect(from(`${folder.url}2026/11/01.ttl`)).toBe(1);
  expect(from(`${folder.url}2026/11/01.ttl`, alice)).toBe(0);
  expect(from(`${folder.url}2026/11/02.ttl`)).toBe(0);
  expect(from(`${room}members/carol/2026/11/01.ttl`)).toBe(0);
  // Without member folders: beside the poll, or not at all.
  const elsewhere = new Store();
  const same = "https://evil.example/2026/11/01.ttl";
  foreign(elsewhere, `${same}#vote-1`, [answer(1)]);
  expect(readVotes(elsewhere, same, polls(asked()))).toEqual([]);
});

it("is closed by the one who asked, once, and then keeps what it had", () => {
  let dataset = vote(asked(), "v1", [answer(1)]);
  expect(() => closePoll(dataset, message, bob, later(10))).toThrow(
    expect.objectContaining({ code: "not-author" }),
  );
  dataset = closePoll(dataset, message, alice, later(10));
  expect(pollOf(dataset).closed).toBe(later(10).toISOString());
  expect(pollOf(closePoll(dataset, message, alice, later(20))).closed).toBe(
    later(10).toISOString(),
  );
  expect(() => vote(dataset, "v2", [answer(2)])).toThrow(
    expect.objectContaining({ code: "closed" }),
  );
  foreign(dataset, `${day}#vote-late`, [answer(2)], { when: later(11) });
  expect(counted(dataset)).toEqual([{ voter: bob, answers: [answer(1)] }]);
  const plain = appendMessage(new Store(), room, { id: "m1", author: alice, content: "Hi", at });
  expect(() => closePoll(plain, message, alice, at)).toThrow(
    expect.objectContaining({ code: "missing-message" }),
  );
});

it("can't be edited, and leaves nothing of the question when it is deleted", async () => {
  expect(() => editMessage(asked(), message, alice, "Dinner?", later(5))).toThrow(
    expect.objectContaining({ code: "invalid-input" }),
  );
  const dataset = asked();
  node(dataset, message).refs(`${NS.AS}oneOf`).add("https://bob.example/other#thing");
  node(dataset, "https://bob.example/other#thing").setText(`${NS.AS}name`, "Not part of it");
  const gone = tombstoneMessage(dataset, message, alice, later(5));
  const written = await serializeChat(gone);
  for (const word of ["Lunch", "Pizza", "Question", "-answer-"])
    expect(written).not.toContain(word);
  expect(written).toContain("Not part of it");
  expect(readMessages(gone)[0]).not.toHaveProperty("poll");
});
