<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->

# Tasks comments

Commenting requires edit access to the project; a Commenter role is out of scope.
Tasks sharing supports Viewer and Editor grants, with owners retaining control.
Comments inherit the project stateStore's permissions through its `comments/`
container, so they need no per-resource ACLs or append-only path. The UI offers
edit and delete for the signed-in author's comments. The pod enforces project
access, and denied writes show the existing permission error.
The container stays flat so every client finds every comment, but each comment
is named `<task name>.<uuid>.ttl`: opening a task reads only its own comments and
older un-prefixed ones, never the rest of the project's. The name is a hint;
every read still checks the annotation's target.

Root deletion conditionally replaces the body with `[Comment deleted]`. Empty
tombstoned threads are hidden; replies retain their anchor, including replies
created concurrently with deletion. Reply resources can be deleted outright.

Task moves copy comments and replies with remapped targets before deleting the
source task, then conditionally remove the source comments.

# Drafts and pasted lists

This tab keeps drafts separately for each account, project name, task, reply
thread and comment edit. Opening an edit again shows the saved comment and offers
any unfinished draft alongside it. If tab storage is full, these drafts stay in
memory while the account is open in Tasks. Save or copy them before leaving or
reloading. A pending reply cannot be sent twice by closing and reopening the task.

Lists that need checking open beside the task being written. Retry continues
from the first unsaved line. After a reload, check the lines against the saved
tasks before adding them again. Tasks checks whether it can notify each person
assigned with `+name` and gives one summary for the list if anyone was missed.

# Trash

Deleting a task gives you eight seconds to undo it. After that, Tasks checks
that only you can read `tasks/.trash/` and writes a new copy there before
removing the task. Offline, the copy goes into the queue first. Tasks checks
access when it reconnects and waits for the copy before sending the deletion.
If the copy fails, including when storage is full or private access cannot
be confirmed, the original stays on the pod. Retry once the problem is fixed.
After offline edits, Tasks copies the saved revision, including changes merged
from other devices, and checks it again before deleting.

Opening another app from the shell ends the Undo window and waits for Tasks to
finish the move or queue it offline. Closing the tab while a deletion is pending
asks before leaving where the browser allows it. A forced close can interrupt
the move. On page hide, Tasks keeps a reminder in this account's browser cache
until the move finishes. If it is still there next time, Tasks asks you to check
your list and Trash. The reminder contains no task details and cannot delete anything.

Project deletion needs a connection. Tasks takes one copy before marking the
project for deletion. Its address depends on the account and the revisions of
the project, tasks and comments. If the tab closes before the mark, another
tab can find the same copy without browser storage. Tasks checks the owner,
revisions and contents and claims the copy before removing anything. Once
marked, the project links to its copy so an interrupted deletion can resume.
If new tasks would be removed on Retry, Tasks asks again. Restore
can cancel an interrupted project deletion and put back missing documents
while keeping later edits. A new project with the same name gets a different
address while the project or any of its tasks remain in Trash.
The tab keeps the copy identifier, original revision and start time for an
online retry after a reload. These details are cleared on success. Queued
changes keep their own copy address. **Undo** restores a project privately.
Moves, conversions, undoing a creation and Issues do not create Trash entries.

**Restore** recreates the original documents without overwriting changes. A
project comes back at its old address, registered and private. Share it again
to give others access. If a task's project has gone or is archived, choose
another project. Tasks checks for any comments left on the pod before moving
the task. The copy records the destination before the first write, so Retry
uses the same project and the same task and comment addresses.

The first copy is created only at an unused address. Further changes to its
status require the exact revision from the previous step. During deletion and
comment clean-up, other tabs cannot restore or purge it. An unfinished restore
also protects the copy from permanent deletion. The 30 days start when removal
is confirmed. Automatic removal needs both the device and the pod to agree
that the time has passed.

Unreadable comments stay in place. **Delete forever** checks the original
address again and leaves changed threads and those needed by other copies
alone.

# Task folders

A project's tasks live in the folder named after its tracker (`home.ttl` → `home/`).
Everyone who may edit a project can write its tracker, so `wf:stateStore` is only
accepted when it names that folder, in the user's own projects too. Any other value
raises `ProjectFolderError`: the project stays listed with nothing read or saved, and
its page offers **Repair project** (one conditional write that restores the folder).
Share, archive and delete still work and always use the project's own folder. Issues
trackers outside `tasks/projects/` keep their own rule: a container strictly inside
the tracker's directory. Other projects keep working meanwhile, except that **Clear
completed** waits and names the project to repair.

Opening Share may narrow the task folder's access to match the project, never widen
it. Taking access away also takes copies of it off single task files that have their own
access document. People with less access to the tasks than to the project are named, and the owner
gives the access back with **Give the access shown**.

# Text search and saved filters

The in-view filter (`f`) and the `text` field of saved filters share one matcher
(`lib/views/search.ts`). Since lane 9 it splits the text into words and needs every
word somewhere in the task's name or description, in any order, ignoring case and
accents. Before, a saved filter matched its text as one phrase, case-insensitively
only. An existing saved filter "pay rent" therefore now also matches "Rent: pay
later", and "cafe" matches "Café". Stored filters are not rewritten.

# Filters written as text

A filter is stored either as ticked choices (version 1) or as text (version 2,
`{"v":2,"text":"(today | overdue) & #Work"}`, read by `lib/views/query.ts`). Releases
that only know version 1 leave a version 2 filter out of the sidebar and never change it.
`&` is and, `|` is or, `!` is not, and brackets group; `&` binds tighter than `|`. `#` names a
project, `@` a label and `/` a section, with `*` for any letters; a backslash keeps a sign
inside a name. Names are matched when the filter runs, so renaming a project or label means
editing the text. Text filters list open tasks only. Dates are read again each day, so one without
a year means the next one to come; a date in numbers alone is refused, because 3/4 is March to some
readers and April to others.

`##Work` includes the projects inside Work. `#Work` searches Work alone. For a
project literally called `#Work`, write `# #Work`. `no time` finds all-day
tasks and tasks with no date. `created before: -30 days` compares local calendar
days and excludes the boundary day. A weekday or a date without a year in a
creation filter means its most recent occurrence. `assigned to: Mira` matches
a first or full name. **All the words you can use** adds examples to your draft.
If someone changes or removes a filter while you edit it, **Save as new**
keeps your draft as a separate filter. Retrying a save after losing the
reply reuses the same address.

# Adding a task from Mail

**Add to Tasks** fills in the subject and a link back to the email. The page address
contains only a request to open the form and a random reference. Only the same
account in this tab can use it, once. Editing the suggestion keeps a draft separately
from anything you were typing in Quick add. A plain link with a title still works.

# Quick add names

`/name` picks a section of the project the task is going to, spaces included, and `+name` gives
the task to someone that project is shared with. Text that names neither stays in the title.
A name two members share can't be typed, only picked, and `+me` is always the person using the app.
Names come from people's own servers, so they are read for the task's project only, and only once
a `+` is typed or the Assignee menu is opened; Enter waits for them.
A sub-task always stays where its parent is, so `#name` and `/name` in its title are only text.

# Tasks repeats

A repeat rule carries no time zone. Weekdays, ordinal weekdays ("3rd Friday") and
month days are evaluated in the time zone of the browser that completes or skips the
occurrence. When collaborators in different zones share a project, a due time near
midnight can move the next occurrence by a day for the other collaborator.

A timed occurrence whose wall-clock time does not exist on that day (a DST gap) is
skipped rather than moved; the series keeps its wall-clock time on later days.

Completing a repeat moves it to its next time still to come. Done early, the occurrence it was for
is the one that is done. Done late, times already past are passed over, so one completion always
clears an overdue repeat; its days and time keep their pattern.

`count` is measured in closed copies of the series. Skipping an occurrence does not
use up the count, so a skipped series can run past its RRULE extent. Skipping the
final counted occurrence ends the series and closes the task, but records no
completion time: nothing was completed.


# Long lists

Documents the pod has too are saved on the device in IndexedDB (`state/saved-documents.ts`), one
record each, with the time of change their folder's listing gave. A task whose time is unchanged is
taken from that copy or from memory instead of being fetched again (`TaskStore.listTasks` with
`reuse`); one changed within the last minute is always fetched, because servers give whole seconds.
For recent or undated tasks and the shared project itself, Tasks sends the last strong ETag
with the next read. A 304 reuses that document. Each check still reads the folder for additions
and removals. A server without usable ETags gets ordinary reads at the same interval.
Local storage holds only changes that are not yet sent. Both copies go at sign-out
(`state/offline-cache-key.ts`). `TasksCache.loadEveryProject` reads four projects at a time, so
Today and Upcoming fill in as projects arrive.

# What draws again after a change

`useTasks` draws its component again at every change to any task. Anything there can be dozens
or thousands of (a row, a board card, a project in the sidebar) reads its own part instead, with
`useTaskData((tasks) => …)` in `state/task-data.ts`, and takes actions from `useTasksNow()`, a
function that returns the current tasks and never draws anything. A component whose dialogs are
usually closed reads tasks inside the dialog, not beside it.

# Changes made elsewhere

A shared project listens for changes in the pod and, because a listener can go quiet, also asks
every 8 seconds while the page is visible. A refusal hides the list straight away. Retry
checks access again and reads the list afresh. An edit made offline is held until it can
be sent. If someone else changed the same part, a dialog shows both and asks.
The demo uses this same queue. If the browser cannot open it, the Inbox and add form explain
that adding a task needs a connection before you start typing. Reconnecting keeps your draft.

# Keys and Undo

Tab leaves the list. `Ctrl+]` and `Ctrl+[` (or `Alt+Shift+→` and `Alt+Shift+←`) nest a task and
bring it out. Every move between projects or sections, by drag, menu or details, can be undone
from its message; `state/undo-move.ts` puts the task back in its old project, section and place.
