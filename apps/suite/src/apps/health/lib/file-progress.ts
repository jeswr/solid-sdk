// AUTHORED-BY Claude Opus 5.6
/**
 * The same file, telling how many of its bytes have been read as a stream. For a ZIP those are the
 * packed ones, which is what can be compared with the size of the file.
 */
export function countingBytes(file: File, onRead: (bytes: number) => void): File {
  let read = 0;
  const counting = <T extends Blob>(blob: T): T => {
    const { stream, slice } = Blob.prototype;
    return Object.assign(blob, {
      stream: () =>
        stream.call(blob).pipeThrough(
          new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
            transform(chunk, controller) {
              read += chunk.byteLength;
              onRead(read);
              controller.enqueue(chunk);
            },
          }),
        ),
      slice: (...part: Parameters<Blob["slice"]>) => counting(slice.apply(blob, part)),
    });
  };
  // A file of its own, which shares the bytes and leaves the one that was chosen as it was.
  return counting(new File([file], file.name));
}
