// Builds the kit: copies the fixtures out of the monorepo into fixtures/ (their single source stays
// where it is), then bundles src/ into dist/ and writes the type declarations.
//   node scripts/build.mjs fixtures   copy only (before tests)
//   node scripts/build.mjs --check    fail when fixtures/ differs from its sources
// In a public mirror tools/sdk-ci/overlay.py has already copied the fixtures in; the sources are not
// there, so the copy is skipped.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const repo = join(pkg, "../..");

/** [source under the monorepo, name in fixtures/] */
export const FIXTURES = [
  ["sdk/conformance.json", "conformance.json"],
  ["sdk/conformance.schema.json", "conformance.schema.json"],
  ["proto/testdata/envelope.json", "envelope.json"],
  ["sdk/flags-v2-vectors.json", "flags-v2-vectors.json"],
];

export const inMonorepo = () => existsSync(join(repo, FIXTURES[0][0]));

/** Fixtures that differ from their source (names). */
export function stale() {
  return FIXTURES.filter(([src, name]) => {
    try {
      return !readFileSync(join(repo, src)).equals(readFileSync(join(pkg, "fixtures", name)));
    } catch {
      return true;
    }
  }).map(([, name]) => name);
}

export function copyFixtures() {
  if (!inMonorepo()) return;
  mkdirSync(join(pkg, "fixtures"), { recursive: true });
  for (const [src, name] of FIXTURES) copyFileSync(join(repo, src), join(pkg, "fixtures", name));
}

function main() {
  const arg = process.argv[2];
  if (arg === "--check") {
    const bad = inMonorepo() ? stale() : [];
    for (const n of bad) console.error(`fixtures/${n} differs from its source: run npm run build`);
    process.exit(bad.length ? 1 : 0);
  }
  copyFixtures();
  for (const [, name] of FIXTURES)
    if (!existsSync(join(pkg, "fixtures", name))) {
      console.error(`fixtures/${name} is missing`);
      process.exit(1);
    }
  if (arg === "fixtures") return;
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: pkg, stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  };
  const bin = (n) => join(pkg, "node_modules/.bin", n);
  run(bin("esbuild"), [
    "src/index.ts",
    "src/cli.ts",
    "--bundle",
    "--platform=node",
    "--format=esm",
    "--target=node20",
    "--packages=external",
    "--outdir=dist",
  ]);
  run(bin("tsc"), ["-p", "tsconfig.build.json"]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
