// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useRef, useState } from "react";
import { composeHref, isForbidden } from "../lib/client";
import { inlineImages } from "../lib/mime";
import { mailHttpError } from "../lib/model";
import { useMail } from "../state/mail-context";
import { foldQuotes, placeImages, showLinkHosts } from "./message-frame";
import { fitFrameToPaper } from "./print";

// `break-word` splits a long word only when nothing else fits: a table keeps whole words, and one
// that is too wide scrolls inside the frame. Printers can omit backgrounds, so on paper even
// inline white text needs dark ink. The sender's colours are left alone on screen.
const STYLE = `html{overflow-x:auto;color:CanvasText}body{margin:0;font:15px/1.6 system-ui,sans-serif;overflow-wrap:break-word}
img{max-width:100%;height:auto}img:not([src]){display:none}[data-alt]{font-style:italic}
pre{white-space:pre-wrap}table{max-width:100%}
blockquote{margin:8px 0;padding-inline-start:12px;border-inline-start:2px solid GrayText}
summary{cursor:pointer;padding:8px 0;font-size:12px}
[data-goes-to]{all:initial;unicode-bidi:isolate;direction:ltr;font:14px system-ui,sans-serif;color:CanvasText;background:Canvas}
@media print{
html{color-scheme:light;overflow:visible}
body,body *{color:#000 !important;background-color:transparent !important;overflow-wrap:anywhere;max-width:100%}
a[href]{text-decoration:underline}
summary{display:none}
}`;
/** Longer mail scrolls inside its frame. */
const MAX_HEIGHT = 20_000;
const NONE: ReadonlyMap<string, string> = new Map();

/**
 * The picture itself as an address. A frame without cookies is a place of its own to the browser,
 * where this page's `blob:` addresses lead nowhere.
 */
async function pictureAddress(picture: Blob): Promise<string> {
  const bytes = new Uint8Array(await picture.arrayBuffer());
  let binary = "";
  // A call takes a limited number of arguments.
  for (let at = 0; at < bytes.length; at += 32_768)
    binary += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return `data:${picture.type};base64,${btoa(binary)}`;
}

/** The images the message brought along, read from its original only when it shows any. */
function useInlineImages(html: string, original: string | undefined) {
  const { client } = useMail();
  const wanted = html.includes("data-inline-cid=");
  const [state, setState] = useState<{ urls: ReadonlyMap<string, string>; error?: string }>({
    urls: NONE,
  });
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const read = async () => {
      if (!original) throw new Error("The message has no original");
      const response = await client.binaryFetch(original);
      if (!response.ok) throw mailHttpError(response.status);
      const images = await inlineImages(await response.arrayBuffer());
      const urls = await Promise.all(
        [...images].map(async ([id, blob]) => [id, await pictureAddress(blob)] as const),
      );
      if (live) setState({ urls: new Map(urls) });
    };
    read().catch((failure: unknown) => {
      if (live)
        setState({
          urls: NONE,
          error: isForbidden(failure)
            ? "You don't have access to these images."
            : "Couldn't load the images that came with this message.",
        });
    });
    return () => {
      live = false;
    };
  }, [client, original, wanted]);
  return state;
}

/**
 * A formatted message. The markup is already sanitised (`sanitizeMessageHtml`) and nothing in the
 * frame can run: the sandbox never allows scripts. The policy blocks every request; it admits
 * images the message carries itself, and images from the web only while the reader asks for them.
 * The frame shares this page's origin only so that its height can be measured, its quotes folded
 * and its images filled in from here; that is safe because without `allow-scripts` no code of
 * the message exists to use it.
 */
export function MessageHtml({
  html,
  title,
  original,
  webImages = [],
  showImages = false,
  onShowImages,
}: {
  html: string;
  title: string;
  /** Where the message is kept as it arrived, which holds its own images. */
  original?: string | undefined;
  /** The addresses of its images on the web. */
  webImages?: readonly string[] | undefined;
  showImages?: boolean;
  onShowImages?: () => void;
}) {
  const router = useRouter();
  const dark = useTheme().resolvedTheme === "dark";
  // Mail that brings its own colours expects white paper under them.
  const paper = dark && /\bbgcolor="|\bstyle="(?:[^"]*;)?(?:background-)?color:/.test(html);
  const scheme = dark && !paper ? "dark" : "light";
  const [height, setHeight] = useState(120);
  const inline = useInlineImages(html, original);
  const images = useRef({ urls: inline.urls, web: showImages ? webImages : [] });
  images.current = { urls: inline.urls, web: showImages ? webImages : [] };
  const frame = useRef<HTMLIFrameElement>(null);
  const release = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => release.current?.(), []);
  useEffect(() => fitFrameToPaper(() => frame.current), []);
  const fill = useCallback(() => {
    const element = frame.current;
    const doc = element?.contentDocument;
    if (!element || !doc?.body) return;
    // Where the browser can leave cookies out, nothing is requested until it says it does.
    const bare = !("credentialless" in element) || element.credentialless === true;
    placeImages(doc, images.current.urls, bare ? images.current.web : []);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: images that arrive later are filled in then
  useEffect(fill, [fill, inline.urls]);
  const loaded = useCallback(
    (element: HTMLIFrameElement) => {
      release.current?.();
      const doc = element.contentDocument;
      if (!doc?.body) return;
      foldQuotes(doc);
      showLinkHosts(doc);
      fill();
      // "Show images" goes when it is pressed, so the reading goes on in the message.
      if (showImages && document.activeElement === document.body) element.focus();
      const measure = () => {
        const page = doc.documentElement;
        // Room for the bar under mail that is wider than its frame.
        const bar = page.scrollWidth > page.clientWidth ? 20 : 4;
        setHeight(Math.min(MAX_HEIGHT, page.offsetHeight + bar));
      };
      const click = (event: Event) => {
        const link = (event.target as Element | null)?.closest?.("a[href]");
        const href = link && composeHref(link.getAttribute("href") as string);
        if (!href) return;
        event.preventDefault();
        router.push(href);
      };
      // Mail's own keys also work after a click into the message.
      const keydown = (event: KeyboardEvent) => {
        if (event.key.length > 1 && event.key !== "Escape" && event.key !== "Delete") return;
        if (event.key === " ") return;
        const { key, shiftKey, ctrlKey, metaKey, altKey, repeat } = event;
        const copy = { key, shiftKey, ctrlKey, metaKey, altKey, repeat };
        const taken = !element.dispatchEvent(
          new KeyboardEvent("keydown", { ...copy, bubbles: true, cancelable: true }),
        );
        if (taken) event.preventDefault();
      };
      measure();
      const watcher =
        typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
      watcher?.observe(doc.body);
      doc.addEventListener("click", click);
      doc.addEventListener("keydown", keydown);
      release.current = () => {
        watcher?.disconnect();
        doc.removeEventListener("click", click);
        doc.removeEventListener("keydown", keydown);
      };
    },
    [router, fill, showImages],
  );
  const sources = [
    ...(html.includes("data-inline-cid=") ? ["data:"] : []),
    ...(showImages ? ["https:"] : []),
  ];
  return (
    <>
      {!showImages && webImages.length > 0 && (
        <div className="mail-images-note">
          <span>Images from the web aren't shown.</span>
          <Button variant="ghost" size="sm" onClick={onShowImages}>
            Show images
          </Button>
        </div>
      )}
      {inline.error && <p className="mail-muted">{inline.error}</p>}
      <iframe
        // The policy of a page can't change, so another one is another page.
        key={String(showImages)}
        ref={frame}
        title={title}
        className="mail-html"
        style={{ height, colorScheme: scheme }}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        // Requests from the frame carry no cookies, where the browser knows how to promise that.
        // An empty string would count as "no" in the React that Next brings.
        {...(showImages ? { credentialless: "true" } : {})}
        onLoad={(event) => loaded(event.currentTarget)}
        srcDoc={`<!doctype html><html lang="en"><head><title>Mail message</title><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${sources.join(" ") || "'none'"}; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><meta name="color-scheme" content="${scheme}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>${STYLE}${paper ? "body{background:#fff;padding:12px}" : "html{background:transparent}"}</style></head><body>${html}</body></html>`}
      />
    </>
  );
}
