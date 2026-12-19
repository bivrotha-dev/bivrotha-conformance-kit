// The edge the client under test talks to. Mock mode answers from a script and records every
// request; proxy mode (--live) forwards to the real edge and records both sides.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Recorded } from "./compare";

/** A scripted answer: a bare status, or a status with headers (`{ status: 429, headers: { "retry-after": "1" } }`). */
export type Answer = number | { status: number; headers?: Record<string, string> };

/** How the edge behaves when no scripted answer is left. */
export type Net = "ok" | "offline" | "503";

export interface EdgeOptions {
  /** Forward to this edge instead of answering. */
  forward?: string;
  /** Status of an ordinary answer. Default 202. */
  okStatus?: number;
}

export class Edge {
  readonly requests: Recorded[] = [];
  private queue: Answer[] = [];
  private net: Net = "ok";
  private server: Server | undefined;
  private port = 0;

  constructor(private readonly o: EdgeOptions = {}) {}

  /** Starts listening on a free local port. */
  async start(): Promise<void> {
    const server = createServer((req, res) => void this.handle(req, res));
    this.server = server;
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    this.port = (server.address() as AddressInfo).port;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = undefined;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((ok) => s.close(() => ok()));
  }

  /** Forgets recorded requests and starts the next case with these scripted answers. */
  reset(responses: Answer[] = []): void {
    this.requests.length = 0;
    this.queue = [...responses];
    this.net = "ok";
  }

  setNet(n: Net): void {
    this.net = n;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url ?? "/", this.url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers))
      headers[k] = Array.isArray(v) ? v.join(", ") : (v ?? "");
    let body: unknown = null;
    try {
      body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
    } catch {
      // not JSON: recorded as null
    }
    const rec: Recorded = {
      method: req.method ?? "GET",
      path: url.pathname,
      search: url.search,
      headers,
      body,
      status: 0,
    };
    this.requests.push(rec);
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    if (req.method === "OPTIONS") {
      rec.status = 204;
      res.writeHead(204, cors).end();
      return;
    }
    if (this.o.forward) return this.proxy(req, res, rec, raw, cors);
    const scripted = this.queue.shift();
    if (scripted === undefined && this.net === "offline") {
      req.socket.destroy();
      return;
    }
    const a = scripted ?? (this.net === "503" ? 503 : (this.o.okStatus ?? 202));
    const status = typeof a === "number" ? a : a.status;
    rec.status = status;
    res.writeHead(status, {
      "content-type": "application/json",
      ...cors,
      ...(typeof a === "number" ? {} : a.headers),
    });
    res.end("{}");
  }

  private async proxy(
    req: IncomingMessage,
    res: ServerResponse,
    rec: Recorded,
    raw: Buffer,
    cors: Record<string, string>,
  ): Promise<void> {
    const target = `${(this.o.forward ?? "").replace(/\/$/, "")}${rec.path}${rec.search}`;
    const headers = { ...rec.headers };
    for (const h of ["host", "content-length", "connection", "accept-encoding"]) delete headers[h];
    try {
      const r = await fetch(target, {
        method: rec.method,
        headers,
        ...(raw.length ? { body: new Uint8Array(raw) } : {}),
      });
      const text = Buffer.from(await r.arrayBuffer());
      rec.status = r.status;
      const out: Record<string, string> = { ...cors };
      for (const h of ["content-type", "retry-after"]) {
        const v = r.headers.get(h);
        if (v) out[h] = v;
      }
      res.writeHead(r.status, out).end(text);
    } catch {
      req.socket.destroy();
    }
  }
}
