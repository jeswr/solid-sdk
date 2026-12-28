// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
/** The fill-link contract. Network host/address checks belong to guarded-fetch. */
export function formUrl(value: string, development = process.env.NODE_ENV === "development"): URL {
  if (
    value.length > 4096 ||
    !/^https?:\/\//.test(value) ||
    /[\s\\]/.test(value) ||
    /^https?:\/\/[^/?#]*@/.test(value)
  )
    throw new Error("Use a complete HTTPS form address (up to 4096 characters).");
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(development && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    throw new Error("Use an HTTPS form address without a username or password.");
  return url;
}

/** The document that holds a form, without the fragment that names the form in it. */
export function formDocument(shape: string): string {
  const url = formUrl(shape);
  url.hash = "";
  return url.href;
}

/** A form kept somewhere that has no place for answers, such as a server that chooses names. */
export class NoAnswersFolderError extends Error {
  constructor() {
    super("This form's address has no matching place for answers.");
    this.name = "NoAnswersFolderError";
  }
}

/**
 * Where a form's answers go: `<name>-answers/`, next to `<name>.ttl`. The author's app makes this
 * folder and a person answering works it out from the form's address alone, so nothing written
 * inside a form (which may come from anyone) can send answers anywhere else. It is always in the
 * form document's own folder, so always on the form owner's storage.
 */
export const answersFolder = (shape: string): string => folderBeside(shape, "answers");
/**
 * Where a form's pictures are: `<name>-pictures/`, worked out in the same way and for the same
 * reason. An address inside a form could tell somebody else who opens it.
 */
export const picturesFolder = (shape: string): string => folderBeside(shape, "pictures");
function folderBeside(shape: string, what: "answers" | "pictures"): string {
  const document = new URL(formDocument(shape));
  const name = /\/([A-Za-z0-9][\w-]*)\.ttl$/.exec(document.pathname)?.[1];
  if (!name || document.search) throw new NoAnswersFolderError();
  return new URL(`${name}-${what}/`, document).href;
}
/** The names pictures are kept under. A form that names anything else shows no picture. */
export const PICTURE_NAME = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.(?:png|jpg|gif|webp)$/;
export function pictureUrl(shape: string, name: string): string {
  if (!PICTURE_NAME.test(name)) throw new Error("Not a picture of this form");
  return `${picturesFolder(shape)}${name}`;
}

/** A name for a file that comes with the answer `id`, never the same twice. */
export const newFileName = (id: string) => `${id}-file-${crypto.randomUUID()}`;
/** Some servers add an ending to the name. The answer that a file in an answers folder came with, or undefined for anything else. */
export const fileOwner = (url: string): string | undefined =>
  /\/([\w-]+)-file-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?:\.(?!ttl$)\w{1,8})?$/.exec(url)?.[1];

/** The link an author gives to the people who should answer. */
export function fillLink(origin: string, shape: string): string {
  return `${origin}/forms/f?form=${encodeURIComponent(shape)}`;
}

/** The part of the address bar that names an open form: its file name, or its full address. */
export function formParam(url: string, container: string): string {
  return url.startsWith(container) ? url.slice(container.length) : url;
}
/** Where the app shows one of the person's own forms. */
export function formHref(url: string, container: string): string {
  return `/forms?form=${encodeURIComponent(formParam(url, container))}`;
}
/** Where deleted forms wait. */
export const TRASH = "/forms?view=trash";
