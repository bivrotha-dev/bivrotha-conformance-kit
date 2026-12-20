import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli";
import { loadFixtures } from "../src/fixtures";
import { type Client, MOCK_PROPERTY, processDriver, runConformance } from "../src/index";
import { render } from "../src/report";

const fx = loadFixtures();
const hex = (n: number) =>
  [...Array(n)].map(() => Math.floor(Math.random() * 16).toString(16)).join("");
const uuid7 = () => `${hex(8)}-${hex(4)}-7${hex(3)}-a${hex(3)}-${hex(12)}`;

/** A small in-process browser-like client: events wait in memory until consent is granted. */
function memoryClient(o: { ignoreConsent?: boolean } = {}): Client {
  return (ctx) => {
    let state = "unknown";
    const queue: string[] = [];
    const send = async () => {
      if (!queue.length) return;
      const events = queue
        .splice(0)
        .map((eventName) => ({ eventId: uuid7(), eventName, schemaVersion: 1 }));
      await fetch(`${ctx.endpoint}/v1/batch?k=${ctx.property}`, {
        method: "POST",
        body: JSON.stringify({ events }),
      });
    };
    return {
      async step(s) {
        if (s.do === "track") {
          if (state !== "denied") queue.push(String(s.name));
          if (o.ignoreConsent) await send();
        } else if (s.do === "consent") {
          state = String(s.state);
          if (state === "granted") await send();
          else if (state === "denied") queue.length = 0;
        } else if (s.do === "flush" && (state === "granted" || o.ignoreConsent)) await send();
        else if (s.do === "storage") return { ok: true, storageEmpty: true };
        return { ok: true };
      },
      close: async () => {},
    };
  };
}

describe("runConformance", () => {
  it("runs the browser section against an in-process client", async () => {
    // the in-process client only does consent and sending; the cases for provenance, defaults,
    // groupId (more since layer 2) and the timer cases need a real SDK, so it runs the two base ones
    for (const name of [
      "nothing sent or stored before consent is set",
      "denied drops pre-consent events",
    ]) {
      const seen: string[] = [];
      const r = await runConformance({
        section: "browser",
        client: memoryClient(),
        case: name,
        onCase: (c) => seen.push(c.name),
      });
      expect(r).toMatchObject({
        section: "browser",
        version: fx.conformance.version,
        passed: 1,
        failed: 0,
        skipped: 0,
      });
      expect(seen).toEqual([name]);
    }
  });

  it("fails a client that sends before consent, and shows the recorded request", async () => {
    const r = await runConformance({
      section: "browser",
      client: memoryClient({ ignoreConsent: true }),
      case: "nothing sent or stored before consent is set",
    });
    expect(r.failed).toBe(1);
    const text = r.results[0]?.failures.join("\n") ?? "";
    expect(text).toContain('expected the edge to accept [], it accepted [["a"]]');
    expect(text).toContain(`POST /v1/batch?k=${MOCK_PROPERTY} -> 202`);
    expect(text).toContain('"eventName":"a"');
  });

  it("skips cases that need a timer unless the client has one", async () => {
    const r = await runConformance({
      section: "mobile",
      client: memoryClient(),
      case: "partial batch sent after the flush interval",
    });
    expect(r.skipped).toBe(1);
    expect(r.results[0]?.reason).toMatch(/timer/);
  });

  it("reports a case that is not there, with the names that are", async () => {
    await expect(
      runConformance({ section: "browser", client: memoryClient(), case: "nope" }),
    ).rejects.toThrow(/no case named "nope".*\n {2}nothing sent or stored before consent is set/);
  });

  it("reports a driver that dies", async () => {
    const r = await runConformance({
      section: "browser",
      client: processDriver(`node -e "process.exit(3)"`),
      case: "denied drops pre-consent events",
    });
    expect(r.results[0]?.status).toBe("failed");
    expect(r.results[0]?.failures[0]).toMatch(/driver exited \(code 3\)/);
  });

  it("reports a driver that does not know a step", async () => {
    const driver = `node -e "require('readline').createInterface({input:process.stdin}).on('line',()=>console.log(JSON.stringify({ok:false,error:{kind:'unsupported'}})))"`;
    const r = await runConformance({
      section: "browser",
      client: processDriver(driver),
      case: "denied drops pre-consent events",
    });
    expect(r.results[0]?.failures[0]).toMatch(/does not support the step/);
  });

  it("times out a driver that never answers", async () => {
    const r = await runConformance({
      section: "browser",
      client: processDriver(`node -e "setInterval(()=>{},1000)"`, { timeoutMs: 300 }),
      case: "denied drops pre-consent events",
    });
    expect(r.results[0]?.failures[0]).toMatch(/did not answer .* within 300 ms/);
  });
});

const python = spawnSync("python3", ["--version"]).status === 0;
describe.skipIf(!python)("the Python example driver", () => {
  it("passes every server case", async () => {
    const r = await runConformance({
      section: "server",
      client: processDriver("python3 drivers/example.py"),
    });
    expect(r.results.filter((c) => c.status === "failed")).toEqual([]);
    expect(r).toMatchObject({ passed: 10, skipped: 0 }); // 10 server cases since EV-20 (defaults), the provenance rule and the groupId case
  });
});

describe.skipIf(!python)("--live", () => {
  /** A stand-in for the real edge: accepts events and answers each GET /v1/events/{id} with a status. */
  async function fakeEdge(status: string) {
    const ids = new Set<string>();
    const gets: string[] = [];
    const s = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      if (req.method === "POST") {
        const b = JSON.parse(Buffer.concat(chunks).toString() || "{}");
        for (const e of b.events ?? [b]) ids.add(e.eventId);
        res.writeHead(202, { "content-type": "application/json" }).end("{}");
        return;
      }
      const id = (req.url ?? "").split("/").pop() ?? "";
      gets.push(`${req.headers["x-bivrotha-property"]}:${id}`);
      res
        .writeHead(ids.has(id) ? 200 : 404, { "content-type": "application/json" })
        .end(JSON.stringify({ event: { status } }));
    });
    await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    return {
      url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`,
      gets,
      close: () => s.close(),
    };
  }

  it("proxies to the edge, runs the live cases and checks each event's status", async () => {
    const edge = await fakeEdge("test");
    try {
      const r = await runConformance({
        section: "server",
        client: processDriver("python3 drivers/example.py"),
        live: { endpoint: edge.url, property: "sandbox_prop", secret: "s3cret", waitMs: 2000 },
      });
      expect(r.live).toBe(true);
      expect(r.results.filter((c) => c.status === "failed")).toEqual([]);
      expect(r.skipped).toBe(4); // the cases that script the edge's answers (two more since the request-id cases)
      expect(edge.gets.length).toBeGreaterThanOrEqual(3);
      expect(edge.gets.every((g) => g.startsWith("sandbox_prop:"))).toBe(true);
    } finally {
      edge.close();
    }
  });

  it("fails when an event does not reach the expected status", async () => {
    const edge = await fakeEdge("quarantined");
    try {
      const r = await runConformance({
        section: "server",
        client: processDriver("python3 drivers/example.py"),
        case: "track after consent",
        live: { endpoint: edge.url, property: "p", secret: "s", waitMs: 600 },
      });
      expect(r.results[0]?.failures.join("\n")).toMatch(
        /did not reach status "test": HTTP 200, status "quarantined"/,
      );
    } finally {
      edge.close();
    }
  });
});

describe("reporters", () => {
  const report = {
    version: "1.0.0",
    section: "server" as const,
    live: false,
    passed: 1,
    failed: 1,
    skipped: 1,
    results: [
      { name: "a", status: "passed" as const, failures: [], ms: 5 },
      { name: "b <&>", status: "failed" as const, failures: ["expected 1 <x>\nrequests"], ms: 7 },
      { name: "c", status: "skipped" as const, failures: [], reason: "needs timer", ms: 0 },
    ],
  };
  it("text, json and junit", () => {
    const text = render(report, "text");
    expect(text).toContain(
      "bivrotha-conformance server, fixtures 1.0.0: 1 passed, 1 failed, 1 skipped",
    );
    expect(text).toContain("  FAILED   b <&>\n           expected 1 <x>\n           requests");
    expect(JSON.parse(render(report, "json")).failed).toBe(1);
    const xml = render(report, "junit");
    expect(xml).toContain(
      '<testsuite name="bivrotha-conformance server" tests="3" failures="1" skipped="1"',
    );
    expect(xml).toContain('name="b &lt;&amp;&gt;"');
    expect(xml).toContain('<skipped message="needs timer"/>');
  });
});

describe("command line", () => {
  const run = async (argv: string[], env: Record<string, string> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s), env });
    return { code, out: out.join(""), err: err.join("") };
  };
  it("prints the fixtures version and the case names", async () => {
    expect((await run(["--version"])).out).toBe(`${fx.conformance.version}\n`);
    const list = await run(["list", "--section", "server"]);
    expect(list.out.split("\n")).toContain("track after consent");
  });
  it("exits 2 on bad usage", async () => {
    expect((await run([])).code).toBe(2);
    expect((await run(["run", "--driver", "x"])).err).toMatch(/--section must be one of/);
    expect((await run(["run", "--section", "server"])).err).toMatch(/--driver/);
    expect(
      (await run(["run", "--section", "server", "--driver", "x", "--reporter", "xml"])).err,
    ).toMatch(/--reporter/);
    expect((await run(["run", "--section", "server", "--driver", "x", "--live"])).err).toMatch(
      /sandbox property/,
    );
    expect((await run(["run", "--section", "server", "--driver", "x", "--timeout"])).err).toMatch(
      /needs a value/,
    );
    expect(
      (await run(["run", "--section", "server", "--driver", "x", "--case", "nope"])).code,
    ).toBe(2);
  });
  it("exits 1 when a case fails and 0 when they pass", async () => {
    const dead = await run([
      "run",
      "--section",
      "browser",
      "--driver",
      `node -e "process.exit(1)"`,
      "--reporter",
      "json",
    ]);
    expect(dead.code).toBe(1);
    expect(JSON.parse(dead.out).failed).toBe(7); // every browser case without the `timer` ability
  });
});
