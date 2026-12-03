import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function proxy(req: NextRequest): Promise<Response> {
  const base =
    process.env.API_INTERNAL_URL ||
    (process.env.NODE_ENV === "production" ? "http://api:8080" : "http://localhost:8080");
  const target = new URL(req.nextUrl.pathname + req.nextUrl.search, base);
  const client = target.protocol === "https:" ? https : http;
  const isSSE = req.nextUrl.pathname === "/api/events";

  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (!HOP_BY_HOP.has(k) && k !== "host") headers[key] = value;
  });

  return new Promise<Response>((resolve) => {
    const upstreamReq = client.request(
      target,
      {
        method: req.method,
        headers,
        timeout: isSSE ? 0 : 600_000,
      },
      (upstreamRes) => {
        const resHeaders = new Headers();
        for (const [key, val] of Object.entries(upstreamRes.headers)) {
          if (!val || HOP_BY_HOP.has(key.toLowerCase())) continue;
          if (Array.isArray(val)) {
            for (const v of val) resHeaders.append(key, v);
          } else {
            resHeaders.set(key, val);
          }
        }
        const status = upstreamRes.statusCode ?? 502;
        const hasBody = req.method !== "HEAD" && status !== 204 && status !== 304;
        const body = hasBody ? (Readable.toWeb(upstreamRes) as unknown as ReadableStream) : null;
        resolve(new Response(body, { status, headers: resHeaders }));
      },
    );

    upstreamReq.on("timeout", () => {
      upstreamReq.destroy(new Error("Upstream API timeout"));
    });

    upstreamReq.on("error", (err) => {
      const msg = err.message || (err as NodeJS.ErrnoException).code || String(err);
      resolve(
        Response.json(
          { error: `API proxy error (${target.origin}): ${msg}` },
          { status: 502 },
        ),
      );
    });

    req.signal.addEventListener("abort", () => {
      upstreamReq.destroy();
    });

    if (req.body && req.method !== "GET" && req.method !== "HEAD") {
      Readable.fromWeb(req.body as unknown as WebReadableStream).pipe(upstreamReq);
    } else {
      upstreamReq.end();
    }
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const HEAD = proxy;
export const OPTIONS = proxy;
