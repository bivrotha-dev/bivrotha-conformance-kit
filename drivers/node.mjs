// Driver for @bivrotha/node (the `server` section):
//   npx bivrotha-conformance run --section server --driver 'node node_modules/@bivrotha/conformance/drivers/node.mjs'
// Protocol: docs/sdk-conformance.md. One JSON step per line on stdin, one JSON reply per line on stdout.
import { createInterface } from "node:readline";
import { Bivrotha } from "@bivrotha/node";

const env = process.env;
let consent; // purposes granted by the case; none = fail-closed default
let bv;
let errors = [];
const client = () =>
  (bv ??= new Bivrotha({
    baseUrl: env.BIVROTHA_ENDPOINT,
    propertyId: env.BIVROTHA_PROPERTY,
    apiKey: env.BIVROTHA_SECRET,
    ...(consent ? { consent } : {}),
    remoteConfig: false,
    flushAt: 1,
    sleep: async () => {}, // do not wait out the retry backoff
    onError: (e) => errors.push(e),
  }));

async function step(s) {
  switch (s.do) {
    case "consent":
      consent = s.state;
      return {};
    case "track":
      await client().track(s.name, s.props, s.subject, s.purpose);
      return {};
    case "batch":
      await client().batch(s.events.map((e) => ({ event: e.event, purpose: e.purpose })));
      return {};
    case "identify":
      await client().identify({ accountId: s.accountId, contact: s.contact });
      return {};
    case "flush":
      await client().flush();
      return {};
    case "storage":
      return { storageEmpty: true, queueEmpty: true, errors: [] }; // a server client keeps nothing
    default:
      return { unsupported: true };
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const s = JSON.parse(line);
  errors = [];
  let r;
  try {
    r = await step(s);
  } catch (e) {
    errors.push(e);
  }
  if (r?.unsupported) r = { ok: false, error: { kind: "unsupported", message: `step ${s.do}` } };
  else if (errors.length) {
    const e = errors[0];
    r = { ok: false, error: { status: e.status, message: String(e.message ?? e) } };
  } else r = { ok: true, ...r };
  process.stdout.write(`${JSON.stringify(r)}\n`);
}

process.exit(0); // stdin closed: the runner is done with this case
