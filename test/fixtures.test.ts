import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FIXTURES, inMonorepo, stale } from "../scripts/build.mjs";
import { loadFixtures } from "../src/fixtures";

const kit = fileURLToPath(new URL("..", import.meta.url));

describe("fixtures", () => {
  it("are the monorepo's files, copied", () => {
    if (inMonorepo()) expect(stale()).toEqual([]);
    for (const [, name] of FIXTURES) expect(existsSync(join(kit, "fixtures", name))).toBe(true);
  });

  it("carry a semver version and name their schema", () => {
    const c = loadFixtures().conformance as unknown as { version: string; $schema: string };
    expect(c.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(c.$schema).toBe("./conformance.schema.json");
  });

  // the files the app serves at /schemas/conformance/<version>/ and /latest/ (app/scripts/conformance-schemas.mjs)
  const app = join(kit, "../../app/public/schemas/conformance");
  it.skipIf(!existsSync(app))(
    "are the files the app serves, under their version and under latest",
    () => {
      const version = (loadFixtures().conformance as unknown as { version: string }).version;
      for (const dir of [version, "latest"])
        for (const f of [
          "conformance.json",
          "conformance.schema.json",
          "envelope.json",
          "flags-v2-vectors.json",
        ])
          expect(readFileSync(join(app, dir, f), "utf8")).toBe(
            readFileSync(join(kit, "fixtures", f), "utf8"),
          );
    },
  );
});
