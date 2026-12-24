<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Forms

Write a form at `/forms`, choose who can answer, send a link (`/forms/f?form=<form address>`), and
read the answers. The address bar names the open form and what is showing
(`?form=<file>&view=preview|answers&show=each|table`).

Forms and answers are read and written by `@jeswr/shacl-forms`; nothing here builds or parses RDF
itself, apart from the two envelope accessors in `lib/data/envelope.ts`. Every form is a SHACL
shape that other tools can use. Each question has a stable predicate
(`https://jeswr.org/ns/forms/answer/<id>`), so rewording it never loses answers.

## Where things are kept

| What | Where | Who can open it |
|---|---|---|
| A form | `forms/<name>.ttl#form` | its owner, and its audience (Read) while it is open |
| Its answers | `forms/<name>-answers/` | its owner. The audience can add (Append) while it is open, and nothing else |
| Copies a person keeps of answers they sent | `forms/responses/` in their own storage | that person |

**How a sender finds the answers folder.** `answersFolder` in `lib/form-url.ts` works it out from
the form's own address, and nothing else. A form is written by a stranger, so an address inside it
could send answers anywhere; a fixed place beside the form cannot. It also means that no stored
shape had to change: closed admission refuses an `ldp:inbox` on a shape, and a sender cannot
read the folder to discover one. A form whose address is not `<name>.ttl` (a storage that chooses
its own names, say) has no answers folder and cannot be opened.

## Opening and closing (`lib/data/access.ts`)

Letting people add without reading takes a permission of its own (Append). Web Access Control has
one, and a pod with ACP is read and written as if it had Web Access Control (`lib/wac-view.ts`);
rules that can't be shown that way, pods that a folder above opens to everyone, and other storages
are refused with an explanation. What a server's folders above an ACP pod give to everyone who is
signed in can't be seen from the pod, so that is not noticed. Opening a form:

1. makes the answers folder, then seals it and the form so that only the owner has access;
2. gives the audience Append on the folder itself (never on what is inside it), then Read on the form;
3. reads the rules back, then asks the storage as a visitor: the folder must not list, a stand-in
   answer must be accepted and must not be readable;
4. closes the form again if any of that is not so.

A form or folder that was shared some other way is never changed until its owner makes it private.

A demo session has no visitor to ask as, so step 3 stops at the rules. The demo's storage keeps the
rules but does not enforce them, so the answer page also checks that the form is open.

## Answering (`lib/data/fill.ts`)

- The answer page stands outside the sign-in guard and the app's navigation. An open form is read
  and answered without credentials even when the person is signed in.
- A form that is not public asks before using their account, for the form and its answers folder
  only (`OpenSharedLink`).
- No redirect is followed. A form is capped at 1 MB, an answer at 128 KB.
- An answer has an id from its first keystroke. It is kept on the device with that id until it is
  sent (`lib/device-draft.ts`, removed at sign-out), so sending it again after a lost reply sends the
  same answer.
- What somebody without an account has started is kept for the visit only (`sessionStorage`), as
  nobody would clear it from a computer that others use.
- `dcterms:conformsTo` names the form. `dcterms:creator` is added only when the person ticks the box.

## Reading answers

Anyone can write to an open form's folder. `FormsStore.answers` lists all of it, sorts it newest
first, and reads one page at a time. Documents too large to be answers are set aside unread, so they
take no answer's place. It keeps only the form's own questions and counts what it cannot read. A
folder too large to list is an error of its own (`TooManyAnswersError`), never a partial list.

A sender's address is shown as something the sender said, with the name it has in the reader's own
contacts, if any. Nothing that an answer mentions is ever fetched: reading the profile at that
address would tell its owner when the answer is read. The time is the storage's own. Copies of one answer count once, when both their name and their content
match. Answers stay readable after a question's choices or limits change (`readingModel`).

**New answers.** `lib/new-answers.ts` notes on the device when the newest answer the author has seen
arrived. The list and the answers mark later ones as new, and `lib/data/answer-notices.ts` tells the
suite's notifications, listing only the folders of open forms and never reading an answer there. The
notes go at sign-out, so another device starts without them.

**Sheets.** `lib/data/to-sheets.ts` makes a private spreadsheet of the answers shown. It is a copy
and doesn't follow later answers.

## “Other”, and sections that follow an answer (`lib/questions.ts`)

A choice in SHACL is a closed list. “Other” is therefore stored as one more choice, with a text
question beside it at `<path>-other` for the words (`withOthers`); any SHACL tool can read both.

A section can be asked only after some answers to an earlier choice (`askedIf` on its group in
`@jeswr/shacl-forms`). A question that needs an answer there is stored as a warning, because leaving
out a section nobody asked is right, and `problems` insists on it when the section is asked.

A question can't take a file. Anyone may answer an open form, and nothing could bound what they
would put in its author's storage.

## Editing

`state/autosave.ts` saves a moment after the last key, one save at a time, and on leaving the page.
The draft of a form outlives its page (`openDraft`), so going back to the list and in again carries
on from words that are still being saved. A change made elsewhere is never written over: the person chooses which version to keep. Unfinished
parts (an empty choice, say) are left out of what is stored and stop a form from being opened.

## Deleting (`lib/data/remove.ts`)

A form is closed before it is deleted, unless it is known to be closed. One with no answers goes at
once and Undo writes it again at the same address, open to the same people. One with answers asks
first: when each answer arrived is known only to the storage, so they can't be put back.

## Demo

`demo/sample.ts` writes two sample forms with fictional answers through the same store.
`forms/demo.json` marks a demo that is still being filled; earlier demos kept their forms in it, and
forms that a visitor made there are carried over.

## Tests

`test/forms-library.test.ts` runs the store, access and sending against `test/forms-pod.ts`, a
storage that enforces access rules. `e2e/live/forms.spec.ts` runs the whole journey on a real server.
