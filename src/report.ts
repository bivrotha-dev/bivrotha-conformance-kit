import type { CaseResult, Report } from "./run";

export type Reporter = "text" | "json" | "junit";

const indent = (s: string, pad: string) => s.replace(/^/gm, pad);

/** One line for a finished case (the text reporter prints these as they finish). */
export function textLine(r: CaseResult): string {
  if (r.status === "passed") return `  ok       ${r.name}`;
  if (r.status === "skipped") return `  skipped  ${r.name} (${r.reason ?? ""})`;
  return `  FAILED   ${r.name}\n${r.failures.map((f) => indent(f, "           ")).join("\n")}`;
}

export function textSummary(r: Report): string {
  const head = `bivrotha-conformance ${r.section}${r.live ? " (live)" : ""}, fixtures ${r.version}`;
  return `${head}: ${r.passed} passed, ${r.failed} failed, ${r.skipped} skipped`;
}

const esc = (s: string) =>
  s.replace(
    /[<>&"']/g,
    (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c] ?? c,
  );

export function junit(r: Report): string {
  const cases = r.results
    .map((c) => {
      const open = `    <testcase classname="bivrotha.conformance.${r.section}" name="${esc(c.name)}" time="${(c.ms / 1000).toFixed(3)}"`;
      if (c.status === "passed") return `${open}/>`;
      if (c.status === "skipped")
        return `${open}>\n      <skipped message="${esc(c.reason ?? "")}"/>\n    </testcase>`;
      return `${open}>\n      <failure message="${esc(c.failures[0]?.split("\n")[0] ?? "failed")}">${esc(c.failures.join("\n"))}</failure>\n    </testcase>`;
    })
    .join("\n");
  const time = (r.results.reduce((a, c) => a + c.ms, 0) / 1000).toFixed(3);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="bivrotha-conformance ${r.section}" tests="${r.results.length}" failures="${r.failed}" skipped="${r.skipped}" time="${time}">\n${cases}\n</testsuite>\n`;
}

/** The whole report in the chosen format (`text` is the summary plus every case). */
export function render(r: Report, kind: Reporter): string {
  if (kind === "json") return `${JSON.stringify(r, null, 2)}\n`;
  if (kind === "junit") return junit(r);
  return `${textSummary(r)}\n${r.results.map(textLine).join("\n")}\n`;
}
