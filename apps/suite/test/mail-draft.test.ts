// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { forgetMailDraft, mailDraftLink, readMailDraft } from "../src/lib/mail-draft";

const owner = {
  mode: "solid",
  accountId: "work",
  webId: "https://me.example/profile#me",
  storageUrl: "https://pod.example/",
} as const;
const form = { title: "Lunch", description: "From this email: https://suite.example/mail/t/abc" };
const open = (path: string) => new URL(path, "https://suite.example").searchParams;

it("only the same account, storage and form can use the random reference", () => {
  const params = open(mailDraftLink(owner, form));
  const id = params.get("fromMail");
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect([...params]).toEqual([
    ["create", "task"],
    ["fromMail", id],
  ]);
  for (const other of [
    { ...owner, accountId: "personal" },
    { ...owner, mode: "extension" as const },
    { ...owner, webId: "https://someone.example/me" },
    { ...owner, storageUrl: "https://another.example/" },
    { ...owner, active: () => false },
  ])
    expect(readMailDraft(other, "task", params)).toBeUndefined();
  expect(readMailDraft(owner, "event", open(`?fromMail=${id}`))).toBeUndefined();
  expect(readMailDraft(owner, "task", open(`?${params}&title=changed`))).toBeUndefined();
  expect(readMailDraft(owner, "task", open(`?${params}&fromMail=${id}`))).toBeUndefined();
  const received = readMailDraft({ ...owner }, "task", params);
  expect(received?.fields.get("title")).toBe(form.title);
  received?.clear();
  expect(readMailDraft(owner, "task", params)).toBeUndefined();
});

it("a stale completion cannot forget the next transfer or pass details after sign-out", () => {
  const params = open(mailDraftLink(owner, form));
  const first = readMailDraft(owner, "task", params);
  const next = open(mailDraftLink(owner, { name: "Garden", description: "Bring gloves" }));
  first?.clear();
  expect(readMailDraft(owner, "task", params)).toBeUndefined();
  expect(mailDraftLink({ ...owner, active: () => false }, form)).toBe("/tasks/inbox");
  expect(readMailDraft(owner, "event", next)?.fields.get("name")).toBe("Garden");
  forgetMailDraft({ ...owner, name: "Me", kind: owner.mode, id: owner.accountId });
  expect(readMailDraft(owner, "event", next)).toBeUndefined();
});

it("expires even while timers are suspended and forgets a demo transfer too", () => {
  vi.useFakeTimers();
  try {
    const demo = { mode: "demo", webId: owner.webId, storageUrl: owner.storageUrl } as const;
    const params = open(mailDraftLink(demo, form));
    expect(readMailDraft(demo, "task", params)?.fields.get("description")).toBe(form.description);
    vi.setSystemTime(Date.now() + 60_000);
    expect(readMailDraft(demo, "task", params)).toBeUndefined();
    const fresh = open(mailDraftLink(demo, form));
    forgetMailDraft({ ...demo, name: "Me", kind: demo.mode, id: "demo" });
    expect(readMailDraft(demo, "task", fresh)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
