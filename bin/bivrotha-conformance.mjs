#!/usr/bin/env node
// The command line of @bivrotha/conformance; the logic is src/cli.ts (built to dist/cli.js).
import { main } from "../dist/cli.js";

process.exitCode = await main(process.argv.slice(2), {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
  env: process.env,
});
