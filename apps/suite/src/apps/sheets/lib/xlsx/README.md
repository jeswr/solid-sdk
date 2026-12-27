<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Excel files

`readXlsx` and `writeXlsx` run in the browser without loading Univer.

Both directions preserve worksheet order and names, numbers, text, booleans,
formulas and their cached values, cell number formats (including date/time formats),
bold, italic, underline, strikethrough, font size, typeface and colour, solid fill colour and
left/right/top/bottom borders, alignment and wrapping, merged cells, frozen panes, column widths
and row heights, hidden rows, columns and sheets, sheet tab colours, web and mail links on text
cells, defined names, filter buttons, conditional formatting, data validation and charts. Import reads shared
strings and inline strings and joins rich text runs into plain text. Rows without
`r` follow the previous row (starting at 1); cells without `r` follow the previous
cell in their row (starting at column A). Duplicate positions are rejected. Errors and
ISO dates become day numbers in cells whose format shows a date, and text in others. Booleans accept `1` and `TRUE`. Export uses inline strings. Dates stored as Excel
serial numbers keep their number format. Width conversion is approximate:
Excel characters × 7 + 5 pixels; row points × 96/72 pixels.
Number formats include built-in IDs 0–22, 37–49 and custom
`numFmt` codes. Other built-in IDs and inherited row/column formats are omitted.

Import turns an Excel shared formula (a formula filled down or across) into one
Univer formula group (`si`), so every cell keeps its formula; a cell outside the
group's range keeps only its cached value. Export does the reverse when the group's
first cell holds the formula; other groups keep their cached values. An array
formula keeps its formula in its first cell, and the cached results in the rest of
its range are dropped so Univer can spill into them. Export writes a formula that fills
several cells (`filledRanges`, set by the engine's `exportSnapshot`) as a dynamic array with its
results, so a pivot table (`PIVOTBY`) shows its values even in an Excel that lacks the function. The
`_xlfn.`/`_xlws.` prefixes of newer Excel functions, `_xleta.` before a function named as an
argument and `_xlpm.` before a LAMBDA's parameters are removed on import and added
back on export (outside string literals and quoted sheet names). LET's
names are not carried over. The engine has no tables, so references to
one (`Sales[Amount]`, `Sales[[#This Row],[Price]]`) are written as cell ranges (`table-refs.ts`).
Formula text is preserved
even when Excel cannot evaluate it. Where a sheet gets another name on export, formulas, defined
names and rules get it too, except for a name inside a text, as INDIRECT takes one. Excel recalculates formulas when opening exports. Frozen rows and
columns are the first ones shown from the sheet view's top-left cell, as in Excel.
Sheet names on export are limited to 31 characters, stripped of Excel-invalid
characters and leading/trailing apostrophes, and made nonempty and unique. Cell
text is cut to Excel's 32,767-character limit, widths to 255 characters and
heights to 409 points; number formats over 255 characters and NaN or infinite
numbers are left out.

Cell styling maps `styles.xml` fonts, fills, borders and alignment to Univer's style model in
`styles.ts`. Colours are read from `rgb`, the workbook's theme and indexed palette (or the
default ones) with their tint. Automatic and system colours, the default text colour (theme
dark 1), pattern and gradient fills, diagonal borders and unknown border styles are left unset
rather than rejected. Every underline kind becomes a single underline. The size and typeface of
the workbook's first font are its usual ones and are not set on each cell. Export writes explicit
RGB colours and each distinct font, fill, border and format once; colours Univer stores in a form
other than hex or `rgb()` are left out. Turned text and indents are kept,
an Excel indent as 9 px of padding. Imported
styles count towards the text limit per cell, apart from placement.

Rules (`rules.ts`) are kept when both sides have them. A limit of a colour scale or data bar
that is taken from a cell becomes a formula. Icon sets, and comparisons with another cell, have no counterpart in the engine's import shape and are counted as left out. Export skips a
rule or name that would stop Excel from opening the file, such as a written-out list longer than
255 characters or with a comma in a choice. The colours of a list's choices stay behind. Excel has
no tick box as a rule, so one is written as the list `TRUE,FALSE` and read back as a tick box.

Links (`extras.ts`) must pass the suite's `validLink`; others are never made clickable. A link on
a number or a formula, or to a place in the workbook, is left out and the cell kept. Each line of a
cell's text gets the link. At most 5,000 defined names are read.

Charts (`charts.ts`) of the kinds this app draws (column, bar, line, area, columns with one line, pie, scatter) are kept when
their names, labels and values form one rectangle that this app reads the same way; otherwise they
are left out rather than drawn wrongly. Stacked columns, bars and areas stay stacked.
Straight trend lines on line and scatter charts are kept when every series has one; other trend lines
are left out and listed. Columns with a line must have the line's cells last. A second scale, or
stacked columns, in such a chart is dropped and listed.
Doughnuts become pies, 100% stacks show amounts and stacked lines start from zero, and each is
listed for the person. At most 100 charts are read.
A chart is written where it lies, or beside its data if it was never placed.

`readXlsx` adds what it left out to `options.leftOut`, in words for the person: comments, pictures,
shapes, other charts and rules, pivot tables (their values stay), chart sheets, sheet protection,
links to other workbooks and formatting on part of a cell's text. Filters keep their buttons, not
their choices, so rows they hid are shown. Print settings and other workbook metadata are omitted
without a note. Files with macros (.xlsm) are rejected. A part that only holds such
extras and can't be read never stops the cells from being imported. Workbooks that count days
from 1904 have their dates moved to the 1900 calendar.

Import rejects DTDs, malformed XML, unsafe relationship targets, duplicate cell
references, rows and ZIP entries, worksheets that share a part, overlapping column
ranges or merged cells, and files over these limits: 50 MiB compressed (also checked
before the sidebar reads a file), 1,000 ZIP entries, 20 MiB per part and 100 MiB in
total inflated (counted as the bytes inflate, since the sizes a ZIP declares can't
be trusted), 2 million `<` delimiters per decoded XML part (checked before DOM
parsing), 200 worksheets, 100,000 rows, 16,384 columns, 2 million cells or occupied
grid positions (row heights and merges count as cells), 10,000 merges per workbook,
and 20 million characters of cell text and formulas (a shared string counts once
per cell that uses it).

The workbook part is resolved from the package's `officeDocument` relationship in
`_rels/.rels`; worksheets, shared strings and styles are resolved relative to that
workbook through its relationships. Transitional and strict relationship types are
accepted. Conventional workbook, strings and styles paths are used only when the
corresponding relationship is absent and the conventional part exists; an explicit
missing or unsafe target is rejected. Only content types, package/workbook
relationships and resolved workbook, strings, styles, theme, worksheet, table, comment, drawing
and chart parts are
inflated, so media and unreferenced conventional parts don't count. Discovery and
part extraction share one inflated-byte budget; each selected part is inflated
once.

Empty rows past the row limit and one-cell merges are skipped. Elements are read
only at their schema positions (cells in `sheetData` rows, and so on), so nesting
can't multiply the work. Sheet IDs are generated.
