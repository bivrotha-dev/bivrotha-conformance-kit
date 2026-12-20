// The driver protocol over a child process: one JSON step per line on stdin, one JSON reply per
// line on stdout. A driver is started for each case, so every case begins with a fresh client and
// fresh storage.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Client, Reply, Session } from "./types";

export interface ProcessOptions {
  /** How long a driver may take to answer a step. Default 15 s. */
  timeoutMs?: number;
  cwd?: string;
  env?: Record<string, string>;
}

const isReply = (v: unknown): v is Reply =>
  v !== null && typeof v === "object" && typeof (v as { ok?: unknown }).ok === "boolean";

/** A `Client` that runs `command` (through the shell) as the driver. */
export function processDriver(command: string, o: ProcessOptions = {}): Client {
  const timeoutMs = o.timeoutMs ?? 15_000;
  return (ctx) => {
    const child = spawn(command, {
      shell: true,
      // Own process group on POSIX: the shell may not exec the driver, and killing only the shell leaves the driver holding the pipes.
      detached: process.platform !== "win32",
      cwd: o.cwd ?? process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        ...o.env,
        BIVROTHA_ENDPOINT: ctx.endpoint,
        BIVROTHA_PROPERTY: ctx.property,
        BIVROTHA_SECRET: ctx.secret,
        BIVROTHA_KEY: ctx.secret,
        BIVROTHA_SECTION: ctx.section,
        BIVROTHA_CASE: ctx.caseName,
      },
    });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    let exited: string | undefined;
    const waiting: { ok(r: Reply): void; fail(e: Error): void }[] = [];
    const die = (why: string) => {
      exited = why;
      for (const w of waiting.splice(0)) w.fail(new Error(why));
    };
    child.on("error", (e) => die(`the driver could not be started: ${e.message}`));
    child.on("close", (code, sig) =>
      die(
        `the driver exited (${sig ?? `code ${code}`}) before answering${stderr ? `\n${stderr.trim()}` : ""}`,
      ),
    );
    createInterface({ input: child.stdout }).on("line", (line) => {
      let v: unknown;
      try {
        v = JSON.parse(line);
      } catch {
        return; // a log line: not an answer
      }
      if (!isReply(v)) return;
      waiting.shift()?.ok(v); // a reply nobody waits for is dropped
    });
    const session: Session = {
      step: (step) =>
        new Promise<Reply>((ok, fail) => {
          if (exited) return fail(new Error(exited));
          const timer = setTimeout(() => {
            const i = waiting.findIndex((w) => w.ok === done);
            if (i >= 0) waiting.splice(i, 1);
            fail(
              new Error(
                `the driver did not answer ${JSON.stringify(step)} within ${timeoutMs} ms${stderr ? `\n${stderr.trim()}` : ""}`,
              ),
            );
          }, timeoutMs);
          const done = (r: Reply) => {
            clearTimeout(timer);
            ok(r);
          };
          waiting.push({
            ok: done,
            fail: (e) => {
              clearTimeout(timer);
              fail(e);
            },
          });
          child.stdin.write(`${JSON.stringify(step)}\n`, (e) => {
            if (e && !exited) die(`could not write to the driver: ${e.message}`);
          });
        }),
      close: () =>
        new Promise<void>((ok) => {
          if (exited) return ok();
          const kill = setTimeout(() => {
            try {
              if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
              else child.kill("SIGKILL");
            } catch {
              child.kill("SIGKILL");
            }
          }, 2000);
          child.once("close", () => {
            clearTimeout(kill);
            ok();
          });
          child.stdin.end();
        }),
    };
    return session;
  };
}
