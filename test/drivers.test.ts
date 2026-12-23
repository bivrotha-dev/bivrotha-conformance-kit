// The ready-made drivers against the real SDKs. In the monorepo the SDKs are bundled from source
// into a scratch directory; in the public mirror they are the installed npm packages.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
import { processDriver, runConformance } from "../src/index";

const kit = fileURLToPath(new URL("..", import.meta.url));
const sdkRoot = process.env.BV_SDK_SRC ?? "";
const scratch: string[] = [];
afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

async function driver(file: "node.mjs" | "js.mjs"): Promise<{ command: string; cwd: string }> {
  if (!sdkRoot) return { command: `node drivers/${file}`, cwd: kit };
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bv-driver-")));
  scratch.push(dir);
  const mod = async (pkg: string, entry: string) => {
    const out = join(dir, "node_modules/@bivrotha", pkg);
    mkdirSync(join(out, "dist"), { recursive: true });
    writeFileSync(
      join(out, "package.json"),
      JSON.stringify({
        name: `@bivrotha/${pkg}`,
        type: "module",
        exports: { ".": "./dist/index.js", "./full.single": "./dist/index.js" },
      }),
    );
    await build({
      entryPoints: [join(sdkRoot, entry)],
      bundle: true,
      format: "esm",
      platform: pkg === "node" ? "node" : "neutral",
      outfile: join(out, "dist/index.js"),
      logLevel: "silent",
    });
  };
  if (file === "node.mjs") await mod("node", "node/src/index.ts");
  else {
    await mod("sdk", "js/src/index.ts");
    symlinkSync(join(kit, "node_modules/happy-dom"), join(dir, "node_modules/happy-dom"));
  }
  copyFileSync(join(kit, "drivers", file), join(dir, file));
  return { command: `node ${file}`, cwd: dir };
}

describe("ready-made drivers", () => {
  it("@bivrotha/node passes every server case", async () => {
    const d = await driver("node.mjs");
    const r = await runConformance({
      section: "server",
      client: processDriver(d.command, { cwd: d.cwd }),
    });
    expect(r.results.filter((c) => c.status === "failed")).toEqual([]);
    expect(r).toMatchObject({ passed: 10, skipped: 0 });
  });

  it("@bivrotha/sdk in happy-dom passes every browser case", async () => {
    const d = await driver("js.mjs");
    const r = await runConformance({
      section: "browser",
      client: processDriver(d.command, { cwd: d.cwd }),
    });
    expect(r.results.filter((c) => c.status === "failed")).toEqual([]);
    // the four offline-age cases need `--ability timer`, which this driver does not declare
    expect(r).toMatchObject({ passed: 7, skipped: 4 });
  });
});
