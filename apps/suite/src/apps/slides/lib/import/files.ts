// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * Which files Slides takes, and how it tells what stayed behind. Kept free of the PowerPoint
 * reader, so the import dialog (or Drive) can decide what to offer without loading it.
 */
export const MAX_PPTX_BYTES = 100 * 1024 * 1024;
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Whether Slides can open a file with this name as a presentation of its own. */
export const isPresentationName = (name: string) => /\.pptx$/i.test(name);
export const isSlideTextName = (name: string) => /\.(?:md|markdown|txt)$/i.test(name);

/** Why a file can't be imported, in words for the person who chose it. */
export class ImportFileError extends Error {}

/** Why a file can't be chosen, judged by its name and size alone, or undefined if it can. */
export function importProblem({ name, size }: Pick<File, "name" | "size">): string | undefined {
  if (isPresentationName(name))
    return size > MAX_PPTX_BYTES ? "Choose a PowerPoint file smaller than 100 MB." : undefined;
  if (isSlideTextName(name))
    return size > MAX_TEXT_BYTES ? "Choose a text file smaller than 2 MB." : undefined;
  return "Slides can't open this type of file. Choose a PowerPoint (.pptx), Markdown or text file.";
}

/** One and many of each thing a slide can't hold. */
const THINGS = {
  chart: ["chart", "charts"],
  table: ["table", "tables"],
  diagram: ["diagram", "diagrams"],
  diagramText: ["diagram, kept as a list", "diagrams, kept as lists"],
  video: ["video", "videos"],
  sound: ["sound", "sounds"],
  object: ["embedded file", "embedded files"],
  equation: ["equation", "equations"],
  ink: ["ink drawing", "ink drawings"],
  shape: ["shape or line", "shapes or lines"],
  extraPicture: ["smaller picture", "smaller pictures"],
  tablePicture: ["small picture beside a table", "small pictures beside a table"],
  pictureType: ["picture of a type Slides can't show", "pictures of a type Slides can't show"],
  largePicture: ["picture that is too large", "pictures that are too large"],
  missingPicture: ["picture that isn't in the file", "pictures that aren't in the file"],
  unsavedPicture: ["picture that couldn't be saved", "pictures that couldn't be saved"],
  hidden: ["hidden object", "hidden objects"],
  link: ["link to another slide or file", "links to other slides or files"],
} as const;
/** Things a slide has or hasn't, so only the slides are counted. */
const TRAITS = {
  animation: "Animations",
  group: "Object groups",
  transition: "Slide transitions",
  background: "Background pictures",
  crop: "Picture cropping (the parts that were hidden now show)",
  comment: "Comments",
  footer: "Footers",
} as const;
export type SkippedKind = keyof typeof THINGS | keyof typeof TRAITS;
/** For each kind of thing left out, the number of the slide each one was on. */
export type Skipped = Map<SkippedKind, number[]>;
export function skip(skipped: Skipped, kind: SkippedKind, slide: number) {
  // A file may hold very many of them, so the list grows in place.
  const slides = skipped.get(kind);
  if (slides) slides.push(slide);
  else skipped.set(kind, [slide]);
}

const NAMED_SLIDES = 5;
/** What was left out, one line for each kind, such as "2 tables, on slides 3 and 7". */
export function skippedLines(skipped: Skipped): string[] {
  const list = new Intl.ListFormat("en-GB");
  return [...Object.keys(THINGS), ...Object.keys(TRAITS)].flatMap((key) => {
    const places = skipped.get(key as SkippedKind);
    if (!places) return [];
    const slides = [...new Set(places)].sort((a, b) => a - b);
    const where =
      slides.length === 1
        ? `on slide ${slides[0]}`
        : slides.length > NAMED_SLIDES
          ? `on ${slides.length} slides`
          : `on slides ${list.format(slides.map(String))}`;
    if (key in TRAITS) return [`${TRAITS[key as keyof typeof TRAITS]}, ${where}`];
    const [one, many] = THINGS[key as keyof typeof THINGS];
    return [`${places.length === 1 ? `1 ${one}` : `${places.length} ${many}`}, ${where}`];
  });
}
