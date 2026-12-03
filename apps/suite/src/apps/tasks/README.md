<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# Tasks comments

Commenting requires edit access to the project; a Commenter role is out of scope.
Tasks sharing supports Viewer and Editor grants, with owners retaining control.
Comments inherit the project stateStore's permissions through its `comments/`
container, so they need no per-resource ACLs or append-only path. The UI offers
edit and delete for the signed-in author's comments. The pod enforces project
access, and denied writes show the existing permission error.

Root deletion conditionally replaces the body with `[Comment deleted]`. Empty
tombstoned threads are hidden; replies retain their anchor, including replies
created concurrently with deletion. Reply resources can be deleted outright.

Task moves copy comments and replies with remapped targets before deleting the
source task, then conditionally remove the source comments. Project deletion
empties the comments container before removing the project stateStore.

# Tasks repeats

A repeat rule carries no time zone. Weekdays, ordinal weekdays ("3rd Friday") and
month days are evaluated in the time zone of the browser that completes or skips the
occurrence. When collaborators in different zones share a project, a due time near
midnight can move the next occurrence by a day for the other collaborator.

A timed occurrence whose wall-clock time does not exist on that day (a DST gap) is
skipped rather than moved; the series keeps its wall-clock time on later days.

`count` is measured in closed copies of the series. Skipping an occurrence does not
use up the count, so a skipped series can run past its RRULE extent. Skipping the
final counted occurrence closes the task, as completing it would.

