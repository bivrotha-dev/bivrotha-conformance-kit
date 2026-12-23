// Driver for @bivrotha/sdk in a browser-like environment (happy-dom), the `browser` section:
//   npx bivrotha-conformance run --section browser --driver 'node node_modules/@bivrotha/conformance/drivers/js.mjs'
// Protocol: docs/sdk-conformance.md. One JSON step per line on stdin, one JSON reply per line on stdout.
import { createInterface } from "node:readline";
import { Window } from "happy-dom";

const win = new Window({ url: "https://app.example.test/" });
// the SDK reads these globals; fetch stays Node's, so the requests really reach the runner's edge
for (const k of [
  "window",
  "document",
  "localStorage",
  "sessionStorage",
  "location",
  "HTMLElement",
  "HTMLScriptElement",
  "Node",
])
  Object.defineProperty(globalThis, k, {
    value: k === "window" ? win : win[k],
    configurable: true,
    writable: true,
  });
// by the browser-only subpath: under Node the root entry resolves to the server build, which sends nothing
const { createClient } = await import("@bivrotha/sdk/full.single");

let status = "unknown";
const subs = new Set();
const gate = {
  status: () => status,
  subscribe: (f) => {
    subs.add(f);
    return () => subs.delete(f);
  },
};
let init = {};
const make = () =>
  createClient({
    ...init,
    propertyKey: process.env.BIVROTHA_PROPERTY,
    endpoint: process.env.BIVROTHA_ENDPOINT,
    remoteConfig: false,
    consent: gate,
  });
let cl = make();

async function step(s) {
  switch (s.do) {
    case "init":
      cl.destroy();
      init = s.options ?? {};
      cl = make();
      return {};
    case "track":
      for (let i = 0; i < (s.times ?? 1); i++) cl.track(s.name ?? "e", undefined, s.options);
      return {};
    case "consent":
      status = s.state;
      for (const f of subs) f();
      return {};
    case "flush":
      await cl.flush();
      return {};
    case "restart":
      cl.destroy();
      cl = make(); // same localStorage, a new client
      return {};
    case "storage":
      return {
        storageEmpty: win.localStorage.length === 0,
        // the event queue is the localStorage key `bvr_q` (`bvr_<name>_q` for a named instance)
        queueEmpty: Object.keys(win.localStorage).every(
          (k) =>
            !/^bvr_(.+_)?q$/.test(k) ||
            JSON.parse(win.localStorage.getItem(k) || "[]").length === 0,
        ),
        errors: [],
      };
    default:
      return { unsupported: true };
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const s = JSON.parse(line);
  let r;
  try {
    r = await step(s);
  } catch (e) {
    r = { error: { message: String(e?.message ?? e) } };
  }
  process.stdout.write(
    `${JSON.stringify(r?.unsupported ? { ok: false, error: { kind: "unsupported", message: `step ${s.do}` } } : r?.error ? { ok: false, ...r } : { ok: true, ...r })}\n`,
  );
}

process.exit(0); // stdin closed: the runner is done with this case
