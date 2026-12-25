// AUTHORED-BY Claude Opus 5.6
let waiting: File[] = [];

/** Files chosen on another page, for Photos to upload as soon as it opens. */
export function handOverPhotos(files: readonly File[]): void {
  waiting = [...files];
}

/** Takes the files, so that they are uploaded once. */
export function takeHandedOver(): File[] {
  const files = waiting;
  waiting = [];
  return files;
}
