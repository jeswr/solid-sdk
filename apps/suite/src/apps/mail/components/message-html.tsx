// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useRef, useState } from "react";
import { composeHref } from "../lib/client";

const STYLE = `html{background:transparent}body{margin:0;font:15px/1.6 system-ui,sans-serif;overflow-wrap:anywhere}
img{max-width:100%}pre{white-space:pre-wrap}table{max-width:100%}
blockquote{margin:8px 0;padding-inline-start:12px;border-inline-start:2px solid GrayText}`;
/** Longer mail scrolls inside its frame. */
const MAX_HEIGHT = 20_000;

/**
 * A formatted message. The markup is already sanitised (`sanitizeMessageHtml`) and nothing in the
 * frame can run or load: the sandbox never allows scripts, and the policy blocks every request.
 * The frame shares this page's origin only so that its height can be measured; that is safe
 * because without `allow-scripts` no code of the message exists to use it.
 */
export function MessageHtml({ html, title }: { html: string; title: string }) {
  const router = useRouter();
  const scheme = useTheme().resolvedTheme === "dark" ? "dark" : "light";
  const [height, setHeight] = useState(120);
  const release = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => release.current?.(), []);
  const loaded = useCallback(
    (frame: HTMLIFrameElement) => {
      release.current?.();
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      const measure = () => setHeight(Math.min(MAX_HEIGHT, doc.documentElement.offsetHeight + 4));
      const click = (event: Event) => {
        const link = (event.target as Element | null)?.closest?.("a[href]");
        const href = link && composeHref(link.getAttribute("href") as string);
        if (!href) return;
        event.preventDefault();
        router.push(href);
      };
      measure();
      const watcher =
        typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
      watcher?.observe(doc.body);
      doc.addEventListener("click", click);
      release.current = () => {
        watcher?.disconnect();
        doc.removeEventListener("click", click);
      };
    },
    [router],
  );
  return (
    <>
      {/<img\b/i.test(html) && <p className="mail-muted">Images in this message aren't shown.</p>}
      <iframe
        title={title}
        className="mail-html"
        style={{ height, colorScheme: scheme }}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        onLoad={(event) => loaded(event.currentTarget)}
        srcDoc={`<!doctype html><html lang="en"><head><title>Mail message</title><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><meta name="color-scheme" content="${scheme}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>${STYLE}</style></head><body>${html}</body></html>`}
      />
    </>
  );
}
