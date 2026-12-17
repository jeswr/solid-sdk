// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5
/** Serves the synthetic lender site on 127.0.0.1 at an ephemeral port chosen by the OS. */
import { createServer } from "http";
import type { AddressInfo } from "net";
import { LENDERS, lender } from "../lenders.js";
import { bookedPage, bookPage, indexPage, quotePage, resultPage } from "./pages.js";

export interface LenderSite {
  readonly origin: string;
  readonly requests: string[];
  close(): Promise<void>;
}

function route(url: URL): string | undefined {
  if (url.pathname === "/") return indexPage();
  const [, id, view] = url.pathname.split("/");
  if (!id || !LENDERS.some((l) => l.id === id)) return;
  const info = lender(id);
  if (view === "quote") return quotePage(info);
  if (view === "result") return resultPage(info, url.searchParams);
  if (view === "book") return bookPage(info);
  if (view === "booked") return bookedPage(info, url.searchParams);
  return;
}

export async function startLenderSite(): Promise<LenderSite> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push(`${req.method} ${url.pathname}${url.search}`);
    const html = req.method === "GET" ? route(url) : undefined;
    res.writeHead(html ? 200 : 404, {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex",
    });
    res.end(html ?? "<!doctype html><title>Not found</title><p>Not found</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}
