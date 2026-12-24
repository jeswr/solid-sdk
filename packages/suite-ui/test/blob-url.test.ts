// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  BlobTypeError,
  downloadBlobUrl,
  imageBlobUrl,
  mediaBlobUrl,
  pdfBlobUrl,
  rasterBlobUrl,
} from "../src/blob-url.js";

const create = vi.fn((_blob: Blob) => "blob:published");
beforeEach(() => {
  create.mockClear();
  URL.createObjectURL = create;
});
afterEach(() => vi.restoreAllMocks());
const blob = (type: string) => new Blob(["bytes"], { type });
const published = () => create.mock.calls[0]?.[0];

it.each([
  "text/html",
  "text/html;charset=utf-8",
  "image/svg+xml",
  "application/xml",
  "application/xhtml+xml",
  "text/javascript",
  "",
])("downloads %s as untyped bytes", (type) => {
  expect(downloadBlobUrl(blob(type))).toBe("blob:published");
  expect(published()?.type).toBe("application/octet-stream");
  expect(published()?.size).toBe(5);
});

it.each([
  "image/png",
  "image/jpeg",
  "image/heic",
  "image/vnd.microsoft.icon",
])("publishes %s without copying it", async (type) => {
  const image = blob(type);
  rasterBlobUrl(image);
  await imageBlobUrl(image);
  expect(create.mock.calls).toEqual([[image], [image]]);
});

it.each([
  "text/csv;charset=utf-8",
  "application/pdf",
  "application/zip",
  "application/fhir+json",
  "image/png",
  "video/mp4",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
])("downloads %s under its own type", (type) => {
  const file = blob(type);
  downloadBlobUrl(file);
  expect(create.mock.calls).toEqual([[file]]);
});

it("publishes the bare type when the server added parameters", () => {
  rasterBlobUrl(blob("image/png; charset=utf-8"));
  expect(published()?.type).toBe("image/png");
});

it.each(["image/svg+xml", "image/unknown"])("shows %s from an opaque data URL", async (type) => {
  expect(await imageBlobUrl(blob(type))).toBe(`data:${type};base64,Ynl0ZXM=`);
  expect(() => rasterBlobUrl(blob(type))).toThrow(BlobTypeError);
  expect(create).not.toHaveBeenCalled();
});

it.each(["text/html", "application/xhtml+xml"])("refuses %s as an image", async (type) => {
  await expect(imageBlobUrl(blob(type))).rejects.toThrow(BlobTypeError);
  expect(create).not.toHaveBeenCalled();
});

it("shows untyped image bytes as untyped", async () => {
  await imageBlobUrl(blob(""));
  expect(published()?.type).toBe("application/octet-stream");
});

it.each(["audio/mpeg", "video/quicktime", "application/ogg"])("plays %s as it is", (type) => {
  mediaBlobUrl(blob(type));
  expect(published()?.type).toBe(type);
});

it("plays untyped bytes as untyped and refuses other types", () => {
  mediaBlobUrl(blob(""));
  expect(published()?.type).toBe("application/octet-stream");
  for (const type of ["text/html", "image/svg+xml", "audio/x+xml"])
    expect(() => mediaBlobUrl(blob(type))).toThrow(BlobTypeError);
});

it("opens any bytes as PDF and nothing else", () => {
  pdfBlobUrl(blob("text/html"));
  expect(published()?.type).toBe("application/pdf");
});
