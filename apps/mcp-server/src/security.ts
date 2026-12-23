// AUTHORED-BY Codex GPT-6.1-Sol
import { createHash, timingSafeEqual } from "node:crypto";

/** The one style sheet the pages use; the policy names its hash, so no other style can run. */
const STYLE = `:root{color-scheme:light dark;font:1rem/1.55 system-ui,sans-serif}
body{background:Canvas;color:CanvasText;margin:0;padding:2rem 1.25rem;overflow-wrap:anywhere}
main{max-width:34rem;margin:auto}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 1rem}
h2{font-size:1.05rem;margin:1.5rem 0 .5rem}
ul{margin:0;padding-inline-start:1.25rem}
li+li{margin-top:.35rem}
form{margin:1.5rem 0}
label{display:block;font-weight:600;margin-bottom:.35rem}
input:not([type=hidden]){box-sizing:border-box;width:100%;min-height:2.75rem;padding:.5rem .75rem;font:inherit;border:1px solid GrayText;border-radius:.5rem}
#webid-error{margin:0 0 .5rem;padding-inline-start:.75rem;border-inline-start:4px solid light-dark(#b42318,#ff9d94);color:light-dark(#b42318,#ff9d94)}
input[aria-invalid=true]{border-color:light-dark(#b42318,#ff9d94)!important}
#webid-help{margin:.5rem 0 1rem;font-size:.9rem}
button,main>p>a:only-child{display:inline-block;min-height:2.75rem;box-sizing:border-box;padding:.55rem 1.25rem;margin:0 .75rem .5rem 0;font:inherit;font-weight:600;text-decoration:none;border:1px solid light-dark(#1d4ed8,#93b4ff);border-radius:.5rem;background:Canvas;color:light-dark(#1d4ed8,#93b4ff);cursor:pointer}
button:first-of-type,main>p>a:only-child{background:light-dark(#1d4ed8,#93b4ff);color:light-dark(#fff,#0b1533)}
:focus-visible{outline:3px solid light-dark(#1d4ed8,#93b4ff);outline-offset:2px}
details{font-size:.9rem}
summary{cursor:pointer;padding:.5rem 0}`;
const STYLE_HASH = createHash("sha256").update(STYLE).digest("base64");

export function secureResponse(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return response;
}

export function equalSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ] as string,
  );
}

export function page(title: string, content: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main><h1>${escapeHtml(title)}</h1>${content}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

export function publicOrigin(value: string): URL {
  const url = new URL(value);
  if (
    url.origin !== value ||
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw new Error("MCP_PUBLIC_ORIGIN must be an HTTPS origin or loopback HTTP origin");
  return url;
}

export async function form(request: Request): Promise<URLSearchParams> {
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
    "application/x-www-form-urlencoded"
  )
    throw new Error("Invalid form");
  const reader = request.body?.getReader();
  let text = "";
  let size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 16_384) {
          void reader.cancel().catch(() => {});
          throw new Error("Form too large");
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  const result = new URLSearchParams(text);
  for (const name of result.keys())
    if (result.getAll(name).length !== 1) throw new Error("Duplicate form field");
  return result;
}
