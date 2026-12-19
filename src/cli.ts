import { loadFixtures } from "./fixtures";
import { type Reporter, render, textLine, textSummary } from "./report";
import { LIVE_ENDPOINT, type LiveOptions, runConformance } from "./run";
import { processDriver } from "./session";
import { SECTIONS, type Section } from "./types";

export const USAGE = `usage: bivrotha-conformance run --section server|browser|mobile --driver '<command>'
         [--case <name>] [--reporter text|json|junit] [--ability timer] [--timeout <ms>]
         [--live [--endpoint <url>] [--property <id>] [--secret <secret>] [--status test]]
       bivrotha-conformance list --section server|browser|mobile
       bivrotha-conformance --version

The runner starts a local edge, starts <command> once per case with BIVROTHA_ENDPOINT,
BIVROTHA_PROPERTY and BIVROTHA_SECRET (also BIVROTHA_KEY) set, writes one JSON step per line to its
stdin and reads one JSON reply per line from its stdout. See docs/sdk-conformance.md.
--live sends through a recording proxy to a sandbox property (BIVROTHA_LIVE_PROPERTY and
BIVROTHA_LIVE_SECRET, or --property and --secret) and checks each event with GET /v1/events/{id}.
Exit code: 0 all cases passed (skipped cases do not fail), 1 a case failed, 2 usage or setup error.`;

interface Io {
  out(s: string): void;
  err(s: string): void;
  env: Record<string, string | undefined>;
}

function parse(argv: string[]): { pos: string[]; flags: Map<string, string>; bool: Set<string> } {
  const pos: string[] = [];
  const flags = new Map<string, string>();
  const bool = new Set<string>();
  const valued = new Set([
    "--section",
    "--driver",
    "--case",
    "--reporter",
    "--ability",
    "--timeout",
    "--endpoint",
    "--property",
    "--secret",
    "--status",
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    const eq = a.indexOf("=");
    const name = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    if (valued.has(name)) {
      const v = eq > 0 && a.startsWith("--") ? a.slice(eq + 1) : argv[++i];
      if (v === undefined) throw new Error(`${name} needs a value`);
      flags.set(name, flags.has(name) ? `${flags.get(name)},${v}` : v);
    } else if (a.startsWith("--")) bool.add(a);
    else pos.push(a);
  }
  return { pos, flags, bool };
}

/** The `bivrotha-conformance` command; returns its exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  let a: ReturnType<typeof parse>;
  try {
    a = parse(argv);
  } catch (e) {
    io.err(`${e instanceof Error ? e.message : e}\n${USAGE}\n`);
    return 2;
  }
  const fx = loadFixtures();
  if (a.bool.has("--version")) {
    io.out(`${fx.conformance.version}\n`);
    return 0;
  }
  const cmd = a.pos[0];
  if (a.bool.has("--help") || !cmd) {
    (cmd ? io.out : io.err)(`${USAGE}\n`);
    return cmd ? 0 : 2;
  }
  const section = a.flags.get("--section") as Section | undefined;
  if (!section || !SECTIONS.includes(section)) {
    io.err(`--section must be one of ${SECTIONS.join(", ")}\n${USAGE}\n`);
    return 2;
  }
  if (cmd === "list") {
    for (const c of fx.conformance[section].cases) io.out(`${c.name}\n`);
    return 0;
  }
  if (cmd !== "run") {
    io.err(`unknown command ${JSON.stringify(cmd)}\n${USAGE}\n`);
    return 2;
  }
  const driver = a.flags.get("--driver");
  if (!driver) {
    io.err(`--driver '<command>' is required\n${USAGE}\n`);
    return 2;
  }
  const reporter = (a.flags.get("--reporter") ?? "text") as Reporter;
  if (!["text", "json", "junit"].includes(reporter)) {
    io.err("--reporter must be text, json or junit\n");
    return 2;
  }
  const timeout = a.flags.has("--timeout") ? Number(a.flags.get("--timeout")) : undefined;
  if (timeout !== undefined && !(timeout > 0)) {
    io.err("--timeout must be a number of milliseconds\n");
    return 2;
  }
  let live: LiveOptions | undefined;
  if (a.bool.has("--live")) {
    const property = a.flags.get("--property") ?? io.env.BIVROTHA_LIVE_PROPERTY;
    const secret = a.flags.get("--secret") ?? io.env.BIVROTHA_LIVE_SECRET;
    if (!property || !secret) {
      io.err(
        "--live needs a sandbox property and its secret: --property/--secret or BIVROTHA_LIVE_PROPERTY/BIVROTHA_LIVE_SECRET\n",
      );
      return 2;
    }
    live = {
      endpoint: a.flags.get("--endpoint") ?? io.env.BIVROTHA_LIVE_ENDPOINT ?? LIVE_ENDPOINT,
      property,
      secret,
      ...(a.flags.has("--status") ? { status: a.flags.get("--status") as string } : {}),
    };
  }
  const text = reporter === "text";
  try {
    const report = await runConformance({
      section,
      client: processDriver(driver, timeout ? { timeoutMs: timeout } : {}),
      ...(a.flags.has("--case") ? { case: a.flags.get("--case") as string } : {}),
      abilities: (a.flags.get("--ability") ?? "").split(",").filter(Boolean),
      ...(live ? { live } : {}),
      fixtures: fx,
      onCase: text ? (r) => io.out(`${textLine(r)}\n`) : () => {},
    });
    io.out(text ? `${textSummary(report)}\n` : render(report, reporter));
    return report.failed ? 1 : 0;
  } catch (e) {
    io.err(`${e instanceof Error ? e.message : e}\n`);
    return 2;
  }
}
