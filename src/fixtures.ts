import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Invariants, ServerCase, StepCase } from "./compare";

/** The fixtures the kit ships (copied from the monorepo by `npm run build`; see scripts/build.mjs). */
export interface Fixtures {
  conformance: {
    version: string;
    server: { cases: ServerCase[] };
    browser: { cases: StepCase[] };
    mobile: { cases: StepCase[]; invariants: Invariants };
  };
  /** The golden envelope (proto/testdata/envelope.json). */
  envelope: unknown;
}

/** Directory of the package: the kit's `dist/` and `src/` both sit one level below it. */
export const packageRoot = (): string => {
  const here = dirname(fileURLToPath(import.meta.url));
  return existsSync(join(here, "fixtures")) ? here : join(here, "..");
};

export function loadFixtures(dir = join(packageRoot(), "fixtures")): Fixtures {
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8")) as unknown;
  return {
    conformance: read("conformance.json") as Fixtures["conformance"],
    envelope: read("envelope.json"),
  };
}
