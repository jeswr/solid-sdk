<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->
# Forms

Write a form at `/forms`, choose who can answer, send a link (`/forms/f?form=<form address>`), and
read the answers. The address bar names the open form and what is showing
(`?form=<file>&view=preview|answers&show=each|table`).

Forms and answers use `@jeswr/shacl-forms`. The typed accessors in `lib/data/extras.ts` and
`lib/data/envelope.ts` handle extra information about the questions and the answer. Every form is a SHACL
shape that other tools can use. Each question has a stable predicate
(`https://jeswr.org/ns/forms/answer/<id>`), so rewording it never loses answers.

## Where things are kept

| What | Where | Who can open it |
|---|---|---|
| A form | `forms/<name>.ttl#form` | its owner, and its audience (Read) while it is open |
| Its answers | `forms/<name>-answers/` | its owner. The audience can add (Append) while it is open, and nothing else |
| Files that came with an answer | `forms/<name>-answers/<answer>-file-<id>` | its owner, like the answers |
| Its pictures | `forms/<name>-pictures/` | its owner, and its audience (Read) while it is open |
| A quiz's right answers | `forms/marks/<name>.ttl` | its owner. Automatic keys are also in the form while people are shown their marks |
| Marks given by hand | `forms/reviews/<name>.ttl` | its owner, even when people see the automatic marks |
| Copies a person keeps of answers they sent | `forms/responses/` in their own storage | that person |

**How a sender finds the answers folder.** `answersFolder` in `lib/form-url.ts` works it out from
the form's own address, and nothing else. A form is written by a stranger, so an address inside it
could send answers anywhere; a fixed place beside the form cannot. It also means that no stored
shape had to change: closed admission refuses an `ldp:inbox` on a shape, and a sender cannot
read the folder to discover one. A form whose address is not `<name>.ttl` (a storage that chooses
its own names, say) has no answers folder and cannot be opened.

## What a shape has no words for (`lib/data/extras.ts`)

These are kept in the form's own document, about other subjects than the shape, so that the shape
stays plain SHACL that any tool can use:

- **When a section is shown**: `ui:Options` at `<section>-when`, with the question it depends on and
  one `ui:case` for each answer that shows it. A condition only counts while an earlier question
  still offers that answer (`conditionFor`); otherwise everyone sees the section, so that nothing is
  hidden by accident. Answers in a hidden section are neither asked for nor sent (`formFor`).
- **The thank-you message**: a `schema:ReplyAction` at `#sent`.
- **The last day for answers**: `schema:expires` of the document.
- **Grids**: a `ui:Group` at `<question>-grid` with the heading and the name of each row. In the
  shape every row is a question of its own (`cellsOf`), so any tool can read the answers. All the
  rows count towards the 256 questions a shape may have.
- **Shuffle choices** and **Shuffle columns** use a `schema:ItemList` at
  `<question>-choices` with `schema:itemListOrder` set to `schema:ItemListUnordered`.
  The list of choices in SHACL keeps the author's order. The question path and the id of
  the answer draft give a stable order on Back and reload. Each new answer gets a fresh
  order. Every row of a grid uses the same columns and Other stays last. Scoring, conditions
  and exports use the original values.
- **Pictures**: a `schema:ImageObject` at `#picture` (the top of the form) or `<question>-picture`,
  with its size, its description and the name of its file. Never an address: see "Pictures".

A choice that takes people's own words has "Other" as its last option and a second, optional
property beside it (`<question>-other`) for the words. Everything here may come from a stranger's
form, so what doesn't fit is left out, and nothing is followed as a link.

A form's last day ends at midnight where each person is. The answer page turns people away from then
on, though someone who already had it open can finish. Once the day has ended everywhere, the next
time its author opens Forms the form is closed on the storage too (`readAccess`). Until then a
program that ignores the day could still add an answer. A form that was closed this way has to be
opened again in Share after a later day is chosen, and the page says so.

## Quizzes (`lib/quiz.ts`)

Choose **Mark the answers**, then edit a question to set its right answer and marks or choose
**Mark by hand**. Leave a question or grid row without either to leave it out. A section that someone was never shown
doesn't count towards their total. **Preview** → **Check answers** lets you try your key
question by question without sending anything. Correcting a key recalculates automatic marks.

- For a paragraph, enter the whole answer. It can run over several lines. As for short text,
  capital letters, line breaks and repeated spaces don't matter. The summary limits previews.
  **One by one**, CSV and Sheets keep the whole text.
- Tick the right answers in each grid row. In a single-choice grid any ticked option is right.
  In a multiple-choice grid a person must select exactly the ticked options. Each marked row
  earns the same number of marks. Its key uses its existing question address, so rewording it
  and shuffling the columns leave marking intact. Undo takes back one tick at a time.
- Dates with a time use the local clock and compare the resulting instants. A missing hour when
  the clocks change needs correcting. Links use HTTP or HTTPS, with HTTPS assumed if omitted.
  The site name ignores case. The path, query and fragment matter. No link is visited.

The form says what each question or row is worth. The right answers are kept privately under
`forms/marks/`. Only **Show people their marks** puts automatic keys in the form as well, so the answer
page can work out the result. Anyone who can read that form can then find the key before
answering. The switch explains this. The key has a version of its own. Reopening the form,
turning marking off and starting to show marks check it even when the form itself hasn't changed.

### Marking by hand

**Mark by hand** works on any question, including an upload. For a grid, give each row its
own mark. A `schema:AssessAction` names the question in `schema:object`. A suggested answer
stays in the private key for switching back. People who see their automatic marks after sending
also see which questions are waiting. Their final marks stay with the author.

In **Answers**, choose **Mark answers** to work through the page, or **One by one** →
**Review marks** to change any mark, including an automatic one. Enter a whole number, including
zero, or choose **Full marks**. Clear a box to leave it for later or return to automatic marking.
Select the number left to mark to go straight to the next unfinished question.
**Save marks** (Ctrl or Command and Enter) saves this response. Undo and Redo work in the
dialog. After saving, Undo puts the previous marks back in the boxes for you to check and save.
If saving fails, keep the dialog open and try again. Unsaved marks stay in this tab in memory.

Only completed results enter the average, range, CSV totals and Sheets. A changed maximum
puts a review back in the queue with the earlier mark for reference. A private
`schema:ItemList` holds a `schema:Rating` per decision. The identifier is a fingerprint of
the form, submission, claimed sender and values. The document contains no response text or
sender address. Sending again after a lost reply keeps one result. Neither answers nor their
attachments are changed by marking.

Forms checks access on the reviews file itself. It checks versions of the form, private key,
responses and saved marks. Concurrent changes to separate questions carry through. If two
people using the same account give different marks for one question, the dialog shows both
and asks which to keep. Missing or unreadable reviews never count as zero. The file has an
8 MiB limit and is covered by the same version checks as other files in Trash.
Deleting the last copy of a response also removes its private marks, including after
marking has been turned off. If another tab has changed those marks or Forms cannot read
them, Forms keeps the file and shows its address. Browsing a plain form needs no access
to that file.

## Pictures

A form is written by a stranger, and a picture at an address of their choosing would tell them who
reads it and when. So a form holds only the name of a file, `PICTURE_NAME` in `lib/form-url.ts` says
what a name may be, and `pictureUrl` works out the address from the form's own. The page fetches the
bytes itself, without an account where the form needs none and without following redirects, and
shows them only if they are a PNG, JPEG, GIF or WebP. Large photos are made smaller, and lose their
location, before they are sent (`components/prepare-picture.ts`, with Publish's helper).

- A picture is stored before the form names it, with the form's audience on the whole folder, so
  nobody sees a form without its pictures. It never changes: a replacement has a new name.
- Before removing a picture, Forms keeps its bytes in this tab for Undo, even when the page
  is closing. If the picture cannot be read, it stays in storage. Choose Save now to retry or
  Undo to put it back. The save deletes only the version it checked. A changed file stays in
  storage and the editor says so. Anyone with access and the address may still see a kept file.
- A copy of a form gets copies of its pictures. Closing and Trash take the audience off the folder.
  On moving a form to Trash, Forms records versions of the pictures, answers, folders and
  private key in a Turtle comment. It contains no file names or answers. Delete forever,
  automatic expiry and interrupted deletions use that same record and conditional requests.
  Without a record, pictures stay in storage. Forms shows the locations of files it could
  not verify. A failed copy can remove only its own uploads.
- Opening a form checks every file in the folder against the saved picture names and types.
  Retrying a picture upload at an existing address checks both the type and the bytes.
  An access check removes only its own temporary document, using its original version.
- Cleanup after a day is limited to unused uploads for which this tab can confirm both the
  original version and the bytes. A file name and age alone cannot authorise deletion.

## Files that people send (`lib/files.ts`)

Each file goes into the answers folder first and the answer that names it last, so an answer never
points at a file that isn't there. A file whose answer never came is counted as unreadable after a
day. People can send up to 10 files of 10 MB for a question. What a stranger sent is stored and
handed over as bytes: only PNG, JPEG, GIF, WebP and PDF keep their type (going by the name), and
only pictures are shown on the page. A file is asked for only when its author looks at the answer,
and only from the form's own answers folder. Files chosen but not sent are not kept when the page
closes. Only the author can delete a file that has arrived. The sender is told so when sending fails
halfway, and a file that was taken out afterwards is listed below the answer it came with. At most
ten pictures of an answer show themselves; anything more is a download.

## Opening and closing (`lib/data/access.ts`)

Letting people add without reading takes a permission of its own (Append). Web Access Control has
one, and a pod with ACP is read and written as if it had Web Access Control (`lib/wac-view.ts`);
rules that can't be shown that way, pods that a folder above opens to everyone, and other storages
are refused with an explanation. What a server's folders above an ACP pod give to everyone who is
signed in can't be seen from the pod, so that is not noticed. Opening a form:

1. makes the answers folder, then seals it, the pictures and the form so that only the owner has
   access;
2. gives the audience Append on the folder itself (never on what is inside it), Read on the folder
   of pictures, then Read on the form;
3. reads the rules back, then asks the storage as a visitor: the folder must not list, a stand-in
   answer must be accepted and must not be readable;
4. closes the form again if any of that is not so.

A form or folder that was shared some other way is never changed until its owner makes it private.

A demo session has no visitor to ask as, so step 3 stops at the rules. The demo's storage keeps the
rules but does not enforce them, so the answer page also checks that the form is open.

Share opens the person's own email app with the form title and answer link. If the link
exceeds the email app link limit, Share offers it for copying. Publish can link to a form
through `lib/data/browse.ts`. It checks that anyone can already answer, the last day has
not passed and the form is outside Trash. Looking for forms reads no answers or quiz keys
and makes no folders or access changes.

## Answering (`lib/data/fill.ts`)

- The answer page stands outside the sign-in guard and the app's navigation. An open form is read
  and answered without credentials even when the person is signed in.
- A form that is not public asks before using their account, for the form, its answers and its
  pictures only (`OpenSharedLink`).
- No redirect is followed. A form is capped at 1 MB, an answer at 128 KB.
- An answer has an id from its first keystroke. It is kept on the device with that id until it is
  sent (`lib/device-draft.ts`, removed at sign-out), so sending it again after a lost reply sends the
  same answer.
- `dcterms:conformsTo` names the form. `dcterms:creator` is added only when the person ticks the box.

## Reading answers

Anyone can write to an open form's folder. `FormsStore.answers` groups retries across the whole
listing before dividing it into pages, newest first. For other pages it can compare short keys
without keeping the answers in memory. Deleting an answer includes all recorded copies on any
page. The counts in the list compare only answers of one size, and a notification opens
none on a server that lists no sizes. Documents too large to be answers are set aside unread, so they
take no answer's place. It keeps only the form's own questions and counts what it cannot read. A
folder too large to list is an error of its own (`TooManyAnswersError`), never a partial list.

A sender's address is shown as something the sender said, with the name it has in the reader's own
contacts, if any. Nothing that an answer mentions is ever fetched: reading the profile at that
address would tell its owner when the answer is read. The time is the storage's own. Retries
count once when the answer id, sender and answers match. Answers stay readable after a question's
choices or limits change (`readingModel`).

A tick in the table covers the versions of all copies of an answer. Refreshing clears that
tick if any copy changes. Forms checks the selected uploads before asking for confirmation.
If an answer has changed, its files stay with it.
Forms shows the locations of items that changed or could not be verified.

"New" counts compare with the newest answer seen on this device (`lib/seen.ts`, removed at
sign-out), because reading never writes to the storage. The device keeps both the newest time
and the number of answers received at that time. This works even if the storage rounds its
clock to the second. "Open in Sheets" copies this page of answers into a new
spreadsheet (`state/answers-workbook.ts`). In Sheets, Data → Refresh form answers can add a new tab
with the latest answers from all pages. Earlier sheets stay as they were.

The notification tray uses this same device history. It starts quietly on a new device,
then checks folder listings for new arrivals before reading the title of a form outside Trash.
Forms compares possible retries privately even if they differ in size or have different file
names. A match uses the first arrival time. Unreadable documents stay
separate. Only times and the form title reach the tray. Attachments and quiz keys are never
opened for this check. Closing a form keeps the notice until its answers are seen.
With device storage unavailable the list of answers still works, but no new count is shown.

## Editing

A save carries forward properties this reader does not understand (`lib/data/retained.ts`).
Questions are matched by path, and choices by value, even after a reorder. The SHACL reader still
checks the whole form. Private quiz metadata stays in the key. A picture named in another setting
is kept when the header changes or the folder is tidied. Forms has per-tab Undo and Redo.

Undo and redo take back whole changes: words typed without a pause go in one step. They last until
the tab closes or the form changes somewhere else.

`state/autosave.ts` saves a moment after the last key, one save at a time, and on leaving the page.
The draft of a form outlives its page (`openDraft`), so going back to the list and in again carries
on from words that are still being saved. A change made elsewhere is never written over: the person chooses which version to keep. Unfinished
parts (an empty choice, say) are left out of what is stored and stop a form from being opened.

## Deleting (`lib/data/remove.ts`)

Deleting closes the form, then records `schema:dateDeleted` in its own document. The retention
period starts after closing access, which can itself change the folder's time. Nothing moves, so its
answers keep the dates they arrived. Undo opens it again to the same people. Restore in Trash
(`/forms?view=trash`) leaves it closed. When a write fails, the document is read again before the
form is opened again: a form in Trash must never take answers. "Delete forever" asks first, and what
has been in Trash for 30 days is deleted when Forms opens, if the storage says that it is that late
too (`storageTime`), because a device's clock can be wrong. Both read the form again, and keep it
if it was restored or deleted again elsewhere. Only the tab that restored the exact deletion
can undo its access change. A lost reply leaves the restored form private.

Moving a form to Trash records the versions of its pictures, quiz key, answers and named
uploads. Forms checks that the files belong to this form before removing them. It leaves
unrecognised or changed files and any folder that still holds something, and lists what stayed.

For older entries without a record, only an explicit Delete forever can record readable answers
to this form and the uploads they name. Storage must confirm their versions and date them no
later than the deletion. Automatic expiry and Finish deleting use only an existing record.

Before removing anything permanently, the store conditionally changes the shape subject from
`#form` to `#deleting`. The form stays in Trash with Finish deleting if a request is interrupted.
The document goes last. Another tab can no longer restore a partly removed form.

## Demo

`demo/sample.ts` writes two sample forms with fictional answers through the same store.
`forms/demo.json` marks a demo that is still being filled; earlier demos kept their forms in it, and
forms that a visitor made there are carried over.

## Tests

`test/forms-library.test.ts` runs the store, access and sending against `test/forms-pod.ts`, a
storage that enforces access rules. `test/forms-pictures.test.ts` covers recovery and two tabs.
`test/forms-choice-order.test.ts` and `test/forms-notifications.test.ts` check choice order and
arrival notices. `e2e/forms.spec.ts` covers the demo and `e2e/live/forms.spec.ts` runs the journey
on a real server.
