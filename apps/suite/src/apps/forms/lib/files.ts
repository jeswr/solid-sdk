// AUTHORED-BY Claude Opus 5.6
/** What an author can ask for. The person answering is held to it; the storage can't be. */
export const fileKinds = {
  any: { name: "Any kind of file", accept: "*/*" },
  pictures: { name: "Pictures", accept: "image/*" },
  pdf: { name: "PDF documents", accept: "application/pdf" },
} as const;
export type FileKind = keyof typeof fileKinds;
export const fileCounts = [1, 5, 10] as const;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const matches = (kind: FileKind, { type, name }: File) =>
  kind === "any" ||
  (kind === "pictures"
    ? type.startsWith("image/")
    : type === "application/pdf" || (!type && /\.pdf$/i.test(name)));

/** Why a file can't be sent, in words for the person who chose it. */
export function refusal(kind: FileKind, file: File): string | undefined {
  const name = fileName(file.name);
  if (!matches(kind, file))
    return kind === "pictures" ? `“${name}” isn't a picture.` : `“${name}” isn't a PDF.`;
  if (!file.size) return `“${name}” is empty.`;
  if (file.size > MAX_FILE_BYTES) return `“${name}” is larger than 10 MB.`;
  return undefined;
}

/**
 * A name as it can be shown and saved. It was chosen by whoever sent the file: characters that
 * hide its real ending, or that mean something in a path, are left out.
 */
export function fileName(name: string): string {
  const clean = name
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  if (clean.length <= 120) return clean || "File without a name";
  const ending = /\.\w{1,8}$/.exec(clean)?.[0] ?? "";
  return `${clean.slice(0, 119 - ending.length)}…${ending}`;
}

const PICTURES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};
/** The kind of picture a file says it is, for those that a page can show safely. */
export const pictureType = (name: string): string | undefined => {
  const ending = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return Object.hasOwn(PICTURES, ending) ? PICTURES[ending] : undefined;
};

/** What a picture is called in the form's own folder for pictures: a new name for every one. */
export function newPictureName(type: string): string | undefined {
  const ending = Object.keys(PICTURES).find((one) => PICTURES[one] === type);
  return ending && `${crypto.randomUUID()}.${ending}`;
}

/**
 * Files wait on the device until the answer is sent. Until then an answer names each by a token,
 * so that everything else handles them like any other answer.
 */
export type ChosenFiles = Map<string, File>;
export function chooseFile(chosen: ChosenFiles, file: File): string {
  // An address, as the stored answer will be, at a name that is reserved for leading nowhere.
  const token = `https://file.invalid/${crypto.randomUUID()}`;
  chosen.set(token, file);
  return token;
}
