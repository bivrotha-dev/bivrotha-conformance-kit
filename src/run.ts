import {
  checkServerCase,
  checkStepCase,
  envelopeProblems,
  eventsOf,
  type Recorded,
  type ServerCase,
  type StepCase,
  sends,
} from "./compare";
import { Edge, type Net } from "./edge";
import { type Fixtures, loadFixtures } from "./fixtures";
import type { Client, Reply, Section, Session } from "./types";

/** Settings of `--live`: the client sends to a sandbox property through a recording proxy. */
export interface LiveOptions {
  /** The real edge. Default https://edge.bivrotha.com. */
  endpoint?: string;
  /** Sandbox property id and its server secret. */
  property: string;
  secret: string;
  /** Status every accepted event must reach (GET /v1/events/{id}). Default `test`. */
  status?: string;
  /** How long to wait for an event to appear. Default 15 s. */
  waitMs?: number;
}

export interface RunOptions {
  section: Section;
  /** Makes the client under test: `processDriver(command)` or your own function. */
  client: Client;
  /** Run only the case with this name. */
  case?: string;
  /** Abilities of the client (`timer`); a case that requires one it lacks is skipped. */
  abilities?: string[];
  live?: LiveOptions;
  fixtures?: Fixtures;
  onCase?: (r: CaseResult) => void;
}

export interface CaseResult {
  name: string;
  status: "passed" | "failed" | "skipped";
  failures: string[];
  /** Why a case was skipped. */
  reason?: string;
  ms: number;
}

export interface Report {
  /** Version of the fixtures that ran. */
  version: string;
  section: Section;
  live: boolean;
  passed: number;
  failed: number;
  skipped: number;
  results: CaseResult[];
}

/** Property key the clients are given; `mobile` cases expect it in `?k=pk`. */
export const MOCK_PROPERTY = "pk";
export const LIVE_ENDPOINT = "https://edge.bivrotha.com";

type Raw = Record<string, unknown>;

function serverSteps(c: ServerCase): Raw[] {
  const steps: Raw[] = [];
  if (c.consent) steps.push({ do: "consent", state: c.consent });
  for (const call of c.calls) {
    if (call.op === "track")
      steps.push({
        do: "track",
        name: call.event,
        props: call.props,
        subject: call.subject,
        purpose: call.purpose,
      });
    else if (call.op === "batch") steps.push({ do: "batch", events: call.events });
    else steps.push({ do: "identify", accountId: call.accountId, contact: call.contact });
  }
  return steps;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const unsupported = (r: Reply, step: Raw): string | undefined =>
  !r.ok && r.error?.kind === "unsupported"
    ? `the driver does not support the step ${JSON.stringify(step)}${r.error.message ? `: ${r.error.message}` : ""}`
    : undefined;

/** Events the edge accepted, as [name, id] with an id. */
const acceptedEvents = (rs: Recorded[]) =>
  sends(rs)
    .filter((r) => r.status >= 200 && r.status < 300)
    .flatMap((r) => eventsOf(r))
    .filter((e) => typeof e.eventId === "string");

function envelopeFailures(rs: Recorded[], golden: unknown): string[] {
  const out: string[] = [];
  for (const e of acceptedEvents(rs)) {
    const name = String(e.eventName);
    if (name.startsWith("$") || name === "consent.revoke") continue;
    for (const p of envelopeProblems(e, golden))
      out.push(`envelope of ${JSON.stringify(name)}: ${p}`);
  }
  return out;
}

async function fateFailures(live: LiveOptions, rs: Recorded[]): Promise<string[]> {
  const want = live.status ?? "test";
  const base = (live.endpoint ?? LIVE_ENDPOINT).replace(/\/$/, "");
  const out: string[] = [];
  for (const e of acceptedEvents(rs)) {
    const url = `${base}/v1/events/${encodeURIComponent(String(e.eventId))}`;
    const until = Date.now() + (live.waitMs ?? 15_000);
    let last = "no answer";
    for (;;) {
      try {
        const r = await fetch(url, {
          headers: { "x-bivrotha-property": live.property, "x-bivrotha-secret": live.secret },
        });
        const b = (await r.json().catch(() => ({}))) as { event?: { status?: string } };
        last = `HTTP ${r.status}, status ${JSON.stringify(b.event?.status ?? null)}`;
        if (r.ok && b.event?.status === want) break;
      } catch (err) {
        last = err instanceof Error ? err.message : String(err);
      }
      if (Date.now() >= until) {
        out.push(`GET ${url} did not reach status "${want}": ${last}`);
        break;
      }
      await sleep(500);
    }
  }
  return out;
}

/**
 * Runs the cases of one section against the client under test and reports each one. The same code
 * path serves the CLI (a driver process) and in-process clients (a function).
 */
export async function runConformance(o: RunOptions): Promise<Report> {
  const fx = o.fixtures ?? loadFixtures();
  const abilities = new Set(o.abilities ?? []);
  const edge = new Edge(o.live ? { forward: o.live.endpoint ?? LIVE_ENDPOINT } : {});
  await edge.start();
  const property = o.live?.property ?? MOCK_PROPERTY;
  const secret = o.live?.secret ?? "conformance-secret";
  const results: CaseResult[] = [];
  const kit = fx.conformance;

  const all: { name: string; run: () => Promise<string[] | { skip: string }> }[] = [];
  const open = async (name: string): Promise<Session> =>
    o.client({ endpoint: edge.url, property, secret, section: o.section, caseName: name });

  const finish = async (name: string, run: (s: Session) => Promise<string[]>) => {
    let session: Session | undefined;
    try {
      session = await open(name);
      return await run(session);
    } finally {
      await session?.close();
    }
  };

  if (o.section === "server") {
    for (const c of kit.server.cases)
      all.push({
        name: c.name,
        run: async () => {
          if (o.live && !c.live)
            return { skip: "it scripts the edge's answers, which a live edge cannot do" };
          edge.reset(c.responses);
          return finish(c.name, async (s) => {
            const errors: { status?: number | undefined; message?: string | undefined }[] = [];
            const fails: string[] = [];
            for (const step of [...serverSteps(c), { do: "flush" }]) {
              const r = await s.step(step);
              const u = unsupported(r, step);
              if (u) return [u];
              if (!r.ok) errors.push({ status: r.error?.status, message: r.error?.message });
            }
            const rs = [...edge.requests];
            fails.push(...checkServerCase(c, { requests: rs, errors }));
            fails.push(...envelopeFailures(rs, fx.envelope));
            if (o.live) fails.push(...(await fateFailures(o.live, rs)));
            return fails;
          });
        },
      });
  } else {
    const section = kit[o.section] as {
      cases: StepCase[];
      invariants?: { eventId: string; schemaVersion: number | null };
    };
    const inv = kit.mobile.invariants;
    for (const c of section.cases)
      all.push({
        name: c.name,
        run: async () => {
          const missing = (c.requires ?? []).filter((a) => !abilities.has(a));
          if (missing.length)
            return { skip: `it needs the ${missing.join(", ")} ability (--ability ${missing[0]})` };
          if (o.live && c.steps.some((s) => s.do === "net"))
            return { skip: "it breaks the network, which a live edge cannot do" };
          edge.reset();
          return finish(c.name, async (s) => {
            let report: Reply = { ok: true };
            const steps: Raw[] = [
              ...(c.init ? [{ do: "init", options: c.init } as Raw] : []),
              ...(c.steps as Raw[]),
              { do: "flush" },
            ];
            const e = c.expect;
            if (
              e.storageEmpty !== undefined ||
              e.queueEmpty !== undefined ||
              e.errors !== undefined
            )
              steps.push({ do: "storage" });
            for (const step of steps) {
              if (step.do === "net") {
                edge.setNet(step.state as Net);
                continue;
              }
              const r = await s.step(step);
              const u = unsupported(r, step);
              if (u) return [u];
              if (step.do === "storage") report = r;
            }
            const rs = [...edge.requests];
            const fails = checkStepCase(
              c,
              {
                requests: rs,
                storageEmpty: report.storageEmpty,
                queueEmpty: report.queueEmpty,
                errors: report.errors,
              },
              inv,
            );
            fails.push(...envelopeFailures(rs, fx.envelope));
            if (o.live) fails.push(...(await fateFailures(o.live, rs)));
            return fails;
          });
        },
      });
  }

  const chosen = o.case === undefined ? all : all.filter((c) => c.name === o.case);
  try {
    if (o.case !== undefined && !chosen.length)
      throw new Error(
        `no case named ${JSON.stringify(o.case)} in the ${o.section} section; the cases are:\n${all.map((c) => `  ${c.name}`).join("\n")}`,
      );
    for (const c of chosen) {
      const t0 = Date.now();
      let r: CaseResult;
      try {
        const out = await c.run();
        r = Array.isArray(out)
          ? {
              name: c.name,
              status: out.length ? "failed" : "passed",
              failures: out,
              ms: Date.now() - t0,
            }
          : {
              name: c.name,
              status: "skipped",
              failures: [],
              reason: out.skip,
              ms: Date.now() - t0,
            };
      } catch (err) {
        r = {
          name: c.name,
          status: "failed",
          failures: [err instanceof Error ? err.message : String(err)],
          ms: Date.now() - t0,
        };
      }
      results.push(r);
      o.onCase?.(r);
    }
  } finally {
    await edge.stop();
  }
  const count = (s: CaseResult["status"]) => results.filter((r) => r.status === s).length;
  return {
    version: kit.version,
    section: o.section,
    live: !!o.live,
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
    results,
  };
}
