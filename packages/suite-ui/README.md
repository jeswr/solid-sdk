<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->
# @jeswr/suite-ui

Normative tokens from `01-design-system` §2.1–2.7 and Amendment 2026-10-25. Import `styles/tokens.css`,
`styles/theme.css` (Tailwind v4), `styles/density.css`, `styles/components.css`,
and `styles/collections.css`, in that order. Set `.dark` for dark
mode and `data-density="comfortable|compact"` for density. Coarse pointers force
comfortable rows and 44px controls. Under `prefers-reduced-motion: reduce` the duration tokens
become 0ms and nothing moves; overlays (dialogs, sheets, menus, popovers, tooltips, toasts and the
shell scrim) appear with an 80ms opacity fade instead (§2.6). That media query also defines
`--duration-fade: 80ms`; write `opacity var(--duration-fade, var(--duration-base))` for a fade
of your own that should shorten, not vanish, under reduced motion.

`tokens` exports the typed inventory, including both themes and compact values.
`fonts` exports `onest`, `sourceSerif`, and `sourceCode` for Next.js root layouts;
apply their `.variable` classes to `<html>` so the `:root` font aliases resolve.
Fonts load through `next/font/local` from bundled WOFF2 files; builds need no Google
Fonts connection. The build ships the assets and their OFL licences in `dist/font-assets/`.
Upstream sources and checksums are recorded in [src/font-assets/README.md](src/font-assets/README.md).
The default entry has no Next.js runtime import.

The frozen `test/spec-tokens.json` is the spec transcription; the snapshot and CSS
parity test guard changes. Run `pnpm check:tokens` and `pnpm check:contrast` at the
workspace root. `--input` supplies form control boundaries with at least 3:1 contrast
against `--background` and `--surface` in both themes. `--border-strong` remains
the decorative border token. Warning text on `--warning` meets 4.5:1 in both themes.

### Apps that keep their own palette

An app may keep its shadcn colour tokens (`--background`, `--card`, `--primary`, …).
Import `tokens.css`, `theme.css`, `density.css` and `components.css` first, then define
the app palette after them, then map the suite-only tokens onto it under `:root, .dark`:
`--surface` (card), `--surface-2` (muted), `--surface-3` (secondary), `--foreground-muted`
(muted foreground), `--primary-soft` / `--primary-soft-foreground` (accent) and
`--font-ui` (the app font). The type, spacing, density and motion scales and the
component radii stay the suite's; an app's own `@theme` radius overrides apply only to
its utility classes. `components.css` is unlayered, so it beats Tailwind utilities: a
call site that needs a narrower input or a borderless trigger marks the class
important (`w-16!`, `border-transparent!`). Issues and Pod Manager use this seam; see
their `globals.css`. The app's own `--input` colour sets control borders, so keep it at
3:1 against the background to meet the boundary contrast the components assume.

## DS-08 date and time inputs

Date/time inputs are exported from `@jeswr/suite-ui/date-time`; import
`@jeswr/suite-ui/styles/date-time.css` after the token, theme and density styles.
`DateTimeField`, `DatePickerPopover` and `RecurrenceEditor` are client components
with controlled `value`/`onChange`, visible labels and a required account `locale`.
All parsing is synchronous; these controls have empty, interpreted, validation and
disabled states, without artificial network-loading or storage-error states.
Fixtures live at `/dev/components/{date-time-field,date-picker-popover,recurrence-editor}`.

`DateTimeValue` is `{ kind: "date", date: "YYYY-MM-DD" }` for all-day values (V4),
or `{ kind: "dateTime", dateTime: "<ISO instant>" }`. Natural English phrases use
chrono-node, with day-first numeric dates for en-GB and month-first for en-US.
A complete single-date phrase is required; ranges and leftovers are rejected.
Pass `referenceDate` for a deterministic clock; otherwise it is frozen at mount.
Local wall-time editing follows the host timezone. The caller supplies the account
locale and handles account timezone conversion. Remount on account changes.
For a value in a zone the caller owns, pass `wallClock`: `dateTime` is then the wall
clock written as a UTC instant, shown and read without the host zone, so the host's
clock changes cannot move a typed time. Text that names a zone is rejected in this mode.
Invalid drafts are announced and never emitted. Empty input emits `null`.
`initialText` restores a draft; it is interpreted immediately and emitted on edits.

`RecurrenceEditor` requires a valid all-day `startDate` to seed weekday/month defaults.
It emits the Tasks domain object `{ freq, interval, byDay?, byMonthDay?, byMonth?,
bySetPos?, count?, until? }` or `null` for no recurrence. Weekdays are full English names,
with RDF adapters responsible for schema.org IRIs. `byMonthDay` and `byMonth` are
arrays, matching the existing Tasks quick-add type. `count` and `until` are exclusive;
`until` is an ISO date or UTC dateTime at whole-second precision. `bySetPos` is the
monthly ordinal (1–5 or -1): the persistence question is recorded in root QUESTIONS.md.
Dates absent from a month are skipped. These controls do not expand recurrences.

Pure `parseDateTime`, `toRRule`, `fromRRule`, types and validation are also exported
from `@jeswr/suite-ui/date-time/model`, usable in server/data code without React.
The RFC 5545 codec supports the editor's daily/weekly/monthly/yearly subset and
encodes monthly ordinal weekdays as `BYDAY=2TU` / `BYDAY=-1FR`. It rejects unsupported
parts instead of silently dropping them. `DTSTART` and timezone belong to the caller;
no RRULE string is persisted. Calendar uses the shadcn single-month anatomy over
[React DayPicker](https://ui.shadcn.com/docs/components/base/calendar); Popover uses Radix.

## Sharing and consent (DS-09)

Import `PeoplePicker`, `RoleSelect`, `DurationChips`, `ConsentSheet` and `PermissionRow` from
`@jeswr/suite-ui`, and import `@jeswr/suite-ui/styles/sharing.css` after the token styles.
All data and selected values are controlled props. Callbacks report user intent; components
never fetch, write permissions, resolve email remotely or compute protocol grants.

`PeoplePicker` takes a contacts snapshot, query/value callbacks and a `useProfile(webId)` hook.
Its optional `label` and `addLabel` props supply distinct input and action labels for group recipients.
Enter chooses the highlighted person or the only visible match for a typed name. When names
match several people, use the arrow keys to choose. Escape dismisses suggestions.
Pass the SDK hook from the consuming integration. Email entries resolve only against the supplied
contacts; unresolved emails ask for an Account ID. Profile names override contact names and the
Account ID remains visible. Enter chooses a single matching name in the open list.
For several matches, use the arrows or click. A previous highlight that disappears
during a profile update is never replaced with a different person. The picker leaves
the decision to share to its caller. `RoleSelect.options` accepts a disabled flag and required reason per
role; `DurationChips` accepts the same pair for its entire group. Custom dates are ISO date strings.

`sharingGrantPolicy` and its `SharingGrantRestrictions` contract are available from
`@jeswr/suite-ui` or the browser-independent `@jeswr/suite-ui/sharing` entry.
Pass the adapter's `grantDisabledReason` to disable additions, upgrades and audience changes
while allowing removal, restriction and same-audience downgrades. Use `roleOptions` for
`RoleSelect` and `allowsPerson` / `allowsGeneral` in handlers, including delayed Undo actions.
Recompute the policy from the latest state before a write. `updateWarning` carries unconfirmed
related-resource outcomes independently of whether grants are available.

`ConsentSheet` takes an open flag, selected data-type IDs, duration props and account choices.
The caller preselects the requested data types and duration. Share is disabled for an empty
selection or missing custom date. Cancel asks for confirmation before calling `onCancel`.
`PermissionRow` takes controlled expansion and per-item values, with a confirmation before
`onRevoke`. Callers own immediate writes, rollback, inherited-grant handling and undo timing.

`SharingState` describes loading, first-use, filtered, typed errors and offline states. Cached
offline content stays visible with sharing controls disabled. Retry/clear callbacks belong to the
consumer. Dev examples live at `/dev/components/{people-picker,role-select,duration-chips,consent-sheet,permission-row}`.

## Shared sign-in card

Import `SignInCard` and its presentation types from `@jeswr/suite-ui/sign-in`, and
load `@jeswr/suite-ui/styles/sign-in.css` after the token, theme, density and component
styles. Tailwind consumers must scan this package's source, as for the primitives.

Remembered `recentAccounts` open a single account list. “Use another account” moves to
account ID (WebID) entry and provider pills; Back restores focus to that row. With no accounts the
sign-in step opens directly. `defaultView` (`"accounts"` or `"sign-in"`) sets only the initial view.
`accountsTitle` defaults to “Choose an account”; `title` applies to sign-in (default “Sign in”).
`subtitle` is optional. Pass ordered `providers` (home first), `recentProviders`, and
`onWebId`, `onProvider`, `onCustomProvider`, `onAccount` callbacks. Forms submit trimmed,
non-empty strings, including provider URLs pasted into WebID. An email address is
answered in the card and never reaches `onWebId`. The host owns other validation,
authentication and history; the card has no auth dependency or network transport.

Pass `newcomer` (what to offer someone without an account, such as a demo; `null` counts) to
lead the sign-in step with a “New here?” part that links to every provider's `signUpUrl`, or to
its issuer where none is given. Without it the footer keeps one “Get a pod” link.
`Explainer`, `SignUpLinks` and `useSignInText` give other sign-in pages the same sheet, links
and words.

Provider pills show `label ?? name`; `description` is deprecated and no longer displayed.
`PROVIDER_BRANDS` maps issuer origins to colours and bundled Solid / Inrupt logos.
Other providers use monograms and a stable colour from `FALLBACK_BRAND_COLORS`.
`color` overrides the fill only when it is a six-digit `#rrggbb`; text uses WCAG contrast
to select white or near-black. `iconUrl` opts into a custom logo. It, `photoUrl` and
`signUpUrl` require absolute HTTP(S) URLs; unsafe values are ignored. No default logos
are fetched remotely. Neutral colours follow the light/dark theme.

`pending={{ kind, key }}` forces the matching step, disables actions, and shows a spinner
and “Signing in…” on the matching account, provider or form. Keys are provider ID (or
issuer URL), account WebID or submitted form input. Supply `onCancel` for cancellation.
`error` stays with the last action: on accounts, under the submitted input, or above
providers. `allowCustomProvider={false}` hides custom entry; `defaultCustomProviderOpen`
sets its initial expansion. `webIdHelpHref` replaces the account ID explanation sheet with
a native link for an absolute HTTP(S) URL or a single-slash local path. Footer links
keep 44px targets and are disabled while pending; host `footer` content becomes inert.

The subpath also exports `monogramFor`, `toneAt`, `toneFor` (legacy app-tone helpers),
`safeHref`, `hostOf`, `signUpTarget`, `providerBrandFor`, `validColor`,
`relativeLuminance`, `contrastRatio`, and `foregroundFor`. `safeHref` trims outer
whitespace and rejects embedded whitespace and backslashes; local paths require its
second argument to be `true`. Fixtures at `/dev/components/sign-in` accept
`?state=accounts|default|pending|error|account-error|custom` and a density selector.

## DS-02 primitives and atoms

Import `@jeswr/suite-ui/styles/components.css` after the token, theme and density styles.
Tailwind v4 consumers must scan this package's `src/` (or emitted `dist/`) with `@source`.
The source preserves Next.js client boundaries; all exports are available from `@jeswr/suite-ui`.
The shadcn source provenance and MIT notice are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

`components/ui/` contains the §5 shadcn/Radix primitives, Command (cmdk), Calendar
(react-day-picker 9), Form (react-hook-form + Zod), Toast (`Toaster` / `toast`, sonner),
Resizable and Card. `Card` (`size="default" | "sm"`) is a `bg-card` surface with a
`--border` ring; `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`,
`CardContent` and `CardFooter` share its `--card-spacing` padding. Controls inherit `--control-h` / `--control-h-sm`; focus is a 2px ring
with a 2px offset. Menus, dialogs and sheets use the suite surface/elevation tokens.

Keep `CommandEmpty` inside `CommandList`. It renders the no-match message as a disabled
option so the listbox retains its required accessible child, without becoming a cmdk
keyboard selection target. The shell command palette uses this same component.

Use `IconButton label="Add item"` for an icon-only action. Its required nonblank label
supplies both `aria-label` and the hover/focus tooltip. Disabled icon buttons remain
focusable with `aria-disabled` so the label stays discoverable, and suppress activation.
The package's AST lint test rejects literal icon-size Button usages without both a name
and Tooltip. Prefer IconButton for dynamically selected icon sizes as well.

Atoms: `AppIcon app size` (16 apps including Agent, 32/40/48); `FileTypeIcon contentType name size`
(with optional `thumbnailSrc`); `ProvenanceBadge source logoSrc` (root-relative local
logos, letter fallback on absence/error); native `Kbd`; labelled live `StatusDot`; and
`CountBadge count` (nonnegative safe integers, visible zero, 99+ cap, full accessible count).
App/file icons can be `decorative` beside existing text. File metadata takes precedence
over filename fallback; unknown JSON is not assumed to be JSON-LD.

`PresenceAvatars people max size labels` stacks the people viewing or editing an item
(`{ id: webId, name, image?, activity?: "viewing" | "editing" }`). It renders a labelled list,
one entry per WebID (editing wins over viewing); past `max` (default 4) the last slot becomes
"+N" and screen readers hear every hidden name. Each avatar's ring uses the collaborator
colour: `presenceHue(webId)` hashes the WebID (FNV-1a) onto the 15 original app hues, and
`presenceColour(webId)` returns its `var(--presence-<hue>)` for cursors and selections.
The suite language provider supplies counts, activities and localized lists of overflow names.
English is the default. Pass any subset of `labels` to override those defaults.

The dev-only host exposes `/dev/components/primitives`, `/dev/components/atoms`, and
individual component routes linked from `/dev/components`. `ds-02-components.spec.ts`
checks axe, keyboard interaction, focus, density, touch targets and 320px reflow, and writes
full-page screenshots under repo-root `artifacts/screens/DS-02/`. Chromium execution and
visual comparison belong to the dispatcher. Unit axe checks run in jsdom; contrast is
covered by the token gate and the browser tests.

## DS-05 async surfaces

`EmptyState` supports first-use, no-results, filtered-empty, no-access and
not-available-offline. Supply a verb-first `primaryAction` and optional
`secondaryAction`; filtered/offline variants also accept `onClearFilters` / `onRetry`.
`LoadingSkeleton preset="list|grid|document|detail|table"` reserves density-backed rows
and cards. Decorative placeholders are hidden from assistive technology; loading and
empty feedback use status regions, while `ErrorState` uses alert regions.

Pass the façade's category to `ErrorState error={category}` or
`error={{ category, retryAfterMs }}`. `errorStateCopy` and `errorActionLabels` are the
01 §9 copy/action map. Supply `actions` keyed by recovery action, with callbacks or
native-link destinations. Access requests additionally require `accessRequests={true}`.
Reauth retains a skeleton; the host supplies session/conflict dialogs via callbacks
and `children`. Supply optional `body` for user-facing guidance. It describes the alert and
renders between the heading and the recovery controls. Links in the body come first in Tab
order. Existing `children` still follow recovery. The SDK's `classifyError` owns classification.
Keep exception messages, URLs from exceptions and diagnostics out of the body. The provider
translates titles and recovery names while the exported English maps remain stable.
Retry stays disabled until `retryAfterMs` expires. Keep each classified
error object stable between rerenders and replace it for each new error occurrence,
including repeated errors with the same category and delay. Report links must
be supplied with redacted context; this component never reads raw exceptions.
Collections accept `errorActions`, `accessRequests`, and error-state `retryAfterMs`.

`renderAsync({ loading, error, empty, children })` takes conditional React nodes,
prioritises first-load → error → empty → content, and accepts a lazy `children` function.
Both collections and the content/upload feedback adapters use it. For refreshes, pass
no loading node and keep content; the host owns the TopBar progress indicator.

Use the exported `toast` with `Toaster`: ordinary messages default to 5 seconds, actions
labelled `Undo` last 8 seconds, and errors persist with a dismiss button. For React-node
or localised Undo labels, select the same window explicitly with
`{ duration: toastDurations.undo, action: { label: <span>Undo</span>, onClick: undo } }`.
This duration option also applies to promise options and extended success results;
explicit durations override non-error defaults, while errors always persist. ID updates
preserve the window when `action` and `duration` are omitted; clearing `action` restores
the normal default unless the update supplies a duration.
Errors announce alerts; ordinary messages announce status.
Toast only when the outcome is not already visible in place.

Dev routes: `/dev/components/{empty-state,error-state,loading-skeleton,toasts,render-async}`.
The DS-05 browser spec writes all viewport/theme captures to `artifacts/screens/DS-05/`;
Chromium execution and visual review belong to the dispatcher.

## DS-06 collections and selection

`DataTable`, `FileGrid` and `useSelection` are client components/hooks. Import
`@jeswr/suite-ui/styles/collections.css` after the token and density styles. Both
collections accept `items`, stable `getKey`, `getLabel`, `label`, `onOpen`, and optional
`onDetails`, `selection`, `height` (default 440px) and async surface props. DataTable
also takes flat `DataColumn<T>[]` definitions; FileGrid accepts `renderPreview` and
`renderMetadata`. Preview content must be decorative and contain no interactive controls.

Pass filtered items to the components. A shared `useSelection()` model preserves IDs across
views, filtering and sorting. `selectAll(keys)` adds the visible keys; `toggleAll(keys)`
removes just those keys when all are selected. Plain row/card click replaces selection;
checkbox/Space toggles; Shift extends a range in displayed order. Arrow keys and j/k move
focus, Shift extends selection, Home/End jump, Cmd/Ctrl+A selects visible items, Escape clears,
Enter calls `onOpen`, and Alt+Enter calls `onDetails`. FileGrid's vertical arrows follow its
responsive column count. One row/card per collection is in the Tab sequence; a custom
DataTable renderer may also include the active row's action controls (see below). Table headers expose
sorting, draggable resize handles (also Left/Right keys) and a Columns visibility disclosure.
Wide table columns scroll inside the table region without widening the page.

`state` accepts ready, loading, refreshing, offline (`cached`), or error (`kind`, `actions`).
The host supplies error actions and their session/storage behaviour; retry is an optional callback.
Loading uses skeletons, refreshing retains content, offline without cached items offers Retry,
and zero items use first-use or `filterQuery` empty states (`emptyAction` / `onClearFilters`).
Hosts render their refresh progress in TopBar and can supply session/conflict dialogs as error actions.
Fixtures: `/dev/components/data-table` and `/dev/components/file-grid` in `apps/suite`.

### Drive adoption

The existing API and defaults remain supported. All additions below are optional;
import `DataTableSorting`, `DataTableRowContext` and `DataTableRowProps` from the package root.
The DataTable fixture's **Use listing options** switch demonstrates the integration.

| DataTable API | Drive code it replaces in `components/file-browser.tsx` / `components/drive.css` |
| --- | --- |
| `sorting`, `onSortingChange` | Bind `prefs.sort` to `[{ id: key, desc: dir === "desc" }]`, and map callback values back to preferences; replaces separate header sort state and provides `aria-sort` only on the currently sorted sortable header. Sorting uses a single key (`enableMultiSort: false`), including Shift-click; pass at most one entry. An empty array means input order. Omit both for local sorting. Controlled sorting without a callback displays read-only headers. |
| `manualSorting` | Retains the order from `viewItems` (folders first), Recent or Shared. Headers still report/emit controlled sorting. Use nonsortable columns for fixed-order listings. Filtering and storage reads stay in Drive. |
| `selection={useSelection(...)}` | Replaces listing click/range/toggle branches and the generic selection-reducer UI binding. Supports controlled `selectedKeys` / `onSelectionChange`. IDs survive filtering; explicitly clear on folder navigation and prune removed IDs according to app policy. |
| `selectionFollowsFocus` | Replaces `step`'s plain-arrow selection update. Default arrows move focus only; opt in for Drive's selection-following arrows and Home/End. Cmd/Ctrl+(Up, Down, Home, End) moves focus without replacing selection, so Space can build a non-contiguous selection. Cmd/Ctrl+Left/Right stays with the browser. Shift extends in displayed order; Enter opens; Alt+Enter shows details. |
| `showSelectionCheckboxes={false}` | Removes the checkbox column for Drive's row-only selection; keyboard and Cmd/Ctrl/Shift gestures remain available. Default is `true`. |
| `openOnDoubleClick` | Replaces row `onDoubleClick` opening. Default is `false` (the default name button opens on click). When enabled, an uncustomised first cell becomes text, so clicking the name selects and double-clicking opens. `getRowProps().onClick` can handle mobile activation and prevent default selection. Custom interactive descendants own their actions. |
| `DataColumn.visibleFrom` | Replaces `.drv-col-owner`, `.drv-col-modified`, `.drv-col-size` and `.drv-col-location` hiding rules using **collection viewport** pixels. Drive's browser-width breakpoints `1024`/`768` map to smaller collection widths; compute them from the surrounding layout as described below. User visibility choices survive resizing; the first user-enabled column is a fallback if every column would be hidden. Width-hidden choices have an accessible description. Keep the primary name column always visible. |
| `DataColumn.render(item, context?)` | Replaces `isActive` / `isSelected` cell plumbing. The table always supplies `{ active, selected }`; the parameter is optional for source compatibility. Render native links and action buttons with `tabIndex={context?.active ? 0 : -1}` so only the active row's controls join the Tab sequence. Existing one-argument renderers work unchanged. |
| `getRowProps(item, context)` | Replaces generic row drag handlers, drop attributes/classes and app shortcut handlers. Return native `draggable`, `onDragStart/End/Over/Leave`, `onDrop`, `onContextMenu`, etc. `data-drop={true}` gets the shared target outline. The app validates drag payloads, permissions and operations, accepts drags with `preventDefault()`, and supplies a keyboard alternative. Row click/double-click/keydown callbacks skip interactive descendants; callbacks run before built-in behavior and may prevent it. Key handlers can consume app shortcuts. Every row handler ignores portalled targets outside the row's DOM. Table focus and virtual layout stay table-owned. |
| `renderRow(item, row)` | Replaces `ItemShell`'s wrapping of table rows. Wrap the supplied row in a Radix `ContextMenu` / `ContextMenuTrigger asChild` and retain that row. Put the overflow menu in a nonsortable custom column. Portalled menu events do not select or open rows. |
| `showColumnOptions={false}`, `resizableColumns={false}` | Removes the built-in Columns disclosure and resize handles when Drive owns that toolbar. Defaults remain `true`. |
| `stickyHeader` | Shared sticky header is enabled by default; `false` lets it scroll away. Row height already follows inherited `--row-h` and density changes, replacing hard-coded `.drv-table td` heights. |
| `state`, `filterQuery`, `emptyAction`, `onClearFilters`, `onRetry` | Existing shared loading/empty/filtered/error/offline surfaces replace `LoadingList` and generic state branches. Refreshing retains rows. Drive still supplies its copy, recovery actions and permission-specific banners. |

Compute a collection threshold as `browser width - rail - persistent sidebar - persistent
details - horizontal shell padding - horizontal app padding` (and subtract any other
insets). For example, with the current ShellFrame and `.drv-page` at 1024px, a 56px rail,
264px sidebar, closed details and two layers of 24px inline padding give
`1024 - 56 - 264 - 2*24 - 2*24 = 608px`. At 768px the sidebar is a sheet, giving
`768 - 56 - 0 - 2*24 - 2*24 = 616px`. Opening details or changing chrome changes these
numbers, so fixed collection thresholds cannot reproduce browser-width rules across
every layout. The fixture's 1024/768 values demonstrate collection thresholds, not
Drive's browser breakpoints. Hiding `thead` below a width is not provided; Drive must
retain its own header-hiding rule if it needs that behavior.

`getRowProps` supports row attributes and CSS; `style` must not set `display` or
`position`. The type omits `onClickCapture`, `onKeyDownCapture`, `onFocusCapture`,
`onContextMenuCapture` and `onPointerDownCapture`. The table reserves the virtual row's height,
transform, grid tracks, key, accessible label, selection and roving tab stop. A wrapper
must preserve the supplied native row and forward its ref/events through `asChild`;
avoid extra DOM between `tbody` and `tr`. App-specific shortcuts, starred controls,
Drive drag-token validation, upload planning, focus after dialogs and account/folder
selection policy remain with the consumer. No Drive source is changed here.

## DS-07 editing and navigation

DS-07 exports `Toolbar`, `FilterChips`, `Breadcrumbs`, `EditableText`, and `TagInput`.
Import `@jeswr/suite-ui/styles/components.css` after the token styles. Components use
React 19, Radix dropdown menus, and Lucide icons. Consumers supply controlled values,
unique item IDs, and synchronous callbacks; persistence and remote fetching stay in the app.

- `Toolbar`: ordered `actions` (`id`, `label`, `onSelect`, optional `icon`, `primary`, `disabled`);
  measures intrinsic widths with ResizeObserver and preserves order in More. Left/Right/Home/End
  move focus, with one tab stop. Supply decorative Lucide icons when needed.
- `FilterChips`: `options`, selected `value` IDs, `onChange`, and `resultCount`; announces the
  result count politely. Clear removes every selection.
- `Breadcrumbs`: `items` with `id`, `label`, `href`, optional `onDrop`; preserves first/current
  segments and collapses middle segments when they do not fit. Its item type is `BreadcrumbsItem`. Supply a keyboard move action in
  the consuming app alongside drag and drop. Links remain native anchors, including in the menu.
- `EditableText`: `label`, `value`, `onCommit`, optional `validate` returning an error string,
  optional `disabled`. Click/F2 edits, Enter validates and commits, Escape cancels. Blur leaves
  the draft open; IME composition does not commit.
- `TagInput`: `label`, local `options`, selected `value` IDs, `onChange`, optional `disabled`;
  filters available options, arrows/Enter select, Escape closes, and an empty-input Backspace
  removes the last tag. Each chip also has a labelled removal button. No free-form creation.

Interactive fixtures live in `apps/suite` at `/dev/components/<component>` (kebab-case).
The component tests use Vitest, jsdom, Testing Library and axe-core; Playwright runs real
layout, contrast, keyboard, and screenshot checks across the six viewport/theme projects.
## DS-11 uploads and previews

DS-11 exports `UploadDock`, `DropZoneOverlay`, `PreviewPane`, and the pure
`uploadQueueReducer`. Import `@jeswr/suite-ui/styles/components.css` after the token,
Tailwind theme and density styles. The modules preserve their React client boundaries.

`UploadDock` takes controlled `items` and `onPause/onResume/onCancel/onRetry` callbacks.
The reducer enforces valid transitions and at most three active uploads. Pass the item's
`attempt` back in progress, complete and fail events to ignore stale transport callbacks.
The caller must abort paused/cancelled requests, schedule queued work, persist the queue,
and implement storage capabilities. Set `canPause={false}` when pausing is unavailable.
Collapsed docks mount no file rows. Expanded queues use the same TanStack virtualizer as
the collections, with measured row heights and list position/count semantics. Tab moves
through the file actions across virtual windows; Up/Down and Home/End move between files,
and Escape collapses the dock and focuses its toggle. The summary live region includes
the entire queue, including rows outside the viewport.

`DropZoneOverlay` wraps a folder pane and returns `{ files: [{ file, path }], directories }`.
Paths are relative, directory paths end in `/`, and empty dropped directories are retained.
All directory reader batches are exhausted. File/folder buttons provide keyboard alternatives;
the folder picker uses the browser's `webkitdirectory` API. Non-file drags pass through.
The returned paths are display paths: the app's upload planner applies storage naming rules.
`readDrop(captured, options?)` and `filesFromPicker(files, options?)` accept `DropReadOptions`:
`maxEntries` (10,000 files and directories combined), `maxDepth` (32, with a dropped root at
depth zero), `timeoutMs` (30,000 for the whole read), and `signal`. Bounds must be finite
integers; counts/depth may be zero and the timeout must be positive. They reject/throw a
`DropReadError` with `code` equal to `limit-exceeded`, `aborted`, or `timeout`; limit errors
also identify `limit` (`maxEntries` or `maxDepth`). No partial upload is returned. Browser
read failures still propagate their original error. The synchronous picker checks bounds,
cancellation and elapsed time between files; asynchronous directory/file callbacks are
also interrupted by cancellation or the deadline, even if the browser never responds.
Pass `readOptions={{ maxEntries, maxDepth, timeoutMs }}` to `DropZoneOverlay` to override
these defaults. Escape and unmount abort traversal; Escape restores browsing and focus.
Late browser callbacks cannot deliver cancelled files. Limit/timeout errors show recovery
feedback and clear the busy state. The caller still owns any work started by `onFiles`.

`PreviewPane` takes `{ name, blob, contentType?, typedView?, details? }` as `source`.
The owning app supplies parsed typed data through `typedView={<TypedView ... />}`; the
preview never parses or displays raw data files. Unsupported types and failed media keep a
local download action. Image zoom (100–400%) supports +/−, arrow-key panning and pointer drag.
Text/Markdown offers rendered/raw views for blobs up to 1 MiB; larger files keep the download action. Markdown HTML is ignored, unsafe link schemes are
removed, and remote image requests are suppressed. The download link never carries an active
type, and SVG is shown from a `data:` URL (see "Blob URLs"). Object URLs are revoked on replacement
and unmount. Supply blobs already read through the SDK; this package makes no network reads.
The host owns preview navigation, metadata retrieval, headings and the enclosing dialog.

`SafeMarkdown` provides the same safe rendering for app content. Its optional
`linkTarget="_blank"` opens links with `rel="noopener noreferrer"` to protect unsaved work.
Omitting `linkTarget` keeps ordinary link navigation, including in `PreviewPane`.

All three accept `state` (`ready`, `loading`, `empty`, `filtered-empty` with `query`,
`error` with a classified `SurfaceError`) and an `onAction` recovery callback. They do not
classify SDK errors themselves. Error feedback keeps that callback available as Sign in
for reauth and Retry for every other category. Fixtures live at `/dev/components/upload-dock`,
`/dev/components/drop-zone-overlay`, and `/dev/components/preview-pane` in `apps/suite`.

## DS-12 typed content and storage

DS-12 adds `TypedView`, `ItemDetails`, and `PodMeter`. Import `styles/components.css`
after the token styles. `TypedView` accepts a `TypedViewData` projection from typed RDF
accessors; its registry maps RDF class IRIs to renderers and can be extended with a
caller-owned map. The suite app's `src/components/typed-view-data.ts` supplies the adapter.
Technical serialization is rendered only when `showTechnicalDetails` is true, inside a
native disclosure. Bind that prop to Settings › Advanced, never to the resource itself.

`TypedView` and `TypedRendererProps` accept an optional `resolveImage: ImageResolver`,
`(url: string, signal: AbortSignal) => Promise<string | undefined>`. Supply a stable resolver
that reads through the authenticated SDK and returns an object URL, or the SVG `data:` URL that
`imageBlobUrl` makes; a `data:` URL in the data itself is rejected. Contacts, tracks and
photos show a placeholder while resolving, after rejection/undefined/unsafe output, and
after image load errors. Reads are aborted on URL/resolver changes and unmount; late
results are ignored. The caller owns object URL creation, caching and revocation, including
URLs from aborted reads. Caller-supplied `blob:` image sources render directly without
calling the resolver. Existing HTTP(S) and local `/path` image sources still work without
a resolver; unsafe schemes, credentials and protocol-relative URLs remain rejected, and
link URL policy is unchanged. Custom registry renderers receive the resolver too.

`ItemDetails` is the content of the details pane: metadata, an actions slot, and the
structural result of `share.get`. Pass `ownerId` to exclude the owner from the people
count, resolved names in `people`, and `onManageAccess` to open the consuming screen's
share dialog. Use `variant="embedded"` inside the shell's `DetailsPane`
(`@jeswr/suite-ui/shell`) to remove ItemDetails' own border, padding and background.
Its default `variant="standalone"` keeps the standalone presentation. The shell owns
the responsive pane or sheet; the consumer owns loading, refresh and errors.
`PodMeter` takes usage in bytes and an optional quota; absent quota never implies a
percentage. All three accept `ContentSurfaceState` for loading, empty and classified errors.
Its error branch accepts `actions: ErrorRecovery`, `accessRequests`, and `retryAfterMs`,
including `ItemDetails.accessState`. Legacy `onRetry` remains a fallback for Sign in on
reauth and Retry on other categories; explicit `signIn` / `retry` actions take precedence.
Upload and preview components use the separately exported `SurfaceState`.
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
## App navigation (DS-03)

Import `@jeswr/suite-ui/styles/navigation.css` after the token, theme and density styles.
`AppRail`, `AppLauncher`, and `BottomTabBar` take `currentApp` and an optional `apps`
registry. Each registry entry supplies its native navigation path and optional Create actions.
`suiteApps` includes every implemented suite app, including Agent. All three components use
`visibleNavigationApps(apps, showBacklog)` for admission; `showBacklog` defaults to
`NEXT_PUBLIC_SHOW_BACKLOG_APPS === "1"` and can be passed explicitly by the host shell.
Visible backlog apps retain the launcher's separate Coming soon group.
The desktop rail is 56px from 768px; the mobile bar uses Home, Drive, Docs, Tasks and More.
The bell, offline and account controls are named slots on `AppRail`. The host controls
which sessions and notifications appear there.

Wrap navigation in `RailPreferencesProvider` with the active account's preference value,
update callback, loading/save state, classified error and retry callback. Components consume
that binding through `usePreferences('rail')`. This UI adapter does not implement pod storage:
SDK-APP-11 owns persistence, account isolation, cache and offline writes. The dev fixtures use
an explicitly fixture-only browser key to exercise persistence until that SDK is present.

The launcher grid renders the DS-02 `AppIcon`; `AppSlug` is the same id set as `AppId`.
While preferences are loading or failed, the Customise rail panel is read-only.

The launcher uses a Radix popover with a native search input and an ARIA layout grid of
native links. Tab enters the grid; arrows move between apps; Home/End move within a row
(Ctrl moves to the first/last app); typing filters; Enter follows the link; Escape closes
and restores trigger focus. Checkboxes and Move up/down controls provide alternatives to
pinning/reordering by drag. Backlog apps are excluded unless
`NEXT_PUBLIC_SHOW_BACKLOG_APPS=1`, then appear in a collapsed Coming soon group.

Fixtures: `/dev/components/app-rail`, `/dev/components/app-launcher`, and
`/dev/components/bottom-tab-bar`. The DS-03 browser spec writes full-page screenshots to
`artifacts/screens/DS-03/` for all configured widths/themes, with axe and 320px reflow checks.
Run it again with `NEXT_PUBLIC_SHOW_BACKLOG_APPS=1` to capture the flagged backlog states.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->
## DS-04 shell layout

Shell components live in `@jeswr/suite-ui/shell`; also import `styles/shell.css`.
`ShellFrame` accepts TopBar slots, a `SidebarNav` model, optional `DetailsPane`
content, and rail/tab-bar slots. It owns the single visible page `h1`, the
`main-content` skip target, the main scroll area and the document title
(`shellDocumentTitle(page, app)`: `page · App · Solid Suite`). Next.js routes should
also export `metadata.title` built with `shellDocumentTitle`, because the layout's
metadata title replaces a title set on mount. Content should start
at `h2`. Set `skipLink={false}` when the root layout already provides that link.

`preferences` / `onPreferencesChange` connect to the consuming app's preferences
hook. Both `sidebarOpen` and `detailsOpen` accept `null` for the responsive default
(open at ≥1024, closed below). Explicit boolean choices override that default.
Apps that own details visibility can supply `details.open` and `details.onOpenChange`.
Shell close buttons, shortcuts and sheet dismissal update that controlled state;
the saved details preference is ignored. Explicitly opened app details take priority
over the sidebar sheet on narrow viewports.

A long form on a phone keeps its Save row in view, above the keyboard, when that row has the
`data-form-actions` attribute: `<div data-form-actions>`, or `<DialogFooter data-form-actions>`.
Put `autoFocus` on the field that people fill first. The app sets `--keyboard-inset` on `<html>` to
the height that the keyboard covers; without it the row sticks to the bottom of the page.

Supply rich details through `ShellFrame.details.children`, for example:

```tsx
details={{
  title: "File details",
  children: <ItemDetails variant="embedded" title={file.name} metadata={metadata} />,
}}
```

`DetailsPane` supplies the outer padding and the desktop slot supplies the border.
The same children render inside the right-hand modal sheet below 1024px, with focus
trapping, Escape dismissal and focus restoration to the details toggle. Keep the
embedded variant on mobile too; it needs no additional border, surface or padding.
The package performs no storage or network writes; the dev fixtures use a browser
storage adapter until SDK-APP-11 is available. Bracket shortcuts ignore editable
fields, modified/composing events and unrelated dialogs. Sheets trap focus and
restore it to the corresponding TopBar control on close.
On wide viewports an unconsumed Escape inside the details pane closes it
(01-§6), except in editable fields and nested dialogs.

Sidebar width is 264px; details width is 360px. Below 1024 both use modal side
sheets and at most one is open: when saved preferences open both, the sidebar sheet
shows, the details toggle reports collapsed, and any change writes back one region. At 768 the rail remains visible; below 768 the tab-bar slot replaces it
and the TopBar is 48px. The details breakpoint follows the DS-04 task and 02-§2 (sheet below
1024), not the ≥1280 persistent pane in 01-§4 and the mockups.
Dev routes: `/dev/components/{shell,top-bar,sidebar-nav,details-pane}` in apps/suite.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
### Sync and storage capabilities

Import `CapabilityProvider`, `CapabilityGate`, `OfflinePill` (also named `SyncStatus`),
`SyncSheet`, `ConflictDialog`, `syncStatus` and their types from `@jeswr/suite-ui/sync`
or the package root. Import `@jeswr/suite-ui/styles/sync.css` after the shared component CSS.
All sync state comes from a `SyncSnapshot` prop; these components do not start network requests.
`SyncSheet` accepts optional `locale` and `now` props for locale-aware dates and a fixed clock.
`SyncSnapshot.unreadable` lists records an outbox can neither show nor send (solid-offline's
quarantined records), by ID and whether each was a conflict. The sheet lists them under
"Can't be synced", and `syncStatus` counts them after conflicts. With an `onDiscard(id)` prop
each gets a Discard button; the sheet only reports the request, so the caller confirms it and
offers undo before deleting anything.

Provide capabilities with `<CapabilityProvider capabilities={capabilities}>`.
Missing capabilities are unsupported. Gate children must be controls that forward native
`disabled` and `aria-disabled` props; fragments and multiple controls are supported.
`useRequiresOnline(online, "change sharing")` returns `{ disabled, reason }` for controls that
need a connection. Pass the current online value explicitly. `<OnlineGate online={online}>`
wraps such controls: transparent while online; offline it disables them and explains why in a
keyboard- and pointer-reachable tooltip (default `OFFLINE_REASON`, "You're offline. This needs a
connection."). Its trigger is a span, so it stays focusable inside a disabled fieldset. `ConflictDialog` calls `onChoose`
with `mine`, `theirs` or `both`; the caller applies the choice and controls when it closes.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
### Smart chips

`Chip` renders a `ChipRef` with its kind icon, resolves live metadata through an injected
callback, and exposes a hover/focus card with owner and an Open link. Unreadable references
keep their stored label and link directly to the IRI with a lock icon. `ChipPicker` supplies
a debounced combobox/listbox with arrows, Enter, Escape, composition handling and cancelled
search fencing. Import the existing components stylesheet; both components use suite tokens.

<!-- AUTHORED-BY Claude Opus 5.6 -->
### Blob URLs

A blob: URL opened on its own is a page of the app's origin. `@jeswr/suite-ui/blob-url` has no
React dependency and decides the published type, so a server's or sender's type never does:

| Use | Function | Publishes |
| --- | --- | --- |
| `download` link | `downloadBlobUrl(blob)` | known passive types as they are; everything else, HTML and SVG included, as `application/octet-stream` |
| `<img>`, any image | `await imageBlobUrl(blob)` | pixel formats as they are; SVG and others as a `data:` URL |
| `<img>`, pixels only | `rasterBlobUrl(blob)` | pixel formats; throws otherwise |
| `<audio>`, `<video>` | `mediaBlobUrl(blob)` | audio and video types; throws otherwise |
| PDF viewer | `pdfBlobUrl(blob)` | always `application/pdf` |

A refused type throws `BlobTypeError`. Untyped bytes stay untyped. The caller revokes the URL.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
Import chip UI from `@jeswr/suite-ui/chips`: `Chip`, `ChipPicker`, `ChipTextarea`,
`ChipPickerAnchor`, `ChipText` and `ChipEditorTools`. This subpath imports only the SDK's dependency-free
`chips/core` leaf; the root UI barrel does not load chip code. Pass a `search(query, signal)`
callback to composers. Rich editors provide a `ChipEditorAdapter` for query/subscription,
focus and insertion. `Chip` defers metadata until hover/focus unless `resolveOnMount` is
explicitly set for an own-pod resource. Textarea blur handlers always run; Escape restores
composer focus, while Tab or outside focus closes the picker without refocusing.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
### Template gallery

`TemplateGallery` presents built-in and pod templates in a responsive dialog. Pass
`items`, `onChoose`, `open` and `onOpenChange`; each item has `id`, `name`, `category`,
`source` (`builtin` or `user`) and optional description, app and preview. Category and
source filters, native buttons, arrow/Home/End navigation, loading/error/retry states
and optional `onDelete` are included. `busy` disables choices and dismissal while the
caller creates an item. Load `styles/components.css` for token-based light/dark styles.

Navigation's built-in app names and `SignInCard` controls use the shared
`I18nProvider` from `@jeswr/suite-i18n/react`. Standalone use defaults to English;
explicit host app names and sign-in titles remain authoritative.

<!-- AUTHORED-BY Claude Opus 5.5 -->
Navigation chrome (launcher, customise panel, loading and empty states, landmarks) is
translated the same way. The host must share one `@jeswr/suite-i18n` copy with suite-ui,
or these components fall back to English. `DirectionProvider` and `useDirection` re-export
Radix's direction context: wrap the app in `<DirectionProvider dir={dir(locale)}>` so menus,
popovers and the launcher grid's arrow keys follow RTL. Shell, navigation and sign-in styles
use logical properties; add `suite-rtl-mirror` to a directional icon to flip it under
`[dir="rtl"]`.


<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
## Controlled panels and search

Import these components and their prop types from `@jeswr/suite-ui`. Load the token, theme,
density and component styles above. `ShareDialog` also needs `styles/sharing.css`.
All eight take `PanelProps`. Omit `state` for ready content, pass empty arrays for an empty
view, and use `{ status: "loading" }` for the first load. A classified failure replaces the
rows and uses the same error and recovery contract as `ContentSurfaceState`, including
`retryAfterMs`. Keep that state object stable for each occurrence. Keep content mounted
during refresh. Supply `readOnly` as `true` or a translated explanation. The host enforces
permissions, chooses available callbacks, confirms destructive actions and owns pending
writes. Give each item a stable ID unique within its list or group.

```tsx
<DocumentOutline
  headings={headings}
  currentId={currentId}
  onSelect={focusEditorHeading}
  state={outlineState}
/>
<GlobalSearch
  open={searchOpen} onOpenChange={setSearchOpen}
  query={query} onQueryChange={setQuery}
  groups={groups} seeAllHref={searchPage}
  compact={smallScreen}
  scope={{ app: appName, active: scoped, onToggle: toggleScope }}
/>
```

### Search and commands

- `GlobalSearch` accepts ordered `GlobalSearchGroup[]`. Results carry a title, native
  `href`, optional decorative icon, parent, modified text and source. The list shows up to
  five safe links per group. Arrows cycle through them and the optional See all link.
  Enter activates the highlighted option or See all. When neither is available, the host
  can handle Enter. Empty queries show up to eight unique `recent` searches.
  `onClearRecent` reports a request to clear them. A local result shows
  the saved-copy footer. Pass `onDismissLocalHint` while the storage explanation is due.
  `compact` renders a search trigger and modal sheet. Use `inputRef` for host focus shortcuts.
  The scope button stays labeled “In {app}” and exposes the filter state through
  `aria-pressed`. Clicking it or pressing Cmd/Ctrl+Shift+F in the input calls
  `scope.onToggle`. The host owns the 250 ms search debounce, cancellation,
  stale-result protection and account history.
- `CommandPalette` accepts ordered groups of actions and native destinations, including
  recents. Each item has a label, optional keywords, icon and shortcut hint. The query is
  controlled while cmdk owns filtering and keyboard highlighting. Selection requests close.
  The caller decides when to clear the query and handles Cmd/Ctrl+K in its shortcut manager.
  Read-only mode leaves destinations available and disables commands.
- Both take `open`, `onOpenChange`, `query` and `onQueryChange`. Links accept HTTP(S) or
  single-slash local paths. Call `event.preventDefault()` in a link selection callback when
  intercepting for the host router. Modified clicks keep browser behavior.

### Documents and discussion

- `DocumentOutline` takes flat headings with levels 1–6. `currentId` tracks the current
  location independently of keyboard focus. `onSelect(id)` asks the editor to move there.
- `CommentThread` shows one root message followed by replies. Pass a `label` to distinguish
  threads, optional quote selection and copy callbacks, per-message edit/delete callbacks,
  `resolved` and `onResolveChange`. The controlled `composer` receives draft changes and
  submits the original text. Blank drafts cannot submit. The host clears successful drafts.
- `VersionHistoryPanel` takes ordered versions with host-formatted times, optional group
  headings and a current marker. `selectedId` controls preview selection. Compare, restore
  and copy receive that version's ID. The caller performs diffs, naming and confirmation.
  The outline and history use a single row tab stop with Up/Down and Home/End.

### Accounts, notifications and sharing

- `AccountSwitcher` shows the active account card, other accounts and optional copy, remove,
  add and sign-out actions. `onSwitch(id)` reports the intended account. The host owns the
  active ID, session lifetime and footer links.
- `NotificationsTray` takes Today/Earlier items with optional inline actions, links, and a
  controlled unread count (defaults to the number of unread items). Changes announce the
  full count even when the badge shows 99+. Plain link activation calls `onSelect(item, event)`
  and requests close. Call `event.preventDefault()` to route in the host. Modified clicks
  keep browser behavior. `onAction(id, actionId)`, `onDismiss(id)` and `onMarkAllRead`
  report intent. Dismissal moves focus when the caller removes the focused row.
  The host owns grouping dates, polling and read status.
- `ShareDialog` takes the resource name, summary, people with access, optional invitation and
  general audience. Supply controlled `PeoplePicker`, `RoleSelect` and `DurationChips` props
  in the invitation and each editable row. The host supplies role lists, disabled reasons,
  notification/message and purpose fields according to capabilities. Owners and inherited
  rows are static. `saving` closes open role menus and blocks edits while preserving picker
  state. Focus returns to the previous control unless the user moved it. `readOnly` retains the
  access list and Copy link. For offline or denied writes pass the relevant explanation.
  The host supplies the link to its copy handler, persists changes, and may decline a close
  request during a save.

All overlays use controlled `open` and `onOpenChange`. The account and notification
popovers include their triggers. The palette and share dialog accept a `trigger` element
and also work with external openers. Pass dates, activity text and dynamic labels already
localized. Use the host's `I18nProvider`, document direction and `DirectionProvider` for RTL.

For real layout and contrast checks from this package, run `node test/panels.browser.mjs`
after building suite-i18n. The script uses the workspace's existing Playwright, esbuild and
Tailwind tooling to render the package fixtures in memory. Set `CHROMIUM_PATH` when the
browser executable is outside Playwright's normal cache.
