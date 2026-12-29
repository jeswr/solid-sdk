// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import model, { maxBodyBytes, modelConfigured, modelPath } from "../api/model.ts";

export default async function modelFunction(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("X-Robots-Tag", "noindex");
  const path = req.url?.split("?", 1)[0];
  if (path !== modelPath) {
    res.statusCode = 404;
    res.end();
    return;
  }

  try {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }

    let body: Buffer<ArrayBuffer> | undefined;
    if (modelConfigured && req.method === "POST") {
      const chunks: Buffer[] = [];
      let size = 0;
      // Leave the socket open long enough to send the 413 when exiting the read early.
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.byteLength;
        if (size > maxBodyBytes) {
          res.statusCode = 413;
          res.end();
          return;
        }
        chunks.push(bytes);
      }
      if (size > 0) body = Buffer.concat(chunks, size);
    }

    // The proxy uses only the fixed path and the Origin header from the incoming request.
    const request = new Request(`https://model.invalid${modelPath}`, {
      method: req.method,
      headers,
      body,
    });
    const response = await model.fetch(request);
    res.statusCode = response.status;
    for (const [key, value] of response.headers) res.setHeader(key, value);

    if (response.body && req.method !== "HEAD") await pipeline(response.body, res);
    else res.end();
  } catch {
    if (res.destroyed) return;
    if (res.headersSent) res.destroy();
    else {
      res.statusCode = 400;
      res.end();
    }
  }
}
